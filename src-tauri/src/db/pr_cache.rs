use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;

#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
pub struct PrStatusRecord {
    pub task_id: i64,
    pub pr_url: String,
    pub pr_number: Option<u64>,
    pub pr_state: String,
    pub merged: bool,
    pub draft: bool,
    pub mergeable: Option<bool>,
    pub head_sha: Option<String>,
    pub review_status: Option<String>,
    pub approvals_count: usize,
    pub changes_requested_count: usize,
    pub ci_status: Option<String>,
    pub comments_count: usize,
    pub resolved_comments_count: Option<usize>,
    pub review_threads_count: Option<usize>,
    pub requested_reviewers: Vec<String>,
    pub pr_etag: Option<String>,
    pub pr_last_modified: Option<String>,
    pub checks_etag: Option<String>,
    pub github_updated_at: Option<String>,
    pub last_checked_at: Option<String>,
    pub last_error: Option<String>,
    pub updated_at: String,
}

#[derive(Debug, Clone)]
pub struct TrackedPrTarget {
    pub task_id: i64,
    pub project_id: i64,
    pub pr_url: String,
    pub cached: Option<PrStatusRecord>,
}

fn parse_reviewers_json(raw: Option<String>) -> Vec<String> {
    raw.and_then(|s| serde_json::from_str::<Vec<String>>(&s).ok())
        .unwrap_or_default()
}

fn opt_non_neg_usize(value: Option<i64>) -> Option<usize> {
    value.and_then(|v| usize::try_from(v).ok())
}

fn non_neg_usize(value: i64) -> usize {
    usize::try_from(value).unwrap_or(0)
}

fn map_pr_status_row(
    row: &rusqlite::Row<'_>,
    offset: usize,
) -> Result<PrStatusRecord, rusqlite::Error> {
    let pr_number_int: Option<i64> = row.get(offset + 2)?;
    let mergeable_int: Option<i64> = row.get(offset + 6)?;
    let approvals_int: i64 = row.get(offset + 9)?;
    let changes_requested_int: i64 = row.get(offset + 10)?;
    let comments_int: i64 = row.get(offset + 12)?;
    let resolved_comments_int: Option<i64> = row.get(offset + 13)?;
    let review_threads_int: Option<i64> = row.get(offset + 14)?;
    let reviewers_raw: Option<String> = row.get(offset + 15)?;
    Ok(PrStatusRecord {
        task_id: row.get(offset)?,
        pr_url: row.get(offset + 1)?,
        pr_number: pr_number_int.and_then(|v| u64::try_from(v).ok()),
        pr_state: row.get(offset + 3)?,
        merged: row.get::<_, i64>(offset + 4)? != 0,
        draft: row.get::<_, i64>(offset + 5)? != 0,
        mergeable: mergeable_int.map(|v| v != 0),
        head_sha: row.get(offset + 7)?,
        review_status: row.get(offset + 8)?,
        approvals_count: non_neg_usize(approvals_int),
        changes_requested_count: non_neg_usize(changes_requested_int),
        ci_status: row.get(offset + 11)?,
        comments_count: non_neg_usize(comments_int),
        resolved_comments_count: opt_non_neg_usize(resolved_comments_int),
        review_threads_count: opt_non_neg_usize(review_threads_int),
        requested_reviewers: parse_reviewers_json(reviewers_raw),
        pr_etag: row.get(offset + 16)?,
        pr_last_modified: row.get(offset + 17)?,
        checks_etag: row.get(offset + 18)?,
        github_updated_at: row.get(offset + 19)?,
        last_checked_at: row.get(offset + 20)?,
        last_error: row.get(offset + 21)?,
        updated_at: row.get(offset + 22)?,
    })
}

