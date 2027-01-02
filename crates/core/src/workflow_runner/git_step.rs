use super::antigravity::run_antigravity_oneshot_prompt;
use super::claude::{STEP_STATUS_COMPLETED, STEP_STATUS_FAILED, run_claude_oneshot_prompt};
use super::codex::{run_codex_oneshot_prompt, run_codex_oneshot_prompt_with_binary};
use super::engine::{WorkflowExecutionStep, WorkflowRunner};
use super::prompts::{
    MAX_COMMIT_DIFF_CHARS, build_commit_summary_user_prompt, render_commit_message,
};
use crate::domains::agents::{
    AGENT_ID_ANTIGRAVITY, AGENT_ID_CLAUDE, AGENT_ID_CODEX, AGENT_ID_LOCAL,
};
use crate::domains::git;
use crate::domains::workflows as workflow_spec;
use std::path::Path;

fn sanitize_cli_commit_summary(cli_label: &str, stdout: &str) -> Result<String, String> {
    let summary = crate::domains::llm::sanitize_commit_summary(stdout);
    if summary.is_empty() {
        return Err(format!("{cli_label} returned an empty commit summary"));
    }
    Ok(summary)
}

pub(crate) fn sanitize_antigravity_commit_summary(stdout: &str) -> Result<String, String> {
    sanitize_cli_commit_summary("Antigravity CLI", stdout)
}

pub(crate) fn generate_commit_summary_with_claude(
    runner: &WorkflowRunner,
    task_id: i64,
    step_key: &str,
    worktree_path: &str,
    cfg: &workflow_spec::CommitPushStepConfig,
    prompt: &str,
) -> Result<String, String> {
    let stdout = run_claude_oneshot_prompt(
        runner,
        task_id,
        step_key,
        worktree_path,
        cfg.model.as_deref(),
        cfg.effort.as_deref(),
        prompt,
    )?;
    sanitize_cli_commit_summary("Claude Code CLI", &stdout)
}

pub(crate) fn generate_commit_summary_with_codex(
    runner: &WorkflowRunner,
    task_id: i64,
    step_key: &str,
    worktree_path: &str,
    cfg: &workflow_spec::CommitPushStepConfig,
    prompt: &str,
    codex_binary: Option<&Path>,
) -> Result<String, String> {
    let stdout = match codex_binary {
        Some(binary) => run_codex_oneshot_prompt_with_binary(
            runner,
            task_id,
            step_key,
            worktree_path,
            cfg.model.as_deref(),
            cfg.effort.as_deref(),
            prompt,
            binary,
        )?,
        None => run_codex_oneshot_prompt(
            runner,
            task_id,
            step_key,
            worktree_path,
            cfg.model.as_deref(),
            cfg.effort.as_deref(),
            prompt,
        )?,
    };
    sanitize_cli_commit_summary("Codex CLI", &stdout)
}

pub(crate) fn run_commit_push_step(
    runner: &WorkflowRunner,
    task_id: i64,
    item: &WorkflowExecutionStep,
    worktree_path: &str,
    workflow_base_commit: Option<&str>,
    cfg: &workflow_spec::CommitPushStepConfig,
) -> bool {
    run_commit_push_step_inner(
        runner,
        task_id,
        item,
        worktree_path,
        workflow_base_commit,
        cfg,
        None,
    )
}

fn fail_commit_push_step(
    runner: &WorkflowRunner,
    task_id: i64,
    item: &WorkflowExecutionStep,
    message: &str,
) -> bool {
    runner.emit_and_append_log(task_id, &item.step_key, message);
    runner.finish_step(
        task_id,
        &item.step_key,
        STEP_STATUS_FAILED,
        Some(&item.command),
    );
    false
}

