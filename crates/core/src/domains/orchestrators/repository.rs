use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

pub const ORCHESTRATOR_STATUS_ORDERING: &str = "ordering";
pub const ORCHESTRATOR_STATUS_RUNNING: &str = "running";
pub const ORCHESTRATOR_STATUS_PAUSED: &str = "paused";
pub const ORCHESTRATOR_STATUS_FAILED: &str = "failed";
pub const ORCHESTRATOR_STATUS_COMPLETED: &str = "completed";
pub const ORCHESTRATOR_STATUS_ARCHIVED: &str = "archived";

pub const MAX_PARALLEL_ORCHESTRATOR_SUBTASKS: usize = 5;

pub const SUBTASK_STATUS_PENDING: &str = "pending";
pub const SUBTASK_STATUS_RUNNING: &str = "running";
pub const SUBTASK_STATUS_FAILED: &str = "failed";
pub const SUBTASK_STATUS_COMPLETED: &str = "completed";
pub const SUBTASK_STATUS_ARCHIVED: &str = "archived";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OrchestratorStatus {
    Ordering,
    Running,
    Paused,
    Failed,
    Completed,
    Archived,
}

impl OrchestratorStatus {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Ordering => ORCHESTRATOR_STATUS_ORDERING,
            Self::Running => ORCHESTRATOR_STATUS_RUNNING,
            Self::Paused => ORCHESTRATOR_STATUS_PAUSED,
            Self::Failed => ORCHESTRATOR_STATUS_FAILED,
            Self::Completed => ORCHESTRATOR_STATUS_COMPLETED,
            Self::Archived => ORCHESTRATOR_STATUS_ARCHIVED,
        }
    }

    #[allow(dead_code)]
    pub fn parse(raw: &str) -> Result<Self, String> {
        match raw.trim().to_ascii_lowercase().as_str() {
            ORCHESTRATOR_STATUS_ORDERING => Ok(Self::Ordering),
            ORCHESTRATOR_STATUS_RUNNING => Ok(Self::Running),
            ORCHESTRATOR_STATUS_PAUSED => Ok(Self::Paused),
            ORCHESTRATOR_STATUS_FAILED => Ok(Self::Failed),
            ORCHESTRATOR_STATUS_COMPLETED => Ok(Self::Completed),
            ORCHESTRATOR_STATUS_ARCHIVED => Ok(Self::Archived),
            _ => Err(format!("Invalid orchestrator status '{raw}'")),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OrchestratorSubtaskStatus {
    Pending,
    Running,
    Failed,
    Completed,
    Archived,
}

impl OrchestratorSubtaskStatus {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Pending => SUBTASK_STATUS_PENDING,
            Self::Running => SUBTASK_STATUS_RUNNING,
            Self::Failed => SUBTASK_STATUS_FAILED,
            Self::Completed => SUBTASK_STATUS_COMPLETED,
            Self::Archived => SUBTASK_STATUS_ARCHIVED,
        }
    }

    pub fn parse(raw: &str) -> Result<Self, String> {
        match raw.trim().to_ascii_lowercase().as_str() {
            SUBTASK_STATUS_PENDING => Ok(Self::Pending),
            SUBTASK_STATUS_RUNNING => Ok(Self::Running),
            SUBTASK_STATUS_FAILED => Ok(Self::Failed),
            SUBTASK_STATUS_COMPLETED => Ok(Self::Completed),
            SUBTASK_STATUS_ARCHIVED => Ok(Self::Archived),
            _ => Err(format!("Invalid orchestrator subtask status '{raw}'")),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct OrchestratorSubtask {
    pub id: i64,
    pub orchestrator_id: i64,
    pub position: i32,
    pub issue_provider: String,
    pub issue_repo: Option<String>,
    pub issue_key: String,
    pub issue_summary: String,
    pub issue_status: Option<String>,
    pub issue_priority: Option<String>,
    pub issue_type: Option<String>,
    pub issue_assignee: Option<String>,
    pub issue_description: String,
    pub issue_url: Option<String>,
    pub task_id: Option<i64>,
    pub status: String,
    pub error: Option<String>,
    pub depends_on: Option<Vec<String>>,
    pub source_branch: Option<String>,
    pub branch_name: Option<String>,
    pub pr_url: Option<String>,
    pub updated_at: String,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OrderedSubtaskDependency {
    pub issue_key: String,
    pub depends_on: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Orchestrator {
    pub id: i64,
    pub project_id: i64,
    pub project_name: String,
    pub project_path: String,
    pub workflow_id: Option<i64>,
    pub workflow_name: Option<String>,
    pub agent_id: String,
    pub agent_model: String,
    pub issue_provider: String,
    pub issue_repo: Option<String>,
    pub parent_issue_key: String,
    pub parent_issue_summary: String,
    pub parent_issue_status: Option<String>,
    pub parent_issue_priority: Option<String>,
    pub parent_issue_type: Option<String>,
    pub parent_issue_assignee: Option<String>,
    pub parent_issue_description: String,
    pub parent_issue_url: Option<String>,
    pub status: String,
    pub error: Option<String>,
    pub archived_at: Option<String>,
    pub subtasks: Vec<OrchestratorSubtask>,
    pub updated_at: String,
    pub created_at: String,
}

impl Orchestrator {
    pub fn is_archived(&self) -> bool {
        is_orchestrator_archived_row(&self.status, &self.archived_at)
    }

    pub fn uses_dependency_graph(&self) -> bool {
        self.subtasks.iter().any(|s| s.depends_on.is_some())
    }
}

#[derive(Debug, Clone)]
pub struct NewOrchestrator<'a> {
    pub project_id: i64,
    pub workflow_id: i64,
    pub agent_id: &'a str,
    pub agent_model: &'a str,
    pub issue_provider: &'a str,
    pub issue_repo: Option<&'a str>,
    pub parent_issue_key: &'a str,
    pub parent_issue_summary: &'a str,
    pub parent_issue_status: Option<&'a str>,
    pub parent_issue_priority: Option<&'a str>,
    pub parent_issue_type: Option<&'a str>,
    pub parent_issue_assignee: Option<&'a str>,
    pub parent_issue_description: &'a str,
    pub parent_issue_url: Option<&'a str>,
}

#[derive(Debug, Clone)]
pub struct NewOrchestratorSubtask<'a> {
    pub issue_provider: &'a str,
    pub issue_repo: Option<&'a str>,
    pub issue_key: &'a str,
    pub issue_summary: &'a str,
    pub issue_status: Option<&'a str>,
    pub issue_priority: Option<&'a str>,
    pub issue_type: Option<&'a str>,
    pub issue_assignee: Option<&'a str>,
    pub issue_description: &'a str,
    pub issue_url: Option<&'a str>,
}

#[derive(Debug, Clone)]
pub struct SubtaskIssueDetails<'a> {
    pub summary: &'a str,
    pub status: Option<&'a str>,
    pub priority: Option<&'a str>,
    pub issue_type: Option<&'a str>,
    pub assignee: Option<&'a str>,
    pub description: &'a str,
    pub url: Option<&'a str>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TaskExecutionState {
    Running,
    Completed,
    Failed(String),
    Archived,
    Deleted,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OrchestratorSyncResult {
    pub orchestrator: Orchestrator,
    pub should_spawn_next: bool,
}

const ORCHESTRATOR_SELECT_SQL: &str = "SELECT
        o.id, o.project_id, p.name, p.path,
        o.workflow_id, w.name, o.agent_id, o.agent_model,
        o.issue_provider, o.issue_repo,
        o.parent_issue_key, o.parent_issue_summary, o.parent_issue_status,
        o.parent_issue_priority, o.parent_issue_type, o.parent_issue_assignee,
        o.parent_issue_description, o.parent_issue_url,
        o.status, o.error, o.archived_at, o.updated_at, o.created_at
     FROM orchestrators o
     JOIN projects p ON p.id = o.project_id
     LEFT JOIN workflows w ON w.id = o.workflow_id";

const SUBTASK_SELECT_SQL: &str = "SELECT
        id, orchestrator_id, position, issue_provider, issue_repo,
        issue_key, issue_summary, issue_status, issue_priority, issue_type,
        issue_assignee, issue_description, issue_url, task_id, status, error,
        depends_on_json, source_branch, branch_name, pr_url,
        updated_at, created_at
     FROM orchestrator_subtasks";

fn row_to_orchestrator(row: &rusqlite::Row<'_>) -> Result<Orchestrator, rusqlite::Error> {
    Ok(Orchestrator {
        id: row.get(0)?,
        project_id: row.get(1)?,
        project_name: row.get(2)?,
        project_path: row.get(3)?,
        workflow_id: row.get(4)?,
        workflow_name: row.get(5)?,
        agent_id: row.get(6)?,
        agent_model: row.get(7)?,
        issue_provider: row.get(8)?,
        issue_repo: row.get(9)?,
        parent_issue_key: row.get(10)?,
        parent_issue_summary: row.get(11)?,
        parent_issue_status: row.get(12)?,
        parent_issue_priority: row.get(13)?,
        parent_issue_type: row.get(14)?,
        parent_issue_assignee: row.get(15)?,
        parent_issue_description: row.get(16)?,
        parent_issue_url: row.get(17)?,
        status: row.get(18)?,
        error: row.get(19)?,
        archived_at: row.get(20)?,
        subtasks: Vec::new(),
        updated_at: row.get(21)?,
        created_at: row.get(22)?,
    })
}

fn row_to_subtask(row: &rusqlite::Row<'_>) -> Result<OrchestratorSubtask, rusqlite::Error> {
    let depends_on_raw: Option<String> = row.get(16)?;
    let depends_on = depends_on_raw.and_then(|raw| serde_json::from_str::<Vec<String>>(&raw).ok());
    Ok(OrchestratorSubtask {
        id: row.get(0)?,
        orchestrator_id: row.get(1)?,
        position: row.get(2)?,
        issue_provider: row.get(3)?,
        issue_repo: row.get(4)?,
        issue_key: row.get(5)?,
        issue_summary: row.get(6)?,
        issue_status: row.get(7)?,
        issue_priority: row.get(8)?,
        issue_type: row.get(9)?,
        issue_assignee: row.get(10)?,
        issue_description: row.get(11)?,
        issue_url: row.get(12)?,
        task_id: row.get(13)?,
        status: row.get(14)?,
        error: row.get(15)?,
        depends_on,
        source_branch: row.get(17)?,
        branch_name: row.get(18)?,
        pr_url: row.get(19)?,
        updated_at: row.get(20)?,
        created_at: row.get(21)?,
    })
}

fn list_subtasks_for_orchestrator(
    conn: &Connection,
    orchestrator_id: i64,
) -> Result<Vec<OrchestratorSubtask>, rusqlite::Error> {
    let sql =
        format!("{SUBTASK_SELECT_SQL} WHERE orchestrator_id = ?1 ORDER BY position ASC, id ASC");
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(params![orchestrator_id], row_to_subtask)?;
    rows.collect()
}

/// Inserts a new orchestrator in `'ordering'` status with its initial `'pending'` subtasks.
pub fn create_orchestrator(
    conn: &Connection,
    input: &NewOrchestrator<'_>,
    subtasks: &[NewOrchestratorSubtask<'_>],
) -> Result<Orchestrator, String> {
    if subtasks.is_empty() {
        return Err("Cannot start orchestrator without at least one subtask".to_string());
    }
    let parent_key = input.parent_issue_key.trim();
    if parent_key.is_empty() {
        return Err("Parent issue key cannot be empty".to_string());
    }

    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT INTO orchestrators (
            project_id, workflow_id, agent_id, agent_model, issue_provider, issue_repo,
            parent_issue_key, parent_issue_summary, parent_issue_status, parent_issue_priority,
            parent_issue_type, parent_issue_assignee, parent_issue_description, parent_issue_url,
            status
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
        params![
            input.project_id,
            input.workflow_id,
            input.agent_id.trim(),
            input.agent_model.trim(),
            input.issue_provider.trim(),
            input.issue_repo,
            parent_key,
            input.parent_issue_summary.trim(),
            input.parent_issue_status,
            input.parent_issue_priority,
            input.parent_issue_type,
            input.parent_issue_assignee,
            input.parent_issue_description,
            input.parent_issue_url,
            OrchestratorStatus::Ordering.as_str(),
        ],
    )
    .map_err(|e| e.to_string())?;

    let orchestrator_id = tx.last_insert_rowid();
    for (idx, sub) in subtasks.iter().enumerate() {
        let key = sub.issue_key.trim();
        if key.is_empty() {
            return Err("Subtask issue key cannot be empty".to_string());
        }
        tx.execute(
            "INSERT INTO orchestrator_subtasks (
                orchestrator_id, position, issue_provider, issue_repo,
                issue_key, issue_summary, issue_status, issue_priority, issue_type,
                issue_assignee, issue_description, issue_url, status
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
            params![
                orchestrator_id,
                idx as i32,
                sub.issue_provider.trim(),
                sub.issue_repo,
                key,
                sub.issue_summary.trim(),
                sub.issue_status,
                sub.issue_priority,
                sub.issue_type,
                sub.issue_assignee,
                sub.issue_description,
                sub.issue_url,
                OrchestratorSubtaskStatus::Pending.as_str(),
            ],
        )
        .map_err(|e| e.to_string())?;
    }

    let created = get_orchestrator(&tx, orchestrator_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Created orchestrator not found".to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(created)
}

/// Fetches a single orchestrator with its ordered subtasks by ID.
pub fn get_orchestrator(
    conn: &Connection,
    orchestrator_id: i64,
) -> Result<Option<Orchestrator>, rusqlite::Error> {
    let sql = format!("{ORCHESTRATOR_SELECT_SQL} WHERE o.id = ?1");
    let maybe = conn
        .query_row(&sql, params![orchestrator_id], row_to_orchestrator)
        .optional()?;
    match maybe {
        Some(mut orch) => {
            orch.subtasks = list_subtasks_for_orchestrator(conn, orch.id)?;
            Ok(Some(orch))
        }
        None => Ok(None),
    }
}

/// Lists orchestrators (active-only by default, or all including archived), ordered newest first.
pub fn list_orchestrators(
    conn: &Connection,
    include_archived: bool,
) -> Result<Vec<Orchestrator>, rusqlite::Error> {
    let where_clause = if include_archived {
        ""
    } else {
        "WHERE o.archived_at IS NULL"
    };
    let sql =
        format!("{ORCHESTRATOR_SELECT_SQL} {where_clause} ORDER BY o.created_at DESC, o.id DESC");
    let mut stmt = conn.prepare(&sql)?;
    let mut orchestrators: Vec<Orchestrator> = stmt
        .query_map([], row_to_orchestrator)?
        .collect::<Result<Vec<_>, _>>()?;

    if orchestrators.is_empty() {
        return Ok(orchestrators);
    }

    let sub_sql = if include_archived {
        format!("{SUBTASK_SELECT_SQL} ORDER BY orchestrator_id ASC, position ASC, id ASC")
    } else {
        format!(
            "{SUBTASK_SELECT_SQL}
             WHERE orchestrator_id IN (SELECT id FROM orchestrators WHERE archived_at IS NULL)
             ORDER BY orchestrator_id ASC, position ASC, id ASC"
        )
    };
    let mut sub_stmt = conn.prepare(&sub_sql)?;
    let subtasks: Vec<OrchestratorSubtask> = sub_stmt
        .query_map([], row_to_subtask)?
        .collect::<Result<Vec<_>, _>>()?;

    let mut by_orch: HashMap<i64, Vec<OrchestratorSubtask>> = HashMap::new();
    for sub in subtasks {
        by_orch.entry(sub.orchestrator_id).or_default().push(sub);
    }
    for orch in &mut orchestrators {
        if let Some(list) = by_orch.remove(&orch.id) {
            orch.subtasks = list;
        }
    }

    Ok(orchestrators)
}

fn is_orchestrator_archived_row(status: &str, archived_at: &Option<String>) -> bool {
    archived_at.is_some() || status == ORCHESTRATOR_STATUS_ARCHIVED
}

fn ensure_orchestrator_not_archived(conn: &Connection, orchestrator_id: i64) -> Result<(), String> {
    let row: Option<(String, Option<String>)> = conn
        .query_row(
            "SELECT status, archived_at FROM orchestrators WHERE id = ?1",
            params![orchestrator_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let Some((status, archived_at)) = row else {
        return Err(format!("Orchestrator {orchestrator_id} not found"));
    };
    if is_orchestrator_archived_row(&status, &archived_at) {
        return Err(format!("Orchestrator {orchestrator_id} is archived"));
    }
    Ok(())
}

/// Persists the AI-determined execution order for an orchestrator's subtasks and moves status to `'running'`.
pub fn set_orchestrator_ordered_subtasks(
    conn: &Connection,
    orchestrator_id: i64,
    ordered_issue_keys: &[String],
) -> Result<Orchestrator, String> {
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    ensure_orchestrator_not_archived(&tx, orchestrator_id)?;
    let existing =
        list_subtasks_for_orchestrator(&tx, orchestrator_id).map_err(|e| e.to_string())?;
    if existing.is_empty() {
        return Err(format!("Orchestrator {orchestrator_id} not found"));
    }

    let existing_by_upper: HashMap<String, i64> = existing
        .iter()
        .map(|s| (s.issue_key.trim().to_ascii_uppercase(), s.id))
        .collect();
    if ordered_issue_keys.len() != existing.len() {
        return Err(format!(
            "Ordered key count ({}) does not match subtask count ({})",
            ordered_issue_keys.len(),
            existing.len()
        ));
    }

    let mut seen_ids = HashSet::with_capacity(existing.len());
    for (pos, raw_key) in ordered_issue_keys.iter().enumerate() {
        let norm = raw_key.trim().to_ascii_uppercase();
        let Some(&sub_id) = existing_by_upper.get(&norm) else {
            return Err(format!("Unknown subtask key '{raw_key}' in ordered output"));
        };
        if !seen_ids.insert(sub_id) {
            return Err(format!(
                "Duplicate subtask key '{raw_key}' in ordered output"
            ));
        }
        tx.execute(
            "UPDATE orchestrator_subtasks
             SET position = ?2,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
             WHERE id = ?1",
            params![sub_id, pos as i32],
        )
        .map_err(|e| e.to_string())?;
    }

    tx.execute(
        "UPDATE orchestrators
         SET status = ?2,
             error = NULL,
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE id = ?1",
        params![orchestrator_id, OrchestratorStatus::Running.as_str()],
    )
    .map_err(|e| e.to_string())?;

    let updated = get_orchestrator(&tx, orchestrator_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Orchestrator {orchestrator_id} not found"))?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(updated)
}

/// Persists the AI-determined subtask dependency graph (after multi-parent serialization)
/// and moves the orchestrator status to `'running'`.
pub fn set_orchestrator_subtask_graph(
    conn: &Connection,
    orchestrator_id: i64,
    ordered_nodes: &[OrderedSubtaskDependency],
) -> Result<Orchestrator, String> {
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    ensure_orchestrator_not_archived(&tx, orchestrator_id)?;
    let existing =
        list_subtasks_for_orchestrator(&tx, orchestrator_id).map_err(|e| e.to_string())?;
    if existing.is_empty() {
        return Err(format!("Orchestrator {orchestrator_id} not found"));
    }

    let existing_by_upper: HashMap<String, (i64, String)> = existing
        .iter()
        .map(|s| {
            (
                s.issue_key.trim().to_ascii_uppercase(),
                (s.id, s.issue_key.clone()),
            )
        })
        .collect();
    if ordered_nodes.len() != existing.len() {
        return Err(format!(
            "Dependency graph node count ({}) does not match subtask count ({})",
            ordered_nodes.len(),
            existing.len()
        ));
    }

    let mut seen_ids = HashSet::with_capacity(existing.len());
    for (pos, node) in ordered_nodes.iter().enumerate() {
        let norm = node.issue_key.trim().to_ascii_uppercase();
        let Some(&(sub_id, ref canonical_key)) = existing_by_upper.get(&norm) else {
            return Err(format!(
                "Unknown subtask key '{}' in dependency graph",
                node.issue_key
            ));
        };
        if !seen_ids.insert(sub_id) {
            return Err(format!(
                "Duplicate subtask key '{}' in dependency graph",
                node.issue_key
            ));
        }
        if node.depends_on.len() > 1 {
            return Err(format!(
                "Subtask '{}' has {} parent dependencies; expected at most 1 serialized parent",
                canonical_key,
                node.depends_on.len()
            ));
        }

        let mut canonical_deps = Vec::with_capacity(node.depends_on.len());
        for raw_dep in &node.depends_on {
            let dep_norm = raw_dep.trim().to_ascii_uppercase();
            let Some((_, dep_canonical)) = existing_by_upper.get(&dep_norm) else {
                return Err(format!(
                    "Unknown parent dependency '{raw_dep}' for subtask '{canonical_key}'"
                ));
            };
            if dep_norm == norm {
                return Err(format!("Subtask '{canonical_key}' cannot depend on itself"));
            }
            canonical_deps.push(dep_canonical.clone());
        }

        let deps_json = serde_json::to_string(&canonical_deps).map_err(|e| e.to_string())?;
        let source_branch = if canonical_deps.is_empty() {
            Some(super::service::ORCHESTRATOR_BASE_BRANCH)
        } else {
            None
        };

        tx.execute(
            "UPDATE orchestrator_subtasks
             SET position = ?2,
                 depends_on_json = ?3,
                 source_branch = ?4,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
             WHERE id = ?1",
            params![sub_id, pos as i32, deps_json, source_branch],
        )
        .map_err(|e| e.to_string())?;
    }

    tx.execute(
        "UPDATE orchestrators
         SET status = ?2,
             error = NULL,
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE id = ?1",
        params![orchestrator_id, OrchestratorStatus::Running.as_str()],
    )
    .map_err(|e| e.to_string())?;

    let updated = get_orchestrator(&tx, orchestrator_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Orchestrator {orchestrator_id} not found"))?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(updated)
}

/// Marks an orchestrator as failed during the initial AI ordering phase.
pub fn mark_orchestrator_ordering_failed(
    conn: &Connection,
    orchestrator_id: i64,
    error: &str,
) -> Result<Orchestrator, String> {
    let changed = conn
        .execute(
            "UPDATE orchestrators
             SET status = ?2,
                 error = ?3,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
             WHERE id = ?1 AND archived_at IS NULL AND status != ?4",
            params![
                orchestrator_id,
                OrchestratorStatus::Failed.as_str(),
                error.trim(),
                OrchestratorStatus::Archived.as_str(),
            ],
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err(format!(
            "Orchestrator {orchestrator_id} not found or already archived"
        ));
    }
    get_orchestrator(conn, orchestrator_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Orchestrator {orchestrator_id} not found"))
}

fn is_dag_subtask_ready(subtasks: &[OrchestratorSubtask], sub: &OrchestratorSubtask) -> bool {
    if sub.status != SUBTASK_STATUS_PENDING {
        return false;
    }
    let Some(ref deps) = sub.depends_on else {
        return false;
    };
    if deps.is_empty() {
        return true;
    }
    let by_upper: HashMap<String, &OrchestratorSubtask> = subtasks
        .iter()
        .map(|s| (s.issue_key.trim().to_ascii_uppercase(), s))
        .collect();
    deps.iter().all(|dep_key| {
        let Some(parent) = by_upper.get(&dep_key.trim().to_ascii_uppercase()) else {
            return false;
        };
        parent
            .pr_url
            .as_deref()
            .map(str::trim)
            .is_some_and(|url| !url.is_empty())
    })
}

/// Returns all ready `'pending'` subtasks for an orchestrator, respecting the
/// maximum of [`MAX_PARALLEL_ORCHESTRATOR_SUBTASKS`] concurrent running workflows.
///
/// Legacy orchestrators without dependency data preserve strict sequential scheduling.
pub fn find_ready_pending_subtasks(
    conn: &Connection,
    orchestrator_id: i64,
) -> Result<Vec<OrchestratorSubtask>, rusqlite::Error> {
    let Some(orch) = get_orchestrator(conn, orchestrator_id)? else {
        return Ok(Vec::new());
    };
    if orch.is_archived()
        || orch.status == OrchestratorStatus::Completed.as_str()
        || orch.status == OrchestratorStatus::Failed.as_str()
        || orch.status == OrchestratorStatus::Paused.as_str()
        || orch.status == OrchestratorStatus::Ordering.as_str()
    {
        return Ok(Vec::new());
    }

    if !orch.uses_dependency_graph() {
        let has_blocking = orch.subtasks.iter().any(|s| {
            s.status == OrchestratorSubtaskStatus::Running.as_str()
                || s.status == OrchestratorSubtaskStatus::Failed.as_str()
        });
        if has_blocking {
            return Ok(Vec::new());
        }
        return Ok(orch
            .subtasks
            .into_iter()
            .find(|s| s.status == OrchestratorSubtaskStatus::Pending.as_str())
            .into_iter()
            .collect());
    }

    let running_count = orch
        .subtasks
        .iter()
        .filter(|s| s.status == SUBTASK_STATUS_RUNNING)
        .count();
    if running_count >= MAX_PARALLEL_ORCHESTRATOR_SUBTASKS {
        return Ok(Vec::new());
    }
    let slots = MAX_PARALLEL_ORCHESTRATOR_SUBTASKS - running_count;

    let all_subtasks = orch.subtasks.clone();
    Ok(orch
        .subtasks
        .into_iter()
        .filter(|s| is_dag_subtask_ready(&all_subtasks, s))
        .take(slots)
        .collect())
}

/// Returns the next ready `'pending'` subtask if one is eligible to spawn.
pub fn find_next_pending_subtask(
    conn: &Connection,
    orchestrator_id: i64,
) -> Result<Option<OrchestratorSubtask>, rusqlite::Error> {
    Ok(find_ready_pending_subtasks(conn, orchestrator_id)?
        .into_iter()
        .next())
}

/// Returns the stacked PR base branch for a task belonging to a dependent orchestrator subtask.
///
/// Returns `None` for non-orchestrator tasks, legacy orchestrator subtasks, and independent
/// root subtasks (which continue targeting the workflow base branch or `main`).
pub fn get_orchestrator_pr_base_branch(
    conn: &Connection,
    task_id: i64,
) -> Result<Option<String>, rusqlite::Error> {
    let row: Option<(Option<String>, Option<String>)> = conn
        .query_row(
            "SELECT depends_on_json, source_branch
             FROM orchestrator_subtasks
             WHERE task_id = ?1
             LIMIT 1",
            params![task_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;

    let Some((Some(deps_json), Some(source_branch))) = row else {
        return Ok(None);
    };
    let deps: Vec<String> = serde_json::from_str(&deps_json).unwrap_or_default();
    let trimmed = source_branch.trim();
    if deps.is_empty() || trimmed.is_empty() {
        return Ok(None);
    }
    Ok(Some(trimmed.to_string()))
}

/// Updates cached issue details on a single orchestrator subtask.
pub fn update_subtask_issue_details(
    conn: &Connection,
    subtask_id: i64,
    details: &SubtaskIssueDetails<'_>,
) -> Result<(), String> {
    let affected = conn
        .execute(
            "UPDATE orchestrator_subtasks
             SET issue_summary = ?2,
                 issue_status = ?3,
                 issue_priority = ?4,
                 issue_type = ?5,
                 issue_assignee = ?6,
                 issue_description = ?7,
                 issue_url = ?8,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
             WHERE id = ?1",
            params![
                subtask_id,
                details.summary,
                details.status,
                details.priority,
                details.issue_type,
                details.assignee,
                details.description,
                details.url,
            ],
        )
        .map_err(|e| e.to_string())?;
    if affected == 0 {
        return Err(format!("Orchestrator subtask {subtask_id} not found"));
    }
    Ok(())
}

fn propagate_parent_branch_to_dependents(
    tx: &rusqlite::Transaction<'_>,
    orchestrator_id: i64,
    parent_issue_key: &str,
    parent_branch: &str,
) -> Result<(), String> {
    let trimmed_branch = parent_branch.trim();
    if trimmed_branch.is_empty() {
        return Ok(());
    }
    let parent_upper = parent_issue_key.trim().to_ascii_uppercase();
    let subtasks =
        list_subtasks_for_orchestrator(tx, orchestrator_id).map_err(|e| e.to_string())?;
    for child in subtasks {
        let matches_parent = child.depends_on.as_ref().is_some_and(|deps| {
            deps.iter()
                .any(|d| d.trim().to_ascii_uppercase() == parent_upper)
        });
        if matches_parent {
            tx.execute(
                "UPDATE orchestrator_subtasks
                 SET source_branch = ?2,
                     updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
                 WHERE id = ?1",
                params![child.id, trimmed_branch],
            )
            .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

/// Links a spawned workflow task to a subtask, records its git branch name, and marks it `'running'`.
pub fn mark_subtask_running_with_branch(
    conn: &Connection,
    subtask_id: i64,
    task_id: i64,
    branch_name: Option<&str>,
) -> Result<Orchestrator, String> {
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let (orchestrator_id, issue_key): (i64, String) = tx
        .query_row(
            "SELECT orchestrator_id, issue_key FROM orchestrator_subtasks WHERE id = ?1",
            params![subtask_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Orchestrator subtask {subtask_id} not found"))?;
    ensure_orchestrator_not_archived(&tx, orchestrator_id)?;

    let clean_branch = branch_name.map(str::trim).filter(|b| !b.is_empty());

    tx.execute(
        "UPDATE orchestrator_subtasks
         SET task_id = ?2,
             status = ?3,
             error = NULL,
             branch_name = COALESCE(?4, branch_name),
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE id = ?1",
        params![
            subtask_id,
            task_id,
            OrchestratorSubtaskStatus::Running.as_str(),
            clean_branch,
        ],
    )
    .map_err(|e| e.to_string())?;

    if let Some(branch) = clean_branch {
        propagate_parent_branch_to_dependents(&tx, orchestrator_id, &issue_key, branch)?;
    }

    tx.execute(
        "UPDATE orchestrators
         SET status = ?2,
             error = NULL,
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE id = ?1 AND archived_at IS NULL",
        params![orchestrator_id, OrchestratorStatus::Running.as_str()],
    )
    .map_err(|e| e.to_string())?;

    let updated = get_orchestrator(&tx, orchestrator_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Orchestrator {orchestrator_id} not found"))?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(updated)
}

/// Links a spawned workflow task to a subtask and marks it `'running'`.
pub fn mark_subtask_running(
    conn: &Connection,
    subtask_id: i64,
    task_id: i64,
) -> Result<Orchestrator, String> {
    mark_subtask_running_with_branch(conn, subtask_id, task_id, None)
}

fn reconcile_dag_orchestrator_state(
    tx: &rusqlite::Transaction<'_>,
    orchestrator_id: i64,
    orch_is_archived: bool,
) -> Result<bool, String> {
    let subtasks =
        list_subtasks_for_orchestrator(tx, orchestrator_id).map_err(|e| e.to_string())?;
    let all_archived =
        !subtasks.is_empty() && subtasks.iter().all(|s| s.status == SUBTASK_STATUS_ARCHIVED);

    if all_archived {
        tx.execute(
            "UPDATE orchestrators
             SET status = ?2,
                 error = NULL,
                 archived_at = COALESCE(archived_at, strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
                 updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
             WHERE id = ?1",
            params![orchestrator_id, OrchestratorStatus::Archived.as_str()],
        )
        .map_err(|e| e.to_string())?;
        return Ok(false);
    }

    if orch_is_archived {
        return Ok(false);
    }

    let running_count = subtasks
        .iter()
        .filter(|s| s.status == SUBTASK_STATUS_RUNNING)
        .count();
    let ready_count = subtasks
        .iter()
        .filter(|s| is_dag_subtask_ready(&subtasks, s))
        .count();
    let first_failed_error = subtasks
        .iter()
        .find(|s| s.status == SUBTASK_STATUS_FAILED)
        .map(|s| {
            s.error
                .as_deref()
                .map(str::trim)
                .filter(|e| !e.is_empty())
                .unwrap_or("Workflow execution failed")
                .to_string()
        });
    let has_pending = subtasks.iter().any(|s| s.status == SUBTASK_STATUS_PENDING);

    let should_spawn_next = running_count < MAX_PARALLEL_ORCHESTRATOR_SUBTASKS && ready_count > 0;

    if running_count > 0 || ready_count > 0 {
        set_active_orchestrator_status(tx, orchestrator_id, OrchestratorStatus::Running)?;
    } else if let Some(err_msg) = first_failed_error {
        tx.execute(
            "UPDATE orchestrators
             SET status = ?2,
                 error = ?3,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
             WHERE id = ?1 AND archived_at IS NULL",
            params![
                orchestrator_id,
                OrchestratorStatus::Paused.as_str(),
                err_msg
            ],
        )
        .map_err(|e| e.to_string())?;
    } else if !has_pending {
        set_active_orchestrator_status(tx, orchestrator_id, OrchestratorStatus::Completed)?;
    } else {
        tx.execute(
            "UPDATE orchestrators
             SET status = ?2,
                 error = ?3,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
             WHERE id = ?1 AND archived_at IS NULL",
            params![
                orchestrator_id,
                OrchestratorStatus::Paused.as_str(),
                "Dependent subtasks are blocked waiting on a parent pull request.",
            ],
        )
        .map_err(|e| e.to_string())?;
    }

    Ok(should_spawn_next)
}

/// Marks a subtask as `'failed'` and pauses its orchestrator when spawning or starting fails.
///
/// In dependency-graph mode, only the failed subtask is marked `'failed'`; the orchestrator
/// remains `'running'` if sibling workflows are active or independent subtasks are ready.
pub fn mark_subtask_failed_and_pause(
    conn: &Connection,
    subtask_id: i64,
    error: &str,
) -> Result<Orchestrator, String> {
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let orchestrator_id: i64 = tx
        .query_row(
            "SELECT orchestrator_id FROM orchestrator_subtasks WHERE id = ?1",
            params![subtask_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Orchestrator subtask {subtask_id} not found"))?;
    ensure_orchestrator_not_archived(&tx, orchestrator_id)?;

    let trimmed_err = error.trim();
    tx.execute(
        "UPDATE orchestrator_subtasks
         SET status = ?2,
             error = ?3,
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE id = ?1",
        params![
            subtask_id,
            OrchestratorSubtaskStatus::Failed.as_str(),
            trimmed_err
        ],
    )
    .map_err(|e| e.to_string())?;

    let subtasks =
        list_subtasks_for_orchestrator(&tx, orchestrator_id).map_err(|e| e.to_string())?;
    if subtasks.iter().any(|s| s.depends_on.is_some()) {
        reconcile_dag_orchestrator_state(&tx, orchestrator_id, false)?;
    } else {
        tx.execute(
            "UPDATE orchestrators
             SET status = ?2,
                 error = ?3,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
             WHERE id = ?1",
            params![
                orchestrator_id,
                OrchestratorStatus::Paused.as_str(),
                trimmed_err
            ],
        )
        .map_err(|e| e.to_string())?;
    }

    let updated = get_orchestrator(&tx, orchestrator_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Orchestrator {orchestrator_id} not found"))?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(updated)
}

fn set_active_orchestrator_status(
    tx: &rusqlite::Transaction<'_>,
    orchestrator_id: i64,
    status: OrchestratorStatus,
) -> Result<(), String> {
    tx.execute(
        "UPDATE orchestrators
         SET status = ?2,
             error = NULL,
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE id = ?1 AND archived_at IS NULL",
        params![orchestrator_id, status.as_str()],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// Synchronizes an orchestrator and its linked subtask when the underlying task transitions state.
///
/// In dependency-graph mode, independent subtasks run in parallel (up to 5), failures only mark
/// the failed subtask without halting unrelated siblings, and dependent subtasks start as soon as
/// their parent creates a pull request. Legacy orchestrators without dependency data preserve
/// strict sequential progression on archive.
pub fn sync_orchestrator_for_task(
    conn: &Connection,
    task_id: i64,
    state: TaskExecutionState,
) -> Result<Option<OrchestratorSyncResult>, String> {
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let linked: Option<(i64, i64, String)> = tx
        .query_row(
            "SELECT id, orchestrator_id, status
             FROM orchestrator_subtasks
             WHERE task_id = ?1
             LIMIT 1",
            params![task_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?;

    let Some((subtask_id, orchestrator_id, current_subtask_status)) = linked else {
        return Ok(None);
    };

    let (orch_status, orch_archived_at): (String, Option<String>) = tx
        .query_row(
            "SELECT status, archived_at FROM orchestrators WHERE id = ?1",
            params![orchestrator_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(|e| e.to_string())?;
    let orch_is_archived = is_orchestrator_archived_row(&orch_status, &orch_archived_at);

    let initial_subtasks =
        list_subtasks_for_orchestrator(&tx, orchestrator_id).map_err(|e| e.to_string())?;
    let is_dag = initial_subtasks.iter().any(|s| s.depends_on.is_some());

    let mut should_spawn_next = false;

    match state {
        TaskExecutionState::Running => {
            if !orch_is_archived && current_subtask_status != SUBTASK_STATUS_ARCHIVED {
                tx.execute(
                    "UPDATE orchestrator_subtasks
                     SET status = ?2,
                         error = NULL,
                         updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
                     WHERE id = ?1",
                    params![subtask_id, OrchestratorSubtaskStatus::Running.as_str()],
                )
                .map_err(|e| e.to_string())?;
                if is_dag {
                    should_spawn_next =
                        reconcile_dag_orchestrator_state(&tx, orchestrator_id, orch_is_archived)?;
                } else {
                    tx.execute(
                        "UPDATE orchestrators
                         SET status = ?2,
                             error = NULL,
                             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
                         WHERE id = ?1 AND archived_at IS NULL",
                        params![orchestrator_id, OrchestratorStatus::Running.as_str()],
                    )
                    .map_err(|e| e.to_string())?;
                }
            }
        }
        TaskExecutionState::Failed(err) => {
            if !orch_is_archived && current_subtask_status != SUBTASK_STATUS_ARCHIVED {
                let msg = if err.trim().is_empty() {
                    "Workflow execution failed".to_string()
                } else {
                    err.trim().to_string()
                };
                tx.execute(
                    "UPDATE orchestrator_subtasks
                     SET status = ?2,
                         error = ?3,
                         updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
                     WHERE id = ?1",
                    params![subtask_id, OrchestratorSubtaskStatus::Failed.as_str(), msg],
                )
                .map_err(|e| e.to_string())?;
                if is_dag {
                    should_spawn_next =
                        reconcile_dag_orchestrator_state(&tx, orchestrator_id, orch_is_archived)?;
                } else {
                    tx.execute(
                        "UPDATE orchestrators
                         SET status = ?2,
                             error = ?3,
                             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
                         WHERE id = ?1 AND archived_at IS NULL",
                        params![orchestrator_id, OrchestratorStatus::Paused.as_str(), msg],
                    )
                    .map_err(|e| e.to_string())?;
                }
            }
        }
        TaskExecutionState::Completed => {
            if !orch_is_archived && current_subtask_status != SUBTASK_STATUS_ARCHIVED {
                tx.execute(
                    "UPDATE orchestrator_subtasks
                     SET status = ?2,
                         error = NULL,
                         updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
                     WHERE id = ?1",
                    params![subtask_id, OrchestratorSubtaskStatus::Completed.as_str()],
                )
                .map_err(|e| e.to_string())?;

                if is_dag {
                    should_spawn_next =
                        reconcile_dag_orchestrator_state(&tx, orchestrator_id, orch_is_archived)?;
                } else {
                    let subtasks = list_subtasks_for_orchestrator(&tx, orchestrator_id)
                        .map_err(|e| e.to_string())?;
                    let has_running_or_failed = subtasks.iter().any(|s| {
                        s.status == SUBTASK_STATUS_RUNNING || s.status == SUBTASK_STATUS_FAILED
                    });
                    let has_pending = subtasks.iter().any(|s| s.status == SUBTASK_STATUS_PENDING);

                    if !has_running_or_failed && has_pending {
                        set_active_orchestrator_status(
                            &tx,
                            orchestrator_id,
                            OrchestratorStatus::Running,
                        )?;
                    } else if !has_running_or_failed && !has_pending {
                        let all_archived =
                            subtasks.iter().all(|s| s.status == SUBTASK_STATUS_ARCHIVED);
                        let next_orch_status = if all_archived {
                            OrchestratorStatus::Archived
                        } else {
                            OrchestratorStatus::Completed
                        };
                        set_active_orchestrator_status(&tx, orchestrator_id, next_orch_status)?;
                    }
                }
            }
        }
        TaskExecutionState::Archived => {
            tx.execute(
                "UPDATE orchestrator_subtasks
                 SET status = ?2,
                     error = NULL,
                     updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
                 WHERE id = ?1",
                params![subtask_id, OrchestratorSubtaskStatus::Archived.as_str()],
            )
            .map_err(|e| e.to_string())?;

            if is_dag {
                should_spawn_next =
                    reconcile_dag_orchestrator_state(&tx, orchestrator_id, orch_is_archived)?;
            } else {
                let subtasks = list_subtasks_for_orchestrator(&tx, orchestrator_id)
                    .map_err(|e| e.to_string())?;
                let all_archived = !subtasks.is_empty()
                    && subtasks.iter().all(|s| s.status == SUBTASK_STATUS_ARCHIVED);
                if all_archived {
                    tx.execute(
                        "UPDATE orchestrators
                         SET status = ?2,
                             error = NULL,
                             archived_at = COALESCE(archived_at, strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
                             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
                         WHERE id = ?1",
                        params![orchestrator_id, OrchestratorStatus::Archived.as_str()],
                    )
                    .map_err(|e| e.to_string())?;
                } else if !orch_is_archived {
                    let has_running_or_failed = subtasks.iter().any(|s| {
                        s.status == SUBTASK_STATUS_RUNNING || s.status == SUBTASK_STATUS_FAILED
                    });
                    let has_pending = subtasks.iter().any(|s| s.status == SUBTASK_STATUS_PENDING);
                    if !has_running_or_failed && has_pending {
                        should_spawn_next = true;
                        set_active_orchestrator_status(
                            &tx,
                            orchestrator_id,
                            OrchestratorStatus::Running,
                        )?;
                    }
                }
            }
        }
        TaskExecutionState::Deleted => {
            if current_subtask_status == SUBTASK_STATUS_ARCHIVED {
                tx.execute(
                    "UPDATE orchestrator_subtasks
                     SET task_id = NULL,
                         updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
                     WHERE id = ?1",
                    params![subtask_id],
                )
                .map_err(|e| e.to_string())?;
            } else {
                let msg = "Linked workflow task was deleted".to_string();
                tx.execute(
                    "UPDATE orchestrator_subtasks
                     SET task_id = NULL,
                         status = ?2,
                         error = ?3,
                         updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
                     WHERE id = ?1",
                    params![subtask_id, OrchestratorSubtaskStatus::Failed.as_str(), msg],
                )
                .map_err(|e| e.to_string())?;
                if is_dag {
                    should_spawn_next =
                        reconcile_dag_orchestrator_state(&tx, orchestrator_id, orch_is_archived)?;
                } else {
                    tx.execute(
                        "UPDATE orchestrators
                         SET status = ?2,
                             error = ?3,
                             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
                         WHERE id = ?1 AND archived_at IS NULL",
                        params![orchestrator_id, OrchestratorStatus::Paused.as_str(), msg],
                    )
                    .map_err(|e| e.to_string())?;
                }
            }
        }
    }

    let orchestrator = get_orchestrator(&tx, orchestrator_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Orchestrator {orchestrator_id} not found"))?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(Some(OrchestratorSyncResult {
        orchestrator,
        should_spawn_next,
    }))
}

/// Records pull request creation for a subtask's linked task, propagates the subtask's branch
/// as `source_branch` to dependent subtasks, and flags whether ready dependent subtasks can spawn.
pub fn sync_orchestrator_pr_created(
    conn: &Connection,
    task_id: i64,
    pr_url: &str,
) -> Result<Option<OrchestratorSyncResult>, String> {
    let trimmed_url = pr_url.trim();
    if trimmed_url.is_empty() {
        return Ok(None);
    }

    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let linked: Option<(i64, i64, String, String, Option<String>)> = tx
        .query_row(
            "SELECT id, orchestrator_id, issue_key, status, branch_name
             FROM orchestrator_subtasks
             WHERE task_id = ?1
             LIMIT 1",
            params![task_id],
            |row| {
                Ok((
                    row.get(0)?,
                    row.get(1)?,
                    row.get(2)?,
                    row.get(3)?,
                    row.get(4)?,
                ))
            },
        )
        .optional()
        .map_err(|e| e.to_string())?;

    let Some((subtask_id, orchestrator_id, issue_key, current_subtask_status, branch_name)) =
        linked
    else {
        return Ok(None);
    };

    let (orch_status, orch_archived_at): (String, Option<String>) = tx
        .query_row(
            "SELECT status, archived_at FROM orchestrators WHERE id = ?1",
            params![orchestrator_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(|e| e.to_string())?;
    let orch_is_archived = is_orchestrator_archived_row(&orch_status, &orch_archived_at);
    if orch_is_archived || current_subtask_status == SUBTASK_STATUS_ARCHIVED {
        return Ok(None);
    }

    let resolved_branch = branch_name
        .as_deref()
        .map(str::trim)
        .filter(|b| !b.is_empty())
        .map(ToString::to_string)
        .or_else(|| {
            tx.query_row(
                "SELECT worktree_name FROM tasks WHERE id = ?1",
                params![task_id],
                |r| r.get::<_, String>(0),
            )
            .optional()
            .ok()
            .flatten()
            .map(|w| w.trim().to_string())
            .filter(|w| !w.is_empty())
        });

    tx.execute(
        "UPDATE orchestrator_subtasks
         SET pr_url = ?2,
             branch_name = COALESCE(NULLIF(TRIM(branch_name), ''), ?3),
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE id = ?1",
        params![subtask_id, trimmed_url, resolved_branch],
    )
    .map_err(|e| e.to_string())?;

    if let Some(ref parent_branch) = resolved_branch {
        propagate_parent_branch_to_dependents(&tx, orchestrator_id, &issue_key, parent_branch)?;
    }

    let subtasks =
        list_subtasks_for_orchestrator(&tx, orchestrator_id).map_err(|e| e.to_string())?;
    let is_dag = subtasks.iter().any(|s| s.depends_on.is_some());
    let should_spawn_next = if is_dag {
        reconcile_dag_orchestrator_state(&tx, orchestrator_id, orch_is_archived)?
    } else {
        false
    };

    let orchestrator = get_orchestrator(&tx, orchestrator_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Orchestrator {orchestrator_id} not found"))?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(Some(OrchestratorSyncResult {
        orchestrator,
        should_spawn_next,
    }))
}

/// Manually archives an orchestrator, marks all of its subtasks as `'archived'`,
/// and archives every linked workflow task regardless of state.
pub fn archive_orchestrator(
    conn: &Connection,
    orchestrator_id: i64,
) -> Result<Orchestrator, String> {
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let exists: Option<i64> = tx
        .query_row(
            "SELECT id FROM orchestrators WHERE id = ?1",
            params![orchestrator_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    if exists.is_none() {
        return Err(format!("Orchestrator {orchestrator_id} not found"));
    }

    tx.execute(
        "UPDATE tasks
         SET archived_at = COALESCE(archived_at, strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
             worktree_name = '',
             worktree_path = '',
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE id IN (
             SELECT task_id FROM orchestrator_subtasks
             WHERE orchestrator_id = ?1 AND task_id IS NOT NULL
         )",
        params![orchestrator_id],
    )
    .map_err(|e| e.to_string())?;

    tx.execute(
        "UPDATE orchestrator_subtasks
         SET status = ?2,
             error = NULL,
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE orchestrator_id = ?1",
        params![
            orchestrator_id,
            OrchestratorSubtaskStatus::Archived.as_str()
        ],
    )
    .map_err(|e| e.to_string())?;

    tx.execute(
        "UPDATE orchestrators
         SET status = ?2,
             error = NULL,
             archived_at = COALESCE(archived_at, strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE id = ?1",
        params![orchestrator_id, OrchestratorStatus::Archived.as_str()],
    )
    .map_err(|e| e.to_string())?;

    let archived = get_orchestrator(&tx, orchestrator_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Orchestrator {orchestrator_id} not found"))?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(archived)
}

/// Resets a failed subtask without a linked task back to `'pending'` and marks its orchestrator `'running'`.
pub fn reset_failed_subtask_for_retry(
    conn: &Connection,
    orchestrator_id: i64,
    subtask_id: i64,
) -> Result<Orchestrator, String> {
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    ensure_orchestrator_not_archived(&tx, orchestrator_id)?;
    let changed = tx
        .execute(
            "UPDATE orchestrator_subtasks
             SET status = ?2,
                 error = NULL,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
             WHERE id = ?1 AND orchestrator_id = ?3 AND status = ?4",
            params![
                subtask_id,
                OrchestratorSubtaskStatus::Pending.as_str(),
                orchestrator_id,
                OrchestratorSubtaskStatus::Failed.as_str(),
            ],
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err("Only failed subtasks can be retried.".to_string());
    }
    tx.execute(
        "UPDATE orchestrators
         SET status = ?2,
             error = NULL,
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE id = ?1 AND archived_at IS NULL",
        params![orchestrator_id, OrchestratorStatus::Running.as_str()],
    )
    .map_err(|e| e.to_string())?;
    let updated = get_orchestrator(&tx, orchestrator_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Orchestrator {orchestrator_id} not found"))?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(updated)
}

/// Reconciles orchestrators and subtasks left `'ordering'` or `'running'` across an app restart.
pub fn reconcile_interrupted_orchestrators(
    conn: &mut Connection,
) -> Result<usize, rusqlite::Error> {
    let tx = conn.transaction()?;
    let mut reconciled = 0usize;

    let ordering_changed = tx.execute(
        "UPDATE orchestrators
         SET status = ?1,
             error = 'Interrupted by app restart',
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE status = ?2 AND archived_at IS NULL",
        params![
            OrchestratorStatus::Failed.as_str(),
            OrchestratorStatus::Ordering.as_str()
        ],
    )?;
    reconciled += ordering_changed;

    let running_subtasks: Vec<(i64, i64)> = {
        let mut stmt = tx.prepare(
            "SELECT os.id, os.orchestrator_id
             FROM orchestrator_subtasks os
             JOIN orchestrators o ON o.id = os.orchestrator_id
             WHERE os.status = ?1
               AND o.archived_at IS NULL
               AND (
                   os.task_id IS NULL
                   OR NOT EXISTS (
                       SELECT 1 FROM task_steps ts
                       WHERE ts.task_id = os.task_id AND ts.status = 'in_progress'
                   )
               )",
        )?;
        let rows = stmt.query_map(params![SUBTASK_STATUS_RUNNING], |row| {
            Ok((row.get(0)?, row.get(1)?))
        })?;
        rows.collect::<Result<Vec<_>, _>>()?
    };

    for (sub_id, orch_id) in running_subtasks {
        tx.execute(
            "UPDATE orchestrator_subtasks
             SET status = ?2,
                 error = 'Interrupted by app restart',
                 updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
             WHERE id = ?1",
            params![sub_id, OrchestratorSubtaskStatus::Failed.as_str()],
        )?;
        tx.execute(
            "UPDATE orchestrators
             SET status = ?2,
                 error = 'Interrupted by app restart',
                 updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
             WHERE id = ?1 AND archived_at IS NULL",
            params![orch_id, OrchestratorStatus::Paused.as_str()],
        )?;
        reconciled += 1;
    }

    tx.commit()?;
    Ok(reconciled)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::init_schema;
    use crate::domains::projects::add_project;
    use crate::domains::tasks::{NewTask, archive_task, create_task, get_task};
    use crate::domains::workflows::{WorkflowStepInput, create_workflow};
    use std::fs;

    fn seed_project_and_workflow(conn: &Connection) -> (i64, i64) {
        let base = crate::test_support::tempdir().unwrap();
        let dir = base.path().join("orch-db-proj");
        fs::create_dir_all(&dir).unwrap();
        let proj = add_project(conn, dir.to_str().unwrap()).unwrap();
        let wf = create_workflow(
            conn,
            proj.id,
            "Default",
            true,
            "{key}",
            None,
            &[WorkflowStepInput {
                step_type: "script".to_string(),
                label: Some("Run".to_string()),
                command: "echo ok".to_string(),
                config: None,
                github_config: None,
                commit_push_config: None,
                create_pr_config: None,
                update_pr_description_config: None,
                js_script_config: None,
                js_install_config: None,
                makefile_config: None,
                slack_notification: None,
                issue_update: None,
                retry_limit: None,
                failure_sub_workflow: Vec::new(),
            }],
        )
        .unwrap();
        (proj.id, wf.id)
    }

    fn seed_task(conn: &Connection, project_id: i64, key: &str) -> i64 {
        create_task(
            conn,
            &NewTask {
                project_id,
                issue_provider: "jira",
                issue_repo: None,
                issue_key: key,
                issue_summary: &format!("Summary {key}"),
                issue_status: Some("To Do"),
                issue_priority: None,
                issue_type: Some("Sub-task"),
                issue_assignee: None,
                issue_description: "desc",
                issue_url: None,
                worktree_name: &format!("wt-{key}"),
                worktree_path: &format!("/tmp/wt-{key}"),
                additional_context: None,
            },
        )
        .unwrap()
        .id
    }

    #[test]
    fn orchestrator_lifecycle_order_sequential_pause_resume_and_auto_archive() {
        let mut conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let (project_id, workflow_id) = seed_project_and_workflow(&conn);

        let created = create_orchestrator(
            &conn,
            &NewOrchestrator {
                project_id,
                workflow_id,
                agent_id: "claude",
                agent_model: "sonnet",
                issue_provider: "jira",
                issue_repo: None,
                parent_issue_key: "SF-100",
                parent_issue_summary: "Parent Epic",
                parent_issue_status: Some("In Progress"),
                parent_issue_priority: None,
                parent_issue_type: Some("Story"),
                parent_issue_assignee: None,
                parent_issue_description: "Parent description",
                parent_issue_url: Some("https://jira.example/SF-100"),
            },
            &[
                NewOrchestratorSubtask {
                    issue_provider: "jira",
                    issue_repo: None,
                    issue_key: "SF-102",
                    issue_summary: "Frontend",
                    issue_status: Some("To Do"),
                    issue_priority: None,
                    issue_type: Some("Sub-task"),
                    issue_assignee: None,
                    issue_description: "UI",
                    issue_url: None,
                },
                NewOrchestratorSubtask {
                    issue_provider: "jira",
                    issue_repo: None,
                    issue_key: "SF-101",
                    issue_summary: "Backend",
                    issue_status: Some("To Do"),
                    issue_priority: None,
                    issue_type: Some("Sub-task"),
                    issue_assignee: None,
                    issue_description: "API",
                    issue_url: None,
                },
            ],
        )
        .unwrap();

        assert_eq!(created.status, ORCHESTRATOR_STATUS_ORDERING);
        assert_eq!(created.subtasks.len(), 2);
        // No pending subtask returned while still ordering.
        assert_eq!(find_next_pending_subtask(&conn, created.id).unwrap(), None);

        // AI orders SF-101 before SF-102.
        let ordered = set_orchestrator_ordered_subtasks(
            &conn,
            created.id,
            &["sf-101".to_string(), "SF-102".to_string()],
        )
        .unwrap();
        assert_eq!(ordered.status, ORCHESTRATOR_STATUS_RUNNING);
        assert_eq!(ordered.subtasks[0].issue_key, "SF-101");
        assert_eq!(ordered.subtasks[0].position, 0);
        assert_eq!(ordered.subtasks[1].issue_key, "SF-102");
        assert_eq!(ordered.subtasks[1].position, 1);

        let next = find_next_pending_subtask(&conn, created.id)
            .unwrap()
            .unwrap();
        assert_eq!(next.issue_key, "SF-101");

        // Spawn SF-101.
        let t1 = seed_task(&conn, project_id, "SF-101");
        let after_start_1 = mark_subtask_running(&conn, next.id, t1).unwrap();
        assert_eq!(after_start_1.subtasks[0].status, SUBTASK_STATUS_RUNNING);
        assert_eq!(after_start_1.subtasks[0].task_id, Some(t1));
        // While SF-101 is running, SF-102 must NOT be eligible.
        assert_eq!(find_next_pending_subtask(&conn, created.id).unwrap(), None);

        // SF-101 fails -> orchestrator pauses.
        let fail_res = sync_orchestrator_for_task(
            &conn,
            t1,
            TaskExecutionState::Failed("test failure".to_string()),
        )
        .unwrap()
        .unwrap();
        assert!(!fail_res.should_spawn_next);
        assert_eq!(fail_res.orchestrator.status, ORCHESTRATOR_STATUS_PAUSED);
        assert_eq!(
            fail_res.orchestrator.subtasks[0].status,
            SUBTASK_STATUS_FAILED
        );
        assert_eq!(
            fail_res.orchestrator.subtasks[0].error.as_deref(),
            Some("test failure")
        );
        assert_eq!(find_next_pending_subtask(&conn, created.id).unwrap(), None);

        // User retries & fixes SF-101 -> Running then Completed -> waits for archive before spawning next.
        let retry_res = sync_orchestrator_for_task(&conn, t1, TaskExecutionState::Running)
            .unwrap()
            .unwrap();
        assert_eq!(retry_res.orchestrator.status, ORCHESTRATOR_STATUS_RUNNING);
        assert_eq!(
            retry_res.orchestrator.subtasks[0].status,
            SUBTASK_STATUS_RUNNING
        );

        let complete_1 = sync_orchestrator_for_task(&conn, t1, TaskExecutionState::Completed)
            .unwrap()
            .unwrap();
        assert!(!complete_1.should_spawn_next);
        assert_eq!(complete_1.orchestrator.status, ORCHESTRATOR_STATUS_RUNNING);
        assert_eq!(
            complete_1.orchestrator.subtasks[0].status,
            SUBTASK_STATUS_COMPLETED
        );

        // Archiving t1 sets should_spawn_next = true so SF-102 spawns.
        archive_task(&conn, t1).unwrap();
        let arch_1 = sync_orchestrator_for_task(&conn, t1, TaskExecutionState::Archived)
            .unwrap()
            .unwrap();
        assert!(arch_1.should_spawn_next);
        assert_eq!(arch_1.orchestrator.archived_at, None);
        assert_eq!(arch_1.orchestrator.status, ORCHESTRATOR_STATUS_RUNNING);
        assert_eq!(
            arch_1.orchestrator.subtasks[0].status,
            SUBTASK_STATUS_ARCHIVED
        );
        assert_eq!(list_orchestrators(&conn, false).unwrap().len(), 1);

        // Now SF-102 is eligible.
        let next_2 = find_next_pending_subtask(&conn, created.id)
            .unwrap()
            .unwrap();
        assert_eq!(next_2.issue_key, "SF-102");
        let t2 = seed_task(&conn, project_id, "SF-102");
        mark_subtask_running(&conn, next_2.id, t2).unwrap();

        let complete_2 = sync_orchestrator_for_task(&conn, t2, TaskExecutionState::Completed)
            .unwrap()
            .unwrap();
        assert!(!complete_2.should_spawn_next);
        assert_eq!(
            complete_2.orchestrator.status,
            ORCHESTRATOR_STATUS_COMPLETED
        );

        // Archiving t2 archives the orchestrator automatically and removes it from active list.
        archive_task(&conn, t2).unwrap();
        let arch_2 = sync_orchestrator_for_task(&conn, t2, TaskExecutionState::Archived)
            .unwrap()
            .unwrap();
        assert!(!arch_2.should_spawn_next);
        assert_eq!(arch_2.orchestrator.status, ORCHESTRATOR_STATUS_ARCHIVED);
        assert!(arch_2.orchestrator.archived_at.is_some());
        assert_eq!(list_orchestrators(&conn, false).unwrap().len(), 0);
        assert_eq!(list_orchestrators(&conn, true).unwrap().len(), 1);

        // Verify reconcile_interrupted_orchestrators handles running/ordering cleanly.
        let second = create_orchestrator(
            &conn,
            &NewOrchestrator {
                project_id,
                workflow_id,
                agent_id: "claude",
                agent_model: "sonnet",
                issue_provider: "jira",
                issue_repo: None,
                parent_issue_key: "SF-200",
                parent_issue_summary: "Second",
                parent_issue_status: None,
                parent_issue_priority: None,
                parent_issue_type: None,
                parent_issue_assignee: None,
                parent_issue_description: "",
                parent_issue_url: None,
            },
            &[NewOrchestratorSubtask {
                issue_provider: "jira",
                issue_repo: None,
                issue_key: "SF-201",
                issue_summary: "Sub",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
            }],
        )
        .unwrap();
        assert_eq!(reconcile_interrupted_orchestrators(&mut conn).unwrap(), 1);
        let reconciled = get_orchestrator(&conn, second.id).unwrap().unwrap();
        assert_eq!(reconciled.status, ORCHESTRATOR_STATUS_FAILED);
    }

    #[test]
    fn reset_failed_subtask_for_retry_and_delete_archived_task_preserve_invariants() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let (project_id, workflow_id) = seed_project_and_workflow(&conn);

        let created = create_orchestrator(
            &conn,
            &NewOrchestrator {
                project_id,
                workflow_id,
                agent_id: "claude",
                agent_model: "sonnet",
                issue_provider: "jira",
                issue_repo: None,
                parent_issue_key: "SF-300",
                parent_issue_summary: "Retry & Delete invariants",
                parent_issue_status: None,
                parent_issue_priority: None,
                parent_issue_type: None,
                parent_issue_assignee: None,
                parent_issue_description: "",
                parent_issue_url: None,
            },
            &[NewOrchestratorSubtask {
                issue_provider: "jira",
                issue_repo: None,
                issue_key: "SF-301",
                issue_summary: "Subtask 1",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
            }],
        )
        .unwrap();

        let sub_id = created.subtasks[0].id;
        let paused = mark_subtask_failed_and_pause(&conn, sub_id, "worktree failed").unwrap();
        assert_eq!(paused.status, ORCHESTRATOR_STATUS_PAUSED);
        assert_eq!(paused.subtasks[0].status, SUBTASK_STATUS_FAILED);

        let retried = reset_failed_subtask_for_retry(&conn, created.id, sub_id).unwrap();
        assert_eq!(retried.status, ORCHESTRATOR_STATUS_RUNNING);
        assert_eq!(retried.error, None);
        assert_eq!(retried.subtasks[0].status, SUBTASK_STATUS_PENDING);
        assert_eq!(retried.subtasks[0].error, None);

        // Retrying a non-failed subtask is rejected.
        assert!(reset_failed_subtask_for_retry(&conn, created.id, sub_id).is_err());

        // Link a task, archive it, then delete it: archived status must remain intact.
        let t1 = seed_task(&conn, project_id, "SF-301");
        mark_subtask_running(&conn, sub_id, t1).unwrap();
        archive_task(&conn, t1).unwrap();
        let archived = sync_orchestrator_for_task(&conn, t1, TaskExecutionState::Archived)
            .unwrap()
            .unwrap();
        assert_eq!(archived.orchestrator.status, ORCHESTRATOR_STATUS_ARCHIVED);

        let after_del = sync_orchestrator_for_task(&conn, t1, TaskExecutionState::Deleted)
            .unwrap()
            .unwrap();
        assert_eq!(after_del.orchestrator.status, ORCHESTRATOR_STATUS_ARCHIVED);
        assert_eq!(
            after_del.orchestrator.subtasks[0].status,
            SUBTASK_STATUS_ARCHIVED
        );
        assert_eq!(after_del.orchestrator.subtasks[0].task_id, None);
    }

    #[test]
    fn archive_orchestrator_archives_all_subtask_states_linked_tasks_and_blocks_ordering_or_spawning()
     {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let (project_id, workflow_id) = seed_project_and_workflow(&conn);

        let created = create_orchestrator(
            &conn,
            &NewOrchestrator {
                project_id,
                workflow_id,
                agent_id: "claude",
                agent_model: "sonnet",
                issue_provider: "jira",
                issue_repo: None,
                parent_issue_key: "SF-400",
                parent_issue_summary: "Archive all states",
                parent_issue_status: None,
                parent_issue_priority: None,
                parent_issue_type: None,
                parent_issue_assignee: None,
                parent_issue_description: "",
                parent_issue_url: None,
            },
            &[
                NewOrchestratorSubtask {
                    issue_provider: "jira",
                    issue_repo: None,
                    issue_key: "SF-401",
                    issue_summary: "Completed subtask",
                    issue_status: None,
                    issue_priority: None,
                    issue_type: None,
                    issue_assignee: None,
                    issue_description: "",
                    issue_url: None,
                },
                NewOrchestratorSubtask {
                    issue_provider: "jira",
                    issue_repo: None,
                    issue_key: "SF-402",
                    issue_summary: "Failed subtask",
                    issue_status: None,
                    issue_priority: None,
                    issue_type: None,
                    issue_assignee: None,
                    issue_description: "",
                    issue_url: None,
                },
                NewOrchestratorSubtask {
                    issue_provider: "jira",
                    issue_repo: None,
                    issue_key: "SF-403",
                    issue_summary: "Running subtask",
                    issue_status: None,
                    issue_priority: None,
                    issue_type: None,
                    issue_assignee: None,
                    issue_description: "",
                    issue_url: None,
                },
                NewOrchestratorSubtask {
                    issue_provider: "jira",
                    issue_repo: None,
                    issue_key: "SF-404",
                    issue_summary: "Pending subtask",
                    issue_status: None,
                    issue_priority: None,
                    issue_type: None,
                    issue_assignee: None,
                    issue_description: "",
                    issue_url: None,
                },
            ],
        )
        .unwrap();

        let ordered = set_orchestrator_ordered_subtasks(
            &conn,
            created.id,
            &[
                "SF-401".to_string(),
                "SF-402".to_string(),
                "SF-403".to_string(),
                "SF-404".to_string(),
            ],
        )
        .unwrap();

        let t_completed = seed_task(&conn, project_id, "SF-401");
        mark_subtask_running(&conn, ordered.subtasks[0].id, t_completed).unwrap();
        sync_orchestrator_for_task(&conn, t_completed, TaskExecutionState::Completed).unwrap();

        let t_failed = seed_task(&conn, project_id, "SF-402");
        mark_subtask_running(&conn, ordered.subtasks[1].id, t_failed).unwrap();
        sync_orchestrator_for_task(
            &conn,
            t_failed,
            TaskExecutionState::Failed("build failed".to_string()),
        )
        .unwrap();

        let t_running = seed_task(&conn, project_id, "SF-403");
        mark_subtask_running(&conn, ordered.subtasks[2].id, t_running).unwrap();
        // Leave SF-404 pending with no task_id.

        let pre = get_orchestrator(&conn, created.id).unwrap().unwrap();
        assert_eq!(pre.subtasks[0].status, SUBTASK_STATUS_COMPLETED);
        assert_eq!(pre.subtasks[1].status, SUBTASK_STATUS_FAILED);
        assert_eq!(pre.subtasks[2].status, SUBTASK_STATUS_RUNNING);
        assert_eq!(pre.subtasks[3].status, SUBTASK_STATUS_PENDING);

        let archived = archive_orchestrator(&conn, created.id).unwrap();
        assert_eq!(archived.status, ORCHESTRATOR_STATUS_ARCHIVED);
        assert!(archived.archived_at.is_some());
        assert_eq!(archived.error, None);
        assert!(
            archived
                .subtasks
                .iter()
                .all(|s| s.status == SUBTASK_STATUS_ARCHIVED && s.error.is_none())
        );

        for tid in [t_completed, t_failed, t_running] {
            let task = get_task(&conn, tid).unwrap().unwrap();
            assert!(task.archived_at.is_some());
            assert_eq!(task.worktree_name, "");
            assert_eq!(task.worktree_path, "");
        }

        // Archived orchestrator is hidden from active list and stops pending spawning.
        assert!(list_orchestrators(&conn, false).unwrap().is_empty());
        assert_eq!(list_orchestrators(&conn, true).unwrap().len(), 1);
        assert_eq!(find_next_pending_subtask(&conn, created.id).unwrap(), None);

        // In-flight spawning / task transitions cannot mutate an archived orchestrator.
        let t_extra = seed_task(&conn, project_id, "SF-404");
        assert!(mark_subtask_running(&conn, ordered.subtasks[3].id, t_extra).is_err());
        assert!(mark_subtask_failed_and_pause(&conn, ordered.subtasks[3].id, "boom").is_err());
        let sync_res = sync_orchestrator_for_task(&conn, t_running, TaskExecutionState::Completed)
            .unwrap()
            .unwrap();
        assert!(!sync_res.should_spawn_next);
        assert_eq!(sync_res.orchestrator.status, ORCHESTRATOR_STATUS_ARCHIVED);

        // Background ordering cannot overwrite an orchestrator archived while still ordering.
        let ordering_orch = create_orchestrator(
            &conn,
            &NewOrchestrator {
                project_id,
                workflow_id,
                agent_id: "claude",
                agent_model: "sonnet",
                issue_provider: "jira",
                issue_repo: None,
                parent_issue_key: "SF-500",
                parent_issue_summary: "Archived while ordering",
                parent_issue_status: None,
                parent_issue_priority: None,
                parent_issue_type: None,
                parent_issue_assignee: None,
                parent_issue_description: "",
                parent_issue_url: None,
            },
            &[
                NewOrchestratorSubtask {
                    issue_provider: "jira",
                    issue_repo: None,
                    issue_key: "SF-501",
                    issue_summary: "First",
                    issue_status: None,
                    issue_priority: None,
                    issue_type: None,
                    issue_assignee: None,
                    issue_description: "",
                    issue_url: None,
                },
                NewOrchestratorSubtask {
                    issue_provider: "jira",
                    issue_repo: None,
                    issue_key: "SF-502",
                    issue_summary: "Second",
                    issue_status: None,
                    issue_priority: None,
                    issue_type: None,
                    issue_assignee: None,
                    issue_description: "",
                    issue_url: None,
                },
            ],
        )
        .unwrap();
        let archived_ordering = archive_orchestrator(&conn, ordering_orch.id).unwrap();
        assert_eq!(archived_ordering.status, ORCHESTRATOR_STATUS_ARCHIVED);
        assert!(
            set_orchestrator_ordered_subtasks(
                &conn,
                ordering_orch.id,
                &["SF-502".to_string(), "SF-501".to_string()]
            )
            .is_err()
        );
        assert!(mark_orchestrator_ordering_failed(&conn, ordering_orch.id, "cancelled").is_err());
        let reloaded = get_orchestrator(&conn, ordering_orch.id).unwrap().unwrap();
        assert_eq!(reloaded.status, ORCHESTRATOR_STATUS_ARCHIVED);
        assert_eq!(reloaded.subtasks[0].issue_key, "SF-501");
        assert_eq!(reloaded.subtasks[1].issue_key, "SF-502");
        assert_eq!(reloaded.subtasks[0].status, SUBTASK_STATUS_ARCHIVED);
        assert_eq!(reloaded.subtasks[1].status, SUBTASK_STATUS_ARCHIVED);

        // Archiving unknown orchestrator returns an error.
        assert!(archive_orchestrator(&conn, 99999).is_err());
    }

    #[test]
    fn sync_orchestrator_for_task_advances_only_on_archive_when_unblocked() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let (project_id, workflow_id) = seed_project_and_workflow(&conn);

        let created = create_orchestrator(
            &conn,
            &NewOrchestrator {
                project_id,
                workflow_id,
                agent_id: "claude",
                agent_model: "sonnet",
                issue_provider: "jira",
                issue_repo: None,
                parent_issue_key: "SF-600",
                parent_issue_summary: "Archive progression rules",
                parent_issue_status: None,
                parent_issue_priority: None,
                parent_issue_type: None,
                parent_issue_assignee: None,
                parent_issue_description: "",
                parent_issue_url: None,
            },
            &[
                NewOrchestratorSubtask {
                    issue_provider: "jira",
                    issue_repo: None,
                    issue_key: "SF-601",
                    issue_summary: "One",
                    issue_status: None,
                    issue_priority: None,
                    issue_type: None,
                    issue_assignee: None,
                    issue_description: "",
                    issue_url: None,
                },
                NewOrchestratorSubtask {
                    issue_provider: "jira",
                    issue_repo: None,
                    issue_key: "SF-602",
                    issue_summary: "Two",
                    issue_status: None,
                    issue_priority: None,
                    issue_type: None,
                    issue_assignee: None,
                    issue_description: "",
                    issue_url: None,
                },
                NewOrchestratorSubtask {
                    issue_provider: "jira",
                    issue_repo: None,
                    issue_key: "SF-603",
                    issue_summary: "Three",
                    issue_status: None,
                    issue_priority: None,
                    issue_type: None,
                    issue_assignee: None,
                    issue_description: "",
                    issue_url: None,
                },
            ],
        )
        .unwrap();
        let ordered = set_orchestrator_ordered_subtasks(
            &conn,
            created.id,
            &[
                "SF-601".to_string(),
                "SF-602".to_string(),
                "SF-603".to_string(),
            ],
        )
        .unwrap();

        // Fail subtask 1 -> paused; archiving failed subtask 1 unblocks and spawns subtask 2.
        let t1 = seed_task(&conn, project_id, "SF-601");
        mark_subtask_running(&conn, ordered.subtasks[0].id, t1).unwrap();
        sync_orchestrator_for_task(&conn, t1, TaskExecutionState::Failed("boom".to_string()))
            .unwrap();

        archive_task(&conn, t1).unwrap();
        let arch_1 = sync_orchestrator_for_task(&conn, t1, TaskExecutionState::Archived)
            .unwrap()
            .unwrap();
        assert!(arch_1.should_spawn_next);
        assert_eq!(arch_1.orchestrator.status, ORCHESTRATOR_STATUS_RUNNING);
        assert_eq!(arch_1.orchestrator.error, None);
        assert_eq!(
            arch_1.orchestrator.subtasks[0].status,
            SUBTASK_STATUS_ARCHIVED
        );

        // Start subtask 2 and fail it; if subtask 1 is archived again, failed subtask 2 blocks spawning 3.
        let t2 = seed_task(&conn, project_id, "SF-602");
        mark_subtask_running(&conn, ordered.subtasks[1].id, t2).unwrap();
        sync_orchestrator_for_task(&conn, t2, TaskExecutionState::Failed("blocked".to_string()))
            .unwrap();
        let blocked = sync_orchestrator_for_task(&conn, t1, TaskExecutionState::Archived)
            .unwrap()
            .unwrap();
        assert!(!blocked.should_spawn_next);
        assert_eq!(blocked.orchestrator.status, ORCHESTRATOR_STATUS_PAUSED);

        // Retry subtask 2 and mark it completed: no spawn yet while waiting for archive.
        sync_orchestrator_for_task(&conn, t2, TaskExecutionState::Running).unwrap();
        let comp_2 = sync_orchestrator_for_task(&conn, t2, TaskExecutionState::Completed)
            .unwrap()
            .unwrap();
        assert!(!comp_2.should_spawn_next);
        assert_eq!(comp_2.orchestrator.status, ORCHESTRATOR_STATUS_RUNNING);
        assert_eq!(
            comp_2.orchestrator.subtasks[1].status,
            SUBTASK_STATUS_COMPLETED
        );

        // Archiving subtask 2 sets should_spawn_next = true so subtask 3 can spawn.
        archive_task(&conn, t2).unwrap();
        let arch_2 = sync_orchestrator_for_task(&conn, t2, TaskExecutionState::Archived)
            .unwrap()
            .unwrap();
        assert!(arch_2.should_spawn_next);
        assert_eq!(arch_2.orchestrator.status, ORCHESTRATOR_STATUS_RUNNING);

        // Complete and archive final subtask 3 -> orchestrator archives with should_spawn_next = false.
        let t3 = seed_task(&conn, project_id, "SF-603");
        mark_subtask_running(&conn, ordered.subtasks[2].id, t3).unwrap();
        let comp_3 = sync_orchestrator_for_task(&conn, t3, TaskExecutionState::Completed)
            .unwrap()
            .unwrap();
        assert!(!comp_3.should_spawn_next);
        assert_eq!(comp_3.orchestrator.status, ORCHESTRATOR_STATUS_COMPLETED);

        archive_task(&conn, t3).unwrap();
        let arch_3 = sync_orchestrator_for_task(&conn, t3, TaskExecutionState::Archived)
            .unwrap()
            .unwrap();
        assert!(!arch_3.should_spawn_next);
        assert_eq!(arch_3.orchestrator.status, ORCHESTRATOR_STATUS_ARCHIVED);
        assert!(arch_3.orchestrator.archived_at.is_some());
    }

    #[test]
    fn update_subtask_issue_details_persists_fields_and_errors_for_missing_subtask() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let (project_id, wf_id) = seed_project_and_workflow(&conn);
        let orch = create_orchestrator(
            &conn,
            &NewOrchestrator {
                project_id,
                workflow_id: wf_id,
                agent_id: "claude",
                agent_model: "sonnet",
                issue_provider: "github",
                issue_repo: Some("acme/web"),
                parent_issue_key: "#700",
                parent_issue_summary: "Parent",
                parent_issue_status: None,
                parent_issue_priority: None,
                parent_issue_type: None,
                parent_issue_assignee: None,
                parent_issue_description: "",
                parent_issue_url: None,
            },
            &[NewOrchestratorSubtask {
                issue_provider: "github",
                issue_repo: Some("acme/web"),
                issue_key: "#701",
                issue_summary: "Initial summary",
                issue_status: Some("open"),
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
            }],
        )
        .unwrap();

        let sub_id = orch.subtasks[0].id;
        update_subtask_issue_details(
            &conn,
            sub_id,
            &SubtaskIssueDetails {
                summary: "Updated summary",
                status: Some("In Progress"),
                priority: Some("High"),
                issue_type: Some("Task"),
                assignee: Some("octocat"),
                description: "Full fetched description",
                url: Some("https://github.com/acme/web/issues/701"),
            },
        )
        .unwrap();

        let refreshed = get_orchestrator(&conn, orch.id).unwrap().unwrap();
        let updated = &refreshed.subtasks[0];
        assert_eq!(updated.issue_summary, "Updated summary");
        assert_eq!(updated.issue_status.as_deref(), Some("In Progress"));
        assert_eq!(updated.issue_priority.as_deref(), Some("High"));
        assert_eq!(updated.issue_type.as_deref(), Some("Task"));
        assert_eq!(updated.issue_assignee.as_deref(), Some("octocat"));
        assert_eq!(updated.issue_description, "Full fetched description");
        assert_eq!(
            updated.issue_url.as_deref(),
            Some("https://github.com/acme/web/issues/701")
        );

        let err = update_subtask_issue_details(
            &conn,
            999_999,
            &SubtaskIssueDetails {
                summary: "Missing",
                status: None,
                priority: None,
                issue_type: None,
                assignee: None,
                description: "",
                url: None,
            },
        )
        .unwrap_err();
        assert!(err.contains("999999"));
    }

    fn seed_subtask_inputs(keys: &[&str]) -> Vec<NewOrchestratorSubtask<'static>> {
        keys.iter()
            .map(|key| NewOrchestratorSubtask {
                issue_provider: "jira",
                issue_repo: None,
                issue_key: Box::leak((*key).to_string().into_boxed_str()),
                issue_summary: Box::leak(format!("Summary {key}").into_boxed_str()),
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
            })
            .collect()
    }

    #[test]
    fn dag_parallel_scheduling_respects_5_limit_and_pr_triggered_advancement() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let (project_id, workflow_id) = seed_project_and_workflow(&conn);

        let subs = seed_subtask_inputs(&[
            "SF-1", "SF-2", "SF-3", "SF-4", "SF-5", "SF-6", "SF-7", "SF-8",
        ]);
        let orch = create_orchestrator(
            &conn,
            &NewOrchestrator {
                project_id,
                workflow_id,
                agent_id: "claude",
                agent_model: "sonnet",
                issue_provider: "jira",
                issue_repo: None,
                parent_issue_key: "SF-0",
                parent_issue_summary: "Parallel DAG",
                parent_issue_status: None,
                parent_issue_priority: None,
                parent_issue_type: None,
                parent_issue_assignee: None,
                parent_issue_description: "",
                parent_issue_url: None,
            },
            &subs,
        )
        .unwrap();

        // SF-1..SF-7 are independent roots, SF-8 depends on SF-1.
        let graph: Vec<OrderedSubtaskDependency> = (1..=8)
            .map(|i| OrderedSubtaskDependency {
                issue_key: format!("SF-{i}"),
                depends_on: if i == 8 {
                    vec!["SF-1".to_string()]
                } else {
                    Vec::new()
                },
            })
            .collect();
        let saved = set_orchestrator_subtask_graph(&conn, orch.id, &graph).unwrap();
        assert_eq!(saved.status, ORCHESTRATOR_STATUS_RUNNING);
        assert_eq!(saved.subtasks[0].source_branch.as_deref(), Some("main"));
        assert_eq!(saved.subtasks[7].source_branch, None);

        // Up to MAX_PARALLEL_ORCHESTRATOR_SUBTASKS (5) ready subtasks returned.
        let ready = find_ready_pending_subtasks(&conn, orch.id).unwrap();
        assert_eq!(ready.len(), MAX_PARALLEL_ORCHESTRATOR_SUBTASKS);
        assert_eq!(
            ready
                .iter()
                .map(|s| s.issue_key.as_str())
                .collect::<Vec<_>>(),
            vec!["SF-1", "SF-2", "SF-3", "SF-4", "SF-5"]
        );

        // Mark all 5 running with branches.
        let mut tasks_by_key = HashMap::new();
        for sub in &ready {
            let tid = seed_task(&conn, project_id, &sub.issue_key);
            tasks_by_key.insert(sub.issue_key.clone(), tid);
            mark_subtask_running_with_branch(
                &conn,
                sub.id,
                tid,
                Some(&format!("feat/{}", sub.issue_key.to_lowercase())),
            )
            .unwrap();
        }

        // At 5 running, no more pending subtasks can be returned.
        assert!(
            find_ready_pending_subtasks(&conn, orch.id)
                .unwrap()
                .is_empty()
        );

        // SF-1 creates a PR: SF-8 gets SF-1's branch as source_branch,
        // but cannot spawn yet because 5 workflows are still running.
        let t1 = tasks_by_key["SF-1"];
        let pr_res = sync_orchestrator_pr_created(&conn, t1, "https://github.com/acme/repo/pull/1")
            .unwrap()
            .unwrap();
        assert!(!pr_res.should_spawn_next);
        assert_eq!(
            pr_res.orchestrator.subtasks[7].source_branch.as_deref(),
            Some("feat/sf-1")
        );

        // Complete SF-2 -> running drops to 4 -> slot opens for SF-6!
        let t2 = tasks_by_key["SF-2"];
        let comp_2 = sync_orchestrator_for_task(&conn, t2, TaskExecutionState::Completed)
            .unwrap()
            .unwrap();
        assert!(comp_2.should_spawn_next);
        let ready_after_2 = find_ready_pending_subtasks(&conn, orch.id).unwrap();
        assert_eq!(ready_after_2.len(), 1);
        assert_eq!(ready_after_2[0].issue_key, "SF-6");

        // Complete SF-1 -> running drops to 3 -> 2 slots open -> SF-6 and SF-7 (or SF-8).
        let comp_1 = sync_orchestrator_for_task(&conn, t1, TaskExecutionState::Completed)
            .unwrap()
            .unwrap();
        assert!(comp_1.should_spawn_next);
        let ready_after_1 = find_ready_pending_subtasks(&conn, orch.id).unwrap();
        assert_eq!(ready_after_1.len(), 2);
        assert_eq!(ready_after_1[0].issue_key, "SF-6");
        assert_eq!(ready_after_1[1].issue_key, "SF-7");

        // Spawn SF-6 and SF-7 (total running = 5: SF-3, SF-4, SF-5, SF-6, SF-7).
        for sub in &ready_after_1 {
            let tid = seed_task(&conn, project_id, &sub.issue_key);
            mark_subtask_running_with_branch(
                &conn,
                sub.id,
                tid,
                Some(&format!("feat/{}", sub.issue_key.to_lowercase())),
            )
            .unwrap();
        }
        // Complete SF-3 -> SF-8 is now ready and has source_branch = feat/sf-1!
        let comp_3 =
            sync_orchestrator_for_task(&conn, tasks_by_key["SF-3"], TaskExecutionState::Completed)
                .unwrap()
                .unwrap();
        assert!(comp_3.should_spawn_next);
        let ready_for_8 = find_ready_pending_subtasks(&conn, orch.id).unwrap();
        assert_eq!(ready_for_8.len(), 1);
        assert_eq!(ready_for_8[0].issue_key, "SF-8");
        assert_eq!(ready_for_8[0].source_branch.as_deref(), Some("feat/sf-1"));

        let t8 = seed_task(&conn, project_id, "SF-8");
        mark_subtask_running_with_branch(&conn, ready_for_8[0].id, t8, Some("feat/sf-8")).unwrap();
        assert_eq!(
            get_orchestrator_pr_base_branch(&conn, t8)
                .unwrap()
                .as_deref(),
            Some("feat/sf-1")
        );
        // Root subtask PR base branch returns None (uses workflow base branch / main).
        assert_eq!(get_orchestrator_pr_base_branch(&conn, t1).unwrap(), None);
    }

    #[test]
    fn dag_failure_skips_failed_keeps_siblings_and_blocks_dependents_without_pr() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let (project_id, workflow_id) = seed_project_and_workflow(&conn);

        // Graph: A (root), B (depends on A), C (root), D (depends on C)
        let subs = seed_subtask_inputs(&["A", "B", "C", "D"]);
        let orch = create_orchestrator(
            &conn,
            &NewOrchestrator {
                project_id,
                workflow_id,
                agent_id: "claude",
                agent_model: "sonnet",
                issue_provider: "jira",
                issue_repo: None,
                parent_issue_key: "EPIC-1",
                parent_issue_summary: "Failure isolation",
                parent_issue_status: None,
                parent_issue_priority: None,
                parent_issue_type: None,
                parent_issue_assignee: None,
                parent_issue_description: "",
                parent_issue_url: None,
            },
            &subs,
        )
        .unwrap();

        set_orchestrator_subtask_graph(
            &conn,
            orch.id,
            &[
                OrderedSubtaskDependency {
                    issue_key: "A".to_string(),
                    depends_on: Vec::new(),
                },
                OrderedSubtaskDependency {
                    issue_key: "C".to_string(),
                    depends_on: Vec::new(),
                },
                OrderedSubtaskDependency {
                    issue_key: "B".to_string(),
                    depends_on: vec!["A".to_string()],
                },
                OrderedSubtaskDependency {
                    issue_key: "D".to_string(),
                    depends_on: vec!["C".to_string()],
                },
            ],
        )
        .unwrap();

        let ready_init = find_ready_pending_subtasks(&conn, orch.id).unwrap();
        assert_eq!(ready_init.len(), 2);
        let ta = seed_task(&conn, project_id, "A");
        let tc = seed_task(&conn, project_id, "C");
        mark_subtask_running_with_branch(&conn, ready_init[0].id, ta, Some("feat/a")).unwrap();
        mark_subtask_running_with_branch(&conn, ready_init[1].id, tc, Some("feat/c")).unwrap();

        // A fails WITHOUT creating a PR -> only A is failed, C keeps running, orch stays running, B stays blocked.
        let fail_a =
            sync_orchestrator_for_task(&conn, ta, TaskExecutionState::Failed("build error".into()))
                .unwrap()
                .unwrap();
        assert_eq!(fail_a.orchestrator.status, ORCHESTRATOR_STATUS_RUNNING);
        assert_eq!(
            fail_a.orchestrator.subtasks[0].status,
            SUBTASK_STATUS_FAILED
        );
        assert_eq!(
            fail_a.orchestrator.subtasks[1].status,
            SUBTASK_STATUS_RUNNING
        );
        assert_eq!(
            fail_a.orchestrator.subtasks[2].status,
            SUBTASK_STATUS_PENDING
        );
        assert!(
            find_ready_pending_subtasks(&conn, orch.id)
                .unwrap()
                .is_empty()
        );

        // C creates a PR -> D starts immediately with source_branch = feat/c even though A failed!
        let pr_c = sync_orchestrator_pr_created(&conn, tc, "https://github.com/acme/repo/pull/2")
            .unwrap()
            .unwrap();
        assert!(pr_c.should_spawn_next);
        let ready_d = find_ready_pending_subtasks(&conn, orch.id).unwrap();
        assert_eq!(ready_d.len(), 1);
        assert_eq!(ready_d[0].issue_key, "D");
        assert_eq!(ready_d[0].source_branch.as_deref(), Some("feat/c"));

        let td = seed_task(&conn, project_id, "D");
        mark_subtask_running_with_branch(&conn, ready_d[0].id, td, Some("feat/d")).unwrap();

        // Complete C and D -> now nothing is running, B is blocked by failed A -> orchestrator pauses.
        sync_orchestrator_for_task(&conn, tc, TaskExecutionState::Completed).unwrap();
        let comp_d = sync_orchestrator_for_task(&conn, td, TaskExecutionState::Completed)
            .unwrap()
            .unwrap();
        assert!(!comp_d.should_spawn_next);
        assert_eq!(comp_d.orchestrator.status, ORCHESTRATOR_STATUS_PAUSED);

        // Retry A and create PR -> B unblocks!
        sync_orchestrator_for_task(&conn, ta, TaskExecutionState::Running).unwrap();
        let pr_a = sync_orchestrator_pr_created(&conn, ta, "https://github.com/acme/repo/pull/3")
            .unwrap()
            .unwrap();
        assert!(pr_a.should_spawn_next);
        let ready_b = find_ready_pending_subtasks(&conn, orch.id).unwrap();
        assert_eq!(ready_b.len(), 1);
        assert_eq!(ready_b[0].issue_key, "B");
        assert_eq!(ready_b[0].source_branch.as_deref(), Some("feat/a"));
    }
}
