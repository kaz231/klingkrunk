use super::policy::GuardrailPolicy;
use super::protocol::{
    APPROVAL_AGENT_AGY, APPROVAL_AGENT_CLAUDE, ENV_APP_POLICY_PATH, ENV_APP_RUN_ID,
    ENV_APP_SOCK_PATH, ENV_HOOK_SHIM_PATH, format_run_id,
};
use serde_json::{Map, Value, json};
use std::path::{Path, PathBuf};

pub const DEFAULT_POLICY_FILENAME: &str = "approval-policy.json";

pub const AGY_SAFE_READ_ONLY_TOOLS: &[&str] = &[
    "read_file",
    "view_file",
    "view_file_outline",
    "view_code_item",
    "list_dir",
    "find_by_name",
    "grep_search",
    "Read",
    "Glob",
    "Grep",
    "LS",
];

#[derive(Debug, Clone, Default)]
pub struct ApprovalHookEnv {
    pub sock_path: Option<PathBuf>,
    pub policy_path: Option<PathBuf>,
    pub hook_shim_path: Option<PathBuf>,
}

/// Resolves the absolute path to the `hook-shim` binary.
///
/// Checks `KLINGKRUNK_HOOK_SHIM_PATH`, then sibling `hook-shim` next to the current executable
/// (covering both `Contents/MacOS/hook-shim` in macOS `.app` bundles and `target/debug/hook-shim`),
/// and finally `../hook-shim` (for `cargo test` binaries in `target/debug/deps/`).
pub fn resolve_hook_shim_binary() -> Option<PathBuf> {
    if let Ok(raw) = std::env::var(ENV_HOOK_SHIM_PATH) {
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            let candidate = PathBuf::from(trimmed);
            if candidate.is_file() {
                return Some(candidate.canonicalize().unwrap_or(candidate));
            }
        }
    }

    let exe = std::env::current_exe().ok()?;
    let exe_dir = exe.parent()?;
    let bin_name = if cfg!(windows) {
        "hook-shim.exe"
    } else {
        "hook-shim"
    };

    let sibling = exe_dir.join(bin_name);
    if sibling.is_file() {
        return Some(sibling.canonicalize().unwrap_or(sibling));
    }

    if let Some(parent_dir) = exe_dir.parent() {
        let parent_sibling = parent_dir.join(bin_name);
        if parent_sibling.is_file() {
            return Some(parent_sibling.canonicalize().unwrap_or(parent_sibling));
        }
    }

    None
}

/// Ensures a default guardrail policy file exists at `<home>/.sfapp/approval-policy.json`
/// unless `APP_POLICY_PATH` is explicitly set in the process environment.
pub fn resolve_or_init_policy_path(home_dir: &Path) -> Option<PathBuf> {
    if let Ok(raw) = std::env::var(ENV_APP_POLICY_PATH) {
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            return Some(PathBuf::from(trimmed));
        }
    }

    let app_dir = crate::paths::app_dir_from_home(home_dir, "");
    let policy_path = app_dir.join(DEFAULT_POLICY_FILENAME);
    if !policy_path.exists() {
        let _ = std::fs::create_dir_all(&app_dir);
        if let Ok(serialized) = serde_json::to_string_pretty(&GuardrailPolicy::default()) {
            let _ = std::fs::write(&policy_path, serialized);
        }
    }
    Some(policy_path)
}

/// Builds the static shell command string for invoking `hook-shim --agent <claude|agy>`.
pub fn format_hook_shim_command(hook_shim_path: &Path, agent: &str) -> String {
    let raw = hook_shim_path.to_string_lossy();
    let escaped = raw.replace('\'', "'\\''");
    format!("'{escaped}' --agent {agent}")
}

/// Builds the per-run environment variables injected into Claude Code and `agy` child processes.
pub fn build_approval_env_vars(
    task_id: i64,
    step_key: &str,
    env: &ApprovalHookEnv,
) -> Vec<(&'static str, String)> {
    let mut vars = vec![(ENV_APP_RUN_ID, format_run_id(task_id, step_key))];
    if let Some(ref sock) = env.sock_path {
        vars.push((ENV_APP_SOCK_PATH, sock.to_string_lossy().into_owned()));
    }
    if let Some(ref policy) = env.policy_path {
        vars.push((ENV_APP_POLICY_PATH, policy.to_string_lossy().into_owned()));
    }
    vars
}

/// Builds a Claude Code `PreToolUse` hook entry using a static absolute path to `hook-shim`.
pub fn claude_pre_tool_use_hook_entry(hook_shim_path: &Path) -> Value {
    json!({
        "matcher": ".*",
        "hooks": [{
            "type": "command",
            "command": format_hook_shim_command(hook_shim_path, APPROVAL_AGENT_CLAUDE)
        }]
    })
}

/// Writes `.agents/hooks.json` (with static `PreToolUse` hook pointing to `hook-shim --agent agy`)
/// and `.agents/settings.json` (pre-allowing safe read-only tools) in the given worktree.
pub fn write_agy_workspace_configs(
    worktree_path: &Path,
    hook_shim_path: Option<&Path>,
) -> Result<(), String> {
    let agents_dir = worktree_path.join(".agents");
    std::fs::create_dir_all(&agents_dir)
        .map_err(|e| format!("Failed to create .agents directory: {e}"))?;

    if let Some(shim) = hook_shim_path {
        write_agy_hooks_json(&agents_dir.join("hooks.json"), shim)?;
    }
    write_agy_settings_json(&agents_dir.join("settings.json"))?;
    Ok(())
}