fn commit_staged_changes(
    runner: &WorkflowRunner,
    task_id: i64,
    item: &WorkflowExecutionStep,
    worktree_path: &str,
    cfg: &workflow_spec::CommitPushStepConfig,
    codex_binary: Option<&Path>,
) -> bool {
    if let Some(husky_msg) = git::ensure_husky_worktree_support(worktree_path) {
        runner.emit_and_append_log(task_id, &item.step_key, &husky_msg);
    }

    let task = match runner.repo.get_task(task_id) {
        Ok(Some(t)) => t,
        Ok(None) => {
            return fail_commit_push_step(
                runner,
                task_id,
                item,
                &format!("Task {task_id} not found.\n"),
            );
        }
        Err(err) => {
            return fail_commit_push_step(
                runner,
                task_id,
                item,
                &format!("Failed to load task {task_id}: {err}\n"),
            );
        }
    };

    let (blackboard, scope) =
        runner.load_blackboard_and_scope(task_id, worktree_path, &item.step_key);

    let ai_summary = if cfg.message_template.contains("{ai_summary}") {
        let (git_status, git_diff) =
            match git::get_staged_status_and_diff(worktree_path, MAX_COMMIT_DIFF_CHARS) {
                Ok(pair) => pair,
                Err(err) => {
                    return fail_commit_push_step(runner, task_id, item, &format!("{err}\n"));
                }
            };

        let user_prompt = build_commit_summary_user_prompt(
            cfg.summary_prompt.as_deref(),
            &task,
            &blackboard,
            &scope,
            &git_status,
            &git_diff,
        );

        runner.emit_and_append_log(
            task_id,
            &item.step_key,
            &format!("Generating commit summary using {}...\n", cfg.agent),
        );

        let summary_result = match cfg.agent.as_str() {
            AGENT_ID_LOCAL => runner.llm.generate_commit_summary(
                cfg.model.as_deref(),
                "You generate concise single-line git commit summaries from git diffs and issue context. Output ONLY the commit summary line without quotes, markdown, or explanations.",
                &user_prompt,
            ),
            AGENT_ID_CLAUDE => generate_commit_summary_with_claude(
                runner,
                task_id,
                &item.step_key,
                worktree_path,
                cfg,
                &user_prompt,
            ),
            AGENT_ID_ANTIGRAVITY => {
                run_antigravity_oneshot_prompt(
                    runner,
                    task_id,
                    &item.step_key,
                    worktree_path,
                    cfg.model.as_deref(),
                    &user_prompt,
                )
                .and_then(|stdout| sanitize_antigravity_commit_summary(&stdout))
            }
            AGENT_ID_CODEX => generate_commit_summary_with_codex(
                runner,
                task_id,
                &item.step_key,
                worktree_path,
                cfg,
                &user_prompt,
                codex_binary,
            ),
            other => Err(format!("Unsupported AI agent for Commit & Push: {other}")),
        };

        match summary_result {
            Ok(summary) => {
                runner.emit_and_append_log(
                    task_id,
                    &item.step_key,
                    &format!("Generated summary: {summary}\n"),
                );
                summary
            }
            Err(err) => {
                return fail_commit_push_step(
                    runner,
                    task_id,
                    item,
                    &format!("Failed to generate commit summary: {err}\n"),
                );
            }
        }
    } else {
        String::new()
    };

    let commit_message =
        render_commit_message(&cfg.message_template, &blackboard, &scope, &ai_summary)
            .trim()
            .to_string();
    if commit_message.is_empty() {
        return fail_commit_push_step(runner, task_id, item, "Rendered commit message is empty.\n");
    }

    runner.emit_and_append_log(
        task_id,
        &item.step_key,
        &format!("Committing with message: {commit_message}\n"),
    );
    match git::commit_with_message(worktree_path, &commit_message) {
        Ok(out) => {
            if !out.is_empty() {
                runner.emit_and_append_log(task_id, &item.step_key, &format!("{out}\n"));
            }
            true
        }
        Err(err) => fail_commit_push_step(runner, task_id, item, &format!("{err}\n")),
    }
}

