use super::engine::{WorkflowExecutionStep, WorkflowRunner};
use crate::domains::workflows as workflow_spec;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;

pub(crate) fn login_shell() -> &'static str {
    if Path::new("/bin/zsh").exists() {
        "/bin/zsh"
    } else {
        "/bin/sh"
    }
}

pub(crate) fn resolve_worktree_cwd_path(
    worktree_path: &str,
    raw_cwd: &str,
) -> Result<String, String> {
    let rel = raw_cwd.trim();
    let target_dir = if rel.is_empty() || rel == "." {
        PathBuf::from(worktree_path)
    } else {
        if rel.split('/').any(|seg| seg == "..") || Path::new(rel).is_absolute() {
            return Err(format!("Invalid working directory: {rel}"));
        }
        PathBuf::from(worktree_path).join(rel)
    };

    if !target_dir.is_dir() {
        return Err(format!(
            "Working directory does not exist: {}",
            target_dir.display()
        ));
    }

    Ok(target_dir.to_string_lossy().to_string())
}

const MAX_CAPTURED_SCRIPT_OUTPUT_BYTES: usize = 64 * 1024;

fn append_captured_output(buf: &mut String, chunk: &str) {
    if chunk.is_empty() {
        return;
    }
    buf.push_str(chunk);
    if buf.len() > MAX_CAPTURED_SCRIPT_OUTPUT_BYTES {
        let mut trim_from = buf.len() - MAX_CAPTURED_SCRIPT_OUTPUT_BYTES;
        while trim_from < buf.len() && !buf.is_char_boundary(trim_from) {
            trim_from += 1;
        }
        buf.drain(..trim_from);
    }
}

pub(crate) fn resolve_worktree_cwd_attempt(
    runner: &WorkflowRunner,
    task_id: i64,
    item: &WorkflowExecutionStep,
    worktree_path: &str,
    raw_cwd: &str,
    finish_on_failure: bool,
) -> Result<String, String> {
    match resolve_worktree_cwd_path(worktree_path, raw_cwd) {
        Ok(path) => Ok(path),
        Err(msg) => {
            let log_line = format!("{msg}\n");
            runner.emit_and_append_log(task_id, &item.step_key, &log_line);
            if finish_on_failure {
                runner.finish_step(task_id, &item.step_key, "failed", Some(&item.command));
            }
            Err(log_line)
        }
    }
}

pub(crate) fn resolve_worktree_cwd(
    runner: &WorkflowRunner,
    task_id: i64,
    item: &WorkflowExecutionStep,
    worktree_path: &str,
    raw_cwd: &str,
) -> Option<String> {
    resolve_worktree_cwd_attempt(runner, task_id, item, worktree_path, raw_cwd, true).ok()
}

pub(crate) fn run_js_script_step_attempt(
    runner: &WorkflowRunner,
    task_id: i64,
    item: &WorkflowExecutionStep,
    worktree_path: &str,
    cfg: &workflow_spec::JsScriptStepConfig,
    finish_on_failure: bool,
) -> (bool, String) {
    let target_cwd = match resolve_worktree_cwd_attempt(
        runner,
        task_id,
        item,
        worktree_path,
        &cfg.cwd,
        finish_on_failure,
    ) {
        Ok(cwd) => cwd,
        Err(err_output) => return (false, err_output),
    };
    let cmd = workflow_spec::build_js_script_shell_command(cfg);
    run_shell_command_for_step_attempt(
        runner,
        task_id,
        &item.step_key,
        &target_cwd,
        &cmd,
        finish_on_failure,
    )
}

pub(crate) fn run_js_install_step(
    runner: &WorkflowRunner,
    task_id: i64,
    item: &WorkflowExecutionStep,
    worktree_path: &str,
    cfg: &workflow_spec::JsInstallStepConfig,
) -> bool {
    let Some(target_cwd) = resolve_worktree_cwd(runner, task_id, item, worktree_path, &cfg.cwd)
    else {
        return false;
    };
    let cmd = workflow_spec::build_js_install_shell_command(cfg);
    run_shell_command_for_step(runner, task_id, &item.step_key, &target_cwd, &cmd)
}

