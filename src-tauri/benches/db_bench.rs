use criterion::{BatchSize, Criterion, criterion_group, criterion_main};
use klingkrunk_app_lib::db;
use klingkrunk_app_lib::domains::projects::insert_or_update_project;
use klingkrunk_app_lib::domains::pull_requests::{
    PrStatusRecord, list_tracked_open_prs, upsert_pr_status_cache,
};
use klingkrunk_app_lib::domains::tasks::{
    NewTask, append_task_step_logs_batch, create_task, list_tasks, update_task_pr_url,
    upsert_task_step,
};
use klingkrunk_app_lib::domains::workflows::{
    AiAgentConfig, JsScriptStepConfig, SlackNotificationConfig, WorkflowStepInput, create_workflow,
    list_workflows_for_project,
};
use klingkrunk_app_lib::workflow_runner::{
    LOG_BATCH_MAX_AGE, LOG_BATCH_MAX_BYTES, PushOutcome, StepLogBuffer,
};
use rusqlite::{Connection, params};
use std::hint::black_box;
use std::time::Duration;

fn build_workflow_steps() -> Vec<WorkflowStepInput> {
    vec![
        WorkflowStepInput {
            step_type: "ai_agent".to_string(),
            label: Some("Implement ticket".to_string()),
            command: String::new(),
            config: Some(AiAgentConfig {
                agent: "claude".to_string(),
                model: Some("sonnet".to_string()),
                effort: Some("high".to_string()),
                permission_mode: "acceptEdits".to_string(),
                sandbox: false,
                interactive: false,
                prompt: "Implement {key}: {title}\n\n{description}".to_string(),
            }),
            github_config: None,
            commit_push_config: None,
            create_pr_config: None,
            update_pr_description_config: None,
            js_script_config: None,
            js_install_config: None,
            makefile_config: None,
            slack_notification: Some(SlackNotificationConfig {
                channel_id: "C123456".to_string(),
                message_template: "Step finished for {key}".to_string(),
            }),
            issue_update: None,
            retry_limit: None,
            failure_sub_workflow: vec![],
        },
        WorkflowStepInput {
            step_type: "js_script".to_string(),
            label: Some("Run tests".to_string()),
            command: String::new(),
            config: None,
            github_config: None,
            commit_push_config: None,
            create_pr_config: None,
            update_pr_description_config: None,
            js_script_config: Some(JsScriptStepConfig {
                package_manager: "pnpm".to_string(),
                script: "test".to_string(),
                cwd: ".".to_string(),
                args: String::new(),
            }),
            js_install_config: None,
            makefile_config: None,
            slack_notification: None,
            issue_update: None,
            retry_limit: None,
            failure_sub_workflow: vec![],
        },
        WorkflowStepInput {
            step_type: "script".to_string(),
            label: Some("Lint".to_string()),
            command: "pnpm run lint".to_string(),
            config: None,
            github_config: None,
            commit_push_config: None,
            create_pr_config: None,
            update_pr_description_config: None,
            js_script_config: None,
            js_install_config: None,
            makefile_config: None,
            slack_notification: None,
            issue_update: None,
            retry_limit: None,
            failure_sub_workflow: vec![],
        },
        WorkflowStepInput {
            step_type: "script".to_string(),
            label: Some("Typecheck".to_string()),
            command: "pnpm run check".to_string(),
            config: None,
            github_config: None,
            commit_push_config: None,
            create_pr_config: None,
            update_pr_description_config: None,
            js_script_config: None,
            js_install_config: None,
            makefile_config: None,
            slack_notification: None,
            issue_update: None,
            retry_limit: None,
            failure_sub_workflow: vec![],
        },
        WorkflowStepInput {
            step_type: "script".to_string(),
            label: Some("Cargo test".to_string()),
            command: "cargo test --no-default-features".to_string(),
            config: None,
            github_config: None,
            commit_push_config: None,
            create_pr_config: None,
            update_pr_description_config: None,
            js_script_config: None,
            js_install_config: None,
            makefile_config: None,
            slack_notification: None,
            issue_update: None,
            retry_limit: None,
            failure_sub_workflow: vec![],
        },
        WorkflowStepInput {
            step_type: "script".to_string(),
            label: Some("Build".to_string()),
            command: "pnpm build".to_string(),
            config: None,
            github_config: None,
            commit_push_config: None,
            create_pr_config: None,
            update_pr_description_config: None,
            js_script_config: None,
            js_install_config: None,
            makefile_config: None,
            slack_notification: None,
            issue_update: None,
            retry_limit: None,
            failure_sub_workflow: vec![],
        },
        WorkflowStepInput {
            step_type: "script".to_string(),
            label: Some("Verify".to_string()),
            command: "echo verified".to_string(),
            config: None,
            github_config: None,
            commit_push_config: None,
            create_pr_config: None,
            update_pr_description_config: None,
            js_script_config: None,
            js_install_config: None,
            makefile_config: None,
            slack_notification: None,
            issue_update: None,
            retry_limit: None,
            failure_sub_workflow: vec![],
        },
        WorkflowStepInput {
            step_type: "script".to_string(),
            label: Some("Cleanup".to_string()),
            command: "echo done".to_string(),
            config: None,
            github_config: None,
            commit_push_config: None,
            create_pr_config: None,
            update_pr_description_config: None,
            js_script_config: None,
            js_install_config: None,
            makefile_config: None,
            slack_notification: None,
            issue_update: None,
            retry_limit: None,
            failure_sub_workflow: vec![],
        },
    ]
}

