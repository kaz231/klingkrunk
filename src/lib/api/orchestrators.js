// @ts-check
import { invoke } from "@tauri-apps/api/core";

export const ORCHESTRATOR_STATUS = Object.freeze({
  ORDERING: "ordering",
  RUNNING: "running",
  PAUSED: "paused",
  FAILED: "failed",
  COMPLETED: "completed",
  ARCHIVED: "archived",
});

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

/**
 * Converts a grouped project issue row (parent + subtasks) into a `start_orchestrator` payload.
 *
 * @param {import("./projects.js").Project} project
 * @param {{
 *   key: string,
 *   summary?: string,
 *   status?: string | null,
 *   url?: string | null,
 *   assignee?: string | null,
 *   repo?: string | null,
 *   issue?: Record<string, unknown>,
 *   subtasks?: Array<{
 *     key: string,
 *     summary?: string,
 *     status?: string | null,
 *     url?: string | null,
 *     assignee?: string | null,
 *     repo?: string | null,
 *     issue?: Record<string, unknown>,
 *   }>,
 * }} groupedItem
 * @returns {StartOrchestratorInput}
 */
export function buildStartOrchestratorInput(project, groupedItem) {
  const provider = project?.issue_source === "github" ? "github" : "jira";
  const parentRaw = groupedItem?.issue ?? {};
  const parentRepo =
    typeof groupedItem?.repo === "string" && groupedItem.repo.trim()
      ? groupedItem.repo.trim()
      : typeof parentRaw?.repo === "string" && parentRaw.repo.trim()
        ? parentRaw.repo.trim()
        : null;

  const subtasks = (
    Array.isArray(groupedItem?.subtasks) ? groupedItem.subtasks : []
  ).map((sub) => {
    const subRaw = sub?.issue ?? {};
    const subRepo =
      typeof sub?.repo === "string" && sub.repo.trim()
        ? sub.repo.trim()
        : typeof subRaw?.repo === "string" && subRaw.repo.trim()
          ? subRaw.repo.trim()
          : parentRepo;
    return {
      issue_provider: provider,
      issue_repo: subRepo,
      key: String(sub?.key ?? subRaw?.key ?? "").trim(),
      summary: String(sub?.summary ?? subRaw?.summary ?? "").trim(),
      status:
        sub?.status ??
        (typeof subRaw?.status === "string" ? subRaw.status : null),
      priority: typeof subRaw?.priority === "string" ? subRaw.priority : null,
      issue_type:
        typeof subRaw?.issue_type === "string" ? subRaw.issue_type : null,
      assignee:
        sub?.assignee ??
        (typeof subRaw?.assignee === "string" ? subRaw.assignee : null),
      description:
        typeof subRaw?.description === "string" ? subRaw.description : "",
      url: sub?.url ?? (typeof subRaw?.url === "string" ? subRaw.url : null),
    };
  });

  return {
    project_id: Number(project?.id),
    issue_provider: provider,
    issue_repo: parentRepo,
    key: String(groupedItem?.key ?? parentRaw?.key ?? "").trim(),
    summary: String(groupedItem?.summary ?? parentRaw?.summary ?? "").trim(),
    status:
      groupedItem?.status ??
      (typeof parentRaw?.status === "string" ? parentRaw.status : null),
    priority:
      typeof parentRaw?.priority === "string" ? parentRaw.priority : null,
    issue_type:
      typeof parentRaw?.issue_type === "string" ? parentRaw.issue_type : null,
    assignee:
      groupedItem?.assignee ??
      (typeof parentRaw?.assignee === "string" ? parentRaw.assignee : null),
    description:
      typeof parentRaw?.description === "string" ? parentRaw.description : "",
    url:
      groupedItem?.url ??
      (typeof parentRaw?.url === "string" ? parentRaw.url : null),
    subtasks,
  };
}

/**
 * @param {boolean} [includeArchived=false]
 * @returns {Promise<Orchestrator[]>}
 */
export function listOrchestrators(includeArchived = false) {
  return invoke("list_orchestrators", { includeArchived });
}

/**
 * @param {number} orchestratorId
 * @returns {Promise<Orchestrator | null>}
 */
export function getOrchestrator(orchestratorId) {
  return invoke("get_orchestrator", { orchestratorId });
}

/**
 * @param {StartOrchestratorInput} input
 * @returns {Promise<Orchestrator>}
 */
export function startOrchestrator(input) {
  return invoke("start_orchestrator", { input });
}

/**
 * @param {number} orchestratorId
 * @param {number} subtaskId
 * @returns {Promise<Orchestrator>}
 */
export function retryOrchestratorSubtask(orchestratorId, subtaskId) {
  return invoke("retry_orchestrator_subtask", { orchestratorId, subtaskId });
}

/**
 * @param {number} orchestratorId
 * @param {boolean} [forceWorktree=false]
 * @returns {Promise<Orchestrator>}
 */
export function archiveOrchestrator(orchestratorId, forceWorktree = false) {
  return invoke("archive_orchestrator", { orchestratorId, forceWorktree });
}
