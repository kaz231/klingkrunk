use super::engine::{WorkflowExecutionStep, WorkflowRunner};
use crate::workflow_spec;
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

pub(crate) fn resolve_worktree_cwd(
    runner: &WorkflowRunner,
    task_id: i64,
    item: &WorkflowExecutionStep,
    worktree_path: &str,
    raw_cwd: &str,
) -> Option<String> {
    match resolve_worktree_cwd_path(worktree_path, raw_cwd) {
        Ok(path) => Some(path),
        Err(msg) => {
            runner.emit_and_append_log(task_id, &item.step_key, &format!("{msg}\n"));
            runner.finish_step(task_id, &item.step_key, "failed", Some(&item.command));
            None
        }
    }
}

pub(crate) fn run_js_script_step(
    runner: &WorkflowRunner,
    task_id: i64,
    item: &WorkflowExecutionStep,
    worktree_path: &str,
    cfg: &workflow_spec::JsScriptStepConfig,
) -> bool {
    let Some(target_cwd) = resolve_worktree_cwd(runner, task_id, item, worktree_path, &cfg.cwd)
    else {
        return false;
    };
    let cmd = workflow_spec::build_js_script_shell_command(cfg);
    run_shell_command_for_step(runner, task_id, &item.step_key, &target_cwd, &cmd)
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

pub(crate) fn run_shell_command_for_step(
    runner: &WorkflowRunner,
    task_id: i64,
    step_key: &str,
    worktree_path: &str,
    cmd_label: &str,
) -> bool {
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

    stream_command_for_step(runner, task_id, step_key, cmd_label, command)
}

pub(crate) fn stream_command_for_step(
    runner: &WorkflowRunner,
    task_id: i64,
    step_key: &str,
    cmd_label: &str,
    mut command: Command,
) -> bool {
    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(err) => {
            runner.emit_and_append_log(
                task_id,
                step_key,
                &format!("\nFailed to start {cmd_label}: {err}\n"),
            );
            runner.finish_step(task_id, step_key, "failed", Some(cmd_label));
            return false;
        }
    };

    let (tx, rx) = mpsc::channel::<String>();
    if let Some(stdout) = child.stdout.take() {
        spawn_stream_reader(stdout, tx.clone());
    }
    if let Some(stderr) = child.stderr.take() {
        spawn_stream_reader(stderr, tx.clone());
    }
    drop(tx);

    while let Ok(chunk) = rx.recv() {
        runner.emit_and_append_log(task_id, step_key, &chunk);
    }

    match child.wait() {
        Ok(status) if status.success() => {
            runner.emit_and_append_log(
                task_id,
                step_key,
                &format!("\nCompleted {cmd_label} (exit 0).\n"),
            );
            runner.finish_step(task_id, step_key, "completed", Some(cmd_label));
            true
        }
        Ok(status) => {
            let code = status
                .code()
                .map(|c| c.to_string())
                .unwrap_or_else(|| "signal".to_string());
            runner.emit_and_append_log(
                task_id,
                step_key,
                &format!("\n{cmd_label} failed with exit code {code}.\n"),
            );
            runner.finish_step(task_id, step_key, "failed", Some(cmd_label));
            false
        }
        Err(err) => {
            runner.emit_and_append_log(
                task_id,
                step_key,
                &format!("\nFailed waiting for {cmd_label}: {err}\n"),
            );
            runner.finish_step(task_id, step_key, "failed", Some(cmd_label));
            false
        }
    }
}

#[cfg(test)]
mod tests {
    use super::resolve_worktree_cwd_path;
    use crate::tech::{PackageManager, detect_package_manager};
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
}