pub(crate) fn resolve_make_binary() -> Option<PathBuf> {
    crate::domains::agents::resolve_cli_binary("make").or_else(|| {
        [
            "/usr/bin/make",
            "/opt/homebrew/bin/make",
            "/usr/local/bin/make",
        ]
        .into_iter()
        .map(PathBuf::from)
        .find(|p| crate::domains::agents::is_executable_file(p))
    })
}

fn fail_makefile_step_attempt(
    runner: &WorkflowRunner,
    task_id: i64,
    item: &WorkflowExecutionStep,
    msg: &str,
    finish_on_failure: bool,
) -> (bool, String) {
    let log_line = format!("{msg}\n");
    runner.emit_and_append_log(task_id, &item.step_key, &log_line);
    if finish_on_failure {
        runner.finish_step(task_id, &item.step_key, "failed", Some(&item.command));
    }
    (false, log_line)
}

pub(crate) fn run_makefile_step_attempt(
    runner: &WorkflowRunner,
    task_id: i64,
    item: &WorkflowExecutionStep,
    worktree_path: &str,
    cfg: &workflow_spec::MakefileStepConfig,
    finish_on_failure: bool,
) -> (bool, String) {
    let make_bin = resolve_make_binary();
    run_makefile_step_with_bin_attempt(
        runner,
        task_id,
        item,
        worktree_path,
        cfg,
        make_bin.as_deref(),
        finish_on_failure,
    )
}

#[cfg(test)]
pub(crate) fn run_makefile_step(
    runner: &WorkflowRunner,
    task_id: i64,
    item: &WorkflowExecutionStep,
    worktree_path: &str,
    cfg: &workflow_spec::MakefileStepConfig,
) -> bool {
    run_makefile_step_attempt(runner, task_id, item, worktree_path, cfg, true).0
}

#[cfg(test)]
pub(crate) fn run_makefile_step_with_bin(
    runner: &WorkflowRunner,
    task_id: i64,
    item: &WorkflowExecutionStep,
    worktree_path: &str,
    cfg: &workflow_spec::MakefileStepConfig,
    make_bin: Option<&Path>,
) -> bool {
    run_makefile_step_with_bin_attempt(runner, task_id, item, worktree_path, cfg, make_bin, true).0
}

pub(crate) fn run_makefile_step_with_bin_attempt(
    runner: &WorkflowRunner,
    task_id: i64,
    item: &WorkflowExecutionStep,
    worktree_path: &str,
    cfg: &workflow_spec::MakefileStepConfig,
    make_bin: Option<&Path>,
    finish_on_failure: bool,
) -> (bool, String) {
    let makefile_path = match workflow_spec::normalize_relative_makefile_path(
        &cfg.makefile_path,
        "Makefile step",
        0,
    ) {
        Ok(p) => p,
        Err(err) => {
            return fail_makefile_step_attempt(runner, task_id, item, &err, finish_on_failure);
        }
    };

    let target = cfg.target.trim();
    if target.is_empty() {
        return fail_makefile_step_attempt(
            runner,
            task_id,
            item,
            "Makefile target cannot be empty.",
            finish_on_failure,
        );
    }

    let (rel_dir, filename) = workflow_spec::split_makefile_path(&makefile_path);
    let target_cwd = match resolve_worktree_cwd_path(worktree_path, rel_dir) {
        Ok(dir) => dir,
        Err(err) => {
            return fail_makefile_step_attempt(runner, task_id, item, &err, finish_on_failure);
        }
    };

    let makefile_full = Path::new(&target_cwd).join(filename);
    if !makefile_full.is_file() {
        return fail_makefile_step_attempt(
            runner,
            task_id,
            item,
            &format!("Makefile not found in worktree: {makefile_path}"),
            finish_on_failure,
        );
    }

    let Some(bin) = make_bin.filter(|p| crate::domains::agents::is_executable_file(p)) else {
        return fail_makefile_step_attempt(
            runner,
            task_id,
            item,
            "GNU Make (`make`) is not available on the host system. Please install `make` and ensure it is in your PATH.",
            finish_on_failure,
        );
    };

    let normalized_cfg = workflow_spec::MakefileStepConfig {
        makefile_path: makefile_path.clone(),
        target: target.to_string(),
        args: cfg.args.trim().to_string(),
    };
    let exec_cmd = workflow_spec::build_makefile_exec_command(&normalized_cfg);
    let escaped_bin = workflow_spec::shell_escape_token(&bin.to_string_lossy());
    let shell_cmd = match exec_cmd.strip_prefix("make ") {
        Some(rest) => format!("{escaped_bin} {rest}"),
        None => exec_cmd,
    };
    let cmd_label = workflow_spec::build_makefile_shell_command(&normalized_cfg);
    let command = build_login_shell_command(&target_cwd, &shell_cmd);
    stream_command_for_step_attempt(
        runner,
        task_id,
        &item.step_key,
        &cmd_label,
        command,
        finish_on_failure,
    )
}

