export const ORCHESTRATOR_STATUS = Object.freeze({
  ORDERING: "ordering",
  RUNNING: "running",
  PAUSED: "paused",
  FAILED: "failed",
  COMPLETED: "completed",
  ARCHIVED: "archived",
} as const);

export type OrchestratorStatus =
  (typeof ORCHESTRATOR_STATUS)[keyof typeof ORCHESTRATOR_STATUS];

export const MAX_PARALLEL_ORCHESTRATOR_SUBTASKS = 5;

export const ORCHESTRATOR_SUBTASK_STATUS = Object.freeze({
  PENDING: "pending",
  RUNNING: "running",
  FAILED: "failed",
  COMPLETED: "completed",
  ARCHIVED: "archived",
} as const);

export type OrchestratorSubtaskStatus =
  (typeof ORCHESTRATOR_SUBTASK_STATUS)[keyof typeof ORCHESTRATOR_SUBTASK_STATUS];

export interface OrchestratorSubtask {
  id: number;
  orchestrator_id: number;
  position: number;
  issue_provider: string;
  issue_repo: string | null;
  issue_key: string;
  issue_summary: string;
  issue_status: string | null;
  issue_priority: string | null;
  issue_type: string | null;
  issue_assignee: string | null;
  issue_description: string;
  issue_url: string | null;
  task_id: number | null;
  status: OrchestratorSubtaskStatus | (string & {});
  error: string | null;
  depends_on?: string[] | null;
  source_branch?: string | null;
  branch_name?: string | null;
  pr_url?: string | null;
  updated_at: string;
  created_at: string;
}

export interface Orchestrator {
  id: number;
  project_id: number;
  project_name: string;
  project_path: string;
  workflow_id: number | null;
  workflow_name: string | null;
  agent_id: string;
  agent_model: string;
  issue_provider: string;
  issue_repo: string | null;
  parent_issue_key: string;
  parent_issue_summary: string;
  parent_issue_status: string | null;
  parent_issue_priority: string | null;
  parent_issue_type: string | null;
  parent_issue_assignee: string | null;
  parent_issue_description: string;
  parent_issue_url: string | null;
  status: OrchestratorStatus | (string & {});
  error: string | null;
  archived_at: string | null;
  subtasks: OrchestratorSubtask[];
  updated_at: string;
  created_at: string;
}

export interface StartOrchestratorSubtaskInput {
  issue_provider?: string;
  issue_repo?: string | null;
  key: string;
  summary: string;
  status?: string | null;
  priority?: string | null;
  issue_type?: string | null;
  assignee?: string | null;
  description?: string;
  url?: string | null;
}

export interface StartOrchestratorInput {
  project_id: number;
  issue_provider?: string;
  issue_repo?: string | null;
  key: string;
  summary: string;
  status?: string | null;
  priority?: string | null;
  issue_type?: string | null;
  assignee?: string | null;
  description?: string;
  url?: string | null;
  subtasks: StartOrchestratorSubtaskInput[];
}

/**
 * Returns true if the given orchestrator is archived (either via `archived_at`
 * or `status === ORCHESTRATOR_STATUS.ARCHIVED`).
 */
export function isOrchestratorArchived(
  orchestrator: Pick<Orchestrator, "archived_at" | "status"> | null | undefined,
): boolean {
  return Boolean(
    orchestrator &&
    (orchestrator.archived_at ||
      orchestrator.status === ORCHESTRATOR_STATUS.ARCHIVED),
  );
}
