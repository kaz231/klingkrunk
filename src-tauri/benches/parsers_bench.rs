use criterion::{BatchSize, Criterion, criterion_group, criterion_main};
use klingkrunk_app_lib::db;
use klingkrunk_app_lib::domains::connectors::atlassian as atlassian_mcp;
use klingkrunk_app_lib::domains::git;
use klingkrunk_app_lib::domains::projects;
use klingkrunk_app_lib::domains::tasks::{self, NewTask};
use klingkrunk_app_lib::domains::telemetry::{self, TranscriptTailer};
use rusqlite::{Connection, params};
use serde_json::{Value, json};
use std::fs::{self, OpenOptions};
use std::hint::black_box;
use std::io::Write;
use std::time::Duration;

fn run_git_checked(dir: &std::path::Path, args: &[&str]) {
    let output = git::git_command_hermetic(Some(dir))
        .args(args)
        .output()
        .expect("spawn hermetic git");
    assert!(
        output.status.success(),
        "git {:?} failed: {}",
        args,
        String::from_utf8_lossy(&output.stderr)
    );
}

struct WorktreeDiffFixture {
    _dir: tempfile::TempDir,
    worktree_path: String,
    base_commit: Option<String>,
}

fn setup_worktree_diff_fixture() -> WorktreeDiffFixture {
    git::enable_hermetic_git_for_process();
    let dir = tempfile::tempdir().expect("create tempdir");
    let repo_dir = dir.path().join("repo");
    let worktrees_root = dir.path().join("worktrees");
    fs::create_dir_all(&repo_dir).expect("create repo dir");

    run_git_checked(&repo_dir, &["init"]);
    run_git_checked(&repo_dir, &["config", "user.name", "Bench Bot"]);
    run_git_checked(&repo_dir, &["config", "user.email", "bench@example.com"]);

    let src_dir = repo_dir.join("src");
    fs::create_dir_all(&src_dir).expect("create src dir");
    for idx in 0..20_usize {
        let mut content = String::new();
        for line in 0..60 {
            content.push_str(&format!(
                "pub fn tracked_{idx}_{line}() -> usize {{ {line} }}\n"
            ));
        }
        fs::write(src_dir.join(format!("mod_{idx:02}.rs")), content).expect("write tracked file");
    }

    run_git_checked(&repo_dir, &["add", "."]);
    run_git_checked(&repo_dir, &["commit", "-m", "initial commit"]);

    let wt = git::create_worktree_with_branch(
        &worktrees_root,
        repo_dir.to_str().expect("repo utf8"),
        "bench-diff-branch",
        None,
        false,
    )
    .expect("create worktree");
    let base_commit = git::get_head_commit(&wt.path);

    let wt_src = std::path::Path::new(&wt.path).join("src");
    for idx in 0..20_usize {
        let file_path = wt_src.join(format!("mod_{idx:02}.rs"));
        let mut modified = String::new();
        for line in 0..60 {
            if line % 2 == 0 {
                modified.push_str(&format!(
                    "pub fn tracked_{idx}_{line}() -> usize {{ {} }}\n",
                    line + 100
                ));
            } else {
                modified.push_str(&format!(
                    "pub fn tracked_{idx}_{line}() -> usize {{ {line} }}\n"
                ));
            }
        }
        fs::write(file_path, modified).expect("modify tracked file");
    }

    for idx in 0..5_usize {
        let mut untracked = String::new();
        for line in 0..100 {
            untracked.push_str(&format!("// untracked file {idx} line {line}\n"));
        }
        fs::write(wt_src.join(format!("new_file_{idx}.rs")), untracked)
            .expect("write untracked text");
    }

    fs::write(wt_src.join("artifact.bin"), b"\x00\x01\x02\x03\xff\xfe")
        .expect("write untracked binary");

    let diff_preview = git::capture_worktree_diff(&wt.path, base_commit.as_deref());
    assert!(
        !diff_preview.is_empty(),
        "capture_worktree_diff fixture must produce non-empty diff"
    );

    WorktreeDiffFixture {
        _dir: dir,
        worktree_path: wt.path,
        base_commit,
    }
}

