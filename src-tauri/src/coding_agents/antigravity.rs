use super::{CodingAgent, CodingAgentId, CodingAgentModel, augmented_path_env, resolve_cli_binary};
use serde::Deserialize;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::{Mutex, OnceLock};

/// Session-only `agy --settings` JSON allowing file reads and sandboxed scripts while denying writes.
const AGY_READ_ONLY_WITH_SCRIPTS_SETTINGS: &str = r#"{"agentMode":"","toolPermission":"proceed-in-sandbox","permissions":{"allow":["read_file(*)"],"deny":["write_file(*)"]}}"#;

/// Session-only `agy --settings` JSON allowing file reads while denying writes and keeping commands gated.
const AGY_READ_ONLY_NO_SCRIPTS_SETTINGS: &str = r#"{"agentMode":"","toolPermission":"request-review","permissions":{"allow":["read_file(*)"],"deny":["write_file(*)"]}}"#;

/// Returns the `agy` CLI flags that enforce read-only access (allowing `read_file(*)` and
/// denying `write_file(*)`), optionally permitting sandboxed script execution.
pub fn antigravity_read_only_args(allow_sandboxed_scripts: bool) -> [&'static str; 3] {
    let settings = if allow_sandboxed_scripts {
        AGY_READ_ONLY_WITH_SCRIPTS_SETTINGS
    } else {
        AGY_READ_ONLY_NO_SCRIPTS_SETTINGS
    };
    ["--sandbox", "--settings", settings]
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
pub struct AgyDeniedAction {
    #[serde(default)]
    pub action: Option<String>,
    #[serde(default)]
    pub display_name: Option<String>,
}

/// Formats Antigravity CLI `denied_actions` entries into a deduplicated comma-separated label list.
pub fn format_antigravity_denied_actions(denied: &[AgyDeniedAction]) -> Option<String> {
    let mut labels: Vec<String> = Vec::new();
    for entry in denied {
        let label = entry
            .display_name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .or_else(|| {
                entry
                    .action
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
            });
        if let Some(label) = label
            && !labels.iter().any(|existing| existing == label)
        {
            labels.push(label.to_string());
        }
    }
    if labels.is_empty() {
        None
    } else {
        Some(labels.join(", "))
    }
}

static ANTIGRAVITY_MODELS_CACHE: OnceLock<Mutex<Option<Vec<CodingAgentModel>>>> = OnceLock::new();

fn models_cache() -> &'static Mutex<Option<Vec<CodingAgentModel>>> {
    ANTIGRAVITY_MODELS_CACHE.get_or_init(|| Mutex::new(None))
}

pub struct AntigravityAgent;

impl CodingAgent for AntigravityAgent {
    fn id(&self) -> CodingAgentId {
        CodingAgentId::Antigravity
    }

    fn list_models(&self) -> Result<Vec<CodingAgentModel>, String> {
        list_antigravity_models()
    }
}

/// Resolves the `agy` CLI binary from PATH or common macOS install directories.
pub fn resolve_antigravity_binary() -> Option<PathBuf> {
    resolve_cli_binary(CodingAgentId::Antigravity.binary_name())
}

/// Parses `agy models` stdout lines (`<id>   <Display Label>`), stripping any `\r` spinner prefixes.
pub fn parse_antigravity_models_output(raw: &str) -> Vec<CodingAgentModel> {
    let mut models = Vec::new();
    for line in raw.lines() {
        let cleaned = line.rsplit('\r').next().unwrap_or(line).trim();
        if cleaned.is_empty()
            || cleaned.starts_with("warning:")
            || cleaned.starts_with("Fetching ")
            || cleaned.contains("Fetching available models")
        {
            continue;
        }
        let mut parts = cleaned.splitn(2, char::is_whitespace);
        let Some(id) = parts.next().map(str::trim).filter(|s| !s.is_empty()) else {
            continue;
        };
        if !id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '/' | ':'))
        {
            continue;
        }
        let label = parts
            .next()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(id);
        if !models.iter().any(|m: &CodingAgentModel| m.id == id) {
            models.push(CodingAgentModel {
                id: id.to_string(),
                label: label.to_string(),
            });
        }
    }
    models
}

