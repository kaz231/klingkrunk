use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ConnectorRecord {
    pub id: String,
    pub provider: String,
    pub endpoint: String,
    pub client_id: Option<String>,
    pub client_secret: Option<String>,
    pub access_token: Option<String>,
    pub refresh_token: Option<String>,
    pub token_expires_at: Option<i64>,
    pub scope: Option<String>,
    pub account_name: Option<String>,
    pub account_email: Option<String>,
    pub account_id: Option<String>,
    pub tenant_id: Option<String>,
    pub tenant_name: Option<String>,
    pub tenant_url: Option<String>,
    pub sites_json: Option<String>,
    pub status: String,
    pub last_error: Option<String>,
    pub updated_at: String,
    pub created_at: String,
}

fn row_to_connector(row: &rusqlite::Row<'_>) -> Result<ConnectorRecord, rusqlite::Error> {
    Ok(ConnectorRecord {
        id: row.get(0)?,
        provider: row.get(1)?,
        endpoint: row.get(2)?,
        client_id: row.get(3)?,
        client_secret: row.get(4)?,
        access_token: row.get(5)?,
        refresh_token: row.get(6)?,
        token_expires_at: row.get(7)?,
        scope: row.get(8)?,
        account_name: row.get(9)?,
        account_email: row.get(10)?,
        account_id: row.get(11)?,
        tenant_id: row.get(12)?,
        tenant_name: row.get(13)?,
        tenant_url: row.get(14)?,
        sites_json: row.get(15)?,
        status: row.get(16)?,
        last_error: row.get(17)?,
        updated_at: row.get(18)?,
        created_at: row.get(19)?,
    })
}

/// Fetches a connector record by its unique ID.
pub fn get_connector(
    conn: &Connection,
    id: &str,
) -> Result<Option<ConnectorRecord>, rusqlite::Error> {
    conn.query_row(
        "SELECT id, provider, endpoint, client_id, client_secret, access_token, refresh_token,
                token_expires_at, scope, account_name, account_email, account_id,
                tenant_id, tenant_name, tenant_url, sites_json, status, last_error,
                updated_at, created_at
         FROM connectors
         WHERE id = ?1",
        params![id],
        row_to_connector,
    )
    .optional()
}

/// Lists all connector records for a given provider (e.g. `"github"`), ordered by most recently updated.
pub fn list_connectors_by_provider(
    conn: &Connection,
    provider: &str,
) -> Result<Vec<ConnectorRecord>, rusqlite::Error> {
    let mut stmt = conn.prepare(
        "SELECT id, provider, endpoint, client_id, client_secret, access_token, refresh_token,
                token_expires_at, scope, account_name, account_email, account_id,
                tenant_id, tenant_name, tenant_url, sites_json, status, last_error,
                updated_at, created_at
         FROM connectors
         WHERE provider = ?1
         ORDER BY updated_at DESC, id ASC",
    )?;
    let rows = stmt.query_map(params![provider], row_to_connector)?;
    rows.collect()
}

fn list_connectors_with_project_counts_by_column(
    conn: &Connection,
    provider: &str,
    project_connector_col: &str,
) -> Result<Vec<(ConnectorRecord, i64)>, rusqlite::Error> {
    let sql = format!(
        "SELECT c.id, c.provider, c.endpoint, c.client_id, c.client_secret, c.access_token,
                c.refresh_token, c.token_expires_at, c.scope, c.account_name, c.account_email,
                c.account_id, c.tenant_id, c.tenant_name, c.tenant_url, c.sites_json,
                c.status, c.last_error, c.updated_at, c.created_at,
                COUNT(p.id) AS assigned_project_count
         FROM connectors c
         LEFT JOIN projects p ON p.{project_connector_col} = c.id
         WHERE c.provider = ?1
         GROUP BY c.id
         ORDER BY c.updated_at DESC, c.id ASC"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(params![provider], |row| {
        let record = row_to_connector(row)?;
        let count: i64 = row.get(20)?;
        Ok((record, count))
    })?;
    rows.collect()
}

/// Lists all GitHub connectors with the count of projects assigned to each, ordered by most recently updated.
pub fn list_github_connectors_with_project_counts(
    conn: &Connection,
) -> Result<Vec<(ConnectorRecord, i64)>, rusqlite::Error> {
    list_connectors_with_project_counts_by_column(conn, "github", "github_connector_id")
}

/// Lists all Slack connectors with the count of projects assigned to each, ordered by most recently updated.
pub fn list_slack_connectors_with_project_counts(
    conn: &Connection,
) -> Result<Vec<(ConnectorRecord, i64)>, rusqlite::Error> {
    list_connectors_with_project_counts_by_column(conn, "slack", "slack_connector_id")
}

