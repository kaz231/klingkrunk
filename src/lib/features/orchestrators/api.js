// @ts-check
import { transport } from "../../transport/index.js";
import {
  MAX_PARALLEL_ORCHESTRATOR_SUBTASKS,
  ORCHESTRATOR_STATUS,
  ORCHESTRATOR_SUBTASK_STATUS,
  isOrchestratorArchived,
} from "./types.js";

export {
  MAX_PARALLEL_ORCHESTRATOR_SUBTASKS,
  ORCHESTRATOR_STATUS,
  ORCHESTRATOR_SUBTASK_STATUS,
  isOrchestratorArchived,
};

/**
 * @typedef {import("./types.js").Orchestrator} Orchestrator
 * @typedef {import("./types.js").OrchestratorSubtask} OrchestratorSubtask
 * @typedef {import("./types.js").StartOrchestratorSubtaskInput} StartOrchestratorSubtaskInput
 * @typedef {import("./types.js").StartOrchestratorInput} StartOrchestratorInput
 */

/**
 * @param {unknown} primary
 * @param {unknown} fallback
 * @returns {string | null}
 */
function resolveOptionalString(primary, fallback) {
  if (typeof primary === "string") return primary;
  if (typeof fallback === "string") return fallback;
  return null;
}

/**
 * @param {unknown} primary
 * @param {unknown} fallback
 * @returns {string}
 */
function resolveDescription(primary, fallback) {
  if (typeof primary === "string" && primary.length > 0) return primary;
  if (typeof fallback === "string") return fallback;
  return "";
}

/**
 * @param {Record<string, unknown> | null | undefined} item
 * @param {string} provider
 * @param {string | null} resolvedRepo
 * @returns {StartOrchestratorSubtaskInput}
 */
function buildIssuePayloadFields(item, provider, resolvedRepo) {
  const raw =
    item && typeof item.issue === "object" && item.issue !== null
      ? /** @type {Record<string, unknown>} */ (item.issue)
      : {};
  return {
    issue_provider: provider,
    issue_repo: resolvedRepo,
    key: String(item?.key ?? raw?.key ?? "").trim(),
    summary: String(item?.summary ?? raw?.summary ?? "").trim(),
    status: resolveOptionalString(item?.status, raw?.status),
    priority: resolveOptionalString(item?.priority, raw?.priority),
    issue_type: resolveOptionalString(item?.issue_type, raw?.issue_type),
    assignee: resolveOptionalString(item?.assignee, raw?.assignee),
    description: resolveDescription(item?.description, raw?.description),
    url: resolveOptionalString(item?.url, raw?.url),
  };
}

/**
 * Converts a grouped project issue row (parent + subtasks) into a `start_orchestrator` payload.
 *
 * @param {import("$lib/features/projects").Project} project
 * @param {{
 *   key: string,
 *   summary?: string,
 *   status?: string | null,
 *   priority?: string | null,
 *   issue_type?: string | null,
 *   description?: string,
 *   url?: string | null,
 *   assignee?: string | null,
 *   repo?: string | null,
 *   issue?: Record<string, unknown>,
 *   subtasks?: Array<{
 *     key: string,
 *     summary?: string,
 *     status?: string | null,
 *     priority?: string | null,
 *     issue_type?: string | null,
 *     description?: string,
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
    return buildIssuePayloadFields(sub, provider, subRepo);
  });

  return {
    project_id: Number(project?.id),
    ...buildIssuePayloadFields(groupedItem, provider, parentRepo),
    subtasks,
  };
}

/**
 * @param {boolean} [includeArchived=false]
 * @returns {Promise<Orchestrator[]>}
 */
export function listOrchestrators(includeArchived = false) {
  return transport.request("list_orchestrators", { includeArchived });
}

/**
 * @param {number} orchestratorId
 * @returns {Promise<Orchestrator | null>}
 */
export function getOrchestrator(orchestratorId) {
  return transport.request("get_orchestrator", { orchestratorId });
}

/**
 * @param {StartOrchestratorInput} input
 * @returns {Promise<Orchestrator>}
 */
export function startOrchestrator(input) {
  return transport.request("start_orchestrator", { input });
}

/**
 * @param {number} orchestratorId
 * @param {number} subtaskId
 * @returns {Promise<Orchestrator>}
 */
export function retryOrchestratorSubtask(orchestratorId, subtaskId) {
  return transport.request("retry_orchestrator_subtask", {
    orchestratorId,
    subtaskId,
  });
}

/**
 * @param {number} orchestratorId
 * @param {boolean} [forceWorktree=false]
 * @returns {Promise<Orchestrator>}
 */
export function archiveOrchestrator(orchestratorId, forceWorktree = false) {
  return transport.request("archive_orchestrator", {
    orchestratorId,
    forceWorktree,
  });
}