struct SeededDb {
    _dir: tempfile::TempDir,
    conn: Connection,
    target_project_id: i64,
    log_task_id: i64,
}

fn seed_bench_db() -> SeededDb {
    let dir = tempfile::tempdir().expect("create tempdir");
    let db_path = dir.path().join("db_bench.sqlite");
    let mut conn = Connection::open(&db_path).expect("open bench sqlite");
    db::init_schema(&conn).expect("init_schema");

    let mut project_ids = Vec::with_capacity(10);
    for i in 0..10 {
        let proj_dir = dir.path().join(format!("project-{i}"));
        std::fs::create_dir_all(&proj_dir).expect("create project dir");
        let project = insert_or_update_project(&conn, proj_dir.to_str().expect("utf8 path"))
            .expect("insert project");
        project_ids.push(project.id);
    }

    let steps = build_workflow_steps();
    for (idx, &project_id) in project_ids.iter().enumerate() {
        for wf_idx in 0..2 {
            let name = format!("Workflow {idx}-{wf_idx}");
            create_workflow(
                &conn,
                project_id,
                &name,
                wf_idx == 0,
                "feat/{key}-{title}",
                Some("main"),
                &steps,
            )
            .expect("create workflow");
        }
    }

    let mut log_task_id = 0_i64;
    {
        let tx = conn.transaction().expect("begin seed tx");
        let mut insert_step = tx
            .prepare_cached(
                "INSERT INTO task_steps (
                    task_id, step_key, step_type, title, status, subtitle, logs
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            )
            .expect("prepare step insert");

        for i in 0..2_000_usize {
            let project_id = project_ids[i % project_ids.len()];
            let key = format!("SF-{}", i + 1);
            let summary = format!("Benchmark task #{i} for performance regression checks");
            let wt_name = format!("wt-sf-{}", i + 1);
            let wt_path = format!("/tmp/sf-bench-wt/{wt_name}");
            let task = create_task(
                &tx,
                &NewTask {
                    project_id,
                    issue_provider: if i % 2 == 0 { "github" } else { "jira" },
                    issue_repo: Some("acme/klingkrunk"),
                    issue_key: &key,
                    issue_summary: &summary,
                    issue_status: Some("In Progress"),
                    issue_priority: Some("Medium"),
                    issue_type: Some("Task"),
                    issue_assignee: Some("bench-bot"),
                    issue_description: "Seeded task description for Criterion benchmarks.",
                    issue_url: Some("https://github.com/acme/klingkrunk/issues/1"),
                    worktree_name: &wt_name,
                    worktree_path: &wt_path,
                    additional_context: None,
                },
            )
            .expect("create task");

            if i == 0 {
                log_task_id = task.id;
            }

            if i < 400 {
                let pr_url = format!("https://github.com/acme/klingkrunk/pull/{}", i + 1);
                update_task_pr_url(&tx, task.id, &pr_url).expect("set pr_url");
                if i < 150 {
                    upsert_pr_status_cache(
                        &tx,
                        &PrStatusRecord {
                            task_id: task.id,
                            pr_url,
                            pr_state: "open".to_string(),
                            merged: false,
                            draft: i % 5 == 0,
                            mergeable: Some(true),
                            head_sha: Some(format!("sha-{i:08x}")),
                            review_status: Some("review_required".to_string()),
                            ci_status: Some("success".to_string()),
                            requested_reviewers: vec!["alice".to_string()],
                            pr_etag: Some(format!("\"etag-{i}\"")),
                            pr_last_modified: None,
                            checks_etag: None,
                            github_updated_at: Some("2026-11-28T10:00:00Z".to_string()),
                            last_checked_at: None,
                            last_error: None,
                            updated_at: String::new(),
                        },
                    )
                    .expect("upsert open pr cache");
                } else if i < 250 {
                    // Open uncached PRs
                } else if i < 350 {
                    upsert_pr_status_cache(
                        &tx,
                        &PrStatusRecord {
                            task_id: task.id,
                            pr_url,
                            pr_state: if i % 2 == 0 { "merged" } else { "closed" }.to_string(),
                            merged: i % 2 == 0,
                            draft: false,
                            mergeable: None,
                            head_sha: Some(format!("sha-{i:08x}")),
                            review_status: Some("approved".to_string()),
                            ci_status: Some("success".to_string()),
                            requested_reviewers: Vec::new(),
                            pr_etag: None,
                            pr_last_modified: None,
                            checks_etag: None,
                            github_updated_at: Some("2026-11-28T09:00:00Z".to_string()),
                            last_checked_at: None,
                            last_error: None,
                            updated_at: String::new(),
                        },
                    )
                    .expect("upsert closed pr cache");
                } else {
                    tx.execute(
                        "UPDATE tasks SET archived_at = '2026-11-28T08:00:00Z' WHERE id = ?1",
                        params![task.id],
                    )
                    .expect("archive task");
                }
            }

            for step_idx in 0..10_usize {
                let step_key = if step_idx == 0 {
                    "project_setup".to_string()
                } else {
                    format!("workflow_step_{step_idx}")
                };
                let status = match (i + step_idx) % 4 {
                    0 => "completed",
                    1 => "in_progress",
                    2 => "failed",
                    _ => "pending",
                };
                let title = format!("Step {step_idx}");
                insert_step
                    .execute(params![
                        task.id,
                        step_key,
                        "script",
                        title,
                        status,
                        "bench subtitle",
                        "initial step log line\n"
                    ])
                    .expect("insert step");
            }
        }
        drop(insert_step);
        tx.commit().expect("commit seed tx");
    }

    upsert_task_step(
        &conn,
        log_task_id,
        "bench_log_step",
        "Benchmark 10MB log step",
        "in_progress",
        None,
        "",
        true,
        false,
    )
    .expect("create bench_log_step");

    SeededDb {
        _dir: dir,
        conn,
        target_project_id: project_ids[0],
        log_task_id,
    }
}