/// Lists all non-archived tasks with a `pr_url` whose cached PR state is not yet `merged` or `closed`.
pub fn list_tracked_open_prs(conn: &Connection) -> Result<Vec<TrackedPrTarget>, rusqlite::Error> {
    let mut stmt = conn.prepare(
        "SELECT t.id, t.project_id, t.pr_url,
                c.task_id, c.pr_url, c.pr_number, c.pr_state, c.merged, c.draft, c.mergeable,
                c.head_sha, c.review_status, c.approvals_count, c.changes_requested_count,
                c.ci_status, c.comments_count, c.resolved_comments_count, c.review_threads_count,
                c.requested_reviewers_json,
                c.pr_etag, c.pr_last_modified, c.checks_etag, c.github_updated_at,
                c.last_checked_at, c.last_error, c.updated_at
         FROM tasks t
         LEFT JOIN pr_status_cache c ON c.task_id = t.id AND c.pr_url = t.pr_url
         WHERE t.archived_at IS NULL
           AND t.pr_url IS NOT NULL
           AND TRIM(t.pr_url, ' ' || char(9) || char(10) || char(13)) != ''
           AND (
               c.task_id IS NULL
               OR (c.merged = 0 AND LOWER(c.pr_state) NOT IN ('merged', 'closed'))
           )
         ORDER BY t.id ASC",
    )?;

    let rows = stmt.query_map([], |row| {
        let task_id: i64 = row.get(0)?;
        let project_id: i64 = row.get(1)?;
        let pr_url: String = row.get(2)?;
        let cached_task_id: Option<i64> = row.get(3)?;
        let cached = if cached_task_id.is_some() {
            Some(map_pr_status_row(row, 3)?)
        } else {
            None
        };
        Ok(TrackedPrTarget {
            task_id,
            project_id,
            pr_url,
            cached,
        })
    })?;

    rows.collect()
}

pub fn upsert_pr_status_cache(
    conn: &Connection,
    record: &PrStatusRecord,
) -> Result<PrStatusRecord, String> {
    let reviewers_json =
        serde_json::to_string(&record.requested_reviewers).unwrap_or_else(|_| "[]".to_string());
    let pr_number_int = record.pr_number.and_then(|n| i64::try_from(n).ok());
    let mergeable_int = record.mergeable.map(|b| if b { 1i64 } else { 0i64 });
    let approvals_int = i64::try_from(record.approvals_count).unwrap_or(i64::MAX);
    let changes_requested_int = i64::try_from(record.changes_requested_count).unwrap_or(i64::MAX);
    let comments_int = i64::try_from(record.comments_count).unwrap_or(i64::MAX);
    let resolved_comments_int = record
        .resolved_comments_count
        .and_then(|n| i64::try_from(n).ok());
    let review_threads_int = record
        .review_threads_count
        .and_then(|n| i64::try_from(n).ok());

    conn.execute(
        "INSERT INTO pr_status_cache (
            task_id, pr_url, pr_number, pr_state, merged, draft, mergeable, head_sha,
            review_status, approvals_count, changes_requested_count, ci_status,
            comments_count, resolved_comments_count, review_threads_count,
            requested_reviewers_json,
            pr_etag, pr_last_modified, checks_etag, github_updated_at,
            last_checked_at, last_error, updated_at
         ) VALUES (
            ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8,
            ?9, ?10, ?11, ?12,
            ?13, ?14, ?15,
            ?16,
            ?17, ?18, ?19, ?20,
            strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), ?21, strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         )
         ON CONFLICT(task_id) DO UPDATE SET
            pr_url = excluded.pr_url,
            pr_number = excluded.pr_number,
            pr_state = excluded.pr_state,
            merged = excluded.merged,
            draft = excluded.draft,
            mergeable = excluded.mergeable,
            head_sha = excluded.head_sha,
            review_status = excluded.review_status,
            approvals_count = excluded.approvals_count,
            changes_requested_count = excluded.changes_requested_count,
            ci_status = excluded.ci_status,
            comments_count = excluded.comments_count,
            resolved_comments_count = excluded.resolved_comments_count,
            review_threads_count = excluded.review_threads_count,
            requested_reviewers_json = excluded.requested_reviewers_json,
            pr_etag = excluded.pr_etag,
            pr_last_modified = excluded.pr_last_modified,
            checks_etag = excluded.checks_etag,
            github_updated_at = excluded.github_updated_at,
            last_checked_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now'),
            last_error = excluded.last_error,
            updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')",
        params![
            record.task_id,
            record.pr_url,
            pr_number_int,
            record.pr_state,
            if record.merged { 1i64 } else { 0i64 },
            if record.draft { 1i64 } else { 0i64 },
            mergeable_int,
            record.head_sha,
            record.review_status,
            approvals_int,
            changes_requested_int,
            record.ci_status,
            comments_int,
            resolved_comments_int,
            review_threads_int,
            reviewers_json,
            record.pr_etag,
            record.pr_last_modified,
            record.checks_etag,
            record.github_updated_at,
            record.last_error,
        ],
    )
    .map_err(|e| e.to_string())?;

    get_pr_status(conn, record.task_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Failed to load saved PR status".to_string())
}

