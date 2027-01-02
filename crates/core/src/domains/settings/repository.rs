use rusqlite::{Connection, OptionalExtension};

pub const PR_READY_NOTIFICATIONS_SETTING_KEY: &str = "pr_ready_notifications_enabled";
pub const PR_MERGED_NOTIFICATIONS_SETTING_KEY: &str = "pr_merged_notifications_enabled";
pub const PREVENT_SYSTEM_SLEEP_SETTING_KEY: &str = "prevent_system_sleep_during_workflows";
pub const PREVENT_DISPLAY_SLEEP_SETTING_KEY: &str = "prevent_display_sleep_during_workflows";
pub const DEBUG_LOGS_SETTING_KEY: &str = "debug_logs_enabled";

pub fn get_app_setting(conn: &Connection, key: &str) -> Result<Option<String>, rusqlite::Error> {
    conn.query_row(
        "SELECT value FROM app_settings WHERE key = ?1",
        [key],
        |row| row.get(0),
    )
    .optional()
}

pub fn set_app_setting(conn: &Connection, key: &str, value: &str) -> Result<(), rusqlite::Error> {
    conn.execute(
        "INSERT INTO app_settings (key, value, updated_at)
         VALUES (?1, ?2, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
         ON CONFLICT(key) DO UPDATE SET
            value = excluded.value,
            updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')",
        rusqlite::params![key, value],
    )?;
    Ok(())
}

fn is_bool_app_setting_enabled(
    conn: &Connection,
    key: &str,
    default: bool,
) -> Result<bool, rusqlite::Error> {
    match get_app_setting(conn, key)? {
        Some(v) => Ok(v != "false" && v != "0"),
        None => Ok(default),
    }
}

fn set_bool_app_setting_enabled(
    conn: &Connection,
    key: &str,
    enabled: bool,
) -> Result<(), rusqlite::Error> {
    set_app_setting(conn, key, if enabled { "true" } else { "false" })
}

pub fn is_pr_ready_notifications_enabled(conn: &Connection) -> Result<bool, rusqlite::Error> {
    is_bool_app_setting_enabled(conn, PR_READY_NOTIFICATIONS_SETTING_KEY, true)
}

pub fn set_pr_ready_notifications_enabled(
    conn: &Connection,
    enabled: bool,
) -> Result<(), rusqlite::Error> {
    set_bool_app_setting_enabled(conn, PR_READY_NOTIFICATIONS_SETTING_KEY, enabled)
}

pub fn is_pr_merged_notifications_enabled(conn: &Connection) -> Result<bool, rusqlite::Error> {
    is_bool_app_setting_enabled(conn, PR_MERGED_NOTIFICATIONS_SETTING_KEY, true)
}

pub fn set_pr_merged_notifications_enabled(
    conn: &Connection,
    enabled: bool,
) -> Result<(), rusqlite::Error> {
    set_bool_app_setting_enabled(conn, PR_MERGED_NOTIFICATIONS_SETTING_KEY, enabled)
}

pub fn is_prevent_system_sleep_enabled(conn: &Connection) -> Result<bool, rusqlite::Error> {
    is_bool_app_setting_enabled(conn, PREVENT_SYSTEM_SLEEP_SETTING_KEY, false)
}

pub fn set_prevent_system_sleep_enabled(
    conn: &Connection,
    enabled: bool,
) -> Result<(), rusqlite::Error> {
    set_bool_app_setting_enabled(conn, PREVENT_SYSTEM_SLEEP_SETTING_KEY, enabled)
}

pub fn is_prevent_display_sleep_enabled(conn: &Connection) -> Result<bool, rusqlite::Error> {
    is_bool_app_setting_enabled(conn, PREVENT_DISPLAY_SLEEP_SETTING_KEY, false)
}

pub fn set_prevent_display_sleep_enabled(
    conn: &Connection,
    enabled: bool,
) -> Result<(), rusqlite::Error> {
    set_bool_app_setting_enabled(conn, PREVENT_DISPLAY_SLEEP_SETTING_KEY, enabled)
}

pub fn is_debug_logs_enabled(conn: &Connection) -> Result<bool, rusqlite::Error> {
    is_bool_app_setting_enabled(conn, DEBUG_LOGS_SETTING_KEY, false)
}

pub fn set_debug_logs_enabled(conn: &Connection, enabled: bool) -> Result<(), rusqlite::Error> {
    set_bool_app_setting_enabled(conn, DEBUG_LOGS_SETTING_KEY, enabled)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::init_schema;

    #[test]
    fn app_settings_roundtrip_and_notification_bool_defaults() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();

        assert_eq!(get_app_setting(&conn, "theme").unwrap(), None);
        assert!(is_pr_ready_notifications_enabled(&conn).unwrap());
        assert!(is_pr_merged_notifications_enabled(&conn).unwrap());

        set_pr_ready_notifications_enabled(&conn, false).unwrap();
        assert!(!is_pr_ready_notifications_enabled(&conn).unwrap());
        set_pr_ready_notifications_enabled(&conn, true).unwrap();
        assert!(is_pr_ready_notifications_enabled(&conn).unwrap());

        set_pr_merged_notifications_enabled(&conn, false).unwrap();
        assert!(!is_pr_merged_notifications_enabled(&conn).unwrap());

        set_app_setting(&conn, PR_READY_NOTIFICATIONS_SETTING_KEY, "0").unwrap();
        assert!(!is_pr_ready_notifications_enabled(&conn).unwrap());
        set_app_setting(&conn, PR_READY_NOTIFICATIONS_SETTING_KEY, "1").unwrap();
        assert!(is_pr_ready_notifications_enabled(&conn).unwrap());
        set_app_setting(&conn, PR_READY_NOTIFICATIONS_SETTING_KEY, "yes").unwrap();
        assert!(is_pr_ready_notifications_enabled(&conn).unwrap());
        set_app_setting(&conn, PR_READY_NOTIFICATIONS_SETTING_KEY, "false").unwrap();
        assert!(!is_pr_ready_notifications_enabled(&conn).unwrap());

        set_app_setting(&conn, "theme", "dark").unwrap();
        set_app_setting(&conn, "theme", "light").unwrap();
        assert_eq!(
            get_app_setting(&conn, "theme").unwrap().as_deref(),
            Some("light")
        );
    }

    #[test]
    fn app_settings_empty_string_and_bool_edge_values() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();

        set_app_setting(&conn, "empty_key", "").unwrap();
        assert_eq!(
            get_app_setting(&conn, "empty_key").unwrap().as_deref(),
            Some("")
        );

        // Exact bool helper contract: only "false" and "0" disable the flag; "", "FALSE", "off" stay truthy.
        for truthy_raw in ["", "FALSE", "off"] {
            set_app_setting(&conn, PR_MERGED_NOTIFICATIONS_SETTING_KEY, truthy_raw).unwrap();
            assert!(is_pr_merged_notifications_enabled(&conn).unwrap());
        }
        for falsy_raw in ["false", "0"] {
            set_app_setting(&conn, PR_MERGED_NOTIFICATIONS_SETTING_KEY, falsy_raw).unwrap();
            assert!(!is_pr_merged_notifications_enabled(&conn).unwrap());
        }
    }

    #[test]
    fn os_sleep_settings_default_to_false_and_roundtrip() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();

        assert!(!is_prevent_system_sleep_enabled(&conn).unwrap());
        assert!(!is_prevent_display_sleep_enabled(&conn).unwrap());
        assert_eq!(
            get_app_setting(&conn, PREVENT_SYSTEM_SLEEP_SETTING_KEY).unwrap(),
            None
        );
        assert_eq!(
            get_app_setting(&conn, PREVENT_DISPLAY_SLEEP_SETTING_KEY).unwrap(),
            None
        );

        set_prevent_system_sleep_enabled(&conn, true).unwrap();
        assert!(is_prevent_system_sleep_enabled(&conn).unwrap());
        assert!(!is_prevent_display_sleep_enabled(&conn).unwrap());

        set_prevent_display_sleep_enabled(&conn, true).unwrap();
        assert!(is_prevent_display_sleep_enabled(&conn).unwrap());

        set_prevent_system_sleep_enabled(&conn, false).unwrap();
        set_prevent_display_sleep_enabled(&conn, false).unwrap();
        assert!(!is_prevent_system_sleep_enabled(&conn).unwrap());
        assert!(!is_prevent_display_sleep_enabled(&conn).unwrap());

        set_app_setting(&conn, PREVENT_SYSTEM_SLEEP_SETTING_KEY, "1").unwrap();
        assert!(is_prevent_system_sleep_enabled(&conn).unwrap());
        set_app_setting(&conn, PREVENT_SYSTEM_SLEEP_SETTING_KEY, "0").unwrap();
        assert!(!is_prevent_system_sleep_enabled(&conn).unwrap());
    }

    #[test]
    fn debug_logs_setting_defaults_to_false_and_persists() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();

        assert!(!is_debug_logs_enabled(&conn).unwrap());
        assert_eq!(
            get_app_setting(&conn, DEBUG_LOGS_SETTING_KEY).unwrap(),
            None
        );

        set_debug_logs_enabled(&conn, true).unwrap();
        assert!(is_debug_logs_enabled(&conn).unwrap());
        assert_eq!(
            get_app_setting(&conn, DEBUG_LOGS_SETTING_KEY)
                .unwrap()
                .as_deref(),
            Some("true")
        );

        set_debug_logs_enabled(&conn, false).unwrap();
        assert!(!is_debug_logs_enabled(&conn).unwrap());
        assert_eq!(
            get_app_setting(&conn, DEBUG_LOGS_SETTING_KEY)
                .unwrap()
                .as_deref(),
            Some("false")
        );

        set_app_setting(&conn, DEBUG_LOGS_SETTING_KEY, "1").unwrap();
        assert!(is_debug_logs_enabled(&conn).unwrap());
        set_app_setting(&conn, DEBUG_LOGS_SETTING_KEY, "0").unwrap();
        assert!(!is_debug_logs_enabled(&conn).unwrap());
    }
}
