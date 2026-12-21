use super::blackboard::Blackboard;
use super::engine::{WorkflowExecutionStep, WorkflowRunner};
use super::prompts::{BlackboardScope, render_agent_prompt};
use crate::domains::git;
use crate::domains::tasks as db;
use crate::domains::workflows as workflow_spec;
use std::path::Path;

pub(crate) fn detect_current_git_branch(repo_path: &str) -> Option<String> {
    let output = git::git_command(Some(Path::new(repo_path)))
        .args(["rev-parse", "--abbrev-ref", "HEAD"])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let branch = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if branch.is_empty() || branch == "HEAD" {
        None
    } else {
        Some(branch)
    }
}

pub(crate) fn build_github_mcp_arguments(
    cfg: &workflow_spec::GithubMcpStepConfig,
    owner: &str,
    repo: &str,
    worktree_path: &str,
    task: &db::Task,
    blackboard: &Blackboard,
    scope: &BlackboardScope,
) -> Result<serde_json::Value, String> {
    let mut map = serde_json::Map::new();
    map.insert(
        "owner".to_string(),
        serde_json::Value::String(owner.to_string()),
    );
    map.insert(
        "repo".to_string(),
        serde_json::Value::String(repo.to_string()),
    );

    let render = |s: &str| render_agent_prompt(s, blackboard, scope);
    let current_branch = || detect_current_git_branch(worktree_path);

    match cfg.tool.as_str() {
        "create_pull_request" => {
            let title = cfg
                .title
                .as_deref()
                .map(render)
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| format!("{}: {}", task.issue_key, task.issue_summary));
            let head = cfg
                .head
                .as_deref()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .or_else(current_branch)
                .ok_or_else(|| {
                    "Could not detect current git branch for PR `head`. Set it explicitly in the step config.".to_string()
                })?;
            let base = cfg
                .base
                .as_deref()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "main".to_string());
            map.insert("title".to_string(), serde_json::Value::String(title));
            map.insert("head".to_string(), serde_json::Value::String(head));
            map.insert("base".to_string(), serde_json::Value::String(base));
            if let Some(ref body) = cfg.body {
                map.insert("body".to_string(), serde_json::Value::String(render(body)));
            }
            if let Some(draft) = cfg.draft {
                map.insert("draft".to_string(), serde_json::Value::Bool(draft));
            }
        }
        "pull_request_read" => {
            if let Some(n) = cfg.pull_number {
                map.insert("pullNumber".to_string(), serde_json::json!(n));
            }
        }
        "add_issue_comment" => {
            if let Some(n) = cfg.issue_number {
                map.insert("issue_number".to_string(), serde_json::json!(n));
            }
            if let Some(ref body) = cfg.body {
                map.insert("body".to_string(), serde_json::Value::String(render(body)));
            }
        }
        "pull_request_review_write" => {
            if let Some(n) = cfg.pull_number {
                map.insert("pullNumber".to_string(), serde_json::json!(n));
            }
            if let Some(ref ev) = cfg.event {
                map.insert("event".to_string(), serde_json::Value::String(ev.clone()));
            }
            if let Some(ref body) = cfg.body {
                map.insert("body".to_string(), serde_json::Value::String(render(body)));
            }
        }
        "add_comment_to_pending_review" => {
            if let Some(n) = cfg.pull_number {
                map.insert("pullNumber".to_string(), serde_json::json!(n));
            }
            if let Some(ref body) = cfg.body {
                map.insert("body".to_string(), serde_json::Value::String(render(body)));
            }
        }
        "actions_list" => {
            if let Some(ref wf) = cfg.workflow_id {
                map.insert(
                    "workflow_id".to_string(),
                    serde_json::Value::String(wf.clone()),
                );
            }
        }
        "actions_get" => {
            if let Some(run_id) = cfg.run_id {
                map.insert("run_id".to_string(), serde_json::json!(run_id));
            }
        }
        "get_job_logs" => {
            if let Some(run_id) = cfg.run_id {
                map.insert("run_id".to_string(), serde_json::json!(run_id));
            }
            if let Some(job_id) = cfg.job_id {
                map.insert("job_id".to_string(), serde_json::json!(job_id));
            }
        }
        "actions_run_trigger" => {
            if let Some(ref wf) = cfg.workflow_id {
                map.insert(
                    "workflow_id".to_string(),
                    serde_json::Value::String(wf.clone()),
                );
            }
            if let Some(ref_name) = cfg
                .ref_name
                .as_deref()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .or_else(current_branch)
            {
                map.insert("ref".to_string(), serde_json::Value::String(ref_name));
            }
        }
        _ => {}
    }

    if let Some(ref extra_raw) = cfg.extra_args_json {
        let trimmed = extra_raw.trim();
        if !trimmed.is_empty() {
            let extra: serde_json::Value = serde_json::from_str(trimmed)
                .map_err(|e| format!("Invalid extra JSON args: {e}"))?;
            if let Some(obj) = extra.as_object() {
                for (k, v) in obj {
                    map.insert(k.clone(), v.clone());
                }
            }
        }
    }

    Ok(serde_json::Value::Object(map))
}