fn generate_transcript_jsonl(lines: usize, offset: usize) -> String {
    let mut out = String::with_capacity(lines * 220);
    for idx in offset..(offset + lines) {
        let line = match idx % 5 {
            0 => json!({
                "type": "user",
                "message": {
                    "role": "user",
                    "content": format!("<command-name>/bench-skill-{}</command-name>", idx % 10)
                }
            }),
            1 => json!({
                "type": "assistant",
                "message": {
                    "role": "assistant",
                    "content": [
                        {
                            "type": "tool_use",
                            "id": format!("toolu_skill_{idx}"),
                            "name": "Skill",
                            "input": { "skill": format!("domain-skill-{}", idx % 8) }
                        }
                    ]
                }
            }),
            2 => json!({
                "type": "assistant",
                "message": {
                    "role": "assistant",
                    "content": [
                        {
                            "type": "tool_use",
                            "id": format!("toolu_read_{idx}"),
                            "name": "Read",
                            "input": { "file_path": format!("/repo/.claude/skills/perf-guide-{}/SKILL.md", idx % 6) }
                        }
                    ]
                }
            }),
            3 => json!({
                "type": "assistant",
                "message": {
                    "role": "assistant",
                    "content": [
                        {
                            "type": "tool_use",
                            "id": format!("toolu_mcp_{idx}"),
                            "name": "mcp__github__pull_request_read",
                            "input": { "pullNumber": idx }
                        }
                    ]
                }
            }),
            _ => json!({
                "type": "user",
                "message": {
                    "role": "user",
                    "content": [
                        {
                            "type": "tool_result",
                            "tool_use_id": format!("toolu_skill_{}", idx.saturating_sub(3)),
                            "is_error": idx % 20 == 4,
                            "content": "ok"
                        }
                    ]
                }
            }),
        };
        out.push_str(&line.to_string());
        out.push('\n');
    }
    out
}

fn build_rich_adf_document() -> Value {
    let mut content: Vec<Value> = Vec::new();
    for section in 0..18_usize {
        content.push(json!({
            "type": "heading",
            "attrs": { "level": (section % 3) + 1 },
            "content": [{ "type": "text", "text": format!("Section {section}: Performance Guardrails") }]
        }));
        content.push(json!({
            "type": "paragraph",
            "content": [
                { "type": "text", "text": "Verify " },
                { "type": "text", "text": "SQLite WAL", "marks": [{ "type": "strong" }] },
                { "type": "text", "text": " and " },
                { "type": "text", "text": "capture_worktree_diff", "marks": [{ "type": "code" }] },
                { "type": "text", "text": " with " },
                { "type": "text", "text": "docs", "marks": [{ "type": "link", "attrs": { "href": "https://example.com/perf" } }] },
                { "type": "hardBreak" },
                { "type": "mention", "attrs": { "text": "@perf-team" } },
                { "type": "text", "text": " " },
                { "type": "inlineCard", "attrs": { "url": "https://github.com/acme/klingkrunk/pull/42" } }
            ]
        }));
        content.push(json!({
            "type": "bulletList",
            "content": [
                {
                    "type": "listItem",
                    "content": [{
                        "type": "paragraph",
                        "content": [{ "type": "text", "text": "Bounded DOM nodes", "marks": [{ "type": "em" }] }]
                    }]
                },
                {
                    "type": "listItem",
                    "content": [{
                        "type": "paragraph",
                        "content": [{ "type": "text", "text": "Legacy storm", "marks": [{ "type": "strike" }] }]
                    }]
                }
            ]
        }));
        content.push(json!({
            "type": "orderedList",
            "content": [
                {
                    "type": "listItem",
                    "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Measure baseline" }] }]
                },
                {
                    "type": "listItem",
                    "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Verify threshold" }] }]
                }
            ]
        }));
        content.push(json!({
            "type": "blockquote",
            "content": [{
                "type": "paragraph",
                "content": [{ "type": "text", "text": "Zero long tasks >= 50ms in Chromium." }]
            }]
        }));
        content.push(json!({
            "type": "codeBlock",
            "attrs": { "language": "rust" },
            "content": [{ "type": "text", "text": "let guard = diagnostics::ipc_guard(\"list_tasks\");" }]
        }));
        content.push(json!({ "type": "rule" }));
    }
    json!({
        "version": 1,
        "type": "doc",
        "content": content
    })
}

