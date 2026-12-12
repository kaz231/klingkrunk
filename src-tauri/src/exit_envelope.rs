use serde::{Deserialize, Deserializer, Serialize};

pub const EXIT_ENVELOPE_OPEN_TAG: &str = "<EXIT_ENVELOPE>";
pub const EXIT_ENVELOPE_CLOSE_TAG: &str = "</EXIT_ENVELOPE>";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum YesNo {
    Yes,
    No,
}

impl YesNo {
    pub fn is_yes(self) -> bool {
        matches!(self, Self::Yes)
    }
}

fn deserialize_required_string<'de, D>(deserializer: D) -> Result<String, D::Error>
where
    D: Deserializer<'de>,
{
    Option::<String>::deserialize(deserializer).map(|opt| opt.unwrap_or_default())
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct AgentExitEnvelope {
    pub requires_approval: YesNo,
    #[serde(deserialize_with = "deserialize_required_string")]
    pub approval_request: String,
    pub summary: String,
    pub code_was_modified: YesNo,
}

fn strip_optional_code_fence(text: &str) -> &str {
    let trimmed = text.trim();
    let Some(rest) = trimmed.strip_prefix("```") else {
        return trimmed;
    };
    let Some(after_lang) = rest.find('\n').map(|idx| &rest[idx + 1..]) else {
        return trimmed;
    };
    after_lang
        .trim_end()
        .strip_suffix("```")
        .map(str::trim)
        .unwrap_or(trimmed)
}

fn validate_envelope_json(candidate: &str) -> Result<AgentExitEnvelope, String> {
    let clean = strip_optional_code_fence(candidate);
    let envelope: AgentExitEnvelope =
        serde_json::from_str(clean).map_err(|err| format!("Invalid JSON exit envelope: {err}"))?;

    if envelope.requires_approval.is_yes() && envelope.approval_request.trim().is_empty() {
        return Err(
            "Invalid JSON exit envelope: approval_request must be non-empty when requires_approval is \"yes\""
                .to_string(),
        );
    }

    Ok(envelope)
}

/// Parses and validates the trailing `<EXIT_ENVELOPE>...</EXIT_ENVELOPE>` block from an agent turn response.
pub fn parse_exit_envelope(raw_output: &str) -> Result<AgentExitEnvelope, String> {
    let trimmed = raw_output.trim();
    if trimmed.is_empty() {
        return Err("Agent response was empty; missing JSON exit envelope".to_string());
    }

    let without_trailing_fence = trimmed
        .strip_suffix("```")
        .map(str::trim_end)
        .unwrap_or(trimmed);

    let before_close = without_trailing_fence
        .strip_suffix(EXIT_ENVELOPE_CLOSE_TAG)
        .ok_or_else(|| {
            format!("Agent response did not end with a {EXIT_ENVELOPE_CLOSE_TAG} exit envelope tag")
        })?;

    let open_idx = before_close.rfind(EXIT_ENVELOPE_OPEN_TAG).ok_or_else(|| {
        format!("Agent response was missing opening {EXIT_ENVELOPE_OPEN_TAG} exit envelope tag")
    })?;

    let inner = &before_close[open_idx + EXIT_ENVELOPE_OPEN_TAG.len()..];
    validate_envelope_json(inner)
}

/// Extracts and validates the latest `<EXIT_ENVELOPE>...</EXIT_ENVELOPE>` block from accumulated step logs.
pub fn parse_latest_exit_envelope(logs: &str) -> Option<AgentExitEnvelope> {
    if logs.trim().is_empty() {
        return None;
    }

    let mut search_end = logs.len();
    while let Some(close_idx) = logs[..search_end].rfind(EXIT_ENVELOPE_CLOSE_TAG) {
        let Some(open_idx) = logs[..close_idx].rfind(EXIT_ENVELOPE_OPEN_TAG) else {
            break;
        };
        let inner = &logs[open_idx + EXIT_ENVELOPE_OPEN_TAG.len()..close_idx];
        if let Ok(envelope) = validate_envelope_json(inner) {
            return Some(envelope);
        }
        search_end = open_idx;
    }

    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_exit_envelope_parses_tagged_and_fenced_responses() {
        let tagged = r#"<EXIT_ENVELOPE>
{"requires_approval":"no","approval_request":"","summary":"Done","code_was_modified":"yes"}
</EXIT_ENVELOPE>"#;
        let parsed = parse_exit_envelope(tagged).unwrap();
        assert_eq!(
            parsed,
            AgentExitEnvelope {
                requires_approval: YesNo::No,
                approval_request: String::new(),
                summary: "Done".to_string(),
                code_was_modified: YesNo::Yes,
            }
        );

        let with_prose_and_fence = r#"
Implemented the changes and ran all unit tests.

```xml
<EXIT_ENVELOPE>
```json
{
  "requires_approval": "yes",
  "approval_request": "Need approval to modify src-tauri/src/db/schema.rs",
  "summary": "Paused before editing SQLite schema migration",
  "code_was_modified": "no"
}
```
</EXIT_ENVELOPE>
```
"#;
        let parsed_fenced = parse_exit_envelope(with_prose_and_fence).unwrap();
        assert_eq!(parsed_fenced.requires_approval, YesNo::Yes);
        assert_eq!(
            parsed_fenced.approval_request,
            "Need approval to modify src-tauri/src/db/schema.rs"
        );
        assert_eq!(
            parsed_fenced.summary,
            "Paused before editing SQLite schema migration"
        );
        assert_eq!(parsed_fenced.code_was_modified, YesNo::No);
    }

    #[test]
    fn parse_exit_envelope_handles_braces_inside_json_strings_and_null_approval_request() {
        let raw = r#"Done editing `fn main() { println!("ok"); }`.
<EXIT_ENVELOPE>
{"requires_approval":"no","approval_request":null,"summary":"Updated {braces} and \"quotes\"","code_was_modified":"yes"}
</EXIT_ENVELOPE>"#;
        let parsed = parse_exit_envelope(raw).unwrap();
        assert_eq!(parsed.requires_approval, YesNo::No);
        assert_eq!(parsed.approval_request, "");
        assert_eq!(parsed.summary, r#"Updated {braces} and "quotes""#);
        assert_eq!(parsed.code_was_modified, YesNo::Yes);
    }

    #[test]
    fn parse_exit_envelope_rejects_missing_tags_or_invalid_envelopes() {
        assert!(parse_exit_envelope("").is_err());
        assert!(parse_exit_envelope("Just plain text without JSON").is_err());

        let untagged = r#"{"requires_approval":"no","approval_request":"","summary":"ok","code_was_modified":"no"}"#;
        assert!(parse_exit_envelope(untagged).is_err());

        let missing_open = r#"{"requires_approval":"no","approval_request":"","summary":"ok","code_was_modified":"no"}</EXIT_ENVELOPE>"#;
        assert!(parse_exit_envelope(missing_open).is_err());

        let bool_fields = "<EXIT_ENVELOPE>\n{\"requires_approval\":false,\"approval_request\":\"\",\"summary\":\"ok\",\"code_was_modified\":true}\n</EXIT_ENVELOPE>";
        assert!(parse_exit_envelope(bool_fields).is_err());

        let bad_value = "<EXIT_ENVELOPE>\n{\"requires_approval\":\"maybe\",\"approval_request\":\"\",\"summary\":\"ok\",\"code_was_modified\":\"no\"}\n</EXIT_ENVELOPE>";
        assert!(parse_exit_envelope(bad_value).is_err());

        let missing_key = "<EXIT_ENVELOPE>\n{\"requires_approval\":\"no\",\"summary\":\"ok\",\"code_was_modified\":\"no\"}\n</EXIT_ENVELOPE>";
        assert!(parse_exit_envelope(missing_key).is_err());

        let blank_req = "<EXIT_ENVELOPE>\n{\"requires_approval\":\"yes\",\"approval_request\":\"   \",\"summary\":\"stopped\",\"code_was_modified\":\"no\"}\n</EXIT_ENVELOPE>";
        assert!(parse_exit_envelope(blank_req).is_err());
    }

    #[test]
    fn parse_latest_exit_envelope_extracts_latest_valid_block_from_multi_turn_logs() {
        let logs = [
            "[Tool: Read (src/lib.rs)]",
            "<EXIT_ENVELOPE>",
            r#"{"requires_approval":"yes","approval_request":"Edit schema.rs?","summary":"Needs approval","code_was_modified":"no"}"#,
            "</EXIT_ENVELOPE>",
            "[User approved request. Continuing session...]",
            "Updated schema and tests.",
            "<EXIT_ENVELOPE>",
            r#"{"requires_approval":"no","approval_request":"","summary":"Updated schema and tests","code_was_modified":"yes"}"#,
            "</EXIT_ENVELOPE>",
            "Completed Claude Code (exit 0).",
        ]
        .join("\n");

        assert_eq!(
            parse_latest_exit_envelope(&logs),
            Some(AgentExitEnvelope {
                requires_approval: YesNo::No,
                approval_request: String::new(),
                summary: "Updated schema and tests".to_string(),
                code_was_modified: YesNo::Yes,
            })
        );
        assert_eq!(parse_latest_exit_envelope(""), None);
        assert_eq!(parse_latest_exit_envelope("Plain agent log output"), None);
    }
}