pub(crate) fn run_github_mcp_step(
    runner: &WorkflowRunner,
    task_id: i64,
    item: &WorkflowExecutionStep,
    worktree_path: &str,
    cfg: &workflow_spec::GithubMcpStepConfig,
) -> bool {
    let task = match runner.repo.get_task(task_id) {
        Ok(Some(t)) => t,
        Ok(None) => {
            runner.emit_and_append_log(task_id, &item.step_key, "Task not found.\n");
            runner.finish_step(task_id, &item.step_key, "failed", Some(&item.command));
            return false;
        }
        Err(e) => {
            runner.emit_and_append_log(task_id, &item.step_key, &format!("Database error: {e}\n"));
            runner.finish_step(task_id, &item.step_key, "failed", Some(&item.command));
            return false;
        }
    };

    let (detected_owner, detected_repo) =
        crate::domains::connectors::github::detect_github_owner_repo(worktree_path)
            .or_else(|| {
                crate::domains::connectors::github::detect_github_owner_repo(&task.project_path)
            })
            .map(|(o, r)| (Some(o), Some(r)))
            .unwrap_or((None, None));

    let owner = cfg
        .owner
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
        .or(detected_owner);
    let repo = cfg
        .repo
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
        .or(detected_repo);

    let (Some(owner), Some(repo)) = (owner, repo) else {
        runner.emit_and_append_log(
            task_id,
            &item.step_key,
            "Could not detect GitHub owner/repo from git `origin` remote. Set them explicitly in the step configuration.\n",
        );
        runner.finish_step(task_id, &item.step_key, "failed", Some(&item.command));
        return false;
    };

    let (blackboard, scope) =
        runner.load_blackboard_and_scope(task_id, worktree_path, &item.step_key);

    let args = match build_github_mcp_arguments(
        cfg,
        &owner,
        &repo,
        worktree_path,
        &task,
        &blackboard,
        &scope,
    ) {
        Ok(a) => a,
        Err(err) => {
            runner.emit_and_append_log(task_id, &item.step_key, &format!("{err}\n"));
            runner.finish_step(task_id, &item.step_key, "failed", Some(&item.command));
            return false;
        }
    };

    runner.emit_and_append_log(
        task_id,
        &item.step_key,
        &format!(
            "Calling GitHub MCP tool `{}` with arguments:\n{}\n\n",
            cfg.tool,
            serde_json::to_string_pretty(&args).unwrap_or_else(|_| args.to_string())
        ),
    );

    let result = runner
        .mcp
        .call_github_tool(task.project_id, &cfg.tool, args);

    match result {
        Ok(val) => {
            let formatted = serde_json::to_string_pretty(&val).unwrap_or_else(|_| val.to_string());
            runner.emit_and_append_log(task_id, &item.step_key, &format!("Result:\n{formatted}\n"));
            runner.finish_step(task_id, &item.step_key, "completed", Some(&item.command));
            true
        }
        Err(err) => {
            runner.emit_and_append_log(
                task_id,
                &item.step_key,
                &format!("GitHub MCP call failed: {err}\n"),
            );
            runner.finish_step(task_id, &item.step_key, "failed", Some(&item.command));
            false
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::blackboard::{Blackboard, WorkflowContext};
    use super::super::engine::WorkflowExecutionStep;
    use super::super::prompts::BlackboardScope;
    use super::super::test_fixtures::{
        build_test_runner_harness, make_base_gh_cfg, make_test_task, seed_setup_test_task,
    };
    use super::{build_github_mcp_arguments, detect_current_git_branch, run_github_mcp_step};
    use crate::domains::git;
    use crate::domains::tasks as db;
    use crate::domains::workflows as workflow_spec;

    #[test]
    fn test_build_github_mcp_arguments_tools_extra_args_and_errors() {
        let task = make_test_task();
        let bb = Blackboard::from_task(&task, WorkflowContext::default());
        let scope = BlackboardScope::Full;
        let non_git = crate::test_support::tempdir().unwrap();
        let non_git_path = non_git.path().to_str().unwrap();

        let create_pr_cfg = workflow_spec::GithubMcpStepConfig {
            title: Some("   ".to_string()),
            body: Some("Closes {task.key}: {task.url}".to_string()),
            head: Some("  feat/sf-42  ".to_string()),
            base: None,
            draft: Some(true),
            extra_args_json: Some(r#"{"base":"release","maintainer_can_modify":true}"#.to_string()),
            ..make_base_gh_cfg("create_pull_request")
        };
        let args = build_github_mcp_arguments(
            &create_pr_cfg,
            "acme",
            "web",
            non_git_path,
            &task,
            &bb,
            &scope,
        )
        .unwrap();
        assert_eq!(args["owner"], "acme");
        assert_eq!(args["repo"], "web");
        assert_eq!(args["title"], "SF-42: Fix login timeout");
        assert_eq!(args["head"], "feat/sf-42");
        assert_eq!(args["base"], "release");
        assert_eq!(
            args["body"],
            "Closes SF-42: https://acme.atlassian.net/browse/SF-42"
        );
        assert_eq!(args["draft"], true);
        assert_eq!(args["maintainer_can_modify"], true);

        let missing_head = workflow_spec::GithubMcpStepConfig {
            head: None,
            ..make_base_gh_cfg("create_pull_request")
        };
        let err = build_github_mcp_arguments(
            &missing_head,
            "acme",
            "web",
            non_git_path,
            &task,
            &bb,
            &scope,
        )
        .unwrap_err();
        assert!(err.contains("Could not detect current git branch"));

        let bad_extra = workflow_spec::GithubMcpStepConfig {
            pull_number: Some(12),
            extra_args_json: Some("{bad".to_string()),
            ..make_base_gh_cfg("pull_request_read")
        };
        let err_json =
            build_github_mcp_arguments(&bad_extra, "acme", "web", non_git_path, &task, &bb, &scope)
                .unwrap_err();
        assert!(err_json.starts_with("Invalid extra JSON args:"));

        let pr_read = build_github_mcp_arguments(
            &workflow_spec::GithubMcpStepConfig {
                pull_number: Some(77),
                extra_args_json: Some("[1]".to_string()),
                ..make_base_gh_cfg("pull_request_read")
            },
            "acme",
            "web",
            non_git_path,
            &task,
            &bb,
            &scope,
        )
        .unwrap();
        assert_eq!(pr_read["pullNumber"], 77);

        let issue_comment = build_github_mcp_arguments(
            &workflow_spec::GithubMcpStepConfig {
                issue_number: Some(55),
                body: Some("Note for {task.key}".to_string()),
                ..make_base_gh_cfg("add_issue_comment")
            },
            "acme",
            "web",
            non_git_path,
            &task,
            &bb,
            &scope,
        )
        .unwrap();
        assert_eq!(issue_comment["issue_number"], 55);
        assert_eq!(issue_comment["body"], "Note for SF-42");

        let pr_review = build_github_mcp_arguments(
            &workflow_spec::GithubMcpStepConfig {
                pull_number: Some(88),
                event: Some("APPROVE".to_string()),
                body: Some("LGTM for {task.title}".to_string()),
                ..make_base_gh_cfg("pull_request_review_write")
            },
            "acme",
            "web",
            non_git_path,
            &task,
            &bb,
            &scope,
        )
        .unwrap();
        assert_eq!(pr_review["pullNumber"], 88);
        assert_eq!(pr_review["event"], "APPROVE");
        assert_eq!(pr_review["body"], "LGTM for Fix login timeout");

        let job_logs = build_github_mcp_arguments(
            &workflow_spec::GithubMcpStepConfig {
                run_id: Some(1001),
                job_id: Some(2002),
                ..make_base_gh_cfg("get_job_logs")
            },
            "acme",
            "web",
            non_git_path,
            &task,
            &bb,
            &scope,
        )
        .unwrap();
        assert_eq!(job_logs["run_id"], 1001);
        assert_eq!(job_logs["job_id"], 2002);

        let trigger = build_github_mcp_arguments(
            &workflow_spec::GithubMcpStepConfig {
                workflow_id: Some("ci.yml".to_string()),
                ref_name: Some("  main  ".to_string()),
                ..make_base_gh_cfg("actions_run_trigger")
            },
            "acme",
            "web",
            non_git_path,
            &task,
            &bb,
            &scope,
        )
        .unwrap();
        assert_eq!(trigger["workflow_id"], "ci.yml");
        assert_eq!(trigger["ref"], "main");
    }

    #[test]
    fn test_detect_current_git_branch_and_create_pr_head_detection() {
        let non_git = crate::test_support::tempdir().unwrap();
        assert_eq!(
            detect_current_git_branch(non_git.path().to_str().unwrap()),
            None
        );

        let repo = crate::test_support::tempdir().unwrap();
        let repo_str = repo.path().to_str().unwrap();

        let init = git::git_command(Some(repo.path()))
            .args(["init", "-b", "feat/demo"])
            .output()
            .unwrap();
        assert!(
            init.status.success(),
            "git init failed: {}",
            String::from_utf8_lossy(&init.stderr)
        );
        // Unborn repo has no commit yet.
        assert_eq!(detect_current_git_branch(repo_str), None);

        let commit = git::git_command(Some(repo.path()))
            .args([
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.com",
                "commit",
                "--allow-empty",
                "-m",
                "init",
            ])
            .output()
            .unwrap();
        assert!(
            commit.status.success(),
            "git commit failed: {}",
            String::from_utf8_lossy(&commit.stderr)
        );
        assert_eq!(
            detect_current_git_branch(repo_str).as_deref(),
            Some("feat/demo")
        );

        let task = make_test_task();
        let bb = Blackboard::from_task(&task, WorkflowContext::default());
        let scope = BlackboardScope::Full;
        let pr_args = build_github_mcp_arguments(
            &make_base_gh_cfg("create_pull_request"),
            "acme",
            "web",
            repo_str,
            &task,
            &bb,
            &scope,
        )
        .unwrap();
        assert_eq!(pr_args["head"], "feat/demo");
        assert_eq!(pr_args["base"], "main");
        assert_eq!(pr_args["title"], "SF-42: Fix login timeout");

        let trigger_args = build_github_mcp_arguments(
            &workflow_spec::GithubMcpStepConfig {
                workflow_id: Some("deploy.yml".to_string()),
                ..make_base_gh_cfg("actions_run_trigger")
            },
            "acme",
            "web",
            repo_str,
            &task,
            &bb,
            &scope,
        )
        .unwrap();
        assert_eq!(trigger_args["ref"], "feat/demo");

        let detach = git::git_command(Some(repo.path()))
            .args(["checkout", "--detach", "HEAD"])
            .output()
            .unwrap();
        assert!(detach.status.success());
        assert_eq!(detect_current_git_branch(repo_str), None);
    }

    #[test]
    fn github_mcp_step_calls_bridge_and_records_completed_or_failed_step() {
        let h = build_test_runner_harness();
        let (task_id, project_id) = {
            let conn = h.conn.lock().unwrap();
            let task = seed_setup_test_task(&conn);
            db::upsert_task_step(
                &conn,
                task.id,
                "workflow_step_1",
                "Read PR",
                "in_progress",
                Some("pull_request_read"),
                "",
                true,
                false,
            )
            .unwrap();
            (task.id, task.project_id)
        };

        let non_git = crate::test_support::tempdir().unwrap();
        let cfg = workflow_spec::GithubMcpStepConfig {
            owner: Some("acme".to_string()),
            repo: Some("web".to_string()),
            pull_number: Some(42),
            ..make_base_gh_cfg("pull_request_read")
        };
        let item = WorkflowExecutionStep {
            step_key: "workflow_step_1".to_string(),
            step_type: "github_mcp".to_string(),
            title: "Read PR".to_string(),
            command: "pull_request_read".to_string(),
            agent_config: None,
            github_config: Some(cfg.clone()),
            commit_push_config: None,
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

        assert!(run_github_mcp_step(
            &h.runner,
            task_id,
            &item,
            non_git.path().to_str().unwrap(),
            &cfg
        ));
        let calls = h.mcp.github_calls.lock().unwrap();
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].0, project_id);
        assert_eq!(calls[0].1, "pull_request_read");
        assert_eq!(calls[0].2["pullNumber"], 42);
        drop(calls);

        {
            let conn = h.conn.lock().unwrap();
            let s = db::get_task_step(&conn, task_id, "workflow_step_1")
                .unwrap()
                .unwrap();
            assert_eq!(s.status, "completed");
            assert!(s.logs.contains("Result:"));
        }

        // Now verify failure path marks step failed.
        *h.mcp.github_tool_result.lock().unwrap() = Err("boom mcp".to_string());
        assert!(!run_github_mcp_step(
            &h.runner,
            task_id,
            &item,
            non_git.path().to_str().unwrap(),
            &cfg
        ));
        let conn = h.conn.lock().unwrap();
        let s = db::get_task_step(&conn, task_id, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(s.status, "failed");
        assert!(s.logs.contains("GitHub MCP call failed: boom mcp"));
    }
}