fn bench_db_queries(c: &mut Criterion) {
    let seeded = seed_bench_db();
    assert_eq!(list_tasks(&seeded.conn).expect("list_tasks").len(), 2000);
    assert_eq!(
        list_tracked_open_prs(&seeded.conn)
            .expect("list_tracked_open_prs")
            .len(),
        250
    );
    assert_eq!(
        list_workflows_for_project(&seeded.conn, seeded.target_project_id)
            .expect("list_workflows_for_project")
            .len(),
        2
    );

    let mut group = c.benchmark_group("db_queries");
    group
        .warm_up_time(Duration::from_millis(500))
        .measurement_time(Duration::from_secs(2))
        .sample_size(30);

    group.bench_function("list_tasks_2k_tasks_20k_steps", |b| {
        b.iter(|| {
            let tasks = list_tasks(black_box(&seeded.conn)).expect("list_tasks");
            black_box(tasks.len())
        });
    });

    group.sample_size(50);
    group.bench_function("list_tracked_open_prs_2k_tasks", |b| {
        b.iter(|| {
            let prs =
                list_tracked_open_prs(black_box(&seeded.conn)).expect("list_tracked_open_prs");
            black_box(prs.len())
        });
    });

    group.bench_function("list_workflows_for_project", |b| {
        b.iter(|| {
            let workflows = list_workflows_for_project(
                black_box(&seeded.conn),
                black_box(seeded.target_project_id),
            )
            .expect("list_workflows_for_project");
            black_box(workflows.len())
        });
    });

    group.finish();

    // 10 MB batched log append via StepLogBuffer + append_task_step_logs_batch
    let chunk_4kb = format!("{}\n", "x".repeat(4095));
    let total_chunks = 2560_usize; // 2560 * 4096 = 10 MiB

    let mut log_group = c.benchmark_group("db_log_batch");
    log_group
        .warm_up_time(Duration::from_millis(500))
        .measurement_time(Duration::from_secs(2))
        .sample_size(10);

    log_group.bench_function("append_10mb_batched_logs", |b| {
        b.iter_batched(
            || {
                seeded
                    .conn
                    .execute(
                        "UPDATE task_steps SET logs = '' WHERE task_id = ?1 AND step_key = ?2",
                        params![seeded.log_task_id, "bench_log_step"],
                    )
                    .expect("reset step logs");
            },
            |()| {
                let buf = StepLogBuffer::new(LOG_BATCH_MAX_BYTES, LOG_BATCH_MAX_AGE);
                let mut flushed = 0usize;
                for _ in 0..total_chunks {
                    if buf.push(seeded.log_task_id, "bench_log_step", black_box(&chunk_4kb))
                        == PushOutcome::FlushNeeded
                    {
                        flushed += buf
                            .flush_step_with(seeded.log_task_id, "bench_log_step", |batch| {
                                append_task_step_logs_batch(&seeded.conn, batch)
                            })
                            .expect("flush step batch");
                    }
                }
                flushed += buf
                    .flush_all_with(|batch| append_task_step_logs_batch(&seeded.conn, batch))
                    .expect("flush remaining");
                black_box(flushed)
            },
            BatchSize::PerIteration,
        );
    });

    log_group.finish();
}

criterion_group!(benches, bench_db_queries);
criterion_main!(benches);
