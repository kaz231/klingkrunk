export interface Task {
  id: number;
  project_id: number;
  project_name: string;
  project_path: string;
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
  worktree_name: string;
  worktree_path: string;
  base_branch?: string | null;
  additional_context: string | null;
  pr_url: string | null;
  archived_at: string | null;
  updated_at: string;
  created_at: string;
  has_in_progress_step: boolean;
  latest_execution_at?: string | null;
}

export interface ArchivedProjectTask {
  id: number;
  project_id: number;
  issue_provider: string;
  issue_key: string;
  issue_summary: string;
  issue_url: string | null;
  pr_url: string | null;
  archived_at: string;
  elapsed_seconds: number | null;
  total_cost_usd: number;
}

export interface CreateTaskParams {
  projectId: number;
  issueProvider: string;
  issueRepo?: string | null;
  issueKey: string;
  issueSummary: string;
  issueStatus?: string | null;
  issuePriority?: string | null;
  issueType?: string | null;
  issueAssignee?: string | null;
  issueDescription: string;
  issueUrl?: string | null;
  worktreeName: string;
  additionalContext?: string | null;
  workflowId?: number | null;
  baseBranch?: string | null;
}

export interface AgentExitEnvelope {
  requires_approval: "yes" | "no";
  approval_request: string;
  summary: string;
  code_was_modified: "yes" | "no";
}

export interface TaskStep {
  id: number;
  task_id: number;
  step_key: string;
  step_type: string;
  title: string;
  status: string;
  subtitle: string | null;
  logs: string;
  config_json: string | null;
  exit_envelope?: AgentExitEnvelope | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
}

export interface SkillUsage {
  name: string;
  trigger: string;
  failed: boolean;
}

export interface StepTelemetry {
  id: number;
  task_id: number;
  step_key: string;
  claude_session_id: string | null;
  cost_usd: number;
  skills: SkillUsage[];
  mcp_used: boolean;
  base_commit: string | null;
  diff_snapshot: string;
  updated_at: string;
  created_at: string;
}

export interface TaskBlackboardWorkflowContext {
  project: string;
  repository: string;
  branch: string;
  pr_url: string;
}

export interface TaskBlackboardTaskContext {
  key: string;
  title: string;
  description: string;
  url: string;
  additional_context: string;
}

export interface TaskStepBlackboardContext {
  blackboard_key: string;
  fields: Record<string, string>;
}

export interface TaskBlackboard {
  workflow: TaskBlackboardWorkflowContext;
  task: TaskBlackboardTaskContext;
  steps: Record<string, Record<string, string>>;
  step_contexts?: Record<string, TaskStepBlackboardContext>;
}

export interface PrCheckItem {
  id?: number | string | null;
  name: string;
  status: string;
  raw_status: string;
  conclusion: string | null;
  details_url: string | null;
}

export interface PrReviewItem {
  id: number | null;
  author: string;
  state: string;
  body: string | null;
  submitted_at: string | null;
  html_url: string | null;
}

export interface PrCommentItem {
  id: number | null;
  author: string;
  body: string;
  created_at: string | null;
  html_url: string | null;
  path: string | null;
  line: number | null;
  kind: string;
  is_resolved?: boolean | null;
}

export interface PullRequestDetails {
  number: number;
  title: string;
  url: string;
  state: string;
  author: string | null;
  head_ref: string | null;
  base_ref: string | null;
  checks_status: string;
  checks: PrCheckItem[];
  review_status: string;
  approvals_count: number;
  changes_requested_count: number;
  reviews: PrReviewItem[];
  comments_count: number;
  resolved_comments_count?: number | null;
  review_threads_count?: number | null;
  comments: PrCommentItem[];
}

export interface PrPollStatusPayload {
  status: string;
  completed: number;
  total: number;
  lastPolledAtMs: number | null;
  rateLimitedUntilMs: number | null;
}

export interface TaskStepLogEvent {
  task_id: number;
  step_key: string;
  chunk: string;
}

export interface TaskStepUpdatedEvent {
  task_id: number;
  step: TaskStep;
}

export interface TaskAgentTerminalEvent {
  task_id: number;
  step_key: string;
  terminal_id: string;
  title: string;
}

export interface TaskPrUpdatedEvent {
  taskId: number;
  prUrl: string;
}

export interface PrUpdatedEvent {
  task_id: number;
  pr_url: string;
  pr_number?: number | null;
  pr_state: string;
  merged: boolean;
  draft: boolean;
  mergeable: boolean | null;
  mergeable_state?: string | null;
  head_sha: string | null;
  review_status: string | null;
  approvals_count?: number | null;
  changes_requested_count?: number | null;
  ci_status: string | null;
  checks_status?: string | null;
  comments_count?: number | null;
  resolved_comments_count?: number | null;
  review_threads_count?: number | null;
  requested_reviewers: string[];
  github_updated_at: string | null;
  last_error: string | null;
  details?: PullRequestDetails | null;
}

export interface OpenTaskPrEvent {
  taskId: number;
}

export interface OpenTaskWorkflowEvent {
  taskId: number;
}

export type PrPollStatusEvent = PrPollStatusPayload;
export type TaskTelemetryUpdatedEvent = StepTelemetry;