fn write_agy_hooks_json(path: &Path, hook_shim_path: &Path) -> Result<(), String> {
    let mut root: Map<String, Value> = std::fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default();

    let hooks_obj = root
        .entry("hooks")
        .or_insert_with(|| Value::Object(Map::new()));
    if !hooks_obj.is_object() {
        *hooks_obj = Value::Object(Map::new());
    }
    let hooks_map = hooks_obj.as_object_mut().expect("hooks is object");

    let pre_tool_val = hooks_map
        .entry("PreToolUse")
        .or_insert_with(|| Value::Array(Vec::new()));
    if !pre_tool_val.is_array() {
        *pre_tool_val = Value::Array(Vec::new());
    }
    let pre_tool_list = pre_tool_val.as_array_mut().expect("PreToolUse is array");

    // Remove any previous hook-shim entry so repeated runs remain idempotent.
    pre_tool_list.retain(|entry| !entry_mentions_hook_shim(entry));

    pre_tool_list.push(json!({
        "matcher": ".*",
        "hooks": [{
            "type": "command",
            "command": format_hook_shim_command(hook_shim_path, APPROVAL_AGENT_AGY)
        }]
    }));

    let serialized = serde_json::to_string_pretty(&Value::Object(root))
        .map_err(|e| format!("Failed to serialize .agents/hooks.json: {e}"))?;
    std::fs::write(path, serialized).map_err(|e| format!("Failed to write {}: {e}", path.display()))
}

fn entry_mentions_hook_shim(entry: &Value) -> bool {
    entry
        .get("hooks")
        .and_then(Value::as_array)
        .is_some_and(|hooks| {
            hooks.iter().any(|h| {
                h.get("command")
                    .and_then(Value::as_str)
                    .is_some_and(|cmd| cmd.contains("hook-shim"))
            })
        })
}

fn write_agy_settings_json(path: &Path) -> Result<(), String> {
    let mut root: Map<String, Value> = std::fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default();

    let perms_val = root
        .entry("permissions")
        .or_insert_with(|| Value::Object(Map::new()));
    if !perms_val.is_object() {
        *perms_val = Value::Object(Map::new());
    }
    let perms_map = perms_val.as_object_mut().expect("permissions is object");

    let allow_val = perms_map
        .entry("allow")
        .or_insert_with(|| Value::Array(Vec::new()));
    if !allow_val.is_array() {
        *allow_val = Value::Array(Vec::new());
    }
    let allow_list = allow_val.as_array_mut().expect("allow is array");

    for tool in AGY_SAFE_READ_ONLY_TOOLS {
        if !allow_list
            .iter()
            .any(|v| v.as_str().is_some_and(|s| s == *tool))
        {
            allow_list.push(Value::String((*tool).to_string()));
        }
    }

    let serialized = serde_json::to_string_pretty(&Value::Object(root))
        .map_err(|e| format!("Failed to serialize .agents/settings.json: {e}"))?;
    std::fs::write(path, serialized).map_err(|e| format!("Failed to write {}: {e}", path.display()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_static_agy_hooks_and_read_only_settings_idempotently() {
        let dir = tempfile::tempdir().unwrap();
        let shim = Path::new("/Applications/KlingKrunk.app/Contents/MacOS/hook-shim");

        write_agy_workspace_configs(dir.path(), Some(shim)).unwrap();
        // Second call must be idempotent (no duplicate hook-shim entries)
        write_agy_workspace_configs(dir.path(), Some(shim)).unwrap();

        let hooks_raw = std::fs::read_to_string(dir.path().join(".agents/hooks.json")).unwrap();
        let hooks: Value = serde_json::from_str(&hooks_raw).unwrap();
        let pre_tool = hooks["hooks"]["PreToolUse"].as_array().unwrap();
        assert_eq!(pre_tool.len(), 1);
        let cmd = pre_tool[0]["hooks"][0]["command"].as_str().unwrap();
        assert_eq!(
            cmd,
            "'/Applications/KlingKrunk.app/Contents/MacOS/hook-shim' --agent agy"
        );
        assert!(!cmd.contains("APP_RUN_ID"));

        let settings_raw =
            std::fs::read_to_string(dir.path().join(".agents/settings.json")).unwrap();
        let settings: Value = serde_json::from_str(&settings_raw).unwrap();
        let allow = settings["permissions"]["allow"].as_array().unwrap();
        assert!(allow.iter().any(|v| v == "read_file"));
        assert!(allow.iter().any(|v| v == "grep_search"));
        assert!(allow.iter().any(|v| v == "Read"));
    }

    #[test]
    fn build_approval_env_vars_injects_run_sock_and_policy() {
        let env = ApprovalHookEnv {
            sock_path: Some(PathBuf::from("/tmp/klingkrunk-501.sock")),
            policy_path: Some(PathBuf::from("/Users/test/.sfapp/approval-policy.json")),
            hook_shim_path: Some(PathBuf::from("/abs/hook-shim")),
        };
        let vars = build_approval_env_vars(12, "workflow_step_2", &env);
        assert_eq!(
            vars,
            vec![
                (ENV_APP_RUN_ID, "12:workflow_step_2".to_string()),
                (ENV_APP_SOCK_PATH, "/tmp/klingkrunk-501.sock".to_string()),
                (
                    ENV_APP_POLICY_PATH,
                    "/Users/test/.sfapp/approval-policy.json".to_string()
                ),
            ]
        );
    }
}