/// Inserts or updates a connector record in SQLite.
pub fn upsert_connector(
    conn: &Connection,
    record: &ConnectorRecord,
) -> Result<(), rusqlite::Error> {
    conn.execute(
        "INSERT INTO connectors (
            id, provider, endpoint, client_id, client_secret, access_token, refresh_token,
            token_expires_at, scope, account_name, account_email, account_id,
            tenant_id, tenant_name, tenant_url, sites_json, status, last_error
         ) VALUES (
            ?1, ?2, ?3, ?4, ?5, ?6, ?7,
            ?8, ?9, ?10, ?11, ?12,
            ?13, ?14, ?15, ?16, ?17, ?18
         )
         ON CONFLICT(id) DO UPDATE SET
            provider = excluded.provider,
            endpoint = excluded.endpoint,
            client_id = excluded.client_id,
            client_secret = excluded.client_secret,
            access_token = excluded.access_token,
            refresh_token = excluded.refresh_token,
            token_expires_at = excluded.token_expires_at,
            scope = excluded.scope,
            account_name = excluded.account_name,
            account_email = excluded.account_email,
            account_id = excluded.account_id,
            tenant_id = excluded.tenant_id,
            tenant_name = excluded.tenant_name,
            tenant_url = excluded.tenant_url,
            sites_json = excluded.sites_json,
            status = excluded.status,
            last_error = excluded.last_error,
            updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')",
        params![
            record.id,
            record.provider,
            record.endpoint,
            record.client_id,
            record.client_secret,
            record.access_token,
            record.refresh_token,
            record.token_expires_at,
            record.scope,
            record.account_name,
            record.account_email,
            record.account_id,
            record.tenant_id,
            record.tenant_name,
            record.tenant_url,
            record.sites_json,
            record.status,
            record.last_error,
        ],
    )?;
    Ok(())
}

/// Updates the active tenant (cloud site) for a connected connector.
pub fn update_connector_tenant(
    conn: &Connection,
    id: &str,
    tenant_id: &str,
    tenant_name: Option<&str>,
    tenant_url: Option<&str>,
) -> Result<bool, rusqlite::Error> {
    let changed = conn.execute(
        "UPDATE connectors
         SET tenant_id = ?2,
             tenant_name = ?3,
             tenant_url = ?4,
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE id = ?1",
        params![id, tenant_id, tenant_name, tenant_url],
    )?;
    Ok(changed > 0)
}

