use super::TaskPrUpdatedEvent;
use super::antigravity::{
    run_antigravity_oneshot_prompt, run_antigravity_oneshot_prompt_with_binary,
};
use super::blackboard::Blackboard;
use super::claude::run_claude_oneshot_prompt;
use super::codex::{run_codex_oneshot_prompt, run_codex_oneshot_prompt_with_binary};
use super::engine::{WorkflowExecutionStep, WorkflowRunner};
use super::github_step::detect_current_git_branch;
use super::prompts::{
    BlackboardScope, MAX_COMMIT_DIFF_CHARS, MAX_PR_UPDATE_DIFF_CHARS,
    build_update_pr_description_prompts, extract_json_object_from_ai_response,
    render_blackboard_placeholders, render_pr_placeholders, sanitize_pr_description_response,
};
use crate::domains::agents::{
    AGENT_ID_ANTIGRAVITY, AGENT_ID_CLAUDE, AGENT_ID_CODEX, AGENT_ID_LOCAL,
};
use crate::domains::git;
use crate::domains::llm::{LLM_TASK_CREATE_PR, LLM_TASK_UPDATE_PR_DESCRIPTION};
use crate::domains::workflows as workflow_spec;

const MAX_LOCAL_LLM_PR_JSON_ATTEMPTS: usize = 2;
const PR_FIELD_TITLE: &str = "title";
const PR_FIELD_BODY: &str = "body";
const PR_FIELD_SUMMARY: &str = "summary";

fn pr_content_field_key(using_repo_template: bool) -> &'static str {
    if using_repo_template {
        PR_FIELD_BODY
    } else {
        PR_FIELD_SUMMARY
    }
}

fn create_pr_json_schema(using_repo_template: bool) -> serde_json::Value {
    let content_key = pr_content_field_key(using_repo_template);
    serde_json::json!({
        "type": "object",
        "properties": {
            PR_FIELD_TITLE: { "type": "string", "minLength": 1 },
            content_key: { "type": "string", "minLength": 1 }
        },
        "required": [PR_FIELD_TITLE, content_key],
        "additionalProperties": false
    })
}

fn non_empty_string_field(parsed: &serde_json::Value, key: &str) -> Option<String> {
    parsed
        .get(key)
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
}

fn parse_create_pr_payload(
    raw_ai: &str,
    using_repo_template: bool,
    custom_template: &str,
    blackboard: &Blackboard,
    scope: &BlackboardScope,
) -> Result<(String, String), String> {
    let parsed = extract_json_object_from_ai_response(raw_ai)?;

    let pr_title = non_empty_string_field(&parsed, PR_FIELD_TITLE).ok_or_else(|| {
        format!("AI response JSON is missing a non-empty \"{PR_FIELD_TITLE}\" field.")
    })?;

    let pr_body = if using_repo_template {
        let body = non_empty_string_field(&parsed, PR_FIELD_BODY).ok_or_else(|| {
            format!("AI response JSON is missing a non-empty \"{PR_FIELD_BODY}\" field.")
        })?;
        render_pr_placeholders(&body, blackboard, scope, &pr_title, "")
    } else {
        let summary = non_empty_string_field(&parsed, PR_FIELD_SUMMARY)
            .or_else(|| non_empty_string_field(&parsed, PR_FIELD_BODY))
            .ok_or_else(|| {
                format!("AI response JSON is missing a non-empty \"{PR_FIELD_SUMMARY}\" field.")
            })?;
        render_pr_placeholders(custom_template, blackboard, scope, &pr_title, &summary)
    };

    Ok((pr_title, pr_body))
}

#[allow(clippy::too_many_arguments)]
fn run_oneshot_ai_prompt(
    runner: &WorkflowRunner,
    task_id: i64,
    step_key: &str,
    worktree_path: &str,
    step_label: &str,
    local_task_type: &str,
    agent: &str,
    model: Option<&str>,
    effort: Option<&str>,
    system_prompt: &str,
    user_prompt: &str,
    json_schema: Option<&serde_json::Value>,
    binary_override: Option<&std::path::Path>,
) -> Result<String, String> {
    match agent {
        AGENT_ID_LOCAL => match json_schema {
            Some(schema) => runner.llm.generate_json_completion(
                model,
                local_task_type,
                system_prompt,
                user_prompt,
                schema,
            ),
            None => runner.llm.generate_raw_completion(
                model,
                local_task_type,
                system_prompt,
                user_prompt,
            ),
        },
        AGENT_ID_CLAUDE => {
            let combined = format!("{system_prompt}\n\n{user_prompt}");
            run_claude_oneshot_prompt(
                runner,
                task_id,
                step_key,
                worktree_path,
                model,
                effort,
                &combined,
            )
        }
        AGENT_ID_ANTIGRAVITY => {
            let combined = format!("{system_prompt}\n\n{user_prompt}");
            match binary_override {
                Some(binary) => run_antigravity_oneshot_prompt_with_binary(
                    runner,
                    task_id,
                    step_key,
                    worktree_path,
                    model,
                    &combined,
                    binary,
                ),
                None => run_antigravity_oneshot_prompt(
                    runner,
                    task_id,
                    step_key,
                    worktree_path,
                    model,
                    &combined,
                ),
            }
        }
        AGENT_ID_CODEX => {
            let combined = format!("{system_prompt}\n\n{user_prompt}");
            match binary_override {
                Some(binary) => run_codex_oneshot_prompt_with_binary(
                    runner,
                    task_id,
                    step_key,
                    worktree_path,
                    model,
                    effort,
                    &combined,
                    binary,
                ),
                None => run_codex_oneshot_prompt(
                    runner,
                    task_id,
                    step_key,
                    worktree_path,
                    model,
                    effort,
                    &combined,
                ),
            }
        }
        other => Err(format!("Unsupported AI agent for {step_label}: {other}")),
    }
}

pub(crate) fn run_create_pr_step(
    runner: &WorkflowRunner,
    task_id: i64,
    item: &WorkflowExecutionStep,
    worktree_path: &str,
    cfg: &workflow_spec::CreatePullRequestStepConfig,
    imported_diff_snapshot: &mut Option<String>,
) -> bool {
    run_create_pr_step_with_repo_detector(
        runner,
        task_id,
        item,
        worktree_path,
        cfg,
        imported_diff_snapshot,
        crate::domains::connectors::github::detect_github_owner_repo,
    )
}

pub(crate) fn run_create_pr_step_with_repo_detector<F>(
    runner: &WorkflowRunner,
    task_id: i64,
    item: &WorkflowExecutionStep,
    worktree_path: &str,
    cfg: &workflow_spec::CreatePullRequestStepConfig,
    imported_diff_snapshot: &mut Option<String>,
    detect_owner_repo: F,
) -> bool
where
    F: FnOnce(&str) -> Option<(String, String)>,
{
    run_create_pr_step_inner(
        runner,
        task_id,
        item,
        worktree_path,
        cfg,
        imported_diff_snapshot,
        detect_owner_repo,
        None,
    )
}

const DEFAULT_PR_BASE_BRANCH: &str = "main";

/// Normalized GitHub PR target branch name (trimmed, non-empty, with remote/ref prefixes stripped).
#[derive(Debug, Clone, PartialEq, Eq)]
struct PrBaseBranch(String);

impl PrBaseBranch {
    /// Strips remote/ref prefixes (e.g. `origin/`, `refs/remotes/<remote>/`, `remotes/<remote>/`,
    /// `refs/heads/`) and returns `None` when empty after trimming.
    fn parse(raw: Option<&str>) -> Option<Self> {
        let mut candidate = raw?.trim();
        if let Some(rest) = candidate
            .strip_prefix("refs/remotes/")
            .or_else(|| candidate.strip_prefix("remotes/"))
        {
            candidate = rest
                .split_once('/')
                .filter(|(remote, _)| !remote.trim().is_empty())
                .map(|(_, branch)| branch)
                .unwrap_or("");
        } else if let Some(rest) = candidate.strip_prefix("refs/heads/") {
            candidate = rest;
        } else if let Some(rest) = candidate.strip_prefix("origin/") {
            candidate = rest;
        }
        let trimmed = candidate.trim();
        (!trimmed.is_empty()).then(|| Self(trimmed.to_string()))
    }

    /// Resolves the PR target branch in precedence order:
    /// orchestrator stacked branch -> task `base_branch` -> step `cfg.base_branch` -> `"main"`.
    fn resolve(
        stacked_base: Option<&str>,
        task_base: Option<&str>,
        step_base: Option<&str>,
    ) -> Self {
        [stacked_base, task_base, step_base]
            .into_iter()
            .find_map(Self::parse)
            .unwrap_or_else(|| Self(DEFAULT_PR_BASE_BRANCH.to_string()))
    }

    fn as_str(&self) -> &str {
        &self.0
    }
}