/// Queries available models from `agy models`, caching non-empty results in memory.
pub fn list_antigravity_models() -> Result<Vec<CodingAgentModel>, String> {
    if let Ok(guard) = models_cache().lock()
        && let Some(cached) = guard.as_ref()
    {
        return Ok(cached.clone());
    }

    let binary = resolve_antigravity_binary().ok_or_else(|| {
        "Antigravity CLI (`agy`) was not found in PATH or standard install directories.".to_string()
    })?;
    let path_env = augmented_path_env(&binary);

    let output = Command::new(&binary)
        .arg("models")
        .env("PATH", path_env)
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("Failed to execute `agy models`: {e}"))?;

    let stdout = String::from_utf8_lossy(&output.stdout).into_owned();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if !output.status.success() {
        let detail = if !stderr.is_empty() {
            stderr
        } else {
            format!("exit code {:?}", output.status.code())
        };
        return Err(format!("`agy models` failed: {detail}"));
    }

    let parsed = parse_antigravity_models_output(&stdout);
    if !parsed.is_empty()
        && let Ok(mut guard) = models_cache().lock()
    {
        *guard = Some(parsed.clone());
    }
    Ok(parsed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_antigravity_models_output_strips_spinner_and_parses_pairs() {
        let raw = "\r⠋ Fetching available models...\r⠙ Fetching available models...\rgemini-4-neon-high        Gemini 4 Neon (High)\nclaude-sonnet-5-5-medium  Claude Sonnet 5.5 (Medium)\n\nwarning: ignored\ngemini-4-neon-high        Duplicate Ignored\n";
        let models = parse_antigravity_models_output(raw);
        assert_eq!(
            models,
            vec![
                CodingAgentModel {
                    id: "gemini-4-neon-high".to_string(),
                    label: "Gemini 4 Neon (High)".to_string(),
                },
                CodingAgentModel {
                    id: "claude-sonnet-5-5-medium".to_string(),
                    label: "Claude Sonnet 5.5 (Medium)".to_string(),
                },
            ]
        );
    }

    #[test]
    fn format_antigravity_denied_actions_prefers_display_name_and_deduplicates() {
        assert_eq!(format_antigravity_denied_actions(&[]), None);
        let denied = vec![
            AgyDeniedAction {
                action: Some("command".to_string()),
                display_name: Some("Bash".to_string()),
            },
            AgyDeniedAction {
                action: Some("command".to_string()),
                display_name: Some("Bash".to_string()),
            },
            AgyDeniedAction {
                action: Some("write_file".to_string()),
                display_name: None,
            },
        ];
        assert_eq!(
            format_antigravity_denied_actions(&denied).as_deref(),
            Some("Bash, write_file")
        );
    }

    #[test]
    fn antigravity_read_only_args_produces_valid_sandboxed_settings() {
        let with_scripts = antigravity_read_only_args(true);
        assert_eq!(with_scripts[0], "--sandbox");
        assert_eq!(with_scripts[1], "--settings");
        let parsed_with_scripts: serde_json::Value = serde_json::from_str(with_scripts[2]).unwrap();
        assert_eq!(parsed_with_scripts["agentMode"], "");
        assert_eq!(parsed_with_scripts["toolPermission"], "proceed-in-sandbox");
        assert_eq!(
            parsed_with_scripts["permissions"]["allow"],
            serde_json::json!(["read_file(*)"])
        );
        assert_eq!(
            parsed_with_scripts["permissions"]["deny"],
            serde_json::json!(["write_file(*)"])
        );

        let without_scripts = antigravity_read_only_args(false);
        assert_eq!(without_scripts[0], "--sandbox");
        assert_eq!(without_scripts[1], "--settings");
        let parsed_without_scripts: serde_json::Value =
            serde_json::from_str(without_scripts[2]).unwrap();
        assert_eq!(parsed_without_scripts["agentMode"], "");
        assert_eq!(parsed_without_scripts["toolPermission"], "request-review");
        assert_eq!(
            parsed_without_scripts["permissions"]["allow"],
            serde_json::json!(["read_file(*)"])
        );
        assert_eq!(
            parsed_without_scripts["permissions"]["deny"],
            serde_json::json!(["write_file(*)"])
        );
    }
}