pub fn get_pr_status(
    conn: &Connection,
    task_id: i64,
) -> Result<Option<PrStatusRecord>, rusqlite::Error> {
    conn.query_row(
        "SELECT task_id, pr_url, pr_number, pr_state, merged, draft, mergeable,
                head_sha, review_status, approvals_count, changes_requested_count, ci_status,
                comments_count, resolved_comments_count, review_threads_count,
                requested_reviewers_json,
                pr_etag, pr_last_modified, checks_etag, github_updated_at,
                last_checked_at, last_error, updated_at
         FROM pr_status_cache
         WHERE task_id = ?1",
        [task_id],
        |row| map_pr_status_row(row, 0),
    )
    .optional()
}

pub fn list_pr_statuses(conn: &Connection) -> Result<Vec<PrStatusRecord>, rusqlite::Error> {
    let mut stmt = conn.prepare(
        "SELECT task_id, pr_url, pr_number, pr_state, merged, draft, mergeable,
                head_sha, review_status, approvals_count, changes_requested_count, ci_status,
                comments_count, resolved_comments_count, review_threads_count,
                requested_reviewers_json,
                pr_etag, pr_last_modified, checks_etag, github_updated_at,
                last_checked_at, last_error, updated_at
         FROM pr_status_cache
         ORDER BY task_id ASC",
    )?;
    let rows = stmt.query_map([], |row| map_pr_status_row(row, 0))?;
    rows.collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{
        NewTask, add_project, archive_task, create_task, init_schema, update_task_pr_url,
    };

    fn make_pr_record(task_id: i64, pr_url: &str, pr_state: &str, merged: bool) -> PrStatusRecord {
        PrStatusRecord {
            task_id,
            pr_url: pr_url.to_string(),
            pr_number: pr_url.rsplit('/').next().and_then(|s| s.parse().ok()),
            pr_state: pr_state.to_string(),
            merged,
            draft: false,
            mergeable: Some(true),
            head_sha: Some("sha1".to_string()),
            review_status: Some("approved".to_string()),
            approvals_count: 1,
            changes_requested_count: 0,
            ci_status: Some("success".to_string()),
            comments_count: 0,
            resolved_comments_count: None,
            review_threads_count: None,
            requested_reviewers: vec![],
            pr_etag: None,
            pr_last_modified: None,
            checks_etag: None,
            github_updated_at: None,
            last_checked_at: None,
            last_error: None,
            updated_at: String::new(),
        }
    }

    #[test]
    fn tracked_open_prs_excludes_merged_closed_and_archived() {
        let base = crate::test_support::tempdir().unwrap();
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();

        let project = add_project(&conn, base.path().to_str().unwrap()).unwrap();
        let make_task = |key: &str| {
            create_task(
                &conn,
                &NewTask {
                    project_id: project.id,
                    issue_provider: "jira",
                    issue_repo: None,
                    issue_key: key,
                    issue_summary: "Test",
                    issue_status: None,
                    issue_priority: None,
                    issue_type: None,
                    issue_assignee: None,
                    issue_description: "",
                    issue_url: None,
                    worktree_name: key,
                    worktree_path: "/tmp/wt",
                    additional_context: None,
                },
            )
            .unwrap()
        };

        let t1 = make_task("SF-1");
        let t2 = make_task("SF-2");
        let t3 = make_task("SF-3");

        update_task_pr_url(&conn, t1.id, "https://github.com/org/repo/pull/1").unwrap();
        update_task_pr_url(&conn, t2.id, "https://github.com/org/repo/pull/2").unwrap();
        update_task_pr_url(&conn, t3.id, "https://github.com/org/repo/pull/3").unwrap();

        assert_eq!(list_tracked_open_prs(&conn).unwrap().len(), 3);

        // Mark t1 as merged -> excluded from future polls
        upsert_pr_status_cache(
            &conn,
            &PrStatusRecord {
                pr_etag: Some("\"e1\"".to_string()),
                ..make_pr_record(t1.id, "https://github.com/org/repo/pull/1", "merged", true)
            },
        )
        .unwrap();

        // Mark t2 as closed -> excluded from future polls
        upsert_pr_status_cache(
            &conn,
            &PrStatusRecord {
                mergeable: None,
                head_sha: Some("sha2".to_string()),
                review_status: Some("none".to_string()),
                ci_status: Some("none".to_string()),
                ..make_pr_record(t2.id, "https://github.com/org/repo/pull/2", "closed", false)
            },
        )
        .unwrap();

        let remaining = list_tracked_open_prs(&conn).unwrap();
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0].task_id, t3.id);

        // Archive t3 -> excluded
        archive_task(&conn, t3.id).unwrap();
        assert!(list_tracked_open_prs(&conn).unwrap().is_empty());

        // If t1 gets a new PR URL, it is tracked again
        update_task_pr_url(&conn, t1.id, "https://github.com/org/repo/pull/10").unwrap();
        let after_new_url = list_tracked_open_prs(&conn).unwrap();
        assert_eq!(after_new_url.len(), 1);
        assert_eq!(after_new_url[0].task_id, t1.id);
    }

    #[test]
    fn parse_reviewers_json_handles_valid_invalid_and_none() {
        assert!(parse_reviewers_json(None).is_empty());
        assert_eq!(
            parse_reviewers_json(Some(r#"["alice","bob"]"#.to_string())),
            vec!["alice".to_string(), "bob".to_string()]
        );
        assert!(parse_reviewers_json(Some("not-json".to_string())).is_empty());
        assert!(parse_reviewers_json(Some(r#"{"a":1}"#.to_string())).is_empty());
    }

    #[test]
    fn upsert_pr_status_cache_updates_on_conflict_and_lists_ordered() {
        let base = crate::test_support::tempdir().unwrap();
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let project = add_project(&conn, base.path().to_str().unwrap()).unwrap();
        let make_task = |key: &str| {
            create_task(
                &conn,
                &NewTask {
                    project_id: project.id,
                    issue_provider: "github",
                    issue_repo: Some("org/repo"),
                    issue_key: key,
                    issue_summary: "PR conflict test",
                    issue_status: None,
                    issue_priority: None,
                    issue_type: None,
                    issue_assignee: None,
                    issue_description: "",
                    issue_url: None,
                    worktree_name: key,
                    worktree_path: "/tmp/wt",
                    additional_context: None,
                },
            )
            .unwrap()
        };
        let t1 = make_task("#10");
        let t2 = make_task("#11");

        upsert_pr_status_cache(
            &conn,
            &PrStatusRecord {
                mergeable: Some(false),
                requested_reviewers: vec!["alice".to_string()],
                pr_etag: Some("\"etag-1\"".to_string()),
                last_error: Some("temp".to_string()),
                ..make_pr_record(t2.id, "https://github.com/org/repo/pull/11", "open", false)
            },
        )
        .unwrap();
        upsert_pr_status_cache(
            &conn,
            &make_pr_record(t1.id, "https://github.com/org/repo/pull/10", "open", false),
        )
        .unwrap();

        let updated = upsert_pr_status_cache(
            &conn,
            &PrStatusRecord {
                pr_number: Some(11),
                mergeable: None,
                approvals_count: 2,
                changes_requested_count: 1,
                comments_count: 7,
                resolved_comments_count: Some(3),
                review_threads_count: Some(5),
                requested_reviewers: vec!["bob".to_string(), "carol".to_string()],
                pr_etag: Some("\"etag-2\"".to_string()),
                last_error: None,
                ..make_pr_record(t2.id, "https://github.com/org/repo/pull/11", "merged", true)
            },
        )
        .unwrap();

        assert_eq!(updated.pr_state, "merged");
        assert!(updated.merged);
        assert_eq!(updated.pr_number, Some(11));
        assert_eq!(updated.approvals_count, 2);
        assert_eq!(updated.changes_requested_count, 1);
        assert_eq!(updated.comments_count, 7);
        assert_eq!(updated.resolved_comments_count, Some(3));
        assert_eq!(updated.review_threads_count, Some(5));
        assert_eq!(updated.mergeable, None);
        assert_eq!(
            updated.requested_reviewers,
            vec!["bob".to_string(), "carol".to_string()]
        );
        assert_eq!(updated.pr_etag.as_deref(), Some("\"etag-2\""));
        assert_eq!(updated.last_error, None);

        let all = list_pr_statuses(&conn).unwrap();
        assert_eq!(all.len(), 2);
        assert_eq!(all[0].task_id, t1.id);
        assert_eq!(all[1].task_id, t2.id);
    }

    #[test]
    fn list_tracked_open_prs_ignores_blank_urls_and_handles_case_insensitive_status() {
        let base = crate::test_support::tempdir().unwrap();
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let project = add_project(&conn, base.path().to_str().unwrap()).unwrap();
        let make_task = |key: &str| {
            create_task(
                &conn,
                &NewTask {
                    project_id: project.id,
                    issue_provider: "github",
                    issue_repo: Some("org/repo"),
                    issue_key: key,
                    issue_summary: "PR filter",
                    issue_status: None,
                    issue_priority: None,
                    issue_type: None,
                    issue_assignee: None,
                    issue_description: "",
                    issue_url: None,
                    worktree_name: key,
                    worktree_path: "/tmp/wt",
                    additional_context: None,
                },
            )
            .unwrap()
        };

        let t_null = make_task("#1");
        let t_blank = make_task("#2");
        let t_merged_upper = make_task("#3");
        let t_closed_mixed = make_task("#4");
        let t_stale = make_task("#5");

        let _ = t_null;
        update_task_pr_url(&conn, t_blank.id, "   ").unwrap();
        update_task_pr_url(
            &conn,
            t_merged_upper.id,
            "https://github.com/org/repo/pull/3",
        )
        .unwrap();
        update_task_pr_url(
            &conn,
            t_closed_mixed.id,
            "https://github.com/org/repo/pull/4",
        )
        .unwrap();
        update_task_pr_url(&conn, t_stale.id, "https://github.com/org/repo/pull/5").unwrap();

        upsert_pr_status_cache(
            &conn,
            &make_pr_record(
                t_merged_upper.id,
                "https://github.com/org/repo/pull/3",
                "MERGED",
                false,
            ),
        )
        .unwrap();
        upsert_pr_status_cache(
            &conn,
            &make_pr_record(
                t_closed_mixed.id,
                "https://github.com/org/repo/pull/4",
                "Closed",
                false,
            ),
        )
        .unwrap();
        upsert_pr_status_cache(
            &conn,
            &make_pr_record(
                t_stale.id,
                "https://github.com/org/repo/pull/5",
                "closed",
                false,
            ),
        )
        .unwrap();

        // Change t_stale's PR URL away from cached URL -> tracked again with cached == None.
        update_task_pr_url(&conn, t_stale.id, "https://github.com/org/repo/pull/55").unwrap();

        let tracked = list_tracked_open_prs(&conn).unwrap();
        assert_eq!(tracked.len(), 1);
        assert_eq!(tracked[0].task_id, t_stale.id);
        assert_eq!(tracked[0].pr_url, "https://github.com/org/repo/pull/55");
        assert!(tracked[0].cached.is_none());
    }
}