#[allow(clippy::too_many_arguments)]
fn run_create_pr_step_inner<F>(
    runner: &WorkflowRunner,
    task_id: i64,
    item: &WorkflowExecutionStep,
    worktree_path: &str,
    cfg: &workflow_spec::CreatePullRequestStepConfig,
    imported_diff_snapshot: &mut Option<String>,
    detect_owner_repo: F,
    binary_override: Option<&std::path::Path>,
) -> bool
where
    F: FnOnce(&str) -> Option<(String, String)>,
{
    let fail = |msg: &str| {
        runner.emit_and_append_log(task_id, &item.step_key, &format!("{msg}\n"));
        runner.finish_step(task_id, &item.step_key, "failed", Some(&item.command));
        false
    };

    let head = match detect_current_git_branch(worktree_path) {
        Some(branch) => branch,
        None => {
            return fail("Could not detect current git branch (detached HEAD or not a git repo).");
        }
    };

    runner.emit_and_append_log(
        task_id,
        &item.step_key,
        &format!("Checking if branch '{head}' is pushed to origin...\n"),
    );
    match git::is_branch_pushed_to_origin(worktree_path, &head) {
        Ok(true) => {}
        Ok(false) => {
            return fail(&format!(
                "Branch '{head}' is not pushed to origin yet. Add or run a Commit & Push step before Create Pull Request."
            ));
        }
        Err(err) => {
            return fail(&format!("Failed checking remote branch '{head}': {err}"));
        }
    }

    let (owner, repo) = match detect_owner_repo(worktree_path) {
        Some(pair) => pair,
        None => {
            return fail("Could not detect GitHub owner/repo from git remote 'origin'.");
        }
    };

    let task = match runner.repo.get_task(task_id) {
        Ok(Some(t)) => t,
        Ok(None) => return fail(&format!("Task {task_id} not found.")),
        Err(err) => return fail(&format!("Failed to load task {task_id}: {err}")),
    };

    let stacked_base = runner
        .repo
        .get_orchestrator_pr_base_branch(task_id)
        .ok()
        .flatten();
    let base = PrBaseBranch::resolve(
        stacked_base.as_deref(),
        task.base_branch.as_deref(),
        cfg.base_branch.as_deref(),
    );

    let (base, commit_log) =
        match git::get_commit_log_since_base(worktree_path, base.as_str(), MAX_COMMIT_DIFF_CHARS) {
            Ok(pair) => pair,
            Err(err) => return fail(&err),
        };
    let base = base.as_str();

    let using_repo_template = cfg.template_path.is_some();
    let repo_template_content = if let Some(ref rel_path) = cfg.template_path {
        match git::read_pr_template(worktree_path, rel_path)
            .or_else(|_| git::read_pr_template(&task.project_path, rel_path))
        {
            Ok(content) => Some(content),
            Err(err) => return fail(&err),
        }
    } else {
        None
    };

    let (blackboard, scope) =
        runner.load_blackboard_and_scope(task_id, worktree_path, &item.step_key);

    let base_instructions = if cfg.prompt.trim().is_empty() {
        "Generate a clear, concise pull request title and description based on the commits and issue context."
    } else {
        cfg.prompt.trim()
    };
    let custom_instructions =
        render_blackboard_placeholders(base_instructions, &blackboard, &scope);

    let issue_url = task.issue_url.as_deref().unwrap_or("");
    let (system_prompt, user_prompt) = if let Some(ref tmpl) = repo_template_content {
        (
            "You generate GitHub Pull Request titles and descriptions by filling out the provided PR template. Respond ONLY with a valid JSON object containing keys \"title\" (string) and \"body\" (string). Do not include any commentary outside the JSON.",
            format!(
                "Instructions: {custom_instructions}\n\nIssue Key: {key}\nIssue URL: {url}\nIssue Title: {summary}\nIssue Description:\n{desc}\n\nCommits ({base}..HEAD):\n{commits}\n\nRepository PR Template (fill this out completely for \"body\"):\n```markdown\n{tmpl}\n```\n\nReturn JSON: {{\"title\": \"...\", \"body\": \"...\"}}",
                key = task.issue_key,
                url = issue_url,
                summary = task.issue_summary,
                desc = task.issue_description,
                commits = if commit_log.is_empty() {
                    "(no commits ahead of base)"
                } else {
                    &commit_log
                },
            ),
        )
    } else {
        (
            "You generate GitHub Pull Request titles and concise summaries. Respond ONLY with a valid JSON object containing keys \"title\" (string) and \"summary\" (string). Do not include any commentary outside the JSON.",
            format!(
                "Instructions: {custom_instructions}\n\nIssue Key: {key}\nIssue URL: {url}\nIssue Title: {summary}\nIssue Description:\n{desc}\n\nCommits ({base}..HEAD):\n{commits}\n\nReturn JSON: {{\"title\": \"...\", \"summary\": \"...\"}}",
                key = task.issue_key,
                url = issue_url,
                summary = task.issue_summary,
                desc = task.issue_description,
                commits = if commit_log.is_empty() {
                    "(no commits ahead of base)"
                } else {
                    &commit_log
                },
            ),
        )
    };

    runner.emit_and_append_log(
        task_id,
        &item.step_key,
        &format!(
            "Generating PR title and description using {}...\n",
            cfg.agent
        ),
    );

    let pr_schema = create_pr_json_schema(using_repo_template);
    let max_attempts = if cfg.agent == AGENT_ID_LOCAL {
        MAX_LOCAL_LLM_PR_JSON_ATTEMPTS
    } else {
        1
    };
    let mut active_user_prompt = user_prompt.clone();
    let mut parsed_pr: Option<(String, String)> = None;
    let mut last_parse_err = String::new();

    for attempt in 1..=max_attempts {
        let raw_ai = match run_oneshot_ai_prompt(
            runner,
            task_id,
            &item.step_key,
            worktree_path,
            "Create Pull Request",
            LLM_TASK_CREATE_PR,
            cfg.agent.as_str(),
            cfg.model.as_deref(),
            cfg.effort.as_deref(),
            system_prompt,
            &active_user_prompt,
            Some(&pr_schema),
            binary_override,
        ) {
            Ok(text) => text,
            Err(err) => return fail(&format!("Failed to generate PR content: {err}")),
        };

        match parse_create_pr_payload(
            &raw_ai,
            using_repo_template,
            &cfg.custom_template,
            &blackboard,
            &scope,
        ) {
            Ok(pair) => {
                parsed_pr = Some(pair);
                break;
            }
            Err(err) => {
                last_parse_err = err;
                if attempt < max_attempts {
                    let required_key = pr_content_field_key(using_repo_template);
                    runner.emit_and_append_log(
                        task_id,
                        &item.step_key,
                        &format!(
                            "Local LLM returned invalid PR JSON on attempt {attempt}/{max_attempts} ({last_parse_err}); retrying...\n"
                        ),
                    );
                    active_user_prompt = format!(
                        "{user_prompt}\n\nIMPORTANT: Your previous response was invalid ({last_parse_err}). Respond ONLY with a single valid JSON object containing non-empty string keys \"{PR_FIELD_TITLE}\" and \"{required_key}\". Escape newlines inside strings as \\n and include no commentary or markdown fences."
                    );
                }
            }
        }
    }

    let (pr_title, pr_body) = match parsed_pr {
        Some(pair) => pair,
        None => return fail(&last_parse_err),
    };

    runner.emit_and_append_log(
        task_id,
        &item.step_key,
        &format!(
            "Creating {} PR on {owner}/{repo} ({head} -> {base})...\nTitle: {pr_title}\n",
            if cfg.draft { "draft" } else { "open" }
        ),
    );

    let outcome = match runner.mcp.find_or_create_pull_request(
        task.project_id,
        &owner,
        &repo,
        &head,
        base,
        &pr_title,
        &pr_body,
        cfg.draft,
    ) {
        Ok(res) => res,
        Err(err) => return fail(&format!("GitHub MCP Create Pull Request failed: {err}")),
    };

    let _ = runner.repo.update_task_pr_url(task_id, &outcome.url);
    runner.update_blackboard_pr_url(task_id, worktree_path, &outcome.url);
    runner.pr_refresh.trigger_refresh();
    runner.events.emit_task_pr_updated(TaskPrUpdatedEvent {
        task_id,
        pr_url: outcome.url.clone(),
    });

    let msg = if outcome.created {
        format!("Created Pull Request: {}\n", outcome.url)
    } else if let Some(diff) = outcome.diff {
        let len = diff.len();
        *imported_diff_snapshot = Some(diff);
        format!(
            "Pull Request already exists for branch '{head}'. Linked without updating: {}\nImported PR changes for snapshot ({len} bytes).\n",
            outcome.url
        )
    } else {
        format!(
            "Pull Request already exists for branch '{head}'. Linked without updating: {}\n",
            outcome.url
        )
    };
    runner.emit_and_append_log(task_id, &item.step_key, &msg);
    runner.finish_step(task_id, &item.step_key, "completed", Some(&outcome.url));
    true
}

pub(crate) fn run_update_pr_description_step(
    runner: &WorkflowRunner,
    task_id: i64,
    item: &WorkflowExecutionStep,
    worktree_path: &str,
    cfg: &workflow_spec::UpdatePrDescriptionStepConfig,
) -> bool {
    run_update_pr_description_step_inner(runner, task_id, item, worktree_path, cfg, None)
}

fn run_update_pr_description_step_inner(
    runner: &WorkflowRunner,
    task_id: i64,
    item: &WorkflowExecutionStep,
    worktree_path: &str,
    cfg: &workflow_spec::UpdatePrDescriptionStepConfig,
    binary_override: Option<&std::path::Path>,
) -> bool {
    let fail = |msg: &str| {
        runner.emit_and_append_log(task_id, &item.step_key, &format!("{msg}\n"));
        runner.finish_step(task_id, &item.step_key, "failed", Some(&item.command));
        false
    };

    let task = match runner.repo.get_task(task_id) {
        Ok(Some(t)) => t,
        Ok(None) => return fail(&format!("Task {task_id} not found.")),
        Err(err) => return fail(&format!("Failed to load task {task_id}: {err}")),
    };

    let pr_url = match task
        .pr_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(url) => url.to_string(),
        None => {
            return fail(
                "Task has no linked GitHub PR. Create or link a pull request before updating its description.",
            );
        }
    };

    let (owner, repo, pull_number) = match crate::domains::pull_requests::parse_pr_url(&pr_url) {
        Some(parsed) => parsed,
        None => {
            return fail(&format!(
                "Task PR URL '{pr_url}' is not a valid GitHub pull request URL."
            ));
        }
    };

    let head = match detect_current_git_branch(worktree_path) {
        Some(branch) => branch,
        None => {
            return fail("Could not detect current git branch (detached HEAD or not a git repo).");
        }
    };

    runner.emit_and_append_log(
        task_id,
        &item.step_key,
        &format!("Checking branch '{head}' for unpushed commits...\n"),
    );
    if let Err(err) = git::ensure_branch_pushed_without_unpushed_commits(worktree_path, &head) {
        return fail(&err);
    }

    runner.emit_and_append_log(
        task_id,
        &item.step_key,
        &format!("Fetching current PR #{pull_number} from {owner}/{repo}...\n"),
    );
    let pr_meta =
        match runner
            .mcp
            .get_pull_request_metadata(task.project_id, &owner, &repo, pull_number)
        {
            Ok(meta) => meta,
            Err(err) => {
                return fail(&format!(
                    "Failed to fetch GitHub PR #{pull_number} from {owner}/{repo}: {err}"
                ));
            }
        };

    let base_candidate = cfg
        .base_branch
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| {
            let trimmed = pr_meta.base_ref.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed)
            }
        })
        .unwrap_or("main");

    runner.emit_and_append_log(
        task_id,
        &item.step_key,
        &format!("Collecting recent commits and diff against '{base_candidate}'...\n"),
    );
    let (resolved_base, commit_log) = match git::get_commit_log_since_base(
        worktree_path,
        base_candidate,
        MAX_COMMIT_DIFF_CHARS,
    ) {
        Ok(pair) => pair,
        Err(err) => return fail(&err),
    };
    let (_, branch_diff) =
        match git::get_diff_since_base(worktree_path, &resolved_base, MAX_PR_UPDATE_DIFF_CHARS) {
            Ok(pair) => pair,
            Err(err) => return fail(&err),
        };

    let (blackboard, scope) =
        runner.load_blackboard_and_scope(task_id, worktree_path, &item.step_key);
    let (system_prompt, user_prompt) = build_update_pr_description_prompts(
        &cfg.prompt,
        &task,
        &blackboard,
        &scope,
        &pr_meta.title,
        &pr_meta.body,
        &resolved_base,
        &head,
        &commit_log,
        &branch_diff,
    );

    runner.emit_and_append_log(
        task_id,
        &item.step_key,
        &format!("Generating updated PR description using {}...\n", cfg.agent),
    );
    let raw_ai = match run_oneshot_ai_prompt(
        runner,
        task_id,
        &item.step_key,
        worktree_path,
        "Update PR Description",
        LLM_TASK_UPDATE_PR_DESCRIPTION,
        cfg.agent.as_str(),
        cfg.model.as_deref(),
        cfg.effort.as_deref(),
        system_prompt,
        &user_prompt,
        None,
        binary_override,
    ) {
        Ok(text) => text,
        Err(err) => return fail(&format!("Failed to generate updated PR description: {err}")),
    };

    let updated_body = match sanitize_pr_description_response(&raw_ai) {
        Ok(body) => body,
        Err(err) => return fail(&err),
    };

    runner.emit_and_append_log(
        task_id,
        &item.step_key,
        &format!(
            "Updating PR #{pull_number} description on {owner}/{repo} ({} chars)...\n",
            updated_body.chars().count()
        ),
    );
    let updated_url = match runner.mcp.update_pull_request_body(
        task.project_id,
        &owner,
        &repo,
        pull_number,
        &updated_body,
    ) {
        Ok(url) => url,
        Err(err) => {
            return fail(&format!(
                "Failed to update GitHub PR #{pull_number} description on {owner}/{repo}: {err}"
            ));
        }
    };

    runner.update_blackboard_pr_url(task_id, worktree_path, &updated_url);
    runner.pr_refresh.trigger_refresh();
    runner.emit_and_append_log(
        task_id,
        &item.step_key,
        &format!("Updated Pull Request description: {updated_url}\n"),
    );
    runner.finish_step(task_id, &item.step_key, "completed", Some(&updated_url));
    true
}