fn run_commit_push_step_inner(
    runner: &WorkflowRunner,
    task_id: i64,
    item: &WorkflowExecutionStep,
    worktree_path: &str,
    workflow_base_commit: Option<&str>,
    cfg: &workflow_spec::CommitPushStepConfig,
    codex_binary: Option<&Path>,
) -> bool {
    runner.emit_and_append_log(
        task_id,
        &item.step_key,
        "Staging all changes (git add -A)...\n",
    );
    if let Err(err) = git::stage_all(worktree_path) {
        return fail_commit_push_step(runner, task_id, item, &format!("{err}\n"));
    }

    let has_changes = match git::has_staged_changes(worktree_path) {
        Ok(changed) => changed,
        Err(err) => {
            return fail_commit_push_step(runner, task_id, item, &format!("{err}\n"));
        }
    };

    if has_changes {
        if !commit_staged_changes(runner, task_id, item, worktree_path, cfg, codex_binary) {
            return false;
        }
    } else {
        match git::has_unpushed_commits(worktree_path, workflow_base_commit) {
            Ok(true) => {
                runner.emit_and_append_log(
                    task_id,
                    &item.step_key,
                    "No staged changes found in worktree, but found unpushed local commit(s) on current branch. Pushing existing commits...\n",
                );
            }
            Ok(false) => {
                return fail_commit_push_step(
                    runner,
                    task_id,
                    item,
                    "No file changes found in worktree and no unpushed local commits exist. Stopping workflow without pushing.\n",
                );
            }
            Err(err) => {
                return fail_commit_push_step(
                    runner,
                    task_id,
                    item,
                    &format!("Failed to check for unpushed local commits: {err}\n"),
                );
            }
        }
    }

    runner.emit_and_append_log(
        task_id,
        &item.step_key,
        "Pushing to origin (git push -u origin HEAD)...\n",
    );
    match git::push_head_with_upstream(worktree_path) {
        Ok(out) => {
            if !out.is_empty() {
                runner.emit_and_append_log(task_id, &item.step_key, &format!("{out}\n"));
            }
            runner.finish_step(
                task_id,
                &item.step_key,
                STEP_STATUS_COMPLETED,
                Some(&item.command),
            );
            true
        }
        Err(err) => fail_commit_push_step(runner, task_id, item, &format!("{err}\n")),
    }
}

#[cfg(test)]
mod tests {
    use super::super::claude::{STEP_STATUS_COMPLETED, STEP_STATUS_FAILED};
    use super::super::engine::WorkflowExecutionStep;
    use super::super::test_fixtures::{
        TestRunnerHarness, build_test_runner_harness, seed_setup_test_task_with_path,
    };
    use super::run_commit_push_step;
    use crate::domains::agents::AGENT_ID_LOCAL;
    use crate::domains::git;
    use crate::domains::tasks as db;
    use crate::domains::workflows as workflow_spec;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::Ordering;

    fn run_git(dir: &Path, args: &[&str]) {
        let out = git::git_command(Some(dir)).args(args).output().unwrap();
        assert!(
            out.status.success(),
            "git {:?} failed: {}",
            args,
            String::from_utf8_lossy(&out.stderr)
        );
    }

    struct CommitPushTestFixture {
        _tmp: crate::test_support::TempDir,
        work: PathBuf,
        harness: TestRunnerHarness,
        task_id: i64,
        cfg: workflow_spec::CommitPushStepConfig,
        item: WorkflowExecutionStep,
    }

