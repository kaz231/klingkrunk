use klingkrunk_core::logging::{
    LogEntry, LogLevel, LogMessage, LogSource, LogTarget, emit_entry, is_debug_logs_enabled,
    normalize_utc_timestamp,
};
use serde_json::{Map, Value};

/// Writes a structured frontend log entry to the combined JSONL log sink.
#[tauri::command]
pub fn write_frontend_log(
    level: String,
    target: String,
    message: String,
    context: Option<Value>,
    timestamp: Option<String>,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("write_frontend_log");
    let parsed_level = LogLevel::parse(&level)?;
    let parsed_target = LogTarget::parse(&target)?;
    let parsed_message = LogMessage::parse(&message)?;
    if parsed_level == LogLevel::Debug && !is_debug_logs_enabled() {
        return Ok(());
    }
    let normalized_ts = normalize_utc_timestamp(timestamp.as_deref());
    let entry = LogEntry::with_timestamp(
        normalized_ts,
        parsed_level,
        LogSource::Frontend,
        parsed_target.as_str(),
        parsed_message.as_str(),
        context.unwrap_or_else(|| Value::Object(Map::new())),
    );
    emit_entry(entry);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use klingkrunk_core::logging::{REDACTED_VALUE, capture_logs, with_scoped_debug_logs};
    use serde_json::json;

    #[test]
    fn write_frontend_log_records_canonical_entry_and_redacts_secrets() {
        let (res, entries) = capture_logs(|| {
            write_frontend_log(
                "error".to_string(),
                "features.issues".to_string(),
                "Issue list could not be loaded due to error".to_string(),
                Some(json!({
                    "project_id": 12,
                    "origin_error": "HTTP 401",
                    "access_token": "secret-tok"
                })),
                Some("2026-01-15T12:34:56.789Z".to_string()),
            )
        });
        assert!(res.is_ok());
        assert_eq!(entries.len(), 1);
        let entry = &entries[0];
        assert_eq!(entry.timestamp, "2026-01-15T12:34:56.789Z");
        assert_eq!(entry.level, LogLevel::Error);
        assert_eq!(entry.source, LogSource::Frontend);
        assert_eq!(entry.target, "features.issues");
        assert_eq!(entry.message, "Issue list could not be loaded due to error");
        assert_eq!(entry.context["project_id"], 12);
        assert_eq!(entry.context["access_token"], REDACTED_VALUE);
    }

    #[test]
    fn write_frontend_log_rejects_invalid_inputs() {
        assert!(
            write_frontend_log(
                "verbose".to_string(),
                "features.issues".to_string(),
                "msg".to_string(),
                None,
                None
            )
            .is_err()
        );
        assert!(
            write_frontend_log(
                "warn".to_string(),
                "   ".to_string(),
                "msg".to_string(),
                None,
                None
            )
            .is_err()
        );
        assert!(
            write_frontend_log(
                "warn".to_string(),
                "features.issues".to_string(),
                "   ".to_string(),
                None,
                None
            )
            .is_err()
        );
    }

    #[test]
    fn write_frontend_log_filters_debug_entries_by_debug_logs_setting() {
        let (disabled_res, disabled_entries) = with_scoped_debug_logs(false, || {
            capture_logs(|| {
                write_frontend_log(
                    "debug".to_string(),
                    "features.settings".to_string(),
                    "Debug message should be dropped".to_string(),
                    Some(json!({ "access_token": "secret" })),
                    None,
                )?;
                write_frontend_log(
                    "info".to_string(),
                    "features.settings".to_string(),
                    "Info message should remain".to_string(),
                    None,
                    None,
                )
            })
        });
        assert!(disabled_res.is_ok());
        assert_eq!(disabled_entries.len(), 1);
        assert_eq!(disabled_entries[0].level, LogLevel::Info);

        let (enabled_res, enabled_entries) = with_scoped_debug_logs(true, || {
            capture_logs(|| {
                write_frontend_log(
                    "debug".to_string(),
                    "features.settings".to_string(),
                    "Debug message should emit".to_string(),
                    Some(json!({ "access_token": "secret" })),
                    None,
                )
            })
        });
        assert!(enabled_res.is_ok());
        assert_eq!(enabled_entries.len(), 1);
        assert_eq!(enabled_entries[0].level, LogLevel::Debug);
        assert_eq!(enabled_entries[0].source, LogSource::Frontend);
        assert_eq!(enabled_entries[0].context["access_token"], REDACTED_VALUE);
    }
}