fn drain_utf8_prefix(pending: &mut Vec<u8>, flush_eof: bool) -> String {
    if pending.is_empty() {
        return String::new();
    }
    if flush_eof {
        let text = String::from_utf8_lossy(pending).into_owned();
        pending.clear();
        return text;
    }
    let mut out = String::new();
    let mut pos = 0usize;
    while pos < pending.len() {
        match std::str::from_utf8(&pending[pos..]) {
            Ok(valid) => {
                out.push_str(valid);
                pos = pending.len();
                break;
            }
            Err(err) => {
                let valid_len = err.valid_up_to();
                if valid_len > 0 {
                    let valid = std::str::from_utf8(&pending[pos..pos + valid_len])
                        .expect("valid_up_to guarantees valid UTF-8");
                    out.push_str(valid);
                    pos += valid_len;
                }
                if let Some(invalid_len) = err.error_len() {
                    out.push('\u{FFFD}');
                    pos += invalid_len;
                } else {
                    break;
                }
            }
        }
    }
    if pos > 0 {
        pending.drain(..pos);
    }
    out
}

pub(crate) fn spawn_stream_reader<R: Read + Send + 'static>(
    mut reader: R,
    tx: mpsc::Sender<String>,
) {
    std::thread::spawn(move || {
        let mut buf = [0u8; 4096];
        let mut pending: Vec<u8> = Vec::new();
        loop {
            match reader.read(&mut buf) {
                Ok(0) => {
                    let tail = drain_utf8_prefix(&mut pending, true);
                    if !tail.is_empty() {
                        let _ = tx.send(tail);
                    }
                    break;
                }
                Ok(n) => {
                    pending.extend_from_slice(&buf[..n]);
                    let text = drain_utf8_prefix(&mut pending, false);
                    if !text.is_empty() && tx.send(text).is_err() {
                        break;
                    }
                }
                Err(_) => break,
            }
        }
    });
}

fn build_login_shell_command(worktree_path: &str, cmd_label: &str) -> Command {
    let shell = login_shell();
    let mut command = Command::new(shell);
    if shell == "/bin/zsh" {
        command.arg("-l");
    }
    command
        .arg("-c")
        .arg(cmd_label)
        .current_dir(worktree_path)
        .env("CI", "true")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    command
}

pub(crate) fn run_shell_command_for_step(
    runner: &WorkflowRunner,
    task_id: i64,
    step_key: &str,
    worktree_path: &str,
    cmd_label: &str,
) -> bool {
    run_shell_command_for_step_attempt(runner, task_id, step_key, worktree_path, cmd_label, true).0
}

pub(crate) fn run_shell_command_for_step_attempt(
    runner: &WorkflowRunner,
    task_id: i64,
    step_key: &str,
    worktree_path: &str,
    cmd_label: &str,
    finish_on_failure: bool,
) -> (bool, String) {
    let command = build_login_shell_command(worktree_path, cmd_label);
    stream_command_for_step_attempt(
        runner,
        task_id,
        step_key,
        cmd_label,
        command,
        finish_on_failure,
    )
}

