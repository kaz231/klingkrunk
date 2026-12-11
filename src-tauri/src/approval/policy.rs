use super::adapters::NormalizedToolCall;
use super::protocol::ENV_APP_POLICY_PATH;
use glob::{MatchOptions, Pattern};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::path::Path;

const FILE_MUTATION_TOOLS: &[&str] = &[
    "write",
    "edit",
    "multiedit",
    "notebookedit",
    "write_file",
    "edit_file",
    "write_to_file",
    "replace_file_content",
    "multi_replace_file_content",
    "delete_file",
    "patch",
    "apply_patch",
];

const SHELL_COMMAND_TOOLS: &[&str] = &[
    "bash",
    "run_command",
    "shell",
    "execute_command",
    "terminal",
    "command",
];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default)]
pub struct GuardrailPolicy {
    pub protected_path_globs: Vec<String>,
    pub destructive_command_patterns: Vec<String>,
}

impl Default for GuardrailPolicy {
    fn default() -> Self {
        Self {
            protected_path_globs: vec![
                "**/migrations/**".to_string(),
                "**/migration/**".to_string(),
                "**/db/schema*".to_string(),
                "**/schema.sql".to_string(),
                "**/schema.prisma".to_string(),
                "**/schema.rb".to_string(),
                "**/drizzle/**".to_string(),
                "**/alembic/**".to_string(),
                "**/flyway/**".to_string(),
                "**/liquibase/**".to_string(),
                "**/*.sql".to_string(),
                "**/src-tauri/src/db/schema.rs".to_string(),
            ],
            destructive_command_patterns: vec![
                r"(?i)\bdrop\s+(table|database|schema|index|view|column)\b".to_string(),
                r"(?i)\btruncate\s+(table\s+)?\w+".to_string(),
                r"(?i)\balter\s+table\b".to_string(),
                r"(?i)\bdelete\s+from\b".to_string(),
                r"(?i)\bprisma\s+migrate\s+(deploy|reset|dev)\b".to_string(),
                r"(?i)\bdrizzle-kit\s+(push|migrate|drop)\b".to_string(),
                r"(?i)\bsqlx\s+migrate\s+(run|revert)\b".to_string(),
                r"(?i)\bdiesel\s+migration\s+(run|redo|revert)\b".to_string(),
                r"(?i)\balembic\s+(upgrade|downgrade)\b".to_string(),
                r"(?i)\bflyway\s+(migrate|clean|repair)\b".to_string(),
                r"(?i)\brails\s+db:(migrate|drop|reset|schema:load)\b".to_string(),
                r"(?i)\bknex\s+migrate:(latest|rollback|up|down)\b".to_string(),
                r"(?i)\btypeorm\s+migration:(run|revert)\b".to_string(),
                r"(?i)\bmigrate\s+(up|down|force|drop)\b".to_string(),
            ],
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GuardrailMatch {
    pub rule: String,
    pub reason: String,
}

impl GuardrailPolicy {
    /// Loads a guardrail policy from a JSON or TOML file.
    pub fn load_from_path(path: &Path) -> Result<Self, String> {
        let raw = std::fs::read_to_string(path)
            .map_err(|e| format!("Failed to read policy file {}: {e}", path.display()))?;

        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .map(str::to_ascii_lowercase);

        match ext.as_deref() {
            Some("toml") => toml::from_str::<Self>(&raw)
                .map_err(|e| format!("Failed to parse TOML policy {}: {e}", path.display())),
            Some("json") => serde_json::from_str::<Self>(&raw)
                .map_err(|e| format!("Failed to parse JSON policy {}: {e}", path.display())),
            _ => serde_json::from_str::<Self>(&raw).or_else(|json_err| {
                toml::from_str::<Self>(&raw).map_err(|toml_err| {
                    format!(
                        "Failed to parse policy {} as JSON ({json_err}) or TOML ({toml_err})",
                        path.display()
                    )
                })
            }),
        }
    }

    /// Loads policy from `APP_POLICY_PATH` if set and non-empty, otherwise returns the built-in default policy.
    pub fn load_from_env() -> Result<Self, String> {
        match std::env::var(ENV_APP_POLICY_PATH) {
            Ok(raw) if !raw.trim().is_empty() => Self::load_from_path(Path::new(raw.trim())),
            _ => Ok(Self::default()),
        }
    }

    /// Evaluates a normalized tool call against local guardrail rules.
    /// Returns `None` when the tool call matches no guardrail rule (caller may allow immediately).
    pub fn evaluate(&self, call: &NormalizedToolCall) -> Option<GuardrailMatch> {
        let tool_lower = call.tool_name.trim().to_ascii_lowercase();

        if is_file_mutation_tool(&tool_lower)
            && let Some(ref file_path) = call.file_path
            && let Some(matched_glob) = self.match_protected_path(file_path)
        {
            return Some(GuardrailMatch {
                rule: matched_glob.clone(),
                reason: format!(
                    "Editing protected schema/migration path `{file_path}` matched guardrail `{matched_glob}`"
                ),
            });
        }

        if is_shell_command_tool(&tool_lower)
            && let Some(ref command) = call.command
            && let Some(matched_pattern) = self.match_destructive_command(command)
        {
            return Some(GuardrailMatch {
                rule: matched_pattern.clone(),
                reason: format!(
                    "Shell command matched destructive SQL/migration guardrail `{matched_pattern}`"
                ),
            });
        }

        None
    }

    pub fn match_protected_path(&self, raw_path: &str) -> Option<String> {
        let normalized = normalize_path_for_glob(raw_path);
        if normalized.is_empty() {
            return None;
        }
        for glob_str in &self.protected_path_globs {
            if matches_glob_pattern(glob_str, &normalized) {
                return Some(glob_str.clone());
            }
        }
        None
    }

    pub fn match_destructive_command(&self, command: &str) -> Option<String> {
        let trimmed = command.trim();
        if trimmed.is_empty() {
            return None;
        }
        for pattern in &self.destructive_command_patterns {
            if let Ok(re) = Regex::new(pattern)
                && re.is_match(trimmed)
            {
                return Some(pattern.clone());
            }
        }
        None
    }
}

fn is_file_mutation_tool(tool_lower: &str) -> bool {
    FILE_MUTATION_TOOLS.contains(&tool_lower)
}

fn is_shell_command_tool(tool_lower: &str) -> bool {
    SHELL_COMMAND_TOOLS.contains(&tool_lower)
}

fn normalize_path_for_glob(raw: &str) -> String {
    let replaced = raw.trim().replace('\\', "/");
    replaced.strip_prefix("./").unwrap_or(&replaced).to_string()
}

fn matches_glob_pattern(pattern: &str, normalized_path: &str) -> bool {
    let opts = MatchOptions {
        case_sensitive: true,
        require_literal_separator: false,
        require_literal_leading_dot: false,
    };

    if let Ok(compiled) = Pattern::new(pattern)
        && compiled.matches_with(normalized_path, opts)
    {
        return true;
    }

    // In `glob`, `**/foo` does not match a top-level `foo` without a leading slash.
    // Check both with a synthetic leading `/` and with the leading `**/` stripped.
    if let Some(stripped) = pattern.strip_prefix("**/")
        && let Ok(compiled) = Pattern::new(stripped)
        && compiled.matches_with(normalized_path, opts)
    {
        return true;
    }

    if !normalized_path.starts_with('/') {
        let with_slash = format!("/{normalized_path}");
        if let Ok(compiled) = Pattern::new(pattern)
            && compiled.matches_with(&with_slash, opts)
        {
            return true;
        }
    }

    false
}

#[cfg(test)]
mod tests {
    use super::super::adapters::HookAgent;
    use super::*;

    fn make_file_call(tool: &str, path: &str) -> NormalizedToolCall {
        NormalizedToolCall {
            agent: HookAgent::Claude,
            tool_name: tool.to_string(),
            target: path.to_string(),
            preview: "content".to_string(),
            file_path: Some(path.to_string()),
            command: None,
        }
    }

    fn make_cmd_call(tool: &str, cmd: &str) -> NormalizedToolCall {
        NormalizedToolCall {
            agent: HookAgent::Agy,
            tool_name: tool.to_string(),
            target: cmd.to_string(),
            preview: cmd.to_string(),
            file_path: None,
            command: Some(cmd.to_string()),
        }
    }

    #[test]
    fn default_policy_matches_schema_and_migration_paths() {
        let policy = GuardrailPolicy::default();

        assert!(
            policy
                .evaluate(&make_file_call("Edit", "db/migrations/001_init.sql"))
                .is_some()
        );
        assert!(
            policy
                .evaluate(&make_file_call("write_file", "/repo/prisma/schema.prisma"))
                .is_some()
        );
        assert!(
            policy
                .evaluate(&make_file_call("Edit", "/repo/src-tauri/src/db/schema.rs"))
                .is_some()
        );
        assert!(
            policy
                .evaluate(&make_file_call("Write", "migrations/2026_add_users.sql"))
                .is_some()
        );

        // Non-guardrailed file edits should pass through with None
        assert!(
            policy
                .evaluate(&make_file_call("Edit", "/repo/src/lib/App.svelte"))
                .is_none()
        );
        // Read-only tools on protected paths should NOT trigger guardrails
        assert!(
            policy
                .evaluate(&make_file_call("Read", "/repo/prisma/schema.prisma"))
                .is_none()
        );
        assert!(
            policy
                .evaluate(&make_file_call("read_file", "db/migrations/001_init.sql"))
                .is_none()
        );
    }

    #[test]
    fn default_policy_matches_destructive_sql_and_migration_commands() {
        let policy = GuardrailPolicy::default();

        assert!(
            policy
                .evaluate(&make_cmd_call("Bash", "psql -c 'DROP TABLE users;'"))
                .is_some()
        );
        assert!(
            policy
                .evaluate(&make_cmd_call("run_command", "npx prisma migrate deploy"))
                .is_some()
        );
        assert!(
            policy
                .evaluate(&make_cmd_call("Bash", "alembic upgrade head"))
                .is_some()
        );
        assert!(
            policy
                .evaluate(&make_cmd_call(
                    "Bash",
                    "sqlite3 app.db 'ALTER TABLE tasks ADD COLUMN x INT'"
                ))
                .is_some()
        );

        // Safe commands should not match
        assert!(
            policy
                .evaluate(&make_cmd_call("Bash", "git status && pnpm test"))
                .is_none()
        );
        assert!(
            policy
                .evaluate(&make_cmd_call("run_command", "cargo test --lib"))
                .is_none()
        );
    }

    #[test]
    fn loads_json_and_toml_policy_files() {
        let dir = tempfile::tempdir().unwrap();

        let json_path = dir.path().join("policy.json");
        std::fs::write(
            &json_path,
            r#"{
                "protected_path_globs": ["**/custom-protected/**"],
                "destructive_command_patterns": ["(?i)\\brm\\s+-rf\\b"]
            }"#,
        )
        .unwrap();
        let json_policy = GuardrailPolicy::load_from_path(&json_path).unwrap();
        assert!(
            json_policy
                .evaluate(&make_file_call("Edit", "foo/custom-protected/a.txt"))
                .is_some()
        );
        assert!(
            json_policy
                .evaluate(&make_cmd_call("Bash", "rm -rf /tmp/data"))
                .is_some()
        );
        assert!(
            json_policy
                .evaluate(&make_file_call("Edit", "migrations/001.sql"))
                .is_none()
        );

        let toml_path = dir.path().join("policy.toml");
        std::fs::write(
            &toml_path,
            r#"
protected_path_globs = ["**/secrets/**"]
destructive_command_patterns = ['(?i)\bdrop\s+schema\b']
"#,
        )
        .unwrap();
        let toml_policy = GuardrailPolicy::load_from_path(&toml_path).unwrap();
        assert!(
            toml_policy
                .evaluate(&make_file_call("Write", "infra/secrets/prod.env"))
                .is_some()
        );
        assert!(
            toml_policy
                .evaluate(&make_cmd_call("Bash", "psql -c 'DROP SCHEMA public'"))
                .is_some()
        );
    }
}