    fn setup_commit_push_fixture(push_init: bool) -> CommitPushTestFixture {
        let tmp = crate::test_support::tempdir().unwrap();
        let bare = tmp.path().join("origin.git");
        let work = tmp.path().join("work");
        std::fs::create_dir_all(&bare).unwrap();
        std::fs::create_dir_all(&work).unwrap();

        run_git(&bare, &["init", "--bare"]);
        run_git(&work, &["init", "-b", "main"]);
        run_git(&work, &["config", "user.email", "test@example.com"]);
        run_git(&work, &["config", "user.name", "Test User"]);
        let bare_url = format!("file://{}", bare.display());
        run_git(&work, &["remote", "add", "origin", &bare_url]);

        std::fs::write(work.join("README.md"), "# Init\n").unwrap();
        run_git(&work, &["add", "README.md"]);
        run_git(&work, &["commit", "-m", "init"]);
        if push_init {
            run_git(&work, &["push", "-u", "origin", "main"]);
        }

        let harness = build_test_runner_harness();
        let task_id = {
            let conn = harness.conn.lock().unwrap();
            let task = seed_setup_test_task_with_path(&conn, work.to_str().unwrap());
            db::upsert_task_step(
                &conn,
                task.id,
                "workflow_step_1",
                "Commit & Push",
                "in_progress",
                Some("commit_push"),
                "",
                true,
                false,
            )
            .unwrap();
            task.id
        };

        let cfg = workflow_spec::CommitPushStepConfig {
            message_template: "{task.key}: {ai_summary}".to_string(),
            summary_prompt: None,
            agent: AGENT_ID_LOCAL.to_string(),
            model: Some("qwen".to_string()),
            effort: None,
        };
        let item = WorkflowExecutionStep {
            step_key: "workflow_step_1".to_string(),
            step_type: "commit_push".to_string(),
            title: "Commit & Push".to_string(),
            command: "commit_push".to_string(),
            agent_config: None,
            github_config: None,
            commit_push_config: Some(cfg.clone()),
            create_pr_config: None,
            update_pr_description_config: None,
            js_script_config: None,
            js_install_config: None,
            makefile_config: None,
            mergeability_check_config: None,
            slack_notification: None,
            issue_update: None,
            retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
            failure_sub_workflow: Vec::new(),
        };

        CommitPushTestFixture {
            _tmp: tmp,
            work,
            harness,
            task_id,
            cfg,
            item,
        }
    }