pub(crate) fn run_mergeability_check_step(
    runner: &WorkflowRunner,
    task_id: i64,
    item: &WorkflowExecutionStep,
    worktree_path: &str,
    cfg: &workflow_spec::MergeabilityCheckStepConfig,
) -> bool {
    let trimmed = cfg.base_branch.trim();
    let base_branch = (!trimmed.is_empty()).then_some(trimmed);
    let target_desc = base_branch.unwrap_or("main");
    runner.emit_and_append_log(
        task_id,
        &item.step_key,
        &format!("Checking mergeability against '{target_desc}'...\n"),
    );

    match git::check_mergeability(worktree_path, base_branch) {
        Ok(outcome) if outcome.mergeable => {
            runner.emit_and_append_log(task_id, &item.step_key, &format!("{}\n", outcome.detail));
            let subtitle = format!("No conflicts with {}", outcome.target_ref);
            runner.finish_step(task_id, &item.step_key, "completed", Some(&subtitle));
            runner.pr_refresh.trigger_refresh();
            true
        }
        Ok(outcome) => {
            runner.emit_and_append_log(task_id, &item.step_key, &format!("{}\n", outcome.detail));
            let subtitle = format!("Conflicts remain with {}", outcome.target_ref);
            runner.finish_step(task_id, &item.step_key, "failed", Some(&subtitle));
            false
        }
        Err(err) => {
            runner.emit_and_append_log(
                task_id,
                &item.step_key,
                &format!("Mergeability check error: {err}\n"),
            );
            runner.finish_step(task_id, &item.step_key, "failed", Some(&item.command));
            false
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::TaskPrUpdatedEvent;
    use super::super::engine::WorkflowExecutionStep;
    use super::super::test_fixtures::{build_test_runner_harness, seed_setup_test_task_with_path};
    use super::{
        AGENT_ID_ANTIGRAVITY, AGENT_ID_CODEX, AGENT_ID_LOCAL, run_create_pr_step_inner,
        run_create_pr_step_with_repo_detector, run_update_pr_description_step_inner,
    };
    use crate::domains::git;
    use crate::domains::tasks as db;
    use crate::domains::workflows as workflow_spec;
    use std::path::Path;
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

    #[test]
    fn create_pr_step_uses_llm_completer_updates_pr_url_triggers_refresh_and_emits_camel_case_event()
     {
        let payload = TaskPrUpdatedEvent {
            task_id: 9,
            pr_url: "https://github.com/acme/web/pull/1".to_string(),
        };
        let serialized = serde_json::to_value(&payload).unwrap();
        assert_eq!(
            serialized,
            serde_json::json!({
                "taskId": 9,
                "prUrl": "https://github.com/acme/web/pull/1",
            })
        );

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
        run_git(&work, &["push", "-u", "origin", "main"]);

        run_git(&work, &["checkout", "-b", "feat/pr-step"]);
        std::fs::write(work.join("feat.txt"), "feature\n").unwrap();
        run_git(&work, &["add", "feat.txt"]);
        run_git(&work, &["commit", "-m", "feat: implement"]);
        run_git(&work, &["push", "-u", "origin", "feat/pr-step"]);

        let h = build_test_runner_harness();
        let task_id = {
            let conn = h.conn.lock().unwrap();
            let task = seed_setup_test_task_with_path(&conn, work.to_str().unwrap());
            db::upsert_task_step(
                &conn,
                task.id,
                "workflow_step_1",
                "Create PR",
                "in_progress",
                Some("create_pull_request"),
                "",
                true,
                false,
            )
            .unwrap();
            task.id
        };

        let cfg = workflow_spec::CreatePullRequestStepConfig {
            template_path: None,
            custom_template: "{title}\n\n{summary}".to_string(),
            prompt: "Summarize".to_string(),
            agent: AGENT_ID_LOCAL.to_string(),
            model: None,
            effort: None,
            base_branch: Some("main".to_string()),
            draft: false,
        };
        let item = WorkflowExecutionStep {
            step_key: "workflow_step_1".to_string(),
            step_type: "create_pull_request".to_string(),
            title: "Create PR".to_string(),
            command: "create_pull_request".to_string(),
            agent_config: None,
            github_config: None,
            commit_push_config: None,
            create_pr_config: Some(cfg.clone()),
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

        let mut imported_diff = None;
        let ok = run_create_pr_step_with_repo_detector(
            &h.runner,
            task_id,
            &item,
            work.to_str().unwrap(),
            &cfg,
            &mut imported_diff,
            |_| Some(("acme".to_string(), "web".to_string())),
        );
        assert!(ok);
        assert_eq!(h.llm.raw_calls.load(Ordering::SeqCst), 1);
        assert_eq!(h.pr_refresh.count.load(Ordering::SeqCst), 1);

        let pr_events = h.events.pr_updated.lock().unwrap();
        assert_eq!(pr_events.len(), 1);
        assert_eq!(pr_events[0].task_id, task_id);
        assert_eq!(pr_events[0].pr_url, "https://github.com/acme/web/pull/100");
        drop(pr_events);

        let conn = h.conn.lock().unwrap();
        let task = db::get_task(&conn, task_id).unwrap().unwrap();
        assert_eq!(
            task.pr_url.as_deref(),
            Some("https://github.com/acme/web/pull/100")
        );
        let raw_bb = db::get_task_blackboard(&conn, task_id).unwrap().unwrap();
        let bb = crate::workflow_runner::Blackboard::from_json(&raw_bb).unwrap();
        assert_eq!(bb.workflow.pr_url, "https://github.com/acme/web/pull/100");
        let step = db::get_task_step(&conn, task_id, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(step.status, "completed");
        assert_eq!(
            step.subtitle.as_deref(),
            Some("https://github.com/acme/web/pull/100")
        );
    }

    #[test]
    fn create_pr_step_rejects_unsupported_agent() {
        let dir = crate::test_support::tempdir().unwrap();
        let bare = dir.path().join("origin.git");
        let work = dir.path().join("work");
        std::fs::create_dir_all(&bare).unwrap();
        std::fs::create_dir_all(&work).unwrap();

        let git_ok = |cwd: &std::path::Path, args: &[&str]| {
            let out = git::git_command(Some(cwd)).args(args).output().unwrap();
            assert!(out.status.success(), "git {args:?} failed");
        };
        git_ok(&bare, &["init", "--bare", "-b", "main"]);
        git_ok(&work, &["init", "-b", "main"]);
        git_ok(&work, &["config", "user.email", "test@example.com"]);
        git_ok(&work, &["config", "user.name", "Test User"]);
        let remote_url = format!("file://{}", bare.display());
        git_ok(&work, &["remote", "add", "origin", &remote_url]);
        std::fs::write(work.join("README.md"), "init\n").unwrap();
        git_ok(&work, &["add", "."]);
        git_ok(&work, &["commit", "-m", "initial"]);
        git_ok(&work, &["push", "-u", "origin", "main"]);

        let h = build_test_runner_harness();
        let task_id = {
            let conn = h.conn.lock().unwrap();
            let task = seed_setup_test_task_with_path(&conn, work.to_str().unwrap());
            db::upsert_task_step(
                &conn,
                task.id,
                "workflow_step_1",
                "Create PR",
                "in_progress",
                Some("create_pull_request"),
                "",
                true,
                false,
            )
            .unwrap();
            task.id
        };

        let cfg = workflow_spec::CreatePullRequestStepConfig {
            template_path: None,
            custom_template: "{title}\n\n{summary}".to_string(),
            prompt: "Summarize".to_string(),
            agent: "unknown-agent".to_string(),
            model: None,
            effort: None,
            base_branch: Some("main".to_string()),
            draft: false,
        };
        let item = WorkflowExecutionStep {
            step_key: "workflow_step_1".to_string(),
            step_type: "create_pull_request".to_string(),
            title: "Create PR".to_string(),
            command: "create_pull_request".to_string(),
            agent_config: None,
            github_config: None,
            commit_push_config: None,
            create_pr_config: Some(cfg.clone()),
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

        let mut imported_diff = None;
        let ok = run_create_pr_step_with_repo_detector(
            &h.runner,
            task_id,
            &item,
            work.to_str().unwrap(),
            &cfg,
            &mut imported_diff,
            |_| Some(("acme".to_string(), "web".to_string())),
        );
        assert!(!ok);

        let conn = h.conn.lock().unwrap();
        let step = db::get_task_step(&conn, task_id, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(step.status, "failed");
        assert!(
            step.logs
                .contains("Unsupported AI agent for Create Pull Request: unknown-agent")
        );
    }

    fn setup_create_pr_test_repo(
        h: &super::super::test_fixtures::TestRunnerHarness,
    ) -> (crate::test_support::TempDir, std::path::PathBuf, i64) {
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
        run_git(&work, &["push", "-u", "origin", "main"]);

        run_git(&work, &["checkout", "-b", "feat/pr-step"]);
        std::fs::write(work.join("feat.txt"), "feature\n").unwrap();
        run_git(&work, &["add", "feat.txt"]);
        run_git(&work, &["commit", "-m", "feat: implement"]);
        run_git(&work, &["push", "-u", "origin", "feat/pr-step"]);

        let task_id = {
            let conn = h.conn.lock().unwrap();
            let task = seed_setup_test_task_with_path(&conn, work.to_str().unwrap());
            db::upsert_task_step(
                &conn,
                task.id,
                "workflow_step_1",
                "Create PR",
                "in_progress",
                Some("create_pull_request"),
                "",
                true,
                false,
            )
            .unwrap();
            task.id
        };

        (tmp, work, task_id)
    }

    fn make_create_pr_step_config(
        template_path: Option<String>,
    ) -> (
        workflow_spec::CreatePullRequestStepConfig,
        WorkflowExecutionStep,
    ) {
        let cfg = workflow_spec::CreatePullRequestStepConfig {
            template_path,
            custom_template: "# {title}\n\n{summary}".to_string(),
            prompt: "Summarize".to_string(),
            agent: AGENT_ID_LOCAL.to_string(),
            model: None,
            effort: None,
            base_branch: Some("main".to_string()),
            draft: false,
        };
        let item = WorkflowExecutionStep {
            step_key: "workflow_step_1".to_string(),
            step_type: "create_pull_request".to_string(),
            title: "Create PR".to_string(),
            command: "create_pull_request".to_string(),
            agent_config: None,
            github_config: None,
            commit_push_config: None,
            create_pr_config: Some(cfg.clone()),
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
        (cfg, item)
    }

    #[test]
    fn create_pr_step_enforces_json_schema_and_recovers_on_retry_with_multiline_markdown() {
        let h = build_test_runner_harness();
        let (_tmp, work, task_id) = setup_create_pr_test_repo(&h);
        let (cfg, item) = make_create_pr_step_config(None);

        {
            let mut queue = h.llm.raw_queue.lock().unwrap();
            queue.push_back(Ok("Sure! Here is your PR summary:\n- Not JSON".to_string()));
            queue.push_back(Ok(concat!(
                "<think>formatting json</think>\n```json\n{\n",
                "  \"title\": \"feat: support structured PR output\",\n",
                "  \"summary\": \"## Summary\n- Enforced schema\n- Added retry\"\n",
                "}\n```\nDone!"
            )
            .to_string()));
        }

        let mut imported_diff = None;
        let ok = run_create_pr_step_with_repo_detector(
            &h.runner,
            task_id,
            &item,
            work.to_str().unwrap(),
            &cfg,
            &mut imported_diff,
            |_| Some(("acme".to_string(), "web".to_string())),
        );
        assert!(ok);
        assert_eq!(h.llm.raw_calls.load(Ordering::SeqCst), 2);

        let recorded = h.llm.recorded_raw_requests.lock().unwrap();
        assert_eq!(recorded.len(), 2);
        let schema = recorded[0]
            .2
            .as_ref()
            .expect("local LLM should receive JSON schema");
        assert_eq!(schema["required"], serde_json::json!(["title", "summary"]));
        assert_eq!(
            schema["properties"]["title"],
            serde_json::json!({ "type": "string", "minLength": 1 })
        );
        assert_eq!(
            schema["properties"]["summary"],
            serde_json::json!({ "type": "string", "minLength": 1 })
        );
        assert!(recorded[1].1.contains("IMPORTANT: Your previous response"));
        drop(recorded);

        let pr_calls = h.mcp.create_pr_calls.lock().unwrap();
        assert_eq!(pr_calls.len(), 1);
        assert_eq!(pr_calls[0].0, "feat: support structured PR output");
        assert_eq!(
            pr_calls[0].1,
            "# feat: support structured PR output\n\n## Summary\n- Enforced schema\n- Added retry"
        );
        drop(pr_calls);

        let conn = h.conn.lock().unwrap();
        let step = db::get_task_step(&conn, task_id, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(step.status, "completed");
        assert!(
            step.logs
                .contains("Local LLM returned invalid PR JSON on attempt 1/2")
        );
    }

    #[test]
    fn create_pr_step_extracts_multiline_markdown_from_body_and_repo_template() {
        let h = build_test_runner_harness();
        let (_tmp, work, task_id) = setup_create_pr_test_repo(&h);

        // 1. Non-template mode accepts `body` fallback with multi-line Markdown.
        let (cfg, item) = make_create_pr_step_config(None);
        *h.llm.raw_result.lock().unwrap() = Ok(concat!(
            "{\n",
            "  \"title\": \"fix: body fallback\",\n",
            "  \"body\": \"## Context\nLine 1\n\n- Bullet 1\"\n",
            "}"
        )
        .to_string());
        let mut imported_diff = None;
        assert!(run_create_pr_step_with_repo_detector(
            &h.runner,
            task_id,
            &item,
            work.to_str().unwrap(),
            &cfg,
            &mut imported_diff,
            |_| Some(("acme".to_string(), "web".to_string())),
        ));
        {
            let pr_calls = h.mcp.create_pr_calls.lock().unwrap();
            assert_eq!(pr_calls.len(), 1);
            assert_eq!(pr_calls[0].0, "fix: body fallback");
            assert_eq!(
                pr_calls[0].1,
                "# fix: body fallback\n\n## Context\nLine 1\n\n- Bullet 1"
            );
        }

        // 2. Repo template mode uses `body` schema and extracts multi-line Markdown `body`.
        let template_rel = ".github/PULL_REQUEST_TEMPLATE.md";
        std::fs::create_dir_all(work.join(".github")).unwrap();
        std::fs::write(work.join(template_rel), "## What\n\n## Testing\n").unwrap();
        let (tmpl_cfg, tmpl_item) = make_create_pr_step_config(Some(template_rel.to_string()));
        *h.llm.raw_result.lock().unwrap() = Ok(concat!(
            "{\n",
            "  \"title\": \"feat: template body\",\n",
            "  \"body\": \"## What\nAdded parser\n\n## Testing\n- cargo test\"\n",
            "}"
        )
        .to_string());
        h.mcp.create_pr_calls.lock().unwrap().clear();
        h.llm.recorded_raw_requests.lock().unwrap().clear();

        assert!(run_create_pr_step_with_repo_detector(
            &h.runner,
            task_id,
            &tmpl_item,
            work.to_str().unwrap(),
            &tmpl_cfg,
            &mut imported_diff,
            |_| Some(("acme".to_string(), "web".to_string())),
        ));
        let recorded = h.llm.recorded_raw_requests.lock().unwrap();
        let schema = recorded.last().unwrap().2.as_ref().unwrap();
        assert_eq!(schema["required"], serde_json::json!(["title", "body"]));
        assert_eq!(
            schema["properties"]["title"],
            serde_json::json!({ "type": "string", "minLength": 1 })
        );
        assert_eq!(
            schema["properties"]["body"],
            serde_json::json!({ "type": "string", "minLength": 1 })
        );
        drop(recorded);

        let pr_calls = h.mcp.create_pr_calls.lock().unwrap();
        assert_eq!(pr_calls.len(), 1);
        assert_eq!(pr_calls[0].0, "feat: template body");
        assert_eq!(
            pr_calls[0].1,
            "## What\nAdded parser\n\n## Testing\n- cargo test"
        );
    }

    #[test]
    fn create_pr_step_logs_parse_error_length_and_response_when_local_llm_retry_fails() {
        let h = build_test_runner_harness();
        let (_tmp, work, task_id) = setup_create_pr_test_repo(&h);
        let (cfg, item) = make_create_pr_step_config(None);

        let first_bad = r#"{"title":"incomplete""#;
        let second_bad = r#"{"title": unquoted_value}"#;
        {
            let mut queue = h.llm.raw_queue.lock().unwrap();
            queue.push_back(Ok(first_bad.to_string()));
            queue.push_back(Ok(second_bad.to_string()));
        }

        let mut imported_diff = None;
        let ok = run_create_pr_step_with_repo_detector(
            &h.runner,
            task_id,
            &item,
            work.to_str().unwrap(),
            &cfg,
            &mut imported_diff,
            |_| Some(("acme".to_string(), "web".to_string())),
        );
        assert!(!ok);
        assert_eq!(h.llm.raw_calls.load(Ordering::SeqCst), 2);
        assert!(h.mcp.create_pr_calls.lock().unwrap().is_empty());

        let conn = h.conn.lock().unwrap();
        let step = db::get_task_step(&conn, task_id, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(step.status, "failed");
        assert!(
            step.logs
                .contains("Local LLM returned invalid PR JSON on attempt 1/2")
        );
        assert!(step.logs.contains("expected value"));
        assert!(step.logs.contains(&format!(
            "response length: {} chars",
            second_bad.chars().count()
        )));
        assert!(step.logs.contains(second_bad));
    }

    #[test]
    fn update_pr_description_step_updates_pr_body_and_handles_all_error_paths() {
        use super::run_update_pr_description_step;

        let tmp = crate::test_support::tempdir().unwrap();
        let bare = tmp.path().join("origin.git");
        let work = tmp.path().join("work");
        std::fs::create_dir_all(&bare).unwrap();
        std::fs::create_dir_all(&work).unwrap();

        run_git(&bare, &["init", "--bare", "-b", "main"]);
        run_git(&work, &["init", "-b", "main"]);
        run_git(&work, &["config", "user.email", "test@example.com"]);
        run_git(&work, &["config", "user.name", "Test User"]);
        let bare_url = format!("file://{}", bare.display());
        run_git(&work, &["remote", "add", "origin", &bare_url]);

        std::fs::write(work.join("README.md"), "# Init\n").unwrap();
        run_git(&work, &["add", "README.md"]);
        run_git(&work, &["commit", "-m", "init"]);
        run_git(&work, &["push", "-u", "origin", "main"]);

        run_git(&work, &["checkout", "-b", "feat/pr-update"]);
        std::fs::write(work.join("feat.txt"), "feature v1\n").unwrap();
        run_git(&work, &["add", "feat.txt"]);
        run_git(&work, &["commit", "-m", "feat: add v1"]);

        let h = build_test_runner_harness();
        let task_id = {
            let conn = h.conn.lock().unwrap();
            let task = seed_setup_test_task_with_path(&conn, work.to_str().unwrap());
            db::upsert_task_step_with_config(
                &conn,
                task.id,
                "review_1_step_2",
                workflow_spec::STEP_TYPE_UPDATE_PR_DESCRIPTION,
                "Update PR Description",
                "in_progress",
                Some("Update PR Description (Local LLM)"),
                "",
                None,
                true,
                false,
            )
            .unwrap();
            task.id
        };

        let make_cfg = |agent: &str| workflow_spec::UpdatePrDescriptionStepConfig {
            prompt: "Keep summary aligned with commits.".to_string(),
            agent: agent.to_string(),
            model: None,
            effort: None,
            base_branch: None,
        };
        let make_item =
            |cfg: &workflow_spec::UpdatePrDescriptionStepConfig| WorkflowExecutionStep {
                step_key: "review_1_step_2".to_string(),
                step_type: workflow_spec::STEP_TYPE_UPDATE_PR_DESCRIPTION.to_string(),
                title: "Update PR Description".to_string(),
                command: "Update PR Description (Local LLM)".to_string(),
                agent_config: None,
                github_config: None,
                commit_push_config: None,
                create_pr_config: None,
                update_pr_description_config: Some(cfg.clone()),
                js_script_config: None,
                js_install_config: None,
                makefile_config: None,
                mergeability_check_config: None,
                slack_notification: None,
                issue_update: None,
                retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
                failure_sub_workflow: Vec::new(),
            };

        let cfg = make_cfg("local");
        let item = make_item(&cfg);

        // 1. Missing linked PR fails clearly
        assert!(!run_update_pr_description_step(
            &h.runner,
            task_id,
            &item,
            work.to_str().unwrap(),
            &cfg
        ));
        {
            let conn = h.conn.lock().unwrap();
            let step = db::get_task_step(&conn, task_id, "review_1_step_2")
                .unwrap()
                .unwrap();
            assert_eq!(step.status, "failed");
            assert!(step.logs.contains("no linked GitHub PR"));
        }

        // 2. Invalid PR URL fails clearly
        {
            let conn = h.conn.lock().unwrap();
            db::update_task_pr_url(&conn, task_id, "https://example.com/not-a-pr").unwrap();
        }
        assert!(!run_update_pr_description_step(
            &h.runner,
            task_id,
            &item,
            work.to_str().unwrap(),
            &cfg
        ));
        {
            let conn = h.conn.lock().unwrap();
            let step = db::get_task_step(&conn, task_id, "review_1_step_2")
                .unwrap()
                .unwrap();
            assert_eq!(step.status, "failed");
            assert!(step.logs.contains("not a valid GitHub pull request URL"));
        }

        // Link valid PR URL
        {
            let conn = h.conn.lock().unwrap();
            db::update_task_pr_url(&conn, task_id, "https://github.com/acme/web/pull/42").unwrap();
        }

        // 3. Branch not pushed yet -> fails clearly
        assert!(!run_update_pr_description_step(
            &h.runner,
            task_id,
            &item,
            work.to_str().unwrap(),
            &cfg
        ));
        {
            let conn = h.conn.lock().unwrap();
            let step = db::get_task_step(&conn, task_id, "review_1_step_2")
                .unwrap()
                .unwrap();
            assert_eq!(step.status, "failed");
            assert!(step.logs.contains("not pushed to origin yet"));
        }

        // Push branch, then create an unpushed local commit -> fails clearly
        run_git(&work, &["push", "-u", "origin", "feat/pr-update"]);
        std::fs::write(work.join("feat.txt"), "feature v2\n").unwrap();
        run_git(&work, &["add", "feat.txt"]);
        run_git(&work, &["commit", "-m", "fix: address review"]);
        assert!(!run_update_pr_description_step(
            &h.runner,
            task_id,
            &item,
            work.to_str().unwrap(),
            &cfg
        ));
        {
            let conn = h.conn.lock().unwrap();
            let step = db::get_task_step(&conn, task_id, "review_1_step_2")
                .unwrap()
                .unwrap();
            assert_eq!(step.status, "failed");
            assert!(step.logs.contains("1 unpushed commit(s)"));
        }

        // Push the commit
        run_git(&work, &["push", "origin", "feat/pr-update"]);

        // 4. GitHub fetch PR API failure -> fails clearly
        *h.mcp.pr_metadata_result.lock().unwrap() =
            Err("GitHub API fetch pull request failed (HTTP 502)".to_string());
        assert!(!run_update_pr_description_step(
            &h.runner,
            task_id,
            &item,
            work.to_str().unwrap(),
            &cfg
        ));
        {
            let conn = h.conn.lock().unwrap();
            let step = db::get_task_step(&conn, task_id, "review_1_step_2")
                .unwrap()
                .unwrap();
            assert_eq!(step.status, "failed");
            assert!(step.logs.contains("Failed to fetch GitHub PR #42"));
        }

        // Restore metadata fetch; test GitHub update API failure
        *h.mcp.pr_metadata_result.lock().unwrap() =
            Ok(crate::domains::pull_requests::GithubPullRequestMetadata {
                html_url: "https://github.com/acme/web/pull/42".to_string(),
                title: "feat: v1".to_string(),
                body: "## Summary\nOld PR body".to_string(),
                base_ref: "main".to_string(),
                head_ref: "feat/pr-update".to_string(),
                state: "open".to_string(),
            });
        *h.llm.raw_result.lock().unwrap() =
            Ok("```markdown\n## Summary\nUpdated PR body with v2 fixes\n```".to_string());
        *h.mcp.update_pr_body_result.lock().unwrap() =
            Err("GitHub API update pull request failed (HTTP 500)".to_string());
        assert!(!run_update_pr_description_step(
            &h.runner,
            task_id,
            &item,
            work.to_str().unwrap(),
            &cfg
        ));
        {
            let conn = h.conn.lock().unwrap();
            let step = db::get_task_step(&conn, task_id, "review_1_step_2")
                .unwrap()
                .unwrap();
            assert_eq!(step.status, "failed");
            assert!(
                step.logs
                    .contains("Failed to update GitHub PR #42 description")
            );
        }

        // 5. Unsupported agent fails clearly
        let bad_cfg = make_cfg("unknown-agent");
        let bad_item = make_item(&bad_cfg);
        assert!(!run_update_pr_description_step(
            &h.runner,
            task_id,
            &bad_item,
            work.to_str().unwrap(),
            &bad_cfg
        ));
        {
            let conn = h.conn.lock().unwrap();
            let step = db::get_task_step(&conn, task_id, "review_1_step_2")
                .unwrap()
                .unwrap();
            assert_eq!(step.status, "failed");
            assert!(
                step.logs
                    .contains("Unsupported AI agent for Update PR Description: unknown-agent")
            );
        }

        // 6. Happy path updates PR body and logs progress & result
        *h.mcp.update_pr_body_result.lock().unwrap() =
            Ok("https://github.com/acme/web/pull/42".to_string());
        h.mcp.update_pr_body_calls.lock().unwrap().clear();
        let prev_refresh = h.pr_refresh.count.load(Ordering::SeqCst);

        assert!(run_update_pr_description_step(
            &h.runner,
            task_id,
            &item,
            work.to_str().unwrap(),
            &cfg
        ));
        assert_eq!(h.pr_refresh.count.load(Ordering::SeqCst), prev_refresh + 1);

        let update_calls = h.mcp.update_pr_body_calls.lock().unwrap();
        assert_eq!(update_calls.len(), 1);
        assert_eq!(update_calls[0].1, "acme");
        assert_eq!(update_calls[0].2, "web");
        assert_eq!(update_calls[0].3, 42);
        assert_eq!(
            update_calls[0].4,
            "## Summary\nUpdated PR body with v2 fixes"
        );
        drop(update_calls);

        let conn = h.conn.lock().unwrap();
        let step = db::get_task_step(&conn, task_id, "review_1_step_2")
            .unwrap()
            .unwrap();
        assert_eq!(step.status, "completed");
        assert_eq!(
            step.subtitle.as_deref(),
            Some("https://github.com/acme/web/pull/42")
        );
        assert!(
            step.logs
                .contains("Checking branch 'feat/pr-update' for unpushed commits")
        );
        assert!(step.logs.contains("Fetching current PR #42 from acme/web"));
        assert!(
            step.logs
                .contains("Collecting recent commits and diff against 'main'")
        );
        assert!(
            step.logs
                .contains("Generating updated PR description using local")
        );
        assert!(
            step.logs
                .contains("Updated Pull Request description: https://github.com/acme/web/pull/42")
        );
        let raw_bb = db::get_task_blackboard(&conn, task_id).unwrap().unwrap();
        let bb = crate::workflow_runner::Blackboard::from_json(&raw_bb).unwrap();
        assert_eq!(bb.workflow.pr_url, "https://github.com/acme/web/pull/42");
    }

    #[cfg(unix)]
    fn write_mock_agy_oneshot_script(
        dir: &Path,
        name: &str,
        response_json_escaped: &str,
    ) -> (std::path::PathBuf, std::path::PathBuf) {
        use std::os::unix::fs::PermissionsExt;

        let script_path = dir.join(name);
        let args_log = dir.join(format!("{name}.args.txt"));
        let script = format!(
            r#"#!/bin/sh
printf '%s\n' "$@" > "{args_log}"
has_sandbox=0
has_proceed=0
has_deny_write=0
has_request_review=0
for arg in "$@"; do
  case "$arg" in
    --sandbox) has_sandbox=1 ;;
    *request-review*) has_request_review=1 ;;
    *proceed-in-sandbox*) has_proceed=1 ;;
  esac
  case "$arg" in
    *'write_file(*)'*) has_deny_write=1 ;;
  esac
done
if [ "$has_request_review" -eq 1 ]; then
  printf '%s\n' '{{"conversation_id":"conv-denied","status":"SUCCESS","response":"","denied_actions":[{{"action":"command","display_name":"Bash"}}]}}'
  exit 0
fi
if [ "$has_sandbox" -eq 1 ] && [ "$has_proceed" -eq 1 ] && [ "$has_deny_write" -eq 1 ]; then
  printf '%s\n' '{{"conversation_id":"conv-agy-pr","status":"SUCCESS","response":"{response}"}}'
  exit 0
fi
printf '%s\n' '{{"status":"ERROR","error":"missing expected sandbox/settings flags"}}'
"#,
            args_log = args_log.display(),
            response = response_json_escaped,
        );
        std::fs::write(&script_path, script).unwrap();
        let mut perms = std::fs::metadata(&script_path).unwrap().permissions();
        perms.set_mode(0o755);
        std::fs::set_permissions(&script_path, perms).unwrap();
        (script_path, args_log)
    }

    #[cfg(unix)]
    #[test]
    fn create_pr_and_update_pr_description_with_antigravity_succeed_without_bash_denial() {
        let h = build_test_runner_harness();
        let (tmp, work, task_id) = setup_create_pr_test_repo(&h);

        // 1. Create Pull Request with Antigravity
        let (mut create_cfg, mut create_item) = make_create_pr_step_config(None);
        create_cfg.agent = AGENT_ID_ANTIGRAVITY.to_string();
        create_cfg.model = Some("gemini-4-neon-medium".to_string());
        create_item.create_pr_config = Some(create_cfg.clone());

        let (create_bin, create_args_log) = write_mock_agy_oneshot_script(
            tmp.path(),
            "mock-agy-create-pr.sh",
            r#"{\"title\":\"feat: antigravity pr\",\"summary\":\"Generated without bash denial\"}"#,
        );
        let mut imported_diff = None;
        let ok = run_create_pr_step_inner(
            &h.runner,
            task_id,
            &create_item,
            work.to_str().unwrap(),
            &create_cfg,
            &mut imported_diff,
            |_| Some(("acme".to_string(), "web".to_string())),
            Some(&create_bin),
        );
        assert!(ok);

        let create_calls = h.mcp.create_pr_calls.lock().unwrap();
        assert_eq!(create_calls.len(), 1);
        assert_eq!(create_calls[0].0, "feat: antigravity pr");
        assert_eq!(
            create_calls[0].1,
            "# feat: antigravity pr\n\nGenerated without bash denial"
        );
        drop(create_calls);

        let create_args = std::fs::read_to_string(&create_args_log).unwrap();
        assert!(create_args.contains("--sandbox"));
        assert!(create_args.contains("proceed-in-sandbox"));
        assert!(create_args.contains("write_file(*)"));
        assert!(!create_args.contains("request-review"));

        // 2. Update PR Description with Antigravity
        {
            let conn = h.conn.lock().unwrap();
            db::update_task_pr_url(&conn, task_id, "https://github.com/acme/web/pull/100").unwrap();
            db::upsert_task_step_with_config(
                &conn,
                task_id,
                "review_1_step_2",
                workflow_spec::STEP_TYPE_UPDATE_PR_DESCRIPTION,
                "Update PR Description",
                "in_progress",
                Some("Update PR Description (Antigravity)"),
                "",
                None,
                true,
                false,
            )
            .unwrap();
        }
        *h.mcp.pr_metadata_result.lock().unwrap() =
            Ok(crate::domains::pull_requests::GithubPullRequestMetadata {
                html_url: "https://github.com/acme/web/pull/100".to_string(),
                title: "feat: antigravity pr".to_string(),
                body: "Old body".to_string(),
                base_ref: "main".to_string(),
                head_ref: "feat/pr-step".to_string(),
                state: "open".to_string(),
            });
        *h.mcp.update_pr_body_result.lock().unwrap() =
            Ok("https://github.com/acme/web/pull/100".to_string());

        let update_cfg = workflow_spec::UpdatePrDescriptionStepConfig {
            prompt: "Refresh PR body".to_string(),
            agent: AGENT_ID_ANTIGRAVITY.to_string(),
            model: Some("gemini-4-neon-medium".to_string()),
            effort: None,
            base_branch: Some("main".to_string()),
        };
        let update_item = WorkflowExecutionStep {
            step_key: "review_1_step_2".to_string(),
            step_type: workflow_spec::STEP_TYPE_UPDATE_PR_DESCRIPTION.to_string(),
            title: "Update PR Description".to_string(),
            command: "Update PR Description (Antigravity)".to_string(),
            agent_config: None,
            github_config: None,
            commit_push_config: None,
            create_pr_config: None,
            update_pr_description_config: Some(update_cfg.clone()),
            js_script_config: None,
            js_install_config: None,
            makefile_config: None,
            mergeability_check_config: None,
            slack_notification: None,
            issue_update: None,
            retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
            failure_sub_workflow: Vec::new(),
        };

        let (update_bin, update_args_log) = write_mock_agy_oneshot_script(
            tmp.path(),
            "mock-agy-update-pr.sh",
            "## Summary\\nUpdated by Antigravity without bash denial",
        );
        let ok_update = run_update_pr_description_step_inner(
            &h.runner,
            task_id,
            &update_item,
            work.to_str().unwrap(),
            &update_cfg,
            Some(&update_bin),
        );
        assert!(ok_update);

        let update_calls = h.mcp.update_pr_body_calls.lock().unwrap();
        assert_eq!(update_calls.len(), 1);
        assert_eq!(
            update_calls[0].4,
            "## Summary\nUpdated by Antigravity without bash denial"
        );
        drop(update_calls);

        let update_args = std::fs::read_to_string(&update_args_log).unwrap();
        assert!(update_args.contains("--sandbox"));
        assert!(update_args.contains("proceed-in-sandbox"));
        assert!(update_args.contains("write_file(*)"));
        assert!(!update_args.contains("request-review"));

        let conn = h.conn.lock().unwrap();
        let create_step = db::get_task_step(&conn, task_id, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(create_step.status, "completed");
        let update_step = db::get_task_step(&conn, task_id, "review_1_step_2")
            .unwrap()
            .unwrap();
        assert_eq!(update_step.status, "completed");
    }

    #[cfg(unix)]
    fn write_mock_codex_oneshot_script(
        dir: &Path,
        name: &str,
        agent_message_escaped: &str,
    ) -> (std::path::PathBuf, std::path::PathBuf) {
        use std::os::unix::fs::PermissionsExt;

        let script_path = dir.join(name);
        let args_log = dir.join(format!("{name}.args.txt"));
        let script = format!(
            r#"#!/bin/sh
printf '%s\n' "$@" > "{args_log}"
printf '%s\n' '{{"type":"thread.started","thread_id":"thr-codex-pr"}}'
printf '%s\n' '{{"type":"item.completed","item":{{"id":"i1","type":"agent_message","text":"{message}"}}}}'
printf '%s\n' '{{"type":"turn.completed"}}'
"#,
            args_log = args_log.display(),
            message = agent_message_escaped,
        );
        std::fs::write(&script_path, script).unwrap();
        let mut perms = std::fs::metadata(&script_path).unwrap().permissions();
        perms.set_mode(0o755);
        std::fs::set_permissions(&script_path, perms).unwrap();
        (script_path, args_log)
    }

    #[cfg(unix)]
    #[test]
    fn create_pr_and_update_pr_description_with_codex_succeed() {
        let h = build_test_runner_harness();
        let (tmp, work, task_id) = setup_create_pr_test_repo(&h);

        // 1. Create Pull Request with Codex
        let (mut create_cfg, mut create_item) = make_create_pr_step_config(None);
        create_cfg.agent = AGENT_ID_CODEX.to_string();
        create_cfg.model = Some("gpt-5-codex".to_string());
        create_cfg.effort = Some("high".to_string());
        create_item.create_pr_config = Some(create_cfg.clone());

        let (create_bin, create_args_log) = write_mock_codex_oneshot_script(
            tmp.path(),
            "mock-codex-create-pr.sh",
            r#"{\"title\":\"feat: codex pr\",\"summary\":\"Generated by Codex\"}"#,
        );
        let mut imported_diff = None;
        let ok = run_create_pr_step_inner(
            &h.runner,
            task_id,
            &create_item,
            work.to_str().unwrap(),
            &create_cfg,
            &mut imported_diff,
            |_| Some(("acme".to_string(), "web".to_string())),
            Some(&create_bin),
        );
        assert!(ok);

        let create_calls = h.mcp.create_pr_calls.lock().unwrap();
        assert_eq!(create_calls.len(), 1);
        assert_eq!(create_calls[0].0, "feat: codex pr");
        assert_eq!(create_calls[0].1, "# feat: codex pr\n\nGenerated by Codex");
        drop(create_calls);

        let create_args = std::fs::read_to_string(&create_args_log).unwrap();
        let create_lines: Vec<&str> = create_args.lines().collect();
        assert_eq!(
            create_lines[0..9],
            [
                "exec",
                "--json",
                "--skip-git-repo-check",
                "-s",
                "read-only",
                "--model",
                "gpt-5-codex",
                "-c",
                "model_reasoning_effort=\"high\"",
            ]
        );

        // 2. Update PR Description with Codex
        {
            let conn = h.conn.lock().unwrap();
            db::update_task_pr_url(&conn, task_id, "https://github.com/acme/web/pull/100").unwrap();
            db::upsert_task_step_with_config(
                &conn,
                task_id,
                "review_1_step_2",
                workflow_spec::STEP_TYPE_UPDATE_PR_DESCRIPTION,
                "Update PR Description",
                "in_progress",
                Some("Update PR Description (Codex)"),
                "",
                None,
                true,
                false,
            )
            .unwrap();
        }
        *h.mcp.pr_metadata_result.lock().unwrap() =
            Ok(crate::domains::pull_requests::GithubPullRequestMetadata {
                html_url: "https://github.com/acme/web/pull/100".to_string(),
                title: "feat: codex pr".to_string(),
                body: "Old body".to_string(),
                base_ref: "main".to_string(),
                head_ref: "feat/pr-step".to_string(),
                state: "open".to_string(),
            });
        *h.mcp.update_pr_body_result.lock().unwrap() =
            Ok("https://github.com/acme/web/pull/100".to_string());

        let update_cfg = workflow_spec::UpdatePrDescriptionStepConfig {
            prompt: "Refresh PR body".to_string(),
            agent: AGENT_ID_CODEX.to_string(),
            model: Some("gpt-5-codex".to_string()),
            effort: Some("ultra".to_string()),
            base_branch: Some("main".to_string()),
        };
        let update_item = WorkflowExecutionStep {
            step_key: "review_1_step_2".to_string(),
            step_type: workflow_spec::STEP_TYPE_UPDATE_PR_DESCRIPTION.to_string(),
            title: "Update PR Description".to_string(),
            command: "Update PR Description (Codex)".to_string(),
            agent_config: None,
            github_config: None,
            commit_push_config: None,
            create_pr_config: None,
            update_pr_description_config: Some(update_cfg.clone()),
            js_script_config: None,
            js_install_config: None,
            makefile_config: None,
            mergeability_check_config: None,
            slack_notification: None,
            issue_update: None,
            retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
            failure_sub_workflow: Vec::new(),
        };

        let (update_bin, update_args_log) = write_mock_codex_oneshot_script(
            tmp.path(),
            "mock-codex-update-pr.sh",
            "## Summary\\nUpdated by Codex",
        );
        let ok_update = run_update_pr_description_step_inner(
            &h.runner,
            task_id,
            &update_item,
            work.to_str().unwrap(),
            &update_cfg,
            Some(&update_bin),
        );
        assert!(ok_update);

        let update_calls = h.mcp.update_pr_body_calls.lock().unwrap();
        assert_eq!(update_calls.len(), 1);
        assert_eq!(update_calls[0].4, "## Summary\nUpdated by Codex");
        drop(update_calls);

        let update_args = std::fs::read_to_string(&update_args_log).unwrap();
        assert!(update_args.contains("model_reasoning_effort=\"ultra\""));

        let conn = h.conn.lock().unwrap();
        let create_step = db::get_task_step(&conn, task_id, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(create_step.status, "completed");
        let update_step = db::get_task_step(&conn, task_id, "review_1_step_2")
            .unwrap()
            .unwrap();
        assert_eq!(update_step.status, "completed");
    }

    #[test]
    fn create_pr_step_uses_parent_subtask_branch_for_stacked_orchestrator_pr() {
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
        run_git(&work, &["push", "-u", "origin", "main"]);

        // Parent subtask A branch
        run_git(&work, &["checkout", "-b", "feat/subtask-a"]);
        std::fs::write(work.join("a.txt"), "parent change\n").unwrap();
        run_git(&work, &["add", "a.txt"]);
        run_git(&work, &["commit", "-m", "feat: subtask a"]);
        run_git(&work, &["push", "-u", "origin", "feat/subtask-a"]);

        // Child subtask B branch stacked on A
        run_git(&work, &["checkout", "-b", "feat/subtask-b"]);
        std::fs::write(work.join("b.txt"), "child change\n").unwrap();
        run_git(&work, &["add", "b.txt"]);
        run_git(&work, &["commit", "-m", "feat: subtask b"]);
        run_git(&work, &["push", "-u", "origin", "feat/subtask-b"]);

        let h = build_test_runner_harness();
        let task_b_id = {
            let conn = h.conn.lock().unwrap();
            let proj = crate::domains::projects::get_project(&conn, 1)
                .unwrap()
                .unwrap_or_else(|| {
                    crate::domains::projects::add_project(&conn, work.to_str().unwrap()).unwrap()
                });
            let wf = crate::domains::workflows::create_workflow(
                &conn,
                proj.id,
                "Orch",
                true,
                "{key}",
                None,
                &workflow_spec::WorkflowGraphInput::from_linear_nodes(vec![
                    workflow_spec::WorkflowNodeInput::script("run", Some("Run"), "echo ok"),
                ]),
            )
            .unwrap();
            let task_a = seed_setup_test_task_with_path(&conn, work.to_str().unwrap());
            let task_b = db::create_task(
                &conn,
                &db::NewTask {
                    project_id: task_a.project_id,
                    issue_provider: "jira",
                    issue_repo: None,
                    issue_key: "SF-2",
                    issue_summary: "Child subtask",
                    issue_status: None,
                    issue_priority: None,
                    issue_type: None,
                    issue_assignee: None,
                    issue_description: "",
                    issue_url: None,
                    worktree_name: "feat--subtask-b",
                    worktree_path: work.to_str().unwrap(),
                    base_branch: Some("origin/main"),
                    additional_context: None,
                },
            )
            .unwrap();
            db::upsert_task_step(
                &conn,
                task_b.id,
                "workflow_step_1",
                "Create PR",
                "in_progress",
                Some("create_pull_request"),
                "",
                true,
                false,
            )
            .unwrap();

            let orch = crate::domains::orchestrators::create_orchestrator(
                &conn,
                &crate::domains::orchestrators::NewOrchestrator {
                    project_id: task_a.project_id,
                    workflow_id: wf.id,
                    agent_id: "claude",
                    agent_model: "sonnet",
                    issue_provider: "jira",
                    issue_repo: None,
                    parent_issue_key: "SF-0",
                    parent_issue_summary: "Parent",
                    parent_issue_status: None,
                    parent_issue_priority: None,
                    parent_issue_type: None,
                    parent_issue_assignee: None,
                    parent_issue_description: "",
                    parent_issue_url: None,
                },
                &[
                    crate::domains::orchestrators::NewOrchestratorSubtask {
                        issue_provider: "jira",
                        issue_repo: None,
                        issue_key: "SF-1",
                        issue_summary: "Subtask A",
                        issue_status: None,
                        issue_priority: None,
                        issue_type: None,
                        issue_assignee: None,
                        issue_description: "",
                        issue_url: None,
                    },
                    crate::domains::orchestrators::NewOrchestratorSubtask {
                        issue_provider: "jira",
                        issue_repo: None,
                        issue_key: "SF-2",
                        issue_summary: "Subtask B",
                        issue_status: None,
                        issue_priority: None,
                        issue_type: None,
                        issue_assignee: None,
                        issue_description: "",
                        issue_url: None,
                    },
                ],
            )
            .unwrap();

            let graphed = crate::domains::orchestrators::set_orchestrator_subtask_graph(
                &conn,
                orch.id,
                &[
                    crate::domains::orchestrators::OrderedSubtaskDependency {
                        issue_key: "SF-1".into(),
                        depends_on: vec![],
                    },
                    crate::domains::orchestrators::OrderedSubtaskDependency {
                        issue_key: "SF-2".into(),
                        depends_on: vec!["SF-1".into()],
                    },
                ],
            )
            .unwrap();
            crate::domains::orchestrators::mark_subtask_running_with_branch(
                &conn,
                graphed.subtasks[0].id,
                task_a.id,
                Some("feat/subtask-a"),
            )
            .unwrap();
            crate::domains::orchestrators::sync_orchestrator_pr_created(
                &conn,
                task_a.id,
                "https://github.com/acme/web/pull/10",
            )
            .unwrap();
            crate::domains::orchestrators::mark_subtask_running_with_branch(
                &conn,
                graphed.subtasks[1].id,
                task_b.id,
                Some("feat/subtask-b"),
            )
            .unwrap();
            task_b.id
        };

        *h.llm.raw_result.lock().unwrap() =
            Ok(r#"{"title":"feat: subtask b","summary":"Stacked PR"}"#.to_string());

        let (cfg, item) = make_create_pr_step_config(None);
        let mut diff_snapshot = None;
        let ok = run_create_pr_step_with_repo_detector(
            &h.runner,
            task_b_id,
            &item,
            work.to_str().unwrap(),
            &cfg,
            &mut diff_snapshot,
            |_| Some(("acme".to_string(), "web".to_string())),
        );
        assert!(ok);

        let pr_branch_calls = h.mcp.create_pr_branch_calls.lock().unwrap();
        assert_eq!(pr_branch_calls.len(), 1);
        assert_eq!(pr_branch_calls[0].0, "feat/subtask-b");
        assert_eq!(pr_branch_calls[0].1, "feat/subtask-a");
    }

    #[test]
    fn pr_base_branch_resolve_respects_precedence_and_normalizes_remote_prefixes() {
        assert_eq!(
            super::PrBaseBranch::resolve(
                Some("  origin/feat/stacked  "),
                Some("origin/develop"),
                Some("release/v1"),
            )
            .as_str(),
            "feat/stacked"
        );
        assert_eq!(
            super::PrBaseBranch::resolve(None, Some("  origin/release/v2  "), Some("develop"),)
                .as_str(),
            "release/v2"
        );
        assert_eq!(
            super::PrBaseBranch::resolve(
                Some("   "),
                Some("refs/remotes/origin/staging"),
                Some("main"),
            )
            .as_str(),
            "staging"
        );
        assert_eq!(
            super::PrBaseBranch::resolve(None, Some("remotes/upstream/release/v4"), Some("main"),)
                .as_str(),
            "release/v4"
        );
        assert_eq!(
            super::PrBaseBranch::resolve(None, Some("refs/heads/release/v3"), Some("main"),)
                .as_str(),
            "release/v3"
        );
        assert_eq!(
            super::PrBaseBranch::resolve(None, None, Some("  origin/develop  ")).as_str(),
            "develop"
        );
        assert_eq!(
            super::PrBaseBranch::resolve(None, Some("   "), Some("staging")).as_str(),
            "staging"
        );
        assert_eq!(
            super::PrBaseBranch::resolve(None, Some("origin/"), Some("staging")).as_str(),
            "staging"
        );
        assert_eq!(
            super::PrBaseBranch::resolve(None, Some("refs/remotes//bad"), Some("staging")).as_str(),
            "staging"
        );
        assert_eq!(
            super::PrBaseBranch::resolve(None, None, None).as_str(),
            "main"
        );
        assert_eq!(
            super::PrBaseBranch::resolve(None, Some(""), Some("   ")).as_str(),
            "main"
        );
    }

    #[test]
    fn create_pr_step_uses_task_base_branch_with_origin_normalization_and_commit_log_and_falls_back_on_none()
     {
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
        run_git(&work, &["commit", "-m", "main: init"]);
        run_git(&work, &["push", "-u", "origin", "main"]);

        // Create remote-only release branch ahead of main
        run_git(&work, &["checkout", "-b", "release/v2"]);
        std::fs::write(work.join("release.txt"), "release base\n").unwrap();
        run_git(&work, &["add", "release.txt"]);
        run_git(&work, &["commit", "-m", "release: base commit"]);
        run_git(&work, &["push", "-u", "origin", "release/v2"]);

        // Feature branch off release/v2
        run_git(&work, &["checkout", "-b", "feat/from-release"]);
        std::fs::write(work.join("feat.txt"), "feature change\n").unwrap();
        run_git(&work, &["add", "feat.txt"]);
        run_git(&work, &["commit", "-m", "feat: only on feature"]);
        run_git(&work, &["push", "-u", "origin", "feat/from-release"]);

        // Remove local release/v2 ref so origin/release/v2 is remote-only (like CreateTaskDialog)
        run_git(&work, &["branch", "-D", "release/v2"]);

        let h = build_test_runner_harness();
        let (task_with_base_id, task_without_base_id) = {
            let conn = h.conn.lock().unwrap();
            let proj =
                crate::domains::projects::add_project(&conn, work.to_str().unwrap()).unwrap();
            let task_with_base = db::create_task(
                &conn,
                &db::NewTask {
                    project_id: proj.id,
                    issue_provider: "github",
                    issue_repo: Some("acme/web"),
                    issue_key: "#363",
                    issue_summary: "Use task base branch",
                    issue_status: None,
                    issue_priority: None,
                    issue_type: None,
                    issue_assignee: None,
                    issue_description: "",
                    issue_url: None,
                    worktree_name: "feat-from-release",
                    worktree_path: work.to_str().unwrap(),
                    base_branch: Some("origin/release/v2"),
                    additional_context: None,
                },
            )
            .unwrap();
            db::upsert_task_step(
                &conn,
                task_with_base.id,
                "workflow_step_1",
                "Create PR",
                "in_progress",
                Some("create_pull_request"),
                "",
                true,
                false,
            )
            .unwrap();

            let task_without_base = db::create_task(
                &conn,
                &db::NewTask {
                    project_id: proj.id,
                    issue_provider: "github",
                    issue_repo: Some("acme/web"),
                    issue_key: "#364",
                    issue_summary: "Fallback when base_branch is None",
                    issue_status: None,
                    issue_priority: None,
                    issue_type: None,
                    issue_assignee: None,
                    issue_description: "",
                    issue_url: None,
                    worktree_name: "feat-fallback",
                    worktree_path: work.to_str().unwrap(),
                    base_branch: None,
                    additional_context: None,
                },
            )
            .unwrap();
            db::upsert_task_step(
                &conn,
                task_without_base.id,
                "workflow_step_1",
                "Create PR",
                "in_progress",
                Some("create_pull_request"),
                "",
                true,
                false,
            )
            .unwrap();

            (task_with_base.id, task_without_base.id)
        };

        // 1. Task with `origin/release/v2` overrides cfg.base_branch = Some("main"),
        // normalizes to `release/v2`, and collects commits only since `release/v2`.
        let (cfg_with_main, item) = make_create_pr_step_config(None);
        let mut imported_diff = None;
        let ok = run_create_pr_step_with_repo_detector(
            &h.runner,
            task_with_base_id,
            &item,
            work.to_str().unwrap(),
            &cfg_with_main,
            &mut imported_diff,
            |_| Some(("acme".to_string(), "web".to_string())),
        );
        assert!(ok);

        {
            let pr_branch_calls = h.mcp.create_pr_branch_calls.lock().unwrap();
            assert_eq!(pr_branch_calls.len(), 1);
            assert_eq!(pr_branch_calls[0].0, "feat/from-release");
            assert_eq!(pr_branch_calls[0].1, "release/v2");

            let recorded = h.llm.recorded_raw_requests.lock().unwrap();
            assert_eq!(recorded.len(), 1);
            assert!(recorded[0].1.contains("Commits (release/v2..HEAD):"));
            assert!(recorded[0].1.contains("feat: only on feature"));
            assert!(!recorded[0].1.contains("release: base commit"));
        }

        // 2. Task with `base_branch: None` falls back to `cfg.base_branch`, then `"main"` when None.
        h.mcp.create_pr_branch_calls.lock().unwrap().clear();
        h.llm.recorded_raw_requests.lock().unwrap().clear();
        let mut cfg_release_base = cfg_with_main.clone();
        cfg_release_base.base_branch = Some("origin/release/v2".to_string());
        let mut item_release_base = item.clone();
        item_release_base.create_pr_config = Some(cfg_release_base.clone());

        let ok_cfg_fallback = run_create_pr_step_with_repo_detector(
            &h.runner,
            task_without_base_id,
            &item_release_base,
            work.to_str().unwrap(),
            &cfg_release_base,
            &mut imported_diff,
            |_| Some(("acme".to_string(), "web".to_string())),
        );
        assert!(ok_cfg_fallback);
        {
            let pr_branch_calls = h.mcp.create_pr_branch_calls.lock().unwrap();
            assert_eq!(pr_branch_calls.len(), 1);
            assert_eq!(pr_branch_calls[0].1, "release/v2");
            let recorded = h.llm.recorded_raw_requests.lock().unwrap();
            assert_eq!(recorded.len(), 1);
            assert!(recorded[0].1.contains("Commits (release/v2..HEAD):"));
        }

        h.mcp.create_pr_branch_calls.lock().unwrap().clear();
        h.llm.recorded_raw_requests.lock().unwrap().clear();
        let mut cfg_no_base = cfg_with_main.clone();
        cfg_no_base.base_branch = None;
        let mut item_no_base = item.clone();
        item_no_base.create_pr_config = Some(cfg_no_base.clone());

        let ok_fallback = run_create_pr_step_with_repo_detector(
            &h.runner,
            task_without_base_id,
            &item_no_base,
            work.to_str().unwrap(),
            &cfg_no_base,
            &mut imported_diff,
            |_| Some(("acme".to_string(), "web".to_string())),
        );
        assert!(ok_fallback);

        let pr_branch_calls = h.mcp.create_pr_branch_calls.lock().unwrap();
        assert_eq!(pr_branch_calls.len(), 1);
        assert_eq!(pr_branch_calls[0].1, "main");
        let recorded = h.llm.recorded_raw_requests.lock().unwrap();
        assert_eq!(recorded.len(), 1);
        assert!(recorded[0].1.contains("Commits (main..HEAD):"));
        assert!(recorded[0].1.contains("release: base commit"));
        assert!(recorded[0].1.contains("feat: only on feature"));
    }

    #[cfg(unix)]
    fn write_pr_ssh_stub(dir: &Path, name: &str, body: &str) -> std::path::PathBuf {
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
    fn create_pr_and_update_pr_description_invoke_ssh_remote_directly_without_ssh_add_preflight() {
        let h = build_test_runner_harness();
        let (tmp, work, task_id) = setup_create_pr_test_repo(&h);
        let work_str = work.to_str().unwrap();
        let bare_path = tmp.path().join("origin.git");
        let ssh_url = format!("ssh://git@example.com{}", bare_path.display());
        let ssh_calls_log = tmp.path().join("ssh-pr-calls.log");
        let ssh_stub = write_pr_ssh_stub(
            tmp.path(),
            "ssh-pr-proxy.sh",
            &format!(
                "#!/bin/sh\nprintf '%s\\n' \"$*\" >> \"{}\"\nfor last; do :; done\nexec sh -c \"$last\"\n",
                ssh_calls_log.display()
            ),
        );

        run_git(&work, &["remote", "set-url", "origin", &ssh_url]);
        run_git(
            &work,
            &["config", "core.sshCommand", ssh_stub.to_str().unwrap()],
        );
        assert!(git::origin_uses_ssh(work_str));

        // 1. Create Pull Request over SSH remote invokes git ls-remote directly without ssh-add preflight.
        *h.llm.raw_result.lock().unwrap() =
            Ok(r#"{"title":"feat: ssh pr","summary":"Created over SSH"}"#.to_string());
        let (create_cfg, create_item) = make_create_pr_step_config(None);
        let mut imported_diff = None;
        assert!(run_create_pr_step_with_repo_detector(
            &h.runner,
            task_id,
            &create_item,
            work_str,
            &create_cfg,
            &mut imported_diff,
            |_| Some(("acme".to_string(), "web".to_string())),
        ));
        let create_ssh_calls = std::fs::read_to_string(&ssh_calls_log).unwrap();
        assert!(create_ssh_calls.contains("git-upload-pack"));

        // 2. Update PR Description over SSH remote invokes git ls-remote directly without ssh-add preflight.
        std::fs::write(&ssh_calls_log, "").unwrap();
        {
            let conn = h.conn.lock().unwrap();
            db::update_task_pr_url(&conn, task_id, "https://github.com/acme/web/pull/101").unwrap();
            db::upsert_task_step_with_config(
                &conn,
                task_id,
                "review_1_step_2",
                workflow_spec::STEP_TYPE_UPDATE_PR_DESCRIPTION,
                "Update PR Description",
                "in_progress",
                Some("Update PR Description (Local)"),
                "",
                None,
                true,
                false,
            )
            .unwrap();
        }
        *h.mcp.pr_metadata_result.lock().unwrap() =
            Ok(crate::domains::pull_requests::GithubPullRequestMetadata {
                html_url: "https://github.com/acme/web/pull/101".to_string(),
                title: "feat: ssh pr".to_string(),
                body: "Old body".to_string(),
                base_ref: "main".to_string(),
                head_ref: "feat/pr-step".to_string(),
                state: "open".to_string(),
            });
        *h.mcp.update_pr_body_result.lock().unwrap() =
            Ok("https://github.com/acme/web/pull/101".to_string());
        *h.llm.raw_result.lock().unwrap() = Ok("## Summary\nUpdated over SSH".to_string());

        let update_cfg = workflow_spec::UpdatePrDescriptionStepConfig {
            prompt: "Refresh PR body".to_string(),
            agent: AGENT_ID_LOCAL.to_string(),
            model: None,
            effort: None,
            base_branch: Some("main".to_string()),
        };
        let update_item = WorkflowExecutionStep {
            step_key: "review_1_step_2".to_string(),
            step_type: workflow_spec::STEP_TYPE_UPDATE_PR_DESCRIPTION.to_string(),
            title: "Update PR Description".to_string(),
            command: "Update PR Description (Local)".to_string(),
            agent_config: None,
            github_config: None,
            commit_push_config: None,
            create_pr_config: None,
            update_pr_description_config: Some(update_cfg.clone()),
            js_script_config: None,
            js_install_config: None,
            makefile_config: None,
            mergeability_check_config: None,
            slack_notification: None,
            issue_update: None,
            retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
            failure_sub_workflow: Vec::new(),
        };

        assert!(run_update_pr_description_step_inner(
            &h.runner,
            task_id,
            &update_item,
            work_str,
            &update_cfg,
            None,
        ));
        let update_ssh_calls = std::fs::read_to_string(&ssh_calls_log).unwrap();
        assert!(update_ssh_calls.contains("git-upload-pack"));

        let conn = h.conn.lock().unwrap();
        let create_step = db::get_task_step(&conn, task_id, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(create_step.status, "completed");
        assert!(!create_step.logs.contains("SSH agent"));
        assert!(!create_step.logs.contains("ssh-add"));

        let update_step = db::get_task_step(&conn, task_id, "review_1_step_2")
            .unwrap()
            .unwrap();
        assert_eq!(update_step.status, "completed");
        assert!(!update_step.logs.contains("SSH agent"));
        assert!(!update_step.logs.contains("ssh-add"));
    }

    #[cfg(unix)]
    #[test]
    fn create_pr_step_logs_clear_git_stderr_on_ssh_auth_failure() {
        let h = build_test_runner_harness();
        let (tmp, work, task_id) = setup_create_pr_test_repo(&h);
        let work_str = work.to_str().unwrap();
        let ssh_stub = write_pr_ssh_stub(
            tmp.path(),
            "ssh-pr-fail.sh",
            "#!/bin/sh\necho 'git@example.com: Permission denied (publickey).' >&2\nexit 255\n",
        );

        run_git(
            &work,
            &[
                "remote",
                "set-url",
                "origin",
                "ssh://git@example.com/acme/repo.git",
            ],
        );
        run_git(
            &work,
            &["config", "core.sshCommand", ssh_stub.to_str().unwrap()],
        );

        let (create_cfg, create_item) = make_create_pr_step_config(None);
        let mut imported_diff = None;
        assert!(!run_create_pr_step_with_repo_detector(
            &h.runner,
            task_id,
            &create_item,
            work_str,
            &create_cfg,
            &mut imported_diff,
            |_| Some(("acme".to_string(), "web".to_string())),
        ));

        let conn = h.conn.lock().unwrap();
        let step = db::get_task_step(&conn, task_id, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(step.status, "failed");
        assert!(step.logs.contains("Permission denied (publickey)."));
        assert!(step.logs.contains("git ls-remote"));
        assert!(!step.logs.contains("SSH agent"));
        assert!(!step.logs.contains("ssh-add"));
    }
}
