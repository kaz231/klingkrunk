// @ts-check

export const ORCHESTRATOR_STATUS = Object.freeze({
  ORDERING: "ordering",
  RUNNING: "running",
  PAUSED: "paused",
  FAILED: "failed",
  COMPLETED: "completed",
  ARCHIVED: "archived",
});

export const MAX_PARALLEL_ORCHESTRATOR_SUBTASKS = 5;

export const ORCHESTRATOR_SUBTASK_STATUS = Object.freeze({
  PENDING: "pending",
  RUNNING: "running",
  FAILED: "failed",
  COMPLETED: "completed",
  ARCHIVED: "archived",
});

/**
 * Returns true if the given orchestrator is archived (either via `archived_at`
 * or `status === ORCHESTRATOR_STATUS.ARCHIVED`).
 *
 * @param {Pick<Orchestrator, "archived_at" | "status"> | null | undefined} orchestrator
 * @returns {boolean}
 */
export function isOrchestratorArchived(orchestrator) {
  return Boolean(
    orchestrator &&
    (orchestrator.archived_at ||
      orchestrator.status === ORCHESTRATOR_STATUS.ARCHIVED),
  );
}

/**
 * @typedef {Object} OrchestratorSubtask
 * @property {number} id
 * @property {number} orchestrator_id
 * @property {number} position
 * @property {string} issue_provider
 * @property {string | null} issue_repo
 * @property {string} issue_key
 * @property {string} issue_summary
 * @property {string | null} issue_status
 * @property {string | null} issue_priority
 * @property {string | null} issue_type
 * @property {string | null} issue_assignee
 * @property {string} issue_description
 * @property {string | null} issue_url
 * @property {number | null} task_id
 * @property {"pending" | "running" | "failed" | "completed" | "archived" | string} status
 * @property {string | null} error
 * @property {string[] | null} [depends_on]
 * @property {string | null} [source_branch]
 * @property {string | null} [branch_name]
 * @property {string | null} [pr_url]
 * @property {string} updated_at
 * @property {string} created_at
 */

/**
 * @typedef {Object} Orchestrator
 * @property {number} id
 * @property {number} project_id
 * @property {string} project_name
 * @property {string} project_path
 * @property {number | null} workflow_id
 * @property {string | null} workflow_name
 * @property {string} agent_id
 * @property {string} agent_model
 * @property {string} issue_provider
 * @property {string | null} issue_repo
 * @property {string} parent_issue_key
 * @property {string} parent_issue_summary
 * @property {string | null} parent_issue_status
 * @property {string | null} parent_issue_priority
 * @property {string | null} parent_issue_type
 * @property {string | null} parent_issue_assignee
 * @property {string} parent_issue_description
 * @property {string | null} parent_issue_url
 * @property {"ordering" | "running" | "paused" | "failed" | "completed" | "archived" | string} status
 * @property {string | null} error
 * @property {string | null} archived_at
 * @property {OrchestratorSubtask[]} subtasks
 * @property {string} updated_at
 * @property {string} created_at
 */

/**
 * @typedef {Object} StartOrchestratorSubtaskInput
 * @property {string} [issue_provider]
 * @property {string | null} [issue_repo]
 * @property {string} key
 * @property {string} summary
 * @property {string | null} [status]
 * @property {string | null} [priority]
 * @property {string | null} [issue_type]
 * @property {string | null} [assignee]
 * @property {string} [description]
 * @property {string | null} [url]
 */

/**
 * @typedef {Object} StartOrchestratorInput
 * @property {number} project_id
 * @property {string} [issue_provider]
 * @property {string | null} [issue_repo]
 * @property {string} key
 * @property {string} summary
 * @property {string | null} [status]
 * @property {string | null} [priority]
 * @property {string | null} [issue_type]
 * @property {string | null} [assignee]
 * @property {string} [description]
 * @property {string | null} [url]
 * @property {StartOrchestratorSubtaskInput[]} subtasks
 */