    #[test]
    fn commit_push_step_uses_llm_completer_commits_and_pushes_to_bare_remote() {
        let fx = setup_commit_push_fixture(true);
        // Create uncommitted change to trigger LLM summary + commit + push.
        std::fs::write(fx.work.join("change.txt"), "hello\n").unwrap();
        *fx.harness.llm.commit_result.lock().unwrap() = Ok("add change file".to_string());

        assert!(run_commit_push_step(
            &fx.harness.runner,
            fx.task_id,
            &fx.item,
            fx.work.to_str().unwrap(),
            None,
            &fx.cfg
        ));
        assert_eq!(fx.harness.llm.commit_calls.load(Ordering::SeqCst), 1);

        let conn = fx.harness.conn.lock().unwrap();
        let step = db::get_task_step(&conn, fx.task_id, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(step.status, STEP_STATUS_COMPLETED);
        drop(conn);

        let log_out = git::git_command(Some(&fx.work))
            .args(["log", "-1", "--pretty=%s"])
            .output()
            .unwrap();
        assert_eq!(
            String::from_utf8_lossy(&log_out.stdout).trim(),
            "#101: add change file"
        );
        assert!(
            git::is_branch_pushed_to_origin(fx.work.to_str().unwrap(), "main").unwrap(),
            "branch should be pushed to bare file:// remote"
        );
    }

    #[test]
    fn commit_push_step_fails_without_pushing_when_worktree_has_no_changes() {
        let fx = setup_commit_push_fixture(false);
        let base_commit = git::get_head_commit(fx.work.to_str().unwrap());

        assert!(!run_commit_push_step(
            &fx.harness.runner,
            fx.task_id,
            &fx.item,
            fx.work.to_str().unwrap(),
            base_commit.as_deref(),
            &fx.cfg
        ));
        assert_eq!(fx.harness.llm.commit_calls.load(Ordering::SeqCst), 0);

        let conn = fx.harness.conn.lock().unwrap();
        let step = db::get_task_step(&conn, fx.task_id, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(step.status, STEP_STATUS_FAILED);
        assert!(step.completed_at.is_some());
        assert!(step.logs.contains("No file changes found in worktree"));
        assert!(!step.logs.contains("Pushing"));
        assert!(!step.logs.contains("SSH agent"));
        drop(conn);

        assert!(
            !git::is_branch_pushed_to_origin(fx.work.to_str().unwrap(), "main").unwrap(),
            "push_head_with_upstream must be skipped when no file changes exist"
        );

        // Even when origin/main is already pushed and workflow_base_commit is None,
        // an unchanged worktree still fails without pushing.
        let fx_pushed = setup_commit_push_fixture(true);
        let head_before = git::get_head_commit(fx_pushed.work.to_str().unwrap()).unwrap();
        assert!(!run_commit_push_step(
            &fx_pushed.harness.runner,
            fx_pushed.task_id,
            &fx_pushed.item,
            fx_pushed.work.to_str().unwrap(),
            None,
            &fx_pushed.cfg
        ));
        assert_eq!(fx_pushed.harness.llm.commit_calls.load(Ordering::SeqCst), 0);
        let conn = fx_pushed.harness.conn.lock().unwrap();
        let step = db::get_task_step(&conn, fx_pushed.task_id, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(step.status, STEP_STATUS_FAILED);
        assert!(step.logs.contains("No file changes found in worktree"));
        assert!(!step.logs.contains("Pushing"));
        drop(conn);
        assert_eq!(
            git::get_head_commit(fx_pushed.work.to_str().unwrap()).unwrap(),
            head_before
        );
    }

    #[test]
    fn commit_push_step_retries_failed_push_with_existing_unpushed_commit() {
        let fx = setup_commit_push_fixture(true);
        let bare_url = format!("file://{}", fx._tmp.path().join("origin.git").display());
        let broken_url = format!("file://{}", fx._tmp.path().join("missing.git").display());

        // Break origin so the initial commit succeeds locally but the push fails.
        run_git(&fx.work, &["remote", "set-url", "origin", &broken_url]);
        std::fs::write(fx.work.join("retry.txt"), "retry payload\n").unwrap();
        *fx.harness.llm.commit_result.lock().unwrap() = Ok("add retry file".to_string());

        assert!(!run_commit_push_step(
            &fx.harness.runner,
            fx.task_id,
            &fx.item,
            fx.work.to_str().unwrap(),
            None,
            &fx.cfg
        ));
        assert_eq!(fx.harness.llm.commit_calls.load(Ordering::SeqCst), 1);

        let committed_sha = git::get_head_commit(fx.work.to_str().unwrap()).unwrap();
        {
            let conn = fx.harness.conn.lock().unwrap();
            let step = db::get_task_step(&conn, fx.task_id, "workflow_step_1")
                .unwrap()
                .unwrap();
            assert_eq!(step.status, STEP_STATUS_FAILED);
            assert!(
                step.logs
                    .contains("Committing with message: #101: add retry file")
            );
        }

        // Restore origin and retry Commit & Push with a clean worktree (unpushed commit only).
        run_git(&fx.work, &["remote", "set-url", "origin", &bare_url]);
        {
            let conn = fx.harness.conn.lock().unwrap();
            db::upsert_task_step(
                &conn,
                fx.task_id,
                "workflow_step_1",
                "Commit & Push",
                "in_progress",
                Some("commit_push"),
                "",
                true,
                false,
            )
            .unwrap();
        }

        assert!(run_commit_push_step(
            &fx.harness.runner,
            fx.task_id,
            &fx.item,
            fx.work.to_str().unwrap(),
            None,
            &fx.cfg
        ));
        // Must skip LLM summary generation and commit_with_message on retry.
        assert_eq!(fx.harness.llm.commit_calls.load(Ordering::SeqCst), 1);
        assert_eq!(
            git::get_head_commit(fx.work.to_str().unwrap()).unwrap(),
            committed_sha
        );

        let conn = fx.harness.conn.lock().unwrap();
        let step = db::get_task_step(&conn, fx.task_id, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(step.status, STEP_STATUS_COMPLETED);
        assert!(step.logs.contains("found unpushed local commit(s)"));
        assert!(step.logs.contains("Pushing to origin"));
        assert!(!step.logs.contains("Generating commit summary"));
        assert!(!step.logs.contains("Committing with message"));
        drop(conn);

        assert!(!git::has_unpushed_commits(fx.work.to_str().unwrap(), None).unwrap());
    }

    #[test]
    fn commit_push_step_retries_unpushed_commit_on_new_branch_without_upstream() {
        let fx = setup_commit_push_fixture(true);
        let work_str = fx.work.to_str().unwrap();
        let bare_url = format!("file://{}", fx._tmp.path().join("origin.git").display());
        let broken_url = format!("file://{}", fx._tmp.path().join("missing.git").display());

        run_git(&fx.work, &["checkout", "-b", "feat/retry-unpushed"]);
        let base_commit = git::get_head_commit(work_str);

        // Unchanged new branch without staged changes or commits must still fail without pushing.
        assert!(!run_commit_push_step(
            &fx.harness.runner,
            fx.task_id,
            &fx.item,
            work_str,
            base_commit.as_deref(),
            &fx.cfg
        ));
        assert!(
            !git::is_branch_pushed_to_origin(work_str, "feat/retry-unpushed").unwrap(),
            "unchanged feature branch must not be pushed"
        );

        // Simulate commit succeeding while push fails on the first attempt.
        run_git(&fx.work, &["remote", "set-url", "origin", &broken_url]);
        std::fs::write(fx.work.join("feature.txt"), "feature\n").unwrap();
        *fx.harness.llm.commit_result.lock().unwrap() = Ok("add feature".to_string());
        assert!(!run_commit_push_step(
            &fx.harness.runner,
            fx.task_id,
            &fx.item,
            work_str,
            base_commit.as_deref(),
            &fx.cfg
        ));
        assert_eq!(fx.harness.llm.commit_calls.load(Ordering::SeqCst), 1);

        // Restore origin and retry with workflow_base_commit set.
        run_git(&fx.work, &["remote", "set-url", "origin", &bare_url]);
        assert!(run_commit_push_step(
            &fx.harness.runner,
            fx.task_id,
            &fx.item,
            work_str,
            base_commit.as_deref(),
            &fx.cfg
        ));
        assert_eq!(fx.harness.llm.commit_calls.load(Ordering::SeqCst), 1);
        assert!(git::is_branch_pushed_to_origin(work_str, "feat/retry-unpushed").unwrap());
        assert!(!git::has_unpushed_commits(work_str, base_commit.as_deref()).unwrap());
    }

    #[test]
    fn commit_push_step_fails_and_logs_error_when_unpushed_check_or_retry_push_fails() {
        // Case 1: unpushed commit exists, but retry push fails -> failed + error logged.
        let fx = setup_commit_push_fixture(true);
        let work_str = fx.work.to_str().unwrap();
        let broken_url = format!("file://{}", fx._tmp.path().join("missing.git").display());
        run_git(&fx.work, &["remote", "set-url", "origin", &broken_url]);
        std::fs::write(fx.work.join("local.txt"), "local\n").unwrap();
        run_git(&fx.work, &["add", "local.txt"]);
        run_git(&fx.work, &["commit", "-m", "local unpushed commit"]);

        assert!(!run_commit_push_step(
            &fx.harness.runner,
            fx.task_id,
            &fx.item,
            work_str,
            None,
            &fx.cfg
        ));
        assert_eq!(fx.harness.llm.commit_calls.load(Ordering::SeqCst), 0);
        {
            let conn = fx.harness.conn.lock().unwrap();
            let step = db::get_task_step(&conn, fx.task_id, "workflow_step_1")
                .unwrap()
                .unwrap();
            assert_eq!(step.status, STEP_STATUS_FAILED);
            assert!(step.logs.contains("found unpushed local commit(s)"));
            assert!(step.logs.contains("Pushing to origin"));
            assert!(step.logs.contains("git push -u origin HEAD"));
        }

        // Case 2: unpushed commit check itself errors (detached HEAD) -> failed + error logged.
        let fx_detached = setup_commit_push_fixture(true);
        let detached_str = fx_detached.work.to_str().unwrap();
        run_git(&fx_detached.work, &["checkout", "--detach", "HEAD"]);
        assert!(!run_commit_push_step(
            &fx_detached.harness.runner,
            fx_detached.task_id,
            &fx_detached.item,
            detached_str,
            None,
            &fx_detached.cfg
        ));
        assert_eq!(
            fx_detached.harness.llm.commit_calls.load(Ordering::SeqCst),
            0
        );
        let conn = fx_detached.harness.conn.lock().unwrap();
        let step = db::get_task_step(&conn, fx_detached.task_id, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(step.status, STEP_STATUS_FAILED);
        assert!(
            step.logs
                .contains("Failed to check for unpushed local commits")
        );
        assert!(step.logs.contains("HEAD is detached"));
        assert!(!step.logs.contains("Pushing"));
    }

    #[test]
    fn sanitize_antigravity_commit_summary_sanitizes_and_rejects_empty() {
        assert_eq!(
            super::sanitize_antigravity_commit_summary("  \"feat: add agy support\"\n").unwrap(),
            "feat: add agy support"
        );
        assert_eq!(
            super::sanitize_antigravity_commit_summary("   \n  ").unwrap_err(),
            "Antigravity CLI returned an empty commit summary"
        );
    }

    #[cfg(unix)]
    #[test]
    fn commit_push_step_uses_codex_oneshot_commits_and_pushes_to_bare_remote() {
        use crate::domains::agents::AGENT_ID_CODEX;
        use std::os::unix::fs::PermissionsExt;

        let mut fx = setup_commit_push_fixture(true);
        std::fs::write(fx.work.join("codex.txt"), "codex change\n").unwrap();

        let args_log = fx._tmp.path().join("codex-commit-args.txt");
        let stub = fx._tmp.path().join("codex");
        std::fs::write(
            &stub,
            format!(
                r#"#!/bin/sh
printf '%s\n' "$@" > "{args_log}"
printf '%s\n' '{{"type":"thread.started","thread_id":"thr-commit-1"}}'
printf '%s\n' '{{"type":"item.completed","item":{{"id":"i1","type":"agent_message","text":"\"feat: add codex commit summary\""}}}}'
printf '%s\n' '{{"type":"turn.completed"}}'
"#,
                args_log = args_log.display()
            ),
        )
        .unwrap();
        let mut perms = std::fs::metadata(&stub).unwrap().permissions();
        perms.set_mode(0o755);
        std::fs::set_permissions(&stub, perms).unwrap();

        fx.cfg.agent = AGENT_ID_CODEX.to_string();
        fx.cfg.model = Some("gpt-5-codex".to_string());
        fx.cfg.effort = Some("xhigh".to_string());
        fx.item.commit_push_config = Some(fx.cfg.clone());

        assert!(super::run_commit_push_step_inner(
            &fx.harness.runner,
            fx.task_id,
            &fx.item,
            fx.work.to_str().unwrap(),
            None,
            &fx.cfg,
            Some(&stub),
        ));

        let recorded_args = std::fs::read_to_string(&args_log).unwrap();
        let lines: Vec<&str> = recorded_args.lines().collect();
        assert_eq!(
            lines[0..9],
            [
                "exec",
                "--json",
                "--skip-git-repo-check",
                "-s",
                "read-only",
                "--model",
                "gpt-5-codex",
                "-c",
                "model_reasoning_effort=\"xhigh\"",
            ]
        );

        let conn = fx.harness.conn.lock().unwrap();
        let step = db::get_task_step(&conn, fx.task_id, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(step.status, STEP_STATUS_COMPLETED);
        drop(conn);

        let log_out = git::git_command(Some(&fx.work))
            .args(["log", "-1", "--pretty=%s"])
            .output()
            .unwrap();
        assert_eq!(
            String::from_utf8_lossy(&log_out.stdout).trim(),
            "#101: feat: add codex commit summary"
        );
        assert!(git::is_branch_pushed_to_origin(fx.work.to_str().unwrap(), "main").unwrap());
    }

    #[cfg(unix)]
    fn write_ssh_stub(dir: &Path, name: &str, body: &str) -> PathBuf {
        use std::os::unix::fs::PermissionsExt;

        let path = dir.join(name);
        std::fs::write(&path, body).unwrap();
        let mut perms = std::fs::metadata(&path).unwrap().permissions();
        perms.set_mode(0o755);
        std::fs::set_permissions(&path, perms).unwrap();
        path
    }

    #[cfg(unix)]
    #[test]
    fn commit_push_step_pushes_ssh_remote_directly_without_ssh_add_preflight() {
        let fx = setup_commit_push_fixture(true);
        let work_str = fx.work.to_str().unwrap();
        let bare_path = fx._tmp.path().join("origin.git");
        let ssh_url = format!("ssh://git@example.com{}", bare_path.display());
        let ssh_calls_log = fx._tmp.path().join("ssh-push-calls.log");
        let ssh_stub = write_ssh_stub(
            fx._tmp.path(),
            "ssh-proxy.sh",
            &format!(
                "#!/bin/sh\nprintf '%s\\n' \"$*\" >> \"{}\"\nfor last; do :; done\nexec sh -c \"$last\"\n",
                ssh_calls_log.display()
            ),
        );

        run_git(&fx.work, &["remote", "set-url", "origin", &ssh_url]);
        run_git(
            &fx.work,
            &["config", "core.sshCommand", ssh_stub.to_str().unwrap()],
        );
        assert!(git::origin_uses_ssh(work_str));

        std::fs::write(fx.work.join("ssh-push.txt"), "via ssh\n").unwrap();
        *fx.harness.llm.commit_result.lock().unwrap() = Ok("push over ssh".to_string());

        assert!(run_commit_push_step(
            &fx.harness.runner,
            fx.task_id,
            &fx.item,
            work_str,
            None,
            &fx.cfg
        ));

        let conn = fx.harness.conn.lock().unwrap();
        let step = db::get_task_step(&conn, fx.task_id, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(step.status, STEP_STATUS_COMPLETED);
        assert!(!step.logs.contains("SSH agent"));
        assert!(!step.logs.contains("ssh-add"));
        drop(conn);

        let ssh_calls = std::fs::read_to_string(&ssh_calls_log).unwrap();
        assert!(ssh_calls.contains("git-receive-pack"));
        assert!(git::is_branch_pushed_to_origin(work_str, "main").unwrap());
    }

    #[cfg(unix)]
    #[test]
    fn commit_push_step_logs_clear_git_stderr_on_ssh_auth_or_timeout_failure() {
        for (case_name, stderr_msg) in [
            ("auth", "git@example.com: Permission denied (publickey)."),
            (
                "timeout",
                "ssh: connect to host example.com port 22: Operation timed out",
            ),
        ] {
            let fx = setup_commit_push_fixture(true);
            let work_str = fx.work.to_str().unwrap();
            let ssh_stub = write_ssh_stub(
                fx._tmp.path(),
                &format!("ssh-fail-{case_name}.sh"),
                &format!("#!/bin/sh\necho '{stderr_msg}' >&2\nexit 255\n"),
            );

            run_git(
                &fx.work,
                &[
                    "remote",
                    "set-url",
                    "origin",
                    "ssh://git@example.com/acme/repo.git",
                ],
            );
            run_git(
                &fx.work,
                &["config", "core.sshCommand", ssh_stub.to_str().unwrap()],
            );
            std::fs::write(fx.work.join("fail.txt"), "fail\n").unwrap();
            *fx.harness.llm.commit_result.lock().unwrap() = Ok("ssh fail test".to_string());

            assert!(!run_commit_push_step(
                &fx.harness.runner,
                fx.task_id,
                &fx.item,
                work_str,
                None,
                &fx.cfg
            ));

            let conn = fx.harness.conn.lock().unwrap();
            let step = db::get_task_step(&conn, fx.task_id, "workflow_step_1")
                .unwrap()
                .unwrap();
            assert_eq!(step.status, STEP_STATUS_FAILED);
            assert!(step.logs.contains(stderr_msg));
            assert!(step.logs.contains("git push -u origin HEAD"));
            assert!(!step.logs.contains("SSH agent"));
            assert!(!step.logs.contains("ssh-add"));
        }
    }
}
