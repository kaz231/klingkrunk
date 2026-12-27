import type { Project } from "$lib/features/projects";
import { transport } from "../../transport/index.js";
import {
  MAX_PARALLEL_ORCHESTRATOR_SUBTASKS,
  ORCHESTRATOR_STATUS,
  ORCHESTRATOR_SUBTASK_STATUS,
  isOrchestratorArchived,
  type Orchestrator,
  type StartOrchestratorInput,
  type StartOrchestratorSubtaskInput,
} from "./types.js";

export {
  MAX_PARALLEL_ORCHESTRATOR_SUBTASKS,
  ORCHESTRATOR_STATUS,
  ORCHESTRATOR_SUBTASK_STATUS,
  isOrchestratorArchived,
};

export interface GroupedIssueSubtaskInput {
  key: string;
  summary?: string;
  status?: string | null;
  priority?: string | null;
  issue_type?: string | null;
  description?: string;
  url?: string | null;
  assignee?: string | null;
  repo?: string | null;
  issue?: Record<string, unknown>;
}

export interface GroupedIssueInput extends GroupedIssueSubtaskInput {
  subtasks?: GroupedIssueSubtaskInput[];
}

function resolveOptionalString(
  primary: unknown,
  fallback: unknown,
): string | null {
  if (typeof primary === "string") return primary;
  if (typeof fallback === "string") return fallback;
  return null;
}

function resolveDescription(primary: unknown, fallback: unknown): string {
  if (typeof primary === "string" && primary.length > 0) return primary;
  if (typeof fallback === "string") return fallback;
  return "";
}

function buildIssuePayloadFields(
  item: GroupedIssueSubtaskInput | null | undefined,
  provider: string,
  resolvedRepo: string | null,
): StartOrchestratorSubtaskInput {
  const raw =
    item && typeof item.issue === "object" && item.issue !== null
      ? item.issue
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
 */
export function buildStartOrchestratorInput(
  project: Pick<Project, "id" | "issue_source">,
  groupedItem: GroupedIssueInput,
): StartOrchestratorInput {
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

export function listOrchestrators(
  includeArchived = false,
): Promise<Orchestrator[]> {
  return transport.request<Orchestrator[]>("list_orchestrators", {
    includeArchived,
  });
}

export function getOrchestrator(
  orchestratorId: number,
): Promise<Orchestrator | null> {
  return transport.request<Orchestrator | null>("get_orchestrator", {
    orchestratorId,
  });
}

export function startOrchestrator(
  input: StartOrchestratorInput,
): Promise<Orchestrator> {
  return transport.request<Orchestrator>("start_orchestrator", { input });
}

export function retryOrchestratorSubtask(
  orchestratorId: number,
  subtaskId: number,
): Promise<Orchestrator> {
  return transport.request<Orchestrator>("retry_orchestrator_subtask", {
    orchestratorId,
    subtaskId,
  });
}

export function archiveOrchestrator(
  orchestratorId: number,
  forceWorktree = false,
): Promise<Orchestrator> {
  return transport.request<Orchestrator>("archive_orchestrator", {
    orchestratorId,
    forceWorktree,
  });
}