/// Deletes a connector record by ID.
pub fn delete_connector(conn: &Connection, id: &str) -> Result<(), rusqlite::Error> {
    conn.execute("DELETE FROM connectors WHERE id = ?1", params![id])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::init_schema;
    use crate::domains::projects::{
        add_project, set_project_github_connector, set_project_slack_connector,
    };
    use std::fs;

    fn make_connector_record(id: &str, provider: &str) -> ConnectorRecord {
        ConnectorRecord {
            id: id.to_string(),
            provider: provider.to_string(),
            endpoint: "https://example.com/mcp".to_string(),
            client_id: Some("cid".to_string()),
            client_secret: None,
            access_token: Some("tok".to_string()),
            refresh_token: None,
            token_expires_at: None,
            scope: None,
            account_name: Some("Tester".to_string()),
            account_email: None,
            account_id: None,
            tenant_id: None,
            tenant_name: None,
            tenant_url: None,
            sites_json: None,
            status: "connected".to_string(),
            last_error: None,
            updated_at: String::new(),
            created_at: String::new(),
        }
    }

    #[test]
    fn test_connector_crud() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();

        assert!(get_connector(&conn, "atlassian-mcp-v2").unwrap().is_none());

        let record = ConnectorRecord {
            id: "atlassian-mcp-v2".to_string(),
            provider: "atlassian".to_string(),
            endpoint: "https://mcp.atlassian.com/v2/mcp".to_string(),
            client_id: Some("client-123".to_string()),
            client_secret: None,
            access_token: Some("tok-abc".to_string()),
            refresh_token: Some("ref-xyz".to_string()),
            token_expires_at: Some(1_900_000_000),
            scope: Some("read:me read:jira:agent-interface".to_string()),
            account_name: Some("Ada Lovelace".to_string()),
            account_email: Some("ada@example.com".to_string()),
            account_id: Some("acc-1".to_string()),
            tenant_id: Some("cloud-1".to_string()),
            tenant_name: Some("Acme Corp".to_string()),
            tenant_url: Some("https://acme.atlassian.net".to_string()),
            sites_json: Some(
                r#"[{"id":"cloud-1","name":"Acme Corp","url":"https://acme.atlassian.net"}]"#
                    .to_string(),
            ),
            status: "connected".to_string(),
            last_error: None,
            updated_at: String::new(),
            created_at: String::new(),
        };

        upsert_connector(&conn, &record).unwrap();
        let fetched = get_connector(&conn, "atlassian-mcp-v2").unwrap().unwrap();
        assert_eq!(fetched.account_email.as_deref(), Some("ada@example.com"));
        assert_eq!(fetched.tenant_id.as_deref(), Some("cloud-1"));
        assert_eq!(fetched.status, "connected");

        let updated = update_connector_tenant(
            &conn,
            "atlassian-mcp-v2",
            "cloud-2",
            Some("Beta Inc"),
            Some("https://beta.atlassian.net"),
        )
        .unwrap();
        assert!(updated);

        let fetched2 = get_connector(&conn, "atlassian-mcp-v2").unwrap().unwrap();
        assert_eq!(fetched2.tenant_id.as_deref(), Some("cloud-2"));
        assert_eq!(fetched2.tenant_name.as_deref(), Some("Beta Inc"));

        delete_connector(&conn, "atlassian-mcp-v2").unwrap();
        assert!(get_connector(&conn, "atlassian-mcp-v2").unwrap().is_none());
    }

    #[test]
    fn list_github_and_slack_connectors_with_project_counts_aggregate_zero_and_multiple() {
        let base = crate::test_support::tempdir().unwrap();
        let d1 = base.path().join("p1");
        let d2 = base.path().join("p2");
        let d3 = base.path().join("p3");
        fs::create_dir_all(&d1).unwrap();
        fs::create_dir_all(&d2).unwrap();
        fs::create_dir_all(&d3).unwrap();

        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let p1 = add_project(&conn, d1.to_str().unwrap()).unwrap();
        let p2 = add_project(&conn, d2.to_str().unwrap()).unwrap();
        let p3 = add_project(&conn, d3.to_str().unwrap()).unwrap();

        upsert_connector(&conn, &make_connector_record("gh-0", "github")).unwrap();
        upsert_connector(&conn, &make_connector_record("gh-1", "github")).unwrap();
        upsert_connector(&conn, &make_connector_record("gh-2", "github")).unwrap();
        upsert_connector(&conn, &make_connector_record("sl-0", "slack")).unwrap();
        upsert_connector(&conn, &make_connector_record("sl-2", "slack")).unwrap();
        upsert_connector(&conn, &make_connector_record("atl-1", "atlassian")).unwrap();

        set_project_github_connector(&conn, p1.id, Some("gh-1")).unwrap();
        set_project_github_connector(&conn, p2.id, Some("gh-2")).unwrap();
        set_project_github_connector(&conn, p3.id, Some("gh-2")).unwrap();

        set_project_slack_connector(&conn, p1.id, Some("sl-2")).unwrap();
        set_project_slack_connector(&conn, p2.id, Some("sl-2")).unwrap();

        let gh = list_github_connectors_with_project_counts(&conn).unwrap();
        assert_eq!(gh.len(), 3);
        let gh_counts: Vec<(&str, i64)> = gh
            .iter()
            .map(|(rec, count)| (rec.id.as_str(), *count))
            .collect();
        assert!(gh_counts.contains(&("gh-0", 0)));
        assert!(gh_counts.contains(&("gh-1", 1)));
        assert!(gh_counts.contains(&("gh-2", 2)));

        let sl = list_slack_connectors_with_project_counts(&conn).unwrap();
        assert_eq!(sl.len(), 2);
        let sl_counts: Vec<(&str, i64)> = sl
            .iter()
            .map(|(rec, count)| (rec.id.as_str(), *count))
            .collect();
        assert!(sl_counts.contains(&("sl-0", 0)));
        assert!(sl_counts.contains(&("sl-2", 2)));
    }

    #[test]
    fn upsert_connector_updates_existing_and_update_tenant_unknown_returns_false() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();

        assert!(!update_connector_tenant(&conn, "missing-id", "t1", Some("Name"), None).unwrap());

        let initial = make_connector_record("gh-upsert", "github");
        upsert_connector(&conn, &initial).unwrap();

        let updated_rec = ConnectorRecord {
            access_token: Some("tok-2".to_string()),
            status: "error".to_string(),
            last_error: Some("token expired".to_string()),
            account_name: Some("Updated Tester".to_string()),
            ..initial
        };
        upsert_connector(&conn, &updated_rec).unwrap();

        let fetched = get_connector(&conn, "gh-upsert").unwrap().unwrap();
        assert_eq!(fetched.access_token.as_deref(), Some("tok-2"));
        assert_eq!(fetched.status, "error");
        assert_eq!(fetched.last_error.as_deref(), Some("token expired"));
        assert_eq!(fetched.account_name.as_deref(), Some("Updated Tester"));
        assert_eq!(
            list_connectors_by_provider(&conn, "github").unwrap().len(),
            1
        );
    }
}