fn bench_parsers(c: &mut Criterion) {
    // 1. capture_worktree_diff
    let wt_fixture = setup_worktree_diff_fixture();
    let mut git_group = c.benchmark_group("worktree_diff");
    git_group
        .warm_up_time(Duration::from_millis(500))
        .measurement_time(Duration::from_secs(2))
        .sample_size(20);
    git_group.bench_function("capture_worktree_diff", |b| {
        b.iter(|| {
            let diff = git::capture_worktree_diff(
                black_box(&wt_fixture.worktree_path),
                black_box(wt_fixture.base_commit.as_deref()),
            );
            black_box(diff.len())
        });
    });
    git_group.finish();

    // 2. ingest_transcript_file (cold 2,000-line JSONL + incremental tailing)
    let transcript_dir = tempfile::tempdir().expect("create transcript tempdir");
    let db_path = transcript_dir.path().join("transcript_bench.sqlite");
    let conn = Connection::open(&db_path).expect("open sqlite");
    db::init_schema(&conn).expect("init_schema");
    let proj_dir = transcript_dir.path().join("proj");
    fs::create_dir_all(&proj_dir).expect("create proj dir");
    let project = projects::insert_or_update_project(&conn, proj_dir.to_str().expect("utf8"))
        .expect("project");
    let task = tasks::create_task(
        &conn,
        &NewTask {
            project_id: project.id,
            issue_provider: "github",
            issue_repo: Some("acme/sf"),
            issue_key: "SF-900",
            issue_summary: "Transcript benchmark",
            issue_status: None,
            issue_priority: None,
            issue_type: None,
            issue_assignee: None,
            issue_description: "",
            issue_url: None,
            worktree_name: "wt-sf-900",
            worktree_path: proj_dir.to_str().expect("utf8"),
            additional_context: None,
        },
    )
    .expect("create task");

    let cold_path = transcript_dir.path().join("cold_transcript.jsonl");
    let cold_payload = generate_transcript_jsonl(2000, 0);
    fs::write(&cold_path, &cold_payload).expect("write cold transcript");

    let inc_path = transcript_dir.path().join("inc_transcript.jsonl");
    fs::write(&inc_path, &cold_payload).expect("write inc transcript");
    assert!(
        telemetry::ingest_transcript_file(&conn, task.id, "inc_step", &inc_path),
        "prime incremental transcript offset"
    );
    let append_5_lines = generate_transcript_jsonl(5, 2000);

    let mut transcript_cold_group = c.benchmark_group("transcript_cold");
    transcript_cold_group
        .warm_up_time(Duration::from_millis(500))
        .measurement_time(Duration::from_secs(2))
        .sample_size(15);
    transcript_cold_group.bench_function("ingest_transcript_large_cold_2k_lines", |b| {
        b.iter_batched(
            || {
                conn.execute(
                    "DELETE FROM step_telemetry WHERE task_id = ?1 AND step_key = ?2",
                    params![task.id, "cold_step"],
                )
                .expect("reset cold telemetry");
                TranscriptTailer::new(8)
            },
            |mut tailer| {
                let events = tailer.read_delta(task.id, "cold_step", black_box(&cold_path));
                let changed = telemetry::apply_transcript_events(
                    black_box(&conn),
                    task.id,
                    "cold_step",
                    black_box(&events),
                );
                black_box((events.len(), changed))
            },
            BatchSize::PerIteration,
        );
    });
    transcript_cold_group.finish();

    let mut transcript_inc_group = c.benchmark_group("transcript_incremental");
    transcript_inc_group
        .warm_up_time(Duration::from_millis(500))
        .measurement_time(Duration::from_secs(2))
        .sample_size(50);
    transcript_inc_group.bench_function("ingest_transcript_incremental_5_lines", |b| {
        b.iter_batched(
            || {
                let mut f = OpenOptions::new()
                    .append(true)
                    .open(&inc_path)
                    .expect("open inc transcript for append");
                f.write_all(append_5_lines.as_bytes())
                    .expect("append 5 lines");
                f.flush().expect("flush");
            },
            |()| {
                let changed = telemetry::ingest_transcript_file(
                    black_box(&conn),
                    task.id,
                    "inc_step",
                    black_box(&inc_path),
                );
                black_box(changed)
            },
            BatchSize::PerIteration,
        );
    });
    transcript_inc_group.finish();

    // 3. extract_adf_text
    let adf_doc = build_rich_adf_document();
    let adf_preview = atlassian_mcp::extract_adf_text(&adf_doc);
    assert!(!adf_preview.is_empty(), "ADF document must render text");

    let mut adf_group = c.benchmark_group("adf_parser");
    adf_group
        .warm_up_time(Duration::from_millis(500))
        .measurement_time(Duration::from_secs(2))
        .sample_size(50);
    adf_group.bench_function("extract_adf_text_rich_300_nodes", |b| {
        b.iter(|| {
            let rendered = atlassian_mcp::extract_adf_text(black_box(&adf_doc));
            black_box(rendered.len())
        });
    });
    adf_group.finish();
}

criterion_group!(benches, bench_parsers);
criterion_main!(benches);