pub(crate) fn stream_command_for_step_attempt(
    runner: &WorkflowRunner,
    task_id: i64,
    step_key: &str,
    cmd_label: &str,
    mut command: Command,
    finish_on_failure: bool,
) -> (bool, String) {
    let mut captured_output = String::new();
    crate::process_registry::configure_process_group(&mut command);
    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(err) => {
            let line = format!("\nFailed to start {cmd_label}: {err}\n");
            append_captured_output(&mut captured_output, &line);
            runner.emit_and_append_log(task_id, step_key, &line);
            if finish_on_failure {
                runner.finish_step(task_id, step_key, "failed", Some(cmd_label));
            }
            return (false, captured_output);
        }
    };
    let _process_guard = runner.process_registry.register(child.id());

    let (tx, rx) = mpsc::channel::<String>();
    if let Some(stdout) = child.stdout.take() {
        spawn_stream_reader(stdout, tx.clone());
    }
    if let Some(stderr) = child.stderr.take() {
        spawn_stream_reader(stderr, tx.clone());
    }
    drop(tx);

    while let Ok(chunk) = rx.recv() {
        append_captured_output(&mut captured_output, &chunk);
        runner.emit_and_append_log(task_id, step_key, &chunk);
    }

    match child.wait() {
        Ok(status) if status.success() => {
            let line = format!("\nCompleted {cmd_label} (exit 0).\n");
            append_captured_output(&mut captured_output, &line);
            runner.emit_and_append_log(task_id, step_key, &line);
            runner.finish_step(task_id, step_key, "completed", Some(cmd_label));
            (true, captured_output)
        }
        Ok(status) => {
            let code = status
                .code()
                .map(|c| c.to_string())
                .unwrap_or_else(|| "signal".to_string());
            let line = format!("\n{cmd_label} failed with exit code {code}.\n");
            append_captured_output(&mut captured_output, &line);
            runner.emit_and_append_log(task_id, step_key, &line);
            if finish_on_failure {
                runner.finish_step(task_id, step_key, "failed", Some(cmd_label));
            }
            (false, captured_output)
        }
        Err(err) => {
            let line = format!("\nFailed waiting for {cmd_label}: {err}\n");
            append_captured_output(&mut captured_output, &line);
            runner.emit_and_append_log(task_id, step_key, &line);
            if finish_on_failure {
                runner.finish_step(task_id, step_key, "failed", Some(cmd_label));
            }
            (false, captured_output)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::engine::WorkflowExecutionStep;
    use super::super::test_fixtures::{
        TestRunnerHarness, build_test_runner_harness, seed_setup_test_task_with_path,
    };
    use super::resolve_worktree_cwd_path;
    use crate::domains::projects::{PackageManager, detect_package_manager};
    use crate::domains::tasks as db;
    use crate::domains::workflows as workflow_spec;
    use std::path::Path;

    #[test]
    fn test_resolve_worktree_cwd_path_empty_and_dot_return_worktree_root() {
        let tmp = crate::test_support::tempdir().unwrap();
        let wt = tmp.path().to_str().unwrap();

        for raw in ["", "   ", ".", " . "] {
            assert_eq!(resolve_worktree_cwd_path(wt, raw).unwrap(), wt);
        }
    }

    #[test]
    fn test_resolve_worktree_cwd_path_valid_nested_relative_dir() {
        let tmp = crate::test_support::tempdir().unwrap();
        let web_dir = tmp.path().join("packages/web");
        std::fs::create_dir_all(&web_dir).unwrap();
        let wt = tmp.path().to_str().unwrap();

        let p1 = resolve_worktree_cwd_path(wt, "packages/web").unwrap();
        let p2 = resolve_worktree_cwd_path(wt, "  packages/web/  ").unwrap();
        assert_eq!(Path::new(&p1), web_dir.as_path());
        assert!(Path::new(&p2).is_dir());
    }

    #[test]
    fn test_resolve_worktree_cwd_path_rejects_traversal_and_absolute_paths() {
        let tmp = crate::test_support::tempdir().unwrap();
        let wt = tmp.path().to_str().unwrap();

        for bad in [
            "..",
            "../outside",
            "packages/../../etc",
            "packages/../packages",
            "/tmp",
        ] {
            let err = resolve_worktree_cwd_path(wt, bad).unwrap_err();
            assert!(
                err.contains("Invalid working directory"),
                "unexpected error for {bad:?}: {err}"
            );
        }
    }

    #[test]
    fn test_resolve_worktree_cwd_path_rejects_missing_dir_and_regular_file() {
        let tmp = crate::test_support::tempdir().unwrap();
        let file = tmp.path().join("package.json");
        std::fs::write(&file, "{}").unwrap();
        let wt = tmp.path().to_str().unwrap();

        let err_missing = resolve_worktree_cwd_path(wt, "nonexistent").unwrap_err();
        assert!(err_missing.contains("Working directory does not exist"));

        let err_file = resolve_worktree_cwd_path(wt, "package.json").unwrap_err();
        assert!(err_file.contains("Working directory does not exist"));

        let missing_wt = tmp.path().join("no-wt");
        let err_root = resolve_worktree_cwd_path(missing_wt.to_str().unwrap(), ".").unwrap_err();
        assert!(err_root.contains("Working directory does not exist"));
    }

    #[test]
    fn test_detect_package_manager_unified_precedence() {
        assert_eq!(PackageManager::Pnpm.command_str(), "pnpm install");
        assert_eq!(PackageManager::Npm.command_str(), "npm install");

        let empty_dir = crate::test_support::tempdir().unwrap();
        assert_eq!(detect_package_manager(empty_dir.path()), None);

        let pkg_only = crate::test_support::tempdir().unwrap();
        std::fs::write(pkg_only.path().join("package.json"), "{}").unwrap();
        assert_eq!(
            detect_package_manager(pkg_only.path()),
            Some(PackageManager::Npm)
        );

        let pkg_pnpm = crate::test_support::tempdir().unwrap();
        std::fs::write(
            pkg_pnpm.path().join("package.json"),
            r#"{"packageManager":"pnpm@9.1.0"}"#,
        )
        .unwrap();
        assert_eq!(
            detect_package_manager(pkg_pnpm.path()),
            Some(PackageManager::Pnpm)
        );

        // Unified precedence: packageManager field overrides lockfiles.
        let lock_override = crate::test_support::tempdir().unwrap();
        std::fs::write(
            lock_override.path().join("package.json"),
            r#"{"packageManager":"npm@10.0.0"}"#,
        )
        .unwrap();
        std::fs::write(lock_override.path().join("pnpm-lock.yaml"), "").unwrap();
        assert_eq!(
            detect_package_manager(lock_override.path()),
            Some(PackageManager::Npm)
        );

        let npm_lock = crate::test_support::tempdir().unwrap();
        std::fs::write(npm_lock.path().join("package-lock.json"), "{}").unwrap();
        assert_eq!(
            detect_package_manager(npm_lock.path()),
            Some(PackageManager::Npm)
        );
    }

    #[test]
    fn test_spawn_stream_reader_preserves_utf8_split_across_4096_byte_reads() {
        struct BoundaryChunkReader {
            chunks: std::collections::VecDeque<Vec<u8>>,
        }
        impl std::io::Read for BoundaryChunkReader {
            fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
                let Some(next) = self.chunks.pop_front() else {
                    return Ok(0);
                };
                let take = next.len().min(buf.len());
                buf[..take].copy_from_slice(&next[..take]);
                if take < next.len() {
                    self.chunks.push_front(next[take..].to_vec());
                }
                Ok(take)
            }
        }

        // 4095 'a' + first byte of 'é' (0xC3) in read 1; second byte (0xA9) + "\n🚀" in read 2.
        let mut full = vec![b'a'; 4095];
        full.extend_from_slice("é\n🚀!".as_bytes());
        let chunk1 = full[..4096].to_vec();
        let chunk2 = full[4096..4099].to_vec(); // 0xA9, b'\n', 0xF0
        let chunk3 = full[4099..].to_vec(); // 0x9F, 0x9A, 0x80, b'!'

        let reader = BoundaryChunkReader {
            chunks: std::collections::VecDeque::from([chunk1, chunk2, chunk3]),
        };
        let (tx, rx) = std::sync::mpsc::channel();
        super::spawn_stream_reader(reader, tx);

        let mut combined = String::new();
        while let Ok(part) = rx.recv() {
            combined.push_str(&part);
        }
        assert!(
            !combined.contains('\u{FFFD}'),
            "UTF-8 split across 4096-byte boundary must not produce replacement chars"
        );
        assert_eq!(combined, format!("{}é\n🚀!", "a".repeat(4095)));
    }

    fn seed_makefile_test_step(
        worktree: &Path,
        cfg: &workflow_spec::MakefileStepConfig,
    ) -> (TestRunnerHarness, i64, WorkflowExecutionStep) {
        let h = build_test_runner_harness();
        let task_id = {
            let conn = h.conn.lock().unwrap();
            let task = seed_setup_test_task_with_path(&conn, worktree.to_str().unwrap());
            db::upsert_task_step(
                &conn,
                task.id,
                "workflow_step_1",
                "Run Makefile",
                "in_progress",
                Some(&workflow_spec::format_makefile_summary(cfg)),
                "",
                true,
                false,
            )
            .unwrap();
            task.id
        };
        let item = WorkflowExecutionStep {
            step_key: "workflow_step_1".to_string(),
            step_type: "makefile".to_string(),
            title: "Run Makefile".to_string(),
            command: workflow_spec::format_makefile_summary(cfg),
            agent_config: None,
            github_config: None,
            commit_push_config: None,
            create_pr_config: None,
            update_pr_description_config: None,
            js_script_config: None,
            js_install_config: None,
            makefile_config: Some(cfg.clone()),
            mergeability_check_config: None,
            slack_notification: None,
            issue_update: None,
            retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
            failure_sub_workflow: Vec::new(),
        };
        (h, task_id, item)
    }

    #[test]
    fn test_run_makefile_step_executes_in_makefile_directory_and_streams_logs() {
        let tmp = crate::test_support::tempdir().unwrap();
        let wt = tmp.path();
        let nested = wt.join("services").join("api");
        std::fs::create_dir_all(&nested).unwrap();
        std::fs::write(
            nested.join("makefile"),
            "check:\n\t@echo \"cwd=$$(pwd)\"\n\t@echo \"flag=$(FLAG)\"\n",
        )
        .unwrap();

        let cfg = workflow_spec::MakefileStepConfig {
            makefile_path: "services/api/makefile".to_string(),
            target: "check".to_string(),
            args: "FLAG=ok".to_string(),
        };
        let (h, task_id, item) = seed_makefile_test_step(wt, &cfg);

        assert!(super::run_makefile_step(
            &h.runner,
            task_id,
            &item,
            wt.to_str().unwrap(),
            &cfg
        ));

        let conn = h.conn.lock().unwrap();
        let step = db::get_task_step(&conn, task_id, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(step.status, "completed");
        let canonical_nested = std::fs::canonicalize(&nested).unwrap();
        assert!(
            step.logs
                .contains(&format!("cwd={}", canonical_nested.display())),
            "expected nested cwd in logs, got:\n{}",
            step.logs
        );
        assert!(step.logs.contains("flag=ok"));
        assert!(
            step.logs
                .contains("Completed make -f makefile check FLAG=ok (exit 0).")
        );
    }

    #[test]
    fn test_run_makefile_step_marks_failed_on_nonzero_exit() {
        let tmp = crate::test_support::tempdir().unwrap();
        let wt = tmp.path();
        std::fs::write(
            wt.join("Makefile"),
            "fail:\n\t@echo \"boom\" >&2\n\t@exit 2\n",
        )
        .unwrap();

        let cfg = workflow_spec::MakefileStepConfig {
            makefile_path: "Makefile".to_string(),
            target: "fail".to_string(),
            args: String::new(),
        };
        let (h, task_id, item) = seed_makefile_test_step(wt, &cfg);

        assert!(!super::run_makefile_step(
            &h.runner,
            task_id,
            &item,
            wt.to_str().unwrap(),
            &cfg
        ));

        let conn = h.conn.lock().unwrap();
        let step = db::get_task_step(&conn, task_id, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(step.status, "failed");
        assert!(step.logs.contains("boom"));
        assert!(step.logs.contains("make fail failed with exit code"));
    }

    #[test]
    fn test_run_makefile_step_reports_clear_error_when_make_missing_or_file_missing() {
        let tmp = crate::test_support::tempdir().unwrap();
        let wt = tmp.path();
        std::fs::write(wt.join("Makefile"), "test:\n\t@echo ok\n").unwrap();

        let cfg = workflow_spec::MakefileStepConfig {
            makefile_path: "Makefile".to_string(),
            target: "test".to_string(),
            args: String::new(),
        };
        let (h, task_id, item) = seed_makefile_test_step(wt, &cfg);

        assert!(!super::run_makefile_step_with_bin(
            &h.runner,
            task_id,
            &item,
            wt.to_str().unwrap(),
            &cfg,
            None
        ));
        {
            let conn = h.conn.lock().unwrap();
            let step = db::get_task_step(&conn, task_id, "workflow_step_1")
                .unwrap()
                .unwrap();
            assert_eq!(step.status, "failed");
            assert!(
                step.logs
                    .contains("GNU Make (`make`) is not available on the host system")
            );
        }

        // Missing Makefile directory in worktree
        let missing_cfg = workflow_spec::MakefileStepConfig {
            makefile_path: "missing/Makefile".to_string(),
            target: "test".to_string(),
            args: String::new(),
        };
        let (h2, task_id2, item2) = seed_makefile_test_step(wt, &missing_cfg);
        assert!(!super::run_makefile_step(
            &h2.runner,
            task_id2,
            &item2,
            wt.to_str().unwrap(),
            &missing_cfg
        ));
        let conn2 = h2.conn.lock().unwrap();
        let step2 = db::get_task_step(&conn2, task_id2, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(step2.status, "failed");
        assert!(step2.logs.contains("Working directory does not exist"));

        // Existing directory but missing Makefile file in worktree
        let empty_dir = wt.join("empty_svc");
        std::fs::create_dir_all(&empty_dir).unwrap();
        let missing_file_cfg = workflow_spec::MakefileStepConfig {
            makefile_path: "empty_svc/Makefile".to_string(),
            target: "test".to_string(),
            args: String::new(),
        };
        let (h2b, task_id2b, item2b) = seed_makefile_test_step(wt, &missing_file_cfg);
        assert!(!super::run_makefile_step(
            &h2b.runner,
            task_id2b,
            &item2b,
            wt.to_str().unwrap(),
            &missing_file_cfg
        ));
        let conn2b = h2b.conn.lock().unwrap();
        let step2b = db::get_task_step(&conn2b, task_id2b, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(step2b.status, "failed");
        assert!(
            step2b
                .logs
                .contains("Makefile not found in worktree: empty_svc/Makefile")
        );

        // Escaping path
        let escape_cfg = workflow_spec::MakefileStepConfig {
            makefile_path: "../Makefile".to_string(),
            target: "test".to_string(),
            args: String::new(),
        };
        let (h3, task_id3, item3) = seed_makefile_test_step(wt, &escape_cfg);
        assert!(!super::run_makefile_step(
            &h3.runner,
            task_id3,
            &item3,
            wt.to_str().unwrap(),
            &escape_cfg
        ));
        let conn3 = h3.conn.lock().unwrap();
        let step3 = db::get_task_step(&conn3, task_id3, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(step3.status, "failed");
        assert!(
            step3
                .logs
                .contains("Makefile path must be a relative path inside the project")
        );
    }

    #[test]
    fn test_append_captured_output_truncates_on_utf8_char_boundary() {
        let mut buf = String::new();
        // Fill past MAX_CAPTURED_SCRIPT_OUTPUT_BYTES with 4-byte emoji characters so naive byte slicing would panic
        let chunk = "🚨".repeat(super::MAX_CAPTURED_SCRIPT_OUTPUT_BYTES / 4 + 100);
        super::append_captured_output(&mut buf, &chunk);
        assert!(buf.len() <= super::MAX_CAPTURED_SCRIPT_OUTPUT_BYTES);
        assert!(buf.ends_with("🚨"));

        // Appending a trailing ASCII marker preserves the latest output
        super::append_captured_output(&mut buf, "TAIL_ERROR");
        assert!(buf.len() <= super::MAX_CAPTURED_SCRIPT_OUTPUT_BYTES);
        assert!(buf.ends_with("TAIL_ERROR"));
    }
}
