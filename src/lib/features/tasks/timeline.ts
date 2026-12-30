import type {
  WorkflowEdgeInput,
  WorkflowGraphInput,
  WorkflowLoopGroupInput,
  WorkflowNodeEvent,
  WorkflowNodeInput,
} from "$lib/features/workflows";
import {
  CODING_AGENT,
  isAntigravityAgent,
  isCodexAgent,
} from "$lib/shared/utils/codingAgents.js";
import { formatDuration, parseTimestampMs } from "$lib/shared/utils/date.js";
import { isRetryableFailureStatus, STEP_STATUS } from "./stepStatus.js";
import type { SkillUsage, StepTelemetry, TaskStep } from "./types.js";

export const STEP_KEY_WORKFLOW_GRAPH = "workflow_graph";
export const STEP_TYPE_WORKFLOW_GRAPH = "workflow_graph";
export const STEP_TYPE_LOOP_GROUP = "loop_group";
export const STEP_LOOP_GROUP_PREFIX = "loop_group_";

export const STEP_TYPE_AI_AGENT = "ai_agent";
export const STEP_TYPE_CREATE_PR = "create_pull_request";
export const STEP_TYPE_ISSUE_UPDATE = "issue_update";
export const STEP_TYPE_PR_REVIEW = "pr_review";
export const STEP_TYPE_FAILURE_SUB_WORKFLOW = "failure_sub_workflow";
export const STEP_TYPE_PR_CONFLICT = "pr_conflict";
export const STEP_TYPE_PR_MERGED = "pr_merged";
export const STEP_TYPE_PR_READY_FOR_REVIEW = "pr_ready_for_review";
export const STEP_TYPE_PR_ACTION_FAILURE = "pr_action_failure";
export const STEP_TYPE_MERGEABILITY_CHECK = "mergeability_check";

export const GRAPH_NODE_TYPE = Object.freeze({
  START: "start",
  END: "end",
  AI_AGENT: "ai_agent",
  CREATE_PULL_REQUEST: "create_pull_request",
} as const);

export const GRAPH_EVENT = Object.freeze({
  COMPLETED: "completed",
  FAILED: "failed",
  CODE_MODIFIED: "code_modified",
  NOT_MODIFIED: "not_modified",
  CODE_REVIEW_ASSIGNED: "code_review_assigned",
  MERGED: "merged",
  PR_READY_FOR_REVIEW: "pr_ready_for_review",
  PR_CONFLICT: "pr_conflict",
  PR_ACTION_FAILED: "pr_action_failed",
} as const satisfies Record<string, WorkflowNodeEvent>);

export const LOOP_EXIT_STATUS = Object.freeze({
  RUNNING: "running",
  EXITED: "exited",
  LIMIT_EXPIRED: "limit_expired",
  FAILED: "failed",
  INTERRUPTED: "interrupted",
} as const);

export type LoopExitStatus =
  (typeof LOOP_EXIT_STATUS)[keyof typeof LOOP_EXIT_STATUS];

export const REVIEW_TYPE = Object.freeze({
  COMMENTS: "comments",
  REQUEST_CHANGES: "request_changes",
} as const);

export type ReviewType = (typeof REVIEW_TYPE)[keyof typeof REVIEW_TYPE];

export const ACTION_FAILURE_STATUS = Object.freeze({
  FAILED: "failed",
  CANCELLED: "cancelled",
} as const);

export type ActionFailureStatus =
  (typeof ACTION_FAILURE_STATUS)[keyof typeof ACTION_FAILURE_STATUS];

export const REVIEWABLE_STEP_TYPES = new Set<string>(["commit_push"]);

export const SUB_WORKFLOW_EVENT_STEP_TYPES = new Set<string>([
  STEP_TYPE_PR_REVIEW,
  STEP_TYPE_PR_CONFLICT,
  STEP_TYPE_PR_MERGED,
  STEP_TYPE_PR_READY_FOR_REVIEW,
  STEP_TYPE_PR_ACTION_FAILURE,
  STEP_TYPE_FAILURE_SUB_WORKFLOW,
]);

const REVIEW_STEP_KEY_RE = /^review_(\d+)_step_(\d+)$/;
const FAILURE_STEP_KEY_RE = /^failure_(.+)_step_(\d+)$/;
const CONFLICT_STEP_KEY_RE = /^conflict_(\d+)_step_(\d+)$/;
const MERGED_STEP_KEY_RE = /^merged_(\d+)_step_(\d+)$/;
const READY_FOR_REVIEW_STEP_KEY_RE = /^ready_for_review_(\d+)_step_(\d+)$/;
const ACTION_FAILURE_STEP_KEY_RE = /^action_failure_(\d+)_step_(\d+)$/;

export type TimelineStepLike = Partial<Omit<TaskStep, "created_at">> & {
  created_at?: string | null;
};
export type TimelineTelemetryLike = Partial<StepTelemetry>;

export interface PrReviewCommentConfig {
  id?: number | null;
  author?: string;
  body?: string | null;
  path?: string | null;
  line?: number | null;
  diff_hunk?: string | null;
  html_url?: string | null;
  created_at?: string | null;
}

export interface PrReviewStepConfig {
  parent_step_key: string;
  github_review_id: number;
  review_type: ReviewType;
  reviewer_login: string;
  review_body: string;
  comments: PrReviewCommentConfig[];
  comment_count: number;
  submitted_at: string | null;
  html_url: string | null;
}

export interface PersistedWorkflowGraph {
  graph: WorkflowGraphInput;
  node_step_keys: Record<string, string>;
  step_node_keys: Record<string, string>;
}

export interface TimelineGraphNodeRun {
  id: string;
  nodeKey: string;
  node: WorkflowNodeInput;
  step: TimelineStepLike;
  stepKey: string;
  telemetry: TimelineTelemetryLike | null;
  loopGroupKey: string | null;
  loopContainerId: string | null;
  iterationNumber: number | null;
  prEventPrefix: string | null;
  prEventStep: TimelineStepLike | null;
  slackNotifyStep: TimelineStepLike | null;
  issueUpdateStep: TimelineStepLike | null;
}

export interface TimelineLoopIteration {
  iterationNumber: number;
  runs: TimelineGraphNodeRun[];
}

export interface TimelineLoopGroupRun {
  id: string;
  groupKey: string;
  label: string;
  entryNodeKey: string;
  iterationCount: number;
  iterationLimit: number;
  exitStatus: LoopExitStatus;
  exitLabel: string;
  loopStep: TimelineStepLike | null;
  iterations: TimelineLoopIteration[];
  startedAt: string | null;
  completedAt: string | null;
  duration: string;
  totalCost: number;
}

export interface TimelineReachedEndNode {
  id: string;
  nodeKey: string;
  node: WorkflowNodeInput;
  label: string;
  reachedFromRunIds: string[];
  reachedStatus: "completed" | "failed";
}

export interface TimelineGraphEdgeTransition {
  id: string;
  sourceId: string;
  targetId: string;
  sourceNodeKey: string;
  targetNodeKey: string;
  event: WorkflowNodeEvent | string;
  eventLabel: string;
  animated: boolean;
  prEventStep: TimelineStepLike | null;
}

export interface TimelineUnifiedWorkflowModel {
  persisted: PersistedWorkflowGraph;
  nodeRuns: TimelineGraphNodeRun[];
  loopGroups: TimelineLoopGroupRun[];
  reachedEndNodes: TimelineReachedEndNode[];
  transitions: TimelineGraphEdgeTransition[];
}

export interface FailureSubWorkflowStepConfig {
  parent_step_key: string;
  try_count: number;
  retry_limit: number;
  script_output: string;
}

export interface PrConflictStepConfig {
  parent_step_key: string;
  conflict_run_id: number;
  head_sha: string;
  base_branch: string;
  head_branch: string;
  pr_url: string;
  pr_number: number;
  pr_title: string;
  pr_body: string;
  detected_at: string | null;
}

export interface PrMergedStepConfig {
  parent_step_key: string;
  merged_run_id: number;
  pr_url: string;
  pr_number: number;
  pr_title: string;
  pr_body: string;
  base_branch: string;
  head_branch: string;
  merged_at: string | null;
}

export interface PrReadyForReviewStepConfig {
  parent_step_key: string;
  ready_for_review_run_id: number;
  pr_url: string;
  pr_number: number;
  pr_title: string;
  pr_body: string;
  base_branch: string;
  head_branch: string;
  ready_at: string | null;
}

export interface PrActionFailureStepConfig {
  parent_step_key: string;
  action_failure_run_id: number;
  github_run_id: number;
  run_attempt: number;
  workflow: string;
  workflow_path: string;
  status: string;
  step: string;
  logs: string;
  html_url: string | null;
  completed_at: string | null;
}

export interface SubWorkflowSummary {
  startedAt: string | null;
  completedAt: string | null;
  duration: string;
  totalCost: number;
  isInProgress: boolean;
  hasFailed: boolean;
  isFinished: boolean;
}

export interface ReviewSubWorkflowBranch extends SubWorkflowSummary {
  reviewId: number;
  parentStepKey: string;
  reviewStep: TimelineStepLike;
  reviewConfig: PrReviewStepConfig | null;
  steps: TimelineStepLike[];
}

export interface FailureSubWorkflowBranch extends SubWorkflowSummary {
  parentStepKey: string;
  entryStep: TimelineStepLike;
  failureConfig: FailureSubWorkflowStepConfig | null;
  tryCount: number;
  retryLimit: number;
  steps: TimelineStepLike[];
}

export interface ConflictSubWorkflowBranch extends SubWorkflowSummary {
  conflictRunId: number;
  parentStepKey: string;
  entryStep: TimelineStepLike;
  conflictConfig: PrConflictStepConfig | null;
  steps: TimelineStepLike[];
}

export interface MergedSubWorkflowBranch extends SubWorkflowSummary {
  mergedRunId: number;
  parentStepKey: string;
  entryStep: TimelineStepLike;
  mergedConfig: PrMergedStepConfig | null;
  steps: TimelineStepLike[];
}

export interface ReadyForReviewSubWorkflowBranch extends SubWorkflowSummary {
  readyForReviewRunId: number;
  parentStepKey: string;
  entryStep: TimelineStepLike;
  readyForReviewConfig: PrReadyForReviewStepConfig | null;
  steps: TimelineStepLike[];
}

export interface ActionFailureSubWorkflowBranch extends SubWorkflowSummary {
  actionFailureRunId: number;
  parentStepKey: string;
  entryStep: TimelineStepLike;
  actionFailureConfig: PrActionFailureStepConfig | null;
  steps: TimelineStepLike[];
}

export interface SyntheticWorktreeStep {
  step_key: "worktree_created";
  title: string;
  status: string;
  subtitle: string | null;
  logs: string;
  started_at: string | null;
  completed_at: string | null;
  created_at: string | null;
}

export interface DeriveTimelineModelParams {
  task?: {
    archived_at?: string | null;
    worktree_name?: string | null;
    worktree_path?: string | null;
    created_at?: string | null;
  } | null;
  steps?: TimelineStepLike[] | null;
  telemetryByStep?: Record<
    string,
    TimelineTelemetryLike | null | undefined
  > | null;
  prDetails?: { state?: string | null } | null;
}

export interface TimelineModel {
  isPrMerged: boolean;
  isArchived: boolean;
  showFinalArchiveStep: boolean;
  totalWorkflowCost: number;
  worktreeStep: TimelineStepLike | SyntheticWorktreeStep;
  workflowScriptSteps: TimelineStepLike[];
  slackNotifyByParent: Record<string, TimelineStepLike>;
  issueUpdateByParent: Record<string, TimelineStepLike>;
  reviewBranchesByParent: Record<string, ReviewSubWorkflowBranch[]>;
  conflictBranchesByParent: Record<string, ConflictSubWorkflowBranch[]>;
  mergedBranchesByParent: Record<string, MergedSubWorkflowBranch[]>;
  readyForReviewBranchesByParent: Record<
    string,
    ReadyForReviewSubWorkflowBranch[]
  >;
  actionFailureBranchesByParent: Record<
    string,
    ActionFailureSubWorkflowBranch[]
  >;
  failureBranchesByParent: Record<string, FailureSubWorkflowBranch>;
  unifiedWorkflow: TimelineUnifiedWorkflowModel | null;
  hasReviewBranches: boolean;
  legacySetupStep: TimelineStepLike | null;
  timelineSteps: TimelineStepLike[];
  executionSteps: TimelineStepLike[];
  workflowStartedAt: string | null;
  isWorkflowInProgress: boolean;
  hasWorkflowFailed: boolean;
  isWorkflowFinished: boolean;
  workflowCompletedAt: string | null;
  workflowDuration: string;
}

const RESUME_SESSION_SPEC = Object.freeze({
  [CODING_AGENT.CLAUDE]: Object.freeze({
    label: "Claude Session",
    tooltipPrefix: "Resume Claude Code session",
    commandPrefix: "claude --resume",
  }),
  [CODING_AGENT.ANTIGRAVITY]: Object.freeze({
    label: "Antigravity Session",
    tooltipPrefix: "Resume Antigravity session",
    commandPrefix: "agy --conversation",
  }),
  [CODING_AGENT.CODEX]: Object.freeze({
    label: "Codex Session",
    tooltipPrefix: "Resume Codex session",
    commandPrefix: "codex resume",
  }),
});

export type ResumableCodingAgent = keyof typeof RESUME_SESSION_SPEC;

export interface ResumeSessionMeta {
  agent: ResumableCodingAgent;
  label: string;
  tooltip: string;
}

export interface ResumeSessionLaunch {
  title: string;
  initialCommand: string;
}

export interface CanResumeSessionOptions {
  isArchived?: boolean;
  worktreePath?: string | null;
  hasResumeHandler?: boolean;
}

/**
 * Safely parses `PrReviewStepConfig` from a `pr_review` task step's `config_json`.
 */
export function parseReviewStepConfig(
  step: TimelineStepLike | null | undefined,
): PrReviewStepConfig | null {
  const raw = step?.config_json;
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return null;
    return {
      parent_step_key:
        typeof parsed.parent_step_key === "string"
          ? parsed.parent_step_key
          : "",
      github_review_id: Number(parsed.github_review_id) || 0,
      review_type:
        parsed.review_type === REVIEW_TYPE.REQUEST_CHANGES
          ? REVIEW_TYPE.REQUEST_CHANGES
          : REVIEW_TYPE.COMMENTS,
      reviewer_login:
        typeof parsed.reviewer_login === "string" &&
        parsed.reviewer_login.trim()
          ? parsed.reviewer_login.trim()
          : "unknown",
      review_body:
        typeof parsed.review_body === "string" ? parsed.review_body : "",
      comments: Array.isArray(parsed.comments)
        ? (parsed.comments as PrReviewCommentConfig[])
        : [],
      comment_count: Number.isFinite(Number(parsed.comment_count))
        ? Number(parsed.comment_count)
        : 0,
      submitted_at:
        typeof parsed.submitted_at === "string" ? parsed.submitted_at : null,
      html_url: typeof parsed.html_url === "string" ? parsed.html_url : null,
    };
  } catch {
    return null;
  }
}

/**
 * Formats human-readable review type label (`comments` or `request changes`).
 */
export function formatReviewTypeLabel(
  reviewType: string | null | undefined,
): string {
  return reviewType === REVIEW_TYPE.REQUEST_CHANGES
    ? "request changes"
    : "comments";
}

/**
 * Formats review comment count label (`1 comment` or `N comments`).
 */
export function formatReviewCommentCount(
  count: number | null | undefined,
): string {
  const n = Number.isFinite(Number(count)) ? Number(count) : 0;
  return `${n} ${n === 1 ? "comment" : "comments"}`;
}

/**
 * Groups `review_{id}_step_{n}` task steps into horizontal sub-workflow branches keyed by parent PR step key.
 */
export function groupReviewSubWorkflows(
  steps: TimelineStepLike[],
  telemetryByStep: Record<
    string,
    TimelineTelemetryLike | null | undefined
  > | null = {},
): Record<string, ReviewSubWorkflowBranch[]> {
  const byParent: Record<string, ReviewSubWorkflowBranch[]> = {};
  if (!Array.isArray(steps) || steps.length === 0) return byParent;

  const fallbackPrStepKey =
    steps.find(
      (s) =>
        s?.step_type === STEP_TYPE_CREATE_PR &&
        typeof s?.step_key === "string" &&
        s.step_key.startsWith("workflow_step_"),
    )?.step_key ?? null;

  const grouped = new Map<
    number,
    {
      reviewId: number;
      reviewStep: TimelineStepLike | null;
      entries: Array<{ idx: number; step: TimelineStepLike }>;
    }
  >();

  for (const step of steps) {
    if (
      !step ||
      typeof step.step_key !== "string" ||
      step.step_type === "slack_notification" ||
      step.step_type === STEP_TYPE_ISSUE_UPDATE
    ) {
      continue;
    }
    const match = REVIEW_STEP_KEY_RE.exec(step.step_key);
    if (!match) continue;
    const reviewId = Number(match[1]);
    const stepIdx = Number(match[2]);
    let bucket = grouped.get(reviewId);
    if (!bucket) {
      bucket = { reviewId, reviewStep: null, entries: [] };
      grouped.set(reviewId, bucket);
    }
    if (stepIdx === 0 || step.step_type === STEP_TYPE_PR_REVIEW) {
      bucket.reviewStep = step;
    } else {
      bucket.entries.push({ idx: stepIdx, step });
    }
  }

  const branches: ReviewSubWorkflowBranch[] = [];
  for (const bucket of grouped.values()) {
    if (!bucket.reviewStep) continue;
    bucket.entries.sort((a, b) => a.idx - b.idx);
    const subSteps = bucket.entries.map((e) => e.step);
    const reviewConfig = parseReviewStepConfig(bucket.reviewStep);
    const parentStepKey =
      reviewConfig?.parent_step_key || fallbackPrStepKey || "workflow_step_1";

    const startedAt =
      pickBoundaryTimestamp(subSteps, "started_at", "min") ??
      bucket.reviewStep.started_at ??
      null;
    const isInProgress = subSteps.some(
      (s) => s?.status === STEP_STATUS.IN_PROGRESS,
    );
    const hasFailed = subSteps.some((s) => isRetryableFailureStatus(s?.status));
    const isFinished =
      !isInProgress &&
      subSteps.length > 0 &&
      (hasFailed ||
        subSteps.every(
          (s) => s?.status === "completed" || s?.status === "skipped",
        ));
    const completedAt = isFinished
      ? pickBoundaryTimestamp(subSteps, "completed_at", "max")
      : null;
    const duration =
      startedAt && completedAt ? formatDuration(startedAt, completedAt) : "";

    let totalCost = 0;
    if (telemetryByStep && typeof telemetryByStep === "object") {
      for (const s of subSteps) {
        if (!s.step_key) continue;
        const cost = Number(telemetryByStep[s.step_key]?.cost_usd);
        if (Number.isFinite(cost) && cost > 0) {
          totalCost += cost;
        }
      }
    }

    branches.push({
      reviewId: bucket.reviewId,
      parentStepKey,
      reviewStep: bucket.reviewStep,
      reviewConfig,
      steps: subSteps,
      startedAt,
      completedAt,
      duration,
      totalCost,
      isInProgress,
      hasFailed,
      isFinished,
    });
  }

  branches.sort((a, b) => {
    const aTs = a.reviewConfig?.submitted_at ?? a.reviewStep.created_at ?? "";
    const bTs = b.reviewConfig?.submitted_at ?? b.reviewStep.created_at ?? "";
    if (aTs !== bTs) return aTs.localeCompare(bTs);
    return a.reviewId - b.reviewId;
  });

  for (const branch of branches) {
    if (!byParent[branch.parentStepKey]) {
      byParent[branch.parentStepKey] = [];
    }
    byParent[branch.parentStepKey].push(branch);
  }

  return byParent;
}

/**
 * Safely parses `FailureSubWorkflowStepConfig` from a `failure_sub_workflow` task step's `config_json`.
 */
export function parseFailureStepConfig(
  step: TimelineStepLike | null | undefined,
): FailureSubWorkflowStepConfig | null {
  const raw = step?.config_json;
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return null;
    const rawTryCount = Number(parsed.try_count);
    const rawRetryLimit = Number(parsed.retry_limit);
    return {
      parent_step_key:
        typeof parsed.parent_step_key === "string"
          ? parsed.parent_step_key
          : "",
      try_count:
        Number.isFinite(rawTryCount) && rawTryCount >= 0 ? rawTryCount : 1,
      retry_limit:
        Number.isFinite(rawRetryLimit) && rawRetryLimit >= 0
          ? rawRetryLimit
          : 0,
      script_output:
        typeof parsed.script_output === "string" ? parsed.script_output : "",
    };
  } catch {
    return null;
  }
}

/**
 * Safely parses `PrConflictStepConfig` from a `pr_conflict` task step's `config_json`.
 */
export function parseConflictStepConfig(
  step: TimelineStepLike | null | undefined,
): PrConflictStepConfig | null {
  const raw = step?.config_json;
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return null;
    return {
      parent_step_key:
        typeof parsed.parent_step_key === "string"
          ? parsed.parent_step_key
          : "",
      conflict_run_id: Number(parsed.conflict_run_id) || 0,
      head_sha: typeof parsed.head_sha === "string" ? parsed.head_sha : "",
      base_branch:
        typeof parsed.base_branch === "string" ? parsed.base_branch : "",
      head_branch:
        typeof parsed.head_branch === "string" ? parsed.head_branch : "",
      pr_url: typeof parsed.pr_url === "string" ? parsed.pr_url : "",
      pr_number: Number(parsed.pr_number) || 0,
      pr_title: typeof parsed.pr_title === "string" ? parsed.pr_title : "",
      pr_body: typeof parsed.pr_body === "string" ? parsed.pr_body : "",
      detected_at:
        typeof parsed.detected_at === "string" ? parsed.detected_at : null,
    };
  } catch {
    return null;
  }
}

/**
 * Safely parses `PrMergedStepConfig` from a `pr_merged` task step's `config_json`.
 */
export function parseMergedStepConfig(
  step: TimelineStepLike | null | undefined,
): PrMergedStepConfig | null {
  const raw = step?.config_json;
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return null;
    return {
      parent_step_key:
        typeof parsed.parent_step_key === "string"
          ? parsed.parent_step_key
          : "",
      merged_run_id: Number(parsed.merged_run_id) || 0,
      pr_url: typeof parsed.pr_url === "string" ? parsed.pr_url : "",
      pr_number: Number(parsed.pr_number) || 0,
      pr_title: typeof parsed.pr_title === "string" ? parsed.pr_title : "",
      pr_body: typeof parsed.pr_body === "string" ? parsed.pr_body : "",
      base_branch:
        typeof parsed.base_branch === "string" ? parsed.base_branch : "",
      head_branch:
        typeof parsed.head_branch === "string" ? parsed.head_branch : "",
      merged_at: typeof parsed.merged_at === "string" ? parsed.merged_at : null,
    };
  } catch {
    return null;
  }
}

/**
 * Safely parses `PrReadyForReviewStepConfig` from a `pr_ready_for_review` task step's `config_json`.
 */
export function parseReadyForReviewStepConfig(
  step: TimelineStepLike | null | undefined,
): PrReadyForReviewStepConfig | null {
  const raw = step?.config_json;
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return null;
    return {
      parent_step_key:
        typeof parsed.parent_step_key === "string"
          ? parsed.parent_step_key
          : "",
      ready_for_review_run_id: Number(parsed.ready_for_review_run_id) || 0,
      pr_url: typeof parsed.pr_url === "string" ? parsed.pr_url : "",
      pr_number: Number(parsed.pr_number) || 0,
      pr_title: typeof parsed.pr_title === "string" ? parsed.pr_title : "",
      pr_body: typeof parsed.pr_body === "string" ? parsed.pr_body : "",
      base_branch:
        typeof parsed.base_branch === "string" ? parsed.base_branch : "",
      head_branch:
        typeof parsed.head_branch === "string" ? parsed.head_branch : "",
      ready_at: typeof parsed.ready_at === "string" ? parsed.ready_at : null,
    };
  } catch {
    return null;
  }
}

/**
 * Safely parses `PrActionFailureStepConfig` from a `pr_action_failure` task step's `config_json`.
 */
export function parseActionFailureStepConfig(
  step: TimelineStepLike | null | undefined,
): PrActionFailureStepConfig | null {
  const raw = step?.config_json;
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return null;
    return {
      parent_step_key:
        typeof parsed.parent_step_key === "string"
          ? parsed.parent_step_key
          : "",
      action_failure_run_id: Number(parsed.action_failure_run_id) || 0,
      github_run_id: Number(parsed.github_run_id) || 0,
      run_attempt: Number(parsed.run_attempt) || 1,
      workflow: typeof parsed.workflow === "string" ? parsed.workflow : "",
      workflow_path:
        typeof parsed.workflow_path === "string" ? parsed.workflow_path : "",
      status:
        typeof parsed.status === "string"
          ? parsed.status
          : ACTION_FAILURE_STATUS.FAILED,
      step: typeof parsed.step === "string" ? parsed.step : "",
      logs: typeof parsed.logs === "string" ? parsed.logs : "",
      html_url: typeof parsed.html_url === "string" ? parsed.html_url : null,
      completed_at:
        typeof parsed.completed_at === "string" ? parsed.completed_at : null,
    };
  } catch {
    return null;
  }
}

/**
 * Groups `failure_{parent_step_key}_step_{n}` task steps keyed by parent script step key.
 */
export function groupFailureSubWorkflows(
  steps: TimelineStepLike[],
  telemetryByStep: Record<
    string,
    TimelineTelemetryLike | null | undefined
  > | null = {},
): Record<string, FailureSubWorkflowBranch> {
  const byParent: Record<string, FailureSubWorkflowBranch> = {};
  if (!Array.isArray(steps) || steps.length === 0) return byParent;

  const grouped = new Map<
    string,
    {
      parentStepKey: string;
      entryStep: TimelineStepLike | null;
      entries: Array<{ idx: number; step: TimelineStepLike }>;
    }
  >();

  for (const step of steps) {
    if (
      !step ||
      typeof step.step_key !== "string" ||
      step.step_type === "slack_notification" ||
      step.step_type === "issue_update"
    ) {
      continue;
    }
    const match = FAILURE_STEP_KEY_RE.exec(step.step_key);
    if (!match) continue;
    const parentStepKey = match[1];
    const stepIdx = Number(match[2]);
    let bucket = grouped.get(parentStepKey);
    if (!bucket) {
      bucket = { parentStepKey, entryStep: null, entries: [] };
      grouped.set(parentStepKey, bucket);
    }
    if (stepIdx === 0 || step.step_type === STEP_TYPE_FAILURE_SUB_WORKFLOW) {
      bucket.entryStep = step;
    } else {
      bucket.entries.push({ idx: stepIdx, step });
    }
  }

  for (const bucket of grouped.values()) {
    if (!bucket.entryStep) continue;
    bucket.entries.sort((a, b) => a.idx - b.idx);
    const subSteps = bucket.entries.map((e) => e.step);
    const failureConfig = parseFailureStepConfig(bucket.entryStep);
    const parentStepKey =
      failureConfig?.parent_step_key || bucket.parentStepKey;
    const tryCount = Math.max(failureConfig?.try_count ?? 1, 1);
    const retryLimit = failureConfig?.retry_limit ?? 0;

    const startedAt =
      pickBoundaryTimestamp(subSteps, "started_at", "min") ??
      bucket.entryStep.started_at ??
      null;
    const isInProgress =
      bucket.entryStep.status === STEP_STATUS.IN_PROGRESS ||
      subSteps.some((s) => s?.status === STEP_STATUS.IN_PROGRESS);
    const hasFailed =
      isRetryableFailureStatus(bucket.entryStep.status) ||
      subSteps.some((s) => isRetryableFailureStatus(s?.status));
    const isFinished =
      !isInProgress &&
      (hasFailed ||
        (subSteps.length > 0
          ? subSteps.every(
              (s) =>
                s?.status === STEP_STATUS.COMPLETED ||
                s?.status === STEP_STATUS.SKIPPED,
            )
          : bucket.entryStep.status === STEP_STATUS.COMPLETED ||
            bucket.entryStep.status === STEP_STATUS.SKIPPED));
    const completedAt = isFinished
      ? (pickBoundaryTimestamp(subSteps, "completed_at", "max") ??
        bucket.entryStep.completed_at ??
        null)
      : null;
    const duration =
      startedAt && completedAt ? formatDuration(startedAt, completedAt) : "";

    let totalCost = 0;
    if (telemetryByStep && typeof telemetryByStep === "object") {
      for (const s of subSteps) {
        if (!s.step_key) continue;
        const cost = Number(telemetryByStep[s.step_key]?.cost_usd);
        if (Number.isFinite(cost) && cost > 0) {
          totalCost += cost;
        }
      }
    }

    byParent[parentStepKey] = {
      parentStepKey,
      entryStep: bucket.entryStep,
      failureConfig,
      tryCount,
      retryLimit,
      steps: subSteps,
      startedAt,
      completedAt,
      duration,
      totalCost,
      isInProgress,
      hasFailed,
      isFinished,
    };
  }

  return byParent;
}

/**
 * Summarizes execution timing, status flags, and cost across a branch's sub-steps.
 */
function summarizeSubWorkflowBranch(
  subSteps: TimelineStepLike[],
  entryStep: TimelineStepLike,
  telemetryByStep: Record<
    string,
    TimelineTelemetryLike | null | undefined
  > | null,
): SubWorkflowSummary {
  const startedAt =
    pickBoundaryTimestamp(subSteps, "started_at", "min") ??
    entryStep?.started_at ??
    null;
  const isInProgress = subSteps.some(
    (s) => s?.status === STEP_STATUS.IN_PROGRESS,
  );
  const hasFailed = subSteps.some((s) => isRetryableFailureStatus(s?.status));
  const isFinished =
    !isInProgress &&
    subSteps.length > 0 &&
    (hasFailed ||
      subSteps.every(
        (s) =>
          s?.status === STEP_STATUS.COMPLETED ||
          s?.status === STEP_STATUS.SKIPPED,
      ));
  const completedAt = isFinished
    ? pickBoundaryTimestamp(subSteps, "completed_at", "max")
    : null;
  const duration =
    startedAt && completedAt ? formatDuration(startedAt, completedAt) : "";

  let totalCost = 0;
  if (telemetryByStep && typeof telemetryByStep === "object") {
    for (const s of subSteps) {
      if (!s.step_key) continue;
      const cost = Number(telemetryByStep[s.step_key]?.cost_usd);
      if (Number.isFinite(cost) && cost > 0) {
        totalCost += cost;
      }
    }
  }

  return {
    startedAt,
    completedAt,
    duration,
    totalCost,
    isInProgress,
    hasFailed,
    isFinished,
  };
}

/**
 * Groups `conflict_{id}_step_{n}` task steps into horizontal sub-workflow branches keyed by parent PR step key.
 */
export function groupConflictSubWorkflows(
  steps: TimelineStepLike[],
  telemetryByStep: Record<
    string,
    TimelineTelemetryLike | null | undefined
  > | null = {},
): Record<string, ConflictSubWorkflowBranch[]> {
  const byParent: Record<string, ConflictSubWorkflowBranch[]> = {};
  if (!Array.isArray(steps) || steps.length === 0) return byParent;

  const fallbackPrStepKey =
    steps.find(
      (s) =>
        s?.step_type === STEP_TYPE_CREATE_PR &&
        typeof s?.step_key === "string" &&
        s.step_key.startsWith("workflow_step_"),
    )?.step_key ?? null;

  const grouped = new Map<
    number,
    {
      conflictRunId: number;
      entryStep: TimelineStepLike | null;
      entries: Array<{ idx: number; step: TimelineStepLike }>;
    }
  >();

  for (const step of steps) {
    if (
      !step ||
      typeof step.step_key !== "string" ||
      step.step_type === "slack_notification" ||
      step.step_type === "issue_update"
    ) {
      continue;
    }
    const match = CONFLICT_STEP_KEY_RE.exec(step.step_key);
    if (!match) continue;
    const conflictRunId = Number(match[1]);
    const stepIdx = Number(match[2]);
    let bucket = grouped.get(conflictRunId);
    if (!bucket) {
      bucket = { conflictRunId, entryStep: null, entries: [] };
      grouped.set(conflictRunId, bucket);
    }
    if (stepIdx === 0 || step.step_type === STEP_TYPE_PR_CONFLICT) {
      bucket.entryStep = step;
    } else {
      bucket.entries.push({ idx: stepIdx, step });
    }
  }

  const branches: ConflictSubWorkflowBranch[] = [];
  for (const bucket of grouped.values()) {
    if (!bucket.entryStep) continue;
    bucket.entries.sort((a, b) => a.idx - b.idx);
    const subSteps = bucket.entries.map((e) => e.step);
    const conflictConfig = parseConflictStepConfig(bucket.entryStep);
    const parentStepKey =
      conflictConfig?.parent_step_key || fallbackPrStepKey || "workflow_step_1";
    const summary = summarizeSubWorkflowBranch(
      subSteps,
      bucket.entryStep,
      telemetryByStep,
    );

    branches.push({
      conflictRunId: bucket.conflictRunId,
      parentStepKey,
      entryStep: bucket.entryStep,
      conflictConfig,
      steps: subSteps,
      ...summary,
    });
  }

  branches.sort((a, b) => a.conflictRunId - b.conflictRunId);

  for (const branch of branches) {
    if (!byParent[branch.parentStepKey]) {
      byParent[branch.parentStepKey] = [];
    }
    byParent[branch.parentStepKey].push(branch);
  }

  return byParent;
}

/**
 * Groups numbered PR sub-workflow `<prefix>_<run_id>_step_<n>` task steps into horizontal
 * branches keyed by parent PR step key.
 */
function groupPrSubWorkflowRunBranches<
  TBranch extends SubWorkflowSummary & { parentStepKey: string },
>(
  steps: TimelineStepLike[],
  telemetryByStep: Record<
    string,
    TimelineTelemetryLike | null | undefined
  > | null,
  {
    keyRe,
    entryStepType,
    buildBranch,
  }: {
    keyRe: RegExp;
    entryStepType: string;
    buildBranch: (params: {
      runId: number;
      entryStep: TimelineStepLike;
      subSteps: TimelineStepLike[];
      fallbackPrStepKey: string | null;
      summary: SubWorkflowSummary;
    }) => TBranch;
  },
): Record<string, TBranch[]> {
  const byParent: Record<string, TBranch[]> = {};
  if (!Array.isArray(steps) || steps.length === 0) return byParent;

  const fallbackPrStepKey =
    steps.find(
      (s) =>
        s?.step_type === STEP_TYPE_CREATE_PR &&
        typeof s?.step_key === "string" &&
        s.step_key.startsWith("workflow_step_"),
    )?.step_key ?? null;

  const grouped = new Map<
    number,
    {
      runId: number;
      entryStep: TimelineStepLike | null;
      entries: Array<{ idx: number; step: TimelineStepLike }>;
    }
  >();

  for (const step of steps) {
    if (!step || typeof step.step_key !== "string") {
      continue;
    }
    const match = keyRe.exec(step.step_key);
    if (!match) continue;
    const runId = Number(match[1]);
    const stepIdx = Number(match[2]);
    let bucket = grouped.get(runId);
    if (!bucket) {
      bucket = { runId, entryStep: null, entries: [] };
      grouped.set(runId, bucket);
    }
    if (stepIdx === 0 || step.step_type === entryStepType) {
      bucket.entryStep = step;
    } else {
      bucket.entries.push({ idx: stepIdx, step });
    }
  }

  const branches: Array<{ runId: number; branch: TBranch }> = [];
  for (const bucket of grouped.values()) {
    if (!bucket.entryStep) continue;
    bucket.entries.sort((a, b) => a.idx - b.idx);
    const subSteps = bucket.entries.map((e) => e.step);
    const summary = summarizeSubWorkflowBranch(
      subSteps,
      bucket.entryStep,
      telemetryByStep,
    );
    branches.push({
      runId: bucket.runId,
      branch: buildBranch({
        runId: bucket.runId,
        entryStep: bucket.entryStep,
        subSteps,
        fallbackPrStepKey,
        summary,
      }),
    });
  }

  branches.sort((a, b) => a.runId - b.runId);

  for (const { branch } of branches) {
    if (!byParent[branch.parentStepKey]) {
      byParent[branch.parentStepKey] = [];
    }
    byParent[branch.parentStepKey].push(branch);
  }

  return byParent;
}

/**
 * Groups `merged_{id}_step_{n}` task steps into horizontal sub-workflow branches keyed by parent PR step key.
 */
export function groupMergedSubWorkflows(
  steps: TimelineStepLike[],
  telemetryByStep: Record<
    string,
    TimelineTelemetryLike | null | undefined
  > | null = {},
): Record<string, MergedSubWorkflowBranch[]> {
  return groupPrSubWorkflowRunBranches(steps, telemetryByStep, {
    keyRe: MERGED_STEP_KEY_RE,
    entryStepType: STEP_TYPE_PR_MERGED,
    buildBranch: ({
      runId,
      entryStep,
      subSteps,
      fallbackPrStepKey,
      summary,
    }) => {
      const mergedConfig = parseMergedStepConfig(entryStep);
      const parentStepKey =
        mergedConfig?.parent_step_key || fallbackPrStepKey || "workflow_step_1";
      return {
        mergedRunId: runId,
        parentStepKey,
        entryStep,
        mergedConfig,
        steps: subSteps,
        ...summary,
      };
    },
  });
}

/**
 * Groups `ready_for_review_{id}_step_{n}` task steps into horizontal sub-workflow branches keyed by parent PR step key.
 */
export function groupReadyForReviewSubWorkflows(
  steps: TimelineStepLike[],
  telemetryByStep: Record<
    string,
    TimelineTelemetryLike | null | undefined
  > | null = {},
): Record<string, ReadyForReviewSubWorkflowBranch[]> {
  return groupPrSubWorkflowRunBranches(steps, telemetryByStep, {
    keyRe: READY_FOR_REVIEW_STEP_KEY_RE,
    entryStepType: STEP_TYPE_PR_READY_FOR_REVIEW,
    buildBranch: ({
      runId,
      entryStep,
      subSteps,
      fallbackPrStepKey,
      summary,
    }) => {
      const readyForReviewConfig = parseReadyForReviewStepConfig(entryStep);
      const parentStepKey =
        readyForReviewConfig?.parent_step_key ||
        fallbackPrStepKey ||
        "workflow_step_1";
      return {
        readyForReviewRunId: runId,
        parentStepKey,
        entryStep,
        readyForReviewConfig,
        steps: subSteps,
        ...summary,
      };
    },
  });
}

/**
 * Groups `action_failure_{id}_step_{n}` task steps into horizontal sub-workflow branches keyed by parent PR step key.
 */
export function groupActionFailureSubWorkflows(
  steps: TimelineStepLike[],
  telemetryByStep: Record<
    string,
    TimelineTelemetryLike | null | undefined
  > | null = {},
): Record<string, ActionFailureSubWorkflowBranch[]> {
  const byParent: Record<string, ActionFailureSubWorkflowBranch[]> = {};
  if (!Array.isArray(steps) || steps.length === 0) return byParent;

  const fallbackPrStepKey =
    steps.find(
      (s) =>
        s?.step_type === STEP_TYPE_CREATE_PR &&
        typeof s?.step_key === "string" &&
        s.step_key.startsWith("workflow_step_"),
    )?.step_key ?? null;

  const grouped = new Map<
    number,
    {
      actionFailureRunId: number;
      entryStep: TimelineStepLike | null;
      entries: Array<{ idx: number; step: TimelineStepLike }>;
    }
  >();

  for (const step of steps) {
    if (!step || typeof step.step_key !== "string") {
      continue;
    }
    const match = ACTION_FAILURE_STEP_KEY_RE.exec(step.step_key);
    if (!match) continue;
    const actionFailureRunId = Number(match[1]);
    const stepIdx = Number(match[2]);
    let bucket = grouped.get(actionFailureRunId);
    if (!bucket) {
      bucket = { actionFailureRunId, entryStep: null, entries: [] };
      grouped.set(actionFailureRunId, bucket);
    }
    if (stepIdx === 0 || step.step_type === STEP_TYPE_PR_ACTION_FAILURE) {
      bucket.entryStep = step;
    } else {
      bucket.entries.push({ idx: stepIdx, step });
    }
  }

  const branches: ActionFailureSubWorkflowBranch[] = [];
  for (const bucket of grouped.values()) {
    if (!bucket.entryStep) continue;
    bucket.entries.sort((a, b) => a.idx - b.idx);
    const subSteps = bucket.entries.map((e) => e.step);
    const actionFailureConfig = parseActionFailureStepConfig(bucket.entryStep);
    const parentStepKey =
      actionFailureConfig?.parent_step_key ||
      fallbackPrStepKey ||
      "workflow_step_1";
    const summary = summarizeSubWorkflowBranch(
      subSteps,
      bucket.entryStep,
      telemetryByStep,
    );

    branches.push({
      actionFailureRunId: bucket.actionFailureRunId,
      parentStepKey,
      entryStep: bucket.entryStep,
      actionFailureConfig,
      steps: subSteps,
      ...summary,
    });
  }

  branches.sort((a, b) => a.actionFailureRunId - b.actionFailureRunId);

  for (const branch of branches) {
    if (!byParent[branch.parentStepKey]) {
      byParent[branch.parentStepKey] = [];
    }
    byParent[branch.parentStepKey].push(branch);
  }

  return byParent;
}

/**
 * Picks the earliest ("min") or latest ("max") valid ISO timestamp across steps.
 */
export function pickBoundaryTimestamp(
  stepsList: TimelineStepLike[] | null | undefined,
  field: "started_at" | "completed_at" | "created_at",
  mode: "min" | "max",
): string | null {
  if (!Array.isArray(stepsList)) return null;
  let bestIso: string | null = null;
  let bestMs: number | null = null;
  for (const s of stepsList) {
    const value = s?.[field];
    if (typeof value !== "string") continue;
    const ms = parseTimestampMs(value);
    if (ms === null) continue;
    if (bestMs === null || (mode === "min" ? ms < bestMs : ms > bestMs)) {
      bestMs = ms;
      bestIso = value;
    }
  }
  return bestIso;
}

/**
 * Computes total API cost across step telemetry entries, ignoring non-finite values.
 */
export function computeTotalWorkflowCost(
  telemetryByStep:
    | Record<string, { cost_usd?: number | null } | null | undefined>
    | null
    | undefined,
): number {
  if (!telemetryByStep || typeof telemetryByStep !== "object") return 0;
  let total = 0;
  for (const entry of Object.values(telemetryByStep)) {
    const cost = Number(entry?.cost_usd);
    if (Number.isFinite(cost) && cost > 0) {
      total += cost;
    }
  }
  return total;
}

/**
 * Returns the persisted `worktree_created` step or a synthetic fallback from task metadata.
 */
export function buildWorktreeStep(
  task:
    | {
        worktree_name?: string | null;
        worktree_path?: string | null;
        created_at?: string | null;
      }
    | null
    | undefined,
  steps: TimelineStepLike[],
): TimelineStepLike | SyntheticWorktreeStep {
  const existing = Array.isArray(steps)
    ? steps.find((s) => s?.step_key === "worktree_created")
    : null;
  if (existing) return existing;

  return {
    step_key: "worktree_created",
    title: "Worktree created",
    status: "completed",
    subtitle: task?.worktree_name ?? null,
    logs: task
      ? `Created git worktree '${task.worktree_name ?? ""}' at ${task.worktree_path ?? ""}\n`
      : "",
    started_at: task?.created_at ?? null,
    completed_at: task?.created_at ?? null,
    created_at: task?.created_at ?? null,
  };
}

function groupSidekicksByParent(
  steps: TimelineStepLike[],
  stepType: string,
  suffixRe: RegExp,
): Record<string, TimelineStepLike> {
  const map: Record<string, TimelineStepLike> = {};
  if (!Array.isArray(steps)) return map;
  for (const s of steps) {
    if (
      s?.step_type === stepType &&
      typeof s.step_key === "string" &&
      suffixRe.test(s.step_key)
    ) {
      const parentKey = s.step_key.replace(suffixRe, "");
      map[parentKey] = s;
    }
  }
  return map;
}

/**
 * Checks whether a task step is an attached `slack_notification` sidekick rather than a standalone step.
 */
export function isSidekickSlackNotificationStep(
  step: TimelineStepLike | null | undefined,
): boolean {
  return Boolean(
    step?.step_type === "slack_notification" &&
    typeof step.step_key === "string" &&
    step.step_key.endsWith("_notify"),
  );
}

/**
 * Checks whether a task step is an attached `issue_update` sidekick rather than a standalone step.
 */
export function isSidekickIssueUpdateStep(
  step: TimelineStepLike | null | undefined,
): boolean {
  if (step?.step_type !== STEP_TYPE_ISSUE_UPDATE) return false;
  if (
    typeof step.step_key === "string" &&
    step.step_key.endsWith("_issue_update")
  ) {
    return true;
  }
  if (typeof step.config_json === "string" && step.config_json.trim()) {
    try {
      const parsed = JSON.parse(step.config_json) as Record<string, unknown>;
      if (
        typeof parsed?.parent_step_key === "string" &&
        parsed.parent_step_key.trim().length > 0
      ) {
        return true;
      }
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Groups Slack notification steps keyed by their parent workflow step key.
 */
export function groupSlackNotificationsByParent(
  steps: TimelineStepLike[],
): Record<string, TimelineStepLike> {
  return groupSidekicksByParent(steps, "slack_notification", /_notify$/);
}

/**
 * Groups issue update sub-steps keyed by their parent workflow step key.
 */
export function groupIssueUpdatesByParent(
  steps: TimelineStepLike[],
): Record<string, TimelineStepLike> {
  return groupSidekicksByParent(
    steps,
    STEP_TYPE_ISSUE_UPDATE,
    /_issue_update$/,
  );
}

const WORKFLOW_EVENT_LABELS: Readonly<Record<string, string>> = Object.freeze({
  [GRAPH_EVENT.COMPLETED]: "Completed",
  [GRAPH_EVENT.FAILED]: "Failed",
  [GRAPH_EVENT.CODE_MODIFIED]: "Code modified",
  [GRAPH_EVENT.NOT_MODIFIED]: "Not modified",
  [GRAPH_EVENT.CODE_REVIEW_ASSIGNED]: "Code review",
  [GRAPH_EVENT.MERGED]: "Merged",
  [GRAPH_EVENT.PR_READY_FOR_REVIEW]: "Ready for review",
  [GRAPH_EVENT.PR_CONFLICT]: "PR conflict",
  [GRAPH_EVENT.PR_ACTION_FAILED]: "Action failed",
});

/**
 * Formats a workflow graph node transition event into a concise human-readable edge label.
 */
export function formatWorkflowNodeEventLabel(
  event: string | null | undefined,
): string {
  const normalized = typeof event === "string" ? event.trim() : "";
  if (!normalized) return "";
  if (WORKFLOW_EVENT_LABELS[normalized]) {
    return WORKFLOW_EVENT_LABELS[normalized];
  }
  return normalized
    .split("_")
    .filter(Boolean)
    .map((part, idx) =>
      idx === 0 ? part.charAt(0).toUpperCase() + part.slice(1) : part,
    )
    .join(" ");
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * Safely parses `PersistedWorkflowGraph` from the `workflow_graph` task step in `steps`.
 */
export function parsePersistedWorkflowGraph(
  steps: TimelineStepLike[] | null | undefined,
): PersistedWorkflowGraph | null {
  if (!Array.isArray(steps)) return null;
  const graphStep = steps.find(
    (s) =>
      s?.step_key === STEP_KEY_WORKFLOW_GRAPH ||
      s?.step_type === STEP_TYPE_WORKFLOW_GRAPH,
  );
  const raw = graphStep?.config_json;
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isPlainRecord(parsed) || !isPlainRecord(parsed.graph)) return null;
    const rawGraph = parsed.graph;
    const nodes = Array.isArray(rawGraph.nodes)
      ? (rawGraph.nodes.filter(isPlainRecord) as unknown as WorkflowNodeInput[])
      : [];
    if (nodes.length === 0) return null;
    const edges = Array.isArray(rawGraph.edges)
      ? (rawGraph.edges.filter(isPlainRecord) as unknown as WorkflowEdgeInput[])
      : [];
    const loop_groups = Array.isArray(rawGraph.loop_groups)
      ? (rawGraph.loop_groups.filter(
          isPlainRecord,
        ) as unknown as WorkflowLoopGroupInput[])
      : [];

    const toStringMap = (val: unknown): Record<string, string> => {
      const out: Record<string, string> = {};
      if (!isPlainRecord(val)) return out;
      for (const [k, v] of Object.entries(val)) {
        if (typeof v === "string" && v.trim()) {
          out[k] = v.trim();
        }
      }
      return out;
    };

    return {
      graph: { nodes, edges, loop_groups },
      node_step_keys: toStringMap(parsed.node_step_keys),
      step_node_keys: toStringMap(parsed.step_node_keys),
    };
  } catch {
    return null;
  }
}

const PR_EVENT_PREFIX_SPECS: ReadonlyArray<{
  re: RegExp;
  event: WorkflowNodeEvent;
  entryType: string;
}> = [
  {
    re: REVIEW_STEP_KEY_RE,
    event: GRAPH_EVENT.CODE_REVIEW_ASSIGNED,
    entryType: STEP_TYPE_PR_REVIEW,
  },
  {
    re: CONFLICT_STEP_KEY_RE,
    event: GRAPH_EVENT.PR_CONFLICT,
    entryType: STEP_TYPE_PR_CONFLICT,
  },
  {
    re: MERGED_STEP_KEY_RE,
    event: GRAPH_EVENT.MERGED,
    entryType: STEP_TYPE_PR_MERGED,
  },
  {
    re: READY_FOR_REVIEW_STEP_KEY_RE,
    event: GRAPH_EVENT.PR_READY_FOR_REVIEW,
    entryType: STEP_TYPE_PR_READY_FOR_REVIEW,
  },
  {
    re: ACTION_FAILURE_STEP_KEY_RE,
    event: GRAPH_EVENT.PR_ACTION_FAILED,
    entryType: STEP_TYPE_PR_ACTION_FAILURE,
  },
];

function parseParentStepKeyFromConfig(
  step: TimelineStepLike | null | undefined,
): string {
  const raw = step?.config_json;
  if (typeof raw !== "string" || !raw.trim()) return "";
  try {
    const parsed = JSON.parse(raw) as unknown;
    return isPlainRecord(parsed) && typeof parsed.parent_step_key === "string"
      ? parsed.parent_step_key.trim()
      : "";
  } catch {
    return "";
  }
}

function resolveMainNodeKeyForStep(
  step: TimelineStepLike,
  persisted: PersistedWorkflowGraph,
  reverseNodeStepKeys: Map<string, string>,
  usedFallbackKeys: Set<string>,
): string | null {
  const stepKey = typeof step.step_key === "string" ? step.step_key : "";
  if (stepKey && persisted.step_node_keys[stepKey]) {
    return persisted.step_node_keys[stepKey];
  }
  if (stepKey && reverseNodeStepKeys.has(stepKey)) {
    return reverseNodeStepKeys.get(stepKey) ?? null;
  }
  const executableNodes = persisted.graph.nodes.filter(
    (n) =>
      n.node_type !== GRAPH_NODE_TYPE.START &&
      n.node_type !== GRAPH_NODE_TYPE.END,
  );
  const title = typeof step.title === "string" ? step.title.trim() : "";
  const exactUnused = executableNodes.find(
    (n) =>
      !usedFallbackKeys.has(n.node_key) &&
      n.node_type === step.step_type &&
      (n.label?.trim() ?? "") === title,
  );
  if (exactUnused) {
    usedFallbackKeys.add(exactUnused.node_key);
    return exactUnused.node_key;
  }
  const typeUnused = executableNodes.find(
    (n) => !usedFallbackKeys.has(n.node_key) && n.node_type === step.step_type,
  );
  if (typeUnused) {
    usedFallbackKeys.add(typeUnused.node_key);
    return typeUnused.node_key;
  }
  const typeAny = executableNodes.find((n) => n.node_type === step.step_type);
  return typeAny?.node_key ?? null;
}

interface PrEventRunGroup {
  prefix: string;
  event: WorkflowNodeEvent;
  prNodeKey: string;
  entryStep: TimelineStepLike;
  runs: TimelineGraphNodeRun[];
}

function collectPrEventRunGroups({
  stepsList,
  persisted,
  nodesByKey,
  edgesBySource,
  telemetryByStep,
  slackNotifyByParent,
  issueUpdateByParent,
}: {
  stepsList: TimelineStepLike[];
  persisted: PersistedWorkflowGraph;
  nodesByKey: Map<string, WorkflowNodeInput>;
  edgesBySource: Map<string, WorkflowEdgeInput[]>;
  telemetryByStep: Record<string, TimelineTelemetryLike | null | undefined>;
  slackNotifyByParent: Record<string, TimelineStepLike>;
  issueUpdateByParent: Record<string, TimelineStepLike>;
}): PrEventRunGroup[] {
  const buckets = new Map<
    string,
    {
      prefix: string;
      event: WorkflowNodeEvent;
      entryStep: TimelineStepLike | null;
      subSteps: Array<{ idx: number; step: TimelineStepLike }>;
    }
  >();

  for (const step of stepsList) {
    if (
      !step ||
      typeof step.step_key !== "string" ||
      isSidekickSlackNotificationStep(step) ||
      isSidekickIssueUpdateStep(step)
    ) {
      continue;
    }
    for (const spec of PR_EVENT_PREFIX_SPECS) {
      const m = spec.re.exec(step.step_key);
      if (!m) continue;
      const stepIdx = Number(m[2]);
      const prefix = step.step_key.slice(0, step.step_key.length - m[2].length);
      let bucket = buckets.get(prefix);
      if (!bucket) {
        bucket = {
          prefix,
          event: spec.event,
          entryStep: null,
          subSteps: [],
        };
        buckets.set(prefix, bucket);
      }
      if (stepIdx === 0 || step.step_type === spec.entryType) {
        bucket.entryStep = step;
      } else {
        bucket.subSteps.push({ idx: stepIdx, step });
      }
      break;
    }
  }

  const groups: PrEventRunGroup[] = [];
  for (const bucket of buckets.values()) {
    if (!bucket.entryStep) continue;
    bucket.subSteps.sort((a, b) => a.idx - b.idx);

    const parentStepKey = parseParentStepKeyFromConfig(bucket.entryStep);
    const prNodeKey =
      (parentStepKey ? persisted.step_node_keys[parentStepKey] : null) ??
      persisted.graph.nodes.find(
        (n) =>
          n.node_type === GRAPH_NODE_TYPE.CREATE_PULL_REQUEST &&
          (edgesBySource.get(n.node_key) ?? []).some(
            (e) => e.event === bucket.event,
          ),
      )?.node_key ??
      "";

    if (!prNodeKey) continue;

    // Collect reachable candidate node keys in DFS edge order from (prNodeKey, bucket.event)
    const entryEdges = (edgesBySource.get(prNodeKey) ?? []).filter(
      (e) => e.event === bucket.event,
    );
    const candidateNodes: WorkflowNodeInput[] = [];
    const visited = new Set<string>();
    const visitDfs = (nodeKey: string) => {
      if (visited.has(nodeKey)) return;
      const node = nodesByKey.get(nodeKey);
      if (!node || node.node_type === GRAPH_NODE_TYPE.END) return;
      visited.add(nodeKey);
      candidateNodes.push(node);
      for (const edge of edgesBySource.get(nodeKey) ?? []) {
        visitDfs(edge.target_node_key);
      }
    };
    for (const edge of entryEdges) {
      visitDfs(edge.target_node_key);
    }

    const entryTargetSet = new Set(entryEdges.map((e) => e.target_node_key));
    const runs: TimelineGraphNodeRun[] = [];
    const usedCandidateIndices = new Set<number>();

    for (const { step } of bucket.subSteps) {
      const stepKey = String(step.step_key ?? "");
      const title = typeof step.title === "string" ? step.title.trim() : "";
      let matchedNode: WorkflowNodeInput | undefined;
      if (persisted.step_node_keys[stepKey]) {
        matchedNode = nodesByKey.get(persisted.step_node_keys[stepKey]);
      }
      if (!matchedNode) {
        const idx = candidateNodes.findIndex(
          (n, i) =>
            !usedCandidateIndices.has(i) && n.node_type === step.step_type,
        );
        const exactIdx = candidateNodes.findIndex(
          (n, i) =>
            !usedCandidateIndices.has(i) &&
            n.node_type === step.step_type &&
            (n.label?.trim() ?? "") === title,
        );
        const chosenIdx = exactIdx >= 0 ? exactIdx : idx;
        if (chosenIdx >= 0) {
          usedCandidateIndices.add(chosenIdx);
          matchedNode = candidateNodes[chosenIdx];
        } else {
          matchedNode = candidateNodes.find(
            (n) => n.node_type === step.step_type,
          );
        }
      }
      if (!matchedNode) continue;
      runs.push({
        id: stepKey,
        nodeKey: matchedNode.node_key,
        node: matchedNode,
        step,
        stepKey,
        telemetry: telemetryByStep[stepKey] ?? null,
        loopGroupKey: matchedNode.loop_group_key ?? null,
        loopContainerId: null,
        iterationNumber: null,
        prEventPrefix: bucket.prefix,
        prEventStep: entryTargetSet.has(matchedNode.node_key)
          ? bucket.entryStep
          : null,
        slackNotifyStep: slackNotifyByParent[stepKey] ?? null,
        issueUpdateStep: issueUpdateByParent[stepKey] ?? null,
      });
    }

    groups.push({
      prefix: bucket.prefix,
      event: bucket.event,
      prNodeKey,
      entryStep: bucket.entryStep,
      runs,
    });
  }

  return groups;
}

function parseLoopProgressFromStep(
  loopStep: TimelineStepLike | null,
  fallbackLimit: number,
): { parsedIteration: number; parsedLimit: number } {
  let parsedIteration = 0;
  let parsedLimit = fallbackLimit;
  const subtitle =
    typeof loopStep?.subtitle === "string" ? loopStep.subtitle : "";
  const logs = typeof loopStep?.logs === "string" ? loopStep.logs : "";

  const iterMatch =
    /(?:Exited at iteration|Iteration)\s+(\d+)\s+of\s+(\d+)/i.exec(subtitle);
  if (iterMatch) {
    parsedIteration = Number(iterMatch[1]) || 0;
    parsedLimit = Number(iterMatch[2]) || fallbackLimit;
  } else {
    const expMatch = /Iteration limit \((\d+)\) expired/i.exec(subtitle);
    if (expMatch) {
      parsedLimit = Number(expMatch[1]) || 0;
      parsedIteration = parsedLimit;
    }
  }

  if (parsedIteration === 0 && logs) {
    const matches = [...logs.matchAll(/\[Iteration\s+(\d+)\/(\d+)\]/gi)];
    if (matches.length > 0) {
      const last = matches[matches.length - 1];
      parsedIteration = Number(last[1]) || 0;
      parsedLimit = Number(last[2]) || parsedLimit;
    }
  }

  return { parsedIteration, parsedLimit };
}

function resolveLoopExitStatus(
  loopStep: TimelineStepLike | null,
  innerRuns: TimelineGraphNodeRun[],
  hasExitedToNext: boolean,
): { exitStatus: LoopExitStatus; exitLabel: string } {
  const status = loopStep?.status;
  const subtitle =
    typeof loopStep?.subtitle === "string" ? loopStep.subtitle.trim() : "";

  if (status === STEP_STATUS.IN_PROGRESS || status === STEP_STATUS.PENDING) {
    return {
      exitStatus: LOOP_EXIT_STATUS.RUNNING,
      exitLabel:
        subtitle || (status === STEP_STATUS.PENDING ? "Pending" : "Running"),
    };
  }
  if (status === STEP_STATUS.COMPLETED) {
    return {
      exitStatus: LOOP_EXIT_STATUS.EXITED,
      exitLabel: subtitle || "Exited",
    };
  }
  if (status === STEP_STATUS.INTERRUPTED) {
    return {
      exitStatus: LOOP_EXIT_STATUS.INTERRUPTED,
      exitLabel: subtitle || "Interrupted",
    };
  }
  if (status === STEP_STATUS.FAILED) {
    const isExpired = /expired/i.test(subtitle);
    return {
      exitStatus: isExpired
        ? LOOP_EXIT_STATUS.LIMIT_EXPIRED
        : LOOP_EXIT_STATUS.FAILED,
      exitLabel: subtitle || (isExpired ? "Limit expired" : "Failed"),
    };
  }

  // Fallback when loop_group step row isn't present
  if (innerRuns.some((r) => r.step.status === STEP_STATUS.IN_PROGRESS)) {
    return { exitStatus: LOOP_EXIT_STATUS.RUNNING, exitLabel: "Running" };
  }
  if (hasExitedToNext) {
    return { exitStatus: LOOP_EXIT_STATUS.EXITED, exitLabel: "Exited" };
  }
  if (innerRuns.some((r) => r.step.status === STEP_STATUS.INTERRUPTED)) {
    return {
      exitStatus: LOOP_EXIT_STATUS.INTERRUPTED,
      exitLabel: "Interrupted",
    };
  }
  if (innerRuns.some((r) => isRetryableFailureStatus(r.step.status))) {
    return { exitStatus: LOOP_EXIT_STATUS.FAILED, exitLabel: "Failed" };
  }
  return { exitStatus: LOOP_EXIT_STATUS.RUNNING, exitLabel: "Running" };
}

function parseLoopStepAttemptOrder(
  stepKey: string | null | undefined,
  groupKey: string,
): number {
  const key = typeof stepKey === "string" ? stepKey.trim() : "";
  if (!key.startsWith(STEP_LOOP_GROUP_PREFIX)) return 0;
  const rest = key.slice(STEP_LOOP_GROUP_PREFIX.length);
  if (rest === groupKey) return 1;
  const prefix = `${groupKey}_`;
  if (rest.startsWith(prefix)) {
    const num = Number(rest.slice(prefix.length));
    if (Number.isInteger(num) && num >= 2) return num;
  }
  return 1;
}

function selectLatestLoopStep(
  matchingLoopSteps: TimelineStepLike[],
  groupKey: string,
): TimelineStepLike | null {
  if (matchingLoopSteps.length === 0) return null;
  let latest = matchingLoopSteps[0];
  let latestOrder = parseLoopStepAttemptOrder(latest.step_key, groupKey);
  for (let i = 1; i < matchingLoopSteps.length; i += 1) {
    const candidate = matchingLoopSteps[i];
    const candidateOrder = parseLoopStepAttemptOrder(
      candidate.step_key,
      groupKey,
    );
    if (candidateOrder >= latestOrder) {
      latest = candidate;
      latestOrder = candidateOrder;
    }
  }
  return latest;
}

function buildLoopGroupRuns({
  stepsList,
  graph,
  nodeRuns,
  edgesBySource,
  telemetryByStep,
}: {
  stepsList: TimelineStepLike[];
  graph: WorkflowGraphInput;
  nodeRuns: TimelineGraphNodeRun[];
  edgesBySource: Map<string, WorkflowEdgeInput[]>;
  telemetryByStep: Record<string, TimelineTelemetryLike | null | undefined>;
}): TimelineLoopGroupRun[] {
  const loopSteps = stepsList.filter(
    (s) =>
      s?.step_type === STEP_TYPE_LOOP_GROUP ||
      (typeof s?.step_key === "string" &&
        s.step_key.startsWith(STEP_LOOP_GROUP_PREFIX)),
  );

  const loopStepsByGroupKey = new Map<string, TimelineStepLike[]>();
  const knownGroupKeys = new Set(graph.loop_groups.map((g) => g.group_key));

  for (const step of loopSteps) {
    const rawKey = String(step.step_key ?? "");
    const rest = rawKey.startsWith(STEP_LOOP_GROUP_PREFIX)
      ? rawKey.slice(STEP_LOOP_GROUP_PREFIX.length)
      : rawKey;
    let matchedGroupKey = knownGroupKeys.has(rest) ? rest : "";
    if (!matchedGroupKey) {
      const suffixMatch = /^(.+)_(\d+)$/.exec(rest);
      if (suffixMatch && knownGroupKeys.has(suffixMatch[1])) {
        matchedGroupKey = suffixMatch[1];
      } else {
        matchedGroupKey = rest;
      }
    }
    const list = loopStepsByGroupKey.get(matchedGroupKey) ?? [];
    list.push(step);
    loopStepsByGroupKey.set(matchedGroupKey, list);
  }

  const loopRuns: TimelineLoopGroupRun[] = [];

  for (const group of graph.loop_groups) {
    const matchingLoopSteps = loopStepsByGroupKey.get(group.group_key) ?? [];
    const innerRuns = nodeRuns.filter(
      (r) => r.loopGroupKey === group.group_key,
    );
    if (matchingLoopSteps.length === 0 && innerRuns.length === 0) {
      continue;
    }

    const primaryLoopStep = selectLatestLoopStep(
      matchingLoopSteps,
      group.group_key,
    );
    const containerId =
      (typeof primaryLoopStep?.step_key === "string" &&
      primaryLoopStep.step_key.trim()
        ? primaryLoopStep.step_key.trim()
        : null) ?? `${STEP_LOOP_GROUP_PREFIX}${group.group_key}`;

    // Group inner runs into sequential iterations starting whenever entry_node_key repeats
    const iterations: TimelineLoopIteration[] = [];
    let currentIter: TimelineLoopIteration | null = null;
    let seenEntryInCurrent = false;

    for (const run of innerRuns) {
      if (
        !currentIter ||
        (run.nodeKey === group.entry_node_key && seenEntryInCurrent)
      ) {
        currentIter = {
          iterationNumber: iterations.length + 1,
          runs: [],
        };
        iterations.push(currentIter);
        seenEntryInCurrent = false;
      }
      if (run.nodeKey === group.entry_node_key) {
        seenEntryInCurrent = true;
      }
      run.loopContainerId = containerId;
      run.iterationNumber = currentIter.iterationNumber;
      currentIter.runs.push(run);
    }

    // Check if any inner run's exit edge target also executed outside the loop group
    const executedOutsideKeys = new Set(
      nodeRuns
        .filter((r) => r.loopGroupKey !== group.group_key)
        .map((r) => r.nodeKey),
    );
    const hasExitedToNext = innerRuns.some((r) =>
      (edgesBySource.get(r.nodeKey) ?? []).some(
        (e) =>
          executedOutsideKeys.has(e.target_node_key) ||
          (edgesBySource.get(r.nodeKey)?.some((ed) => {
            const tNode = graph.nodes.find(
              (n) => n.node_key === ed.target_node_key,
            );
            return (
              tNode?.node_type === GRAPH_NODE_TYPE.END &&
              r.step.status === STEP_STATUS.COMPLETED &&
              ed.event !== GRAPH_EVENT.FAILED
            );
          }) ??
            false),
      ),
    );

    const { parsedIteration, parsedLimit } = parseLoopProgressFromStep(
      primaryLoopStep,
      group.iteration_limit,
    );
    const { exitStatus, exitLabel } = resolveLoopExitStatus(
      primaryLoopStep,
      innerRuns,
      hasExitedToNext,
    );

    const innerSteps = innerRuns.map((r) => r.step);
    const startedAt =
      pickBoundaryTimestamp(innerSteps, "started_at", "min") ??
      primaryLoopStep?.started_at ??
      null;
    const isFinished = exitStatus !== LOOP_EXIT_STATUS.RUNNING;
    const completedAt = isFinished
      ? (pickBoundaryTimestamp(innerSteps, "completed_at", "max") ??
        primaryLoopStep?.completed_at ??
        null)
      : null;
    const duration =
      startedAt && completedAt ? formatDuration(startedAt, completedAt) : "";

    let totalCost = 0;
    for (const r of innerRuns) {
      const c = Number(telemetryByStep[r.stepKey]?.cost_usd);
      if (Number.isFinite(c) && c > 0) {
        totalCost += c;
      }
    }

    const label =
      group.label?.trim() ||
      (typeof primaryLoopStep?.title === "string" &&
        primaryLoopStep.title.trim()) ||
      group.group_key;

    loopRuns.push({
      id: containerId,
      groupKey: group.group_key,
      label,
      entryNodeKey: group.entry_node_key,
      iterationCount: Math.max(iterations.length, parsedIteration),
      iterationLimit: Math.max(0, parsedLimit),
      exitStatus,
      exitLabel,
      loopStep: primaryLoopStep,
      iterations,
      startedAt,
      completedAt,
      duration,
      totalCost,
    });
  }

  return loopRuns;
}

const PR_LIFECYCLE_EVENTS = new Set<string>([
  GRAPH_EVENT.CODE_REVIEW_ASSIGNED,
  GRAPH_EVENT.MERGED,
  GRAPH_EVENT.PR_READY_FOR_REVIEW,
  GRAPH_EVENT.PR_CONFLICT,
  GRAPH_EVENT.PR_ACTION_FAILED,
]);

function resolveRunOutcomeEvents({
  run,
  edges,
  executedNodeKeysInScope,
}: {
  run: TimelineGraphNodeRun;
  edges: WorkflowEdgeInput[];
  executedNodeKeysInScope: Set<string>;
}): string[] {
  const status = run.step.status;
  if (isRetryableFailureStatus(status)) {
    return [GRAPH_EVENT.FAILED];
  }
  if (status !== STEP_STATUS.COMPLETED) {
    return [];
  }
  if (run.node.node_type === GRAPH_NODE_TYPE.AI_AGENT) {
    const codeModTargets = edges
      .filter((e) => e.event === GRAPH_EVENT.CODE_MODIFIED)
      .map((e) => e.target_node_key);
    const notModTargets = edges
      .filter((e) => e.event === GRAPH_EVENT.NOT_MODIFIED)
      .map((e) => e.target_node_key);
    const codeModRan = codeModTargets.some((t) =>
      executedNodeKeysInScope.has(t),
    );
    const notModRan = notModTargets.some((t) => executedNodeKeysInScope.has(t));
    if (codeModRan && !notModRan) {
      return [GRAPH_EVENT.COMPLETED, GRAPH_EVENT.CODE_MODIFIED];
    }
    if (notModRan && !codeModRan) {
      return [GRAPH_EVENT.COMPLETED, GRAPH_EVENT.NOT_MODIFIED];
    }
    if (codeModRan && notModRan) {
      return [
        GRAPH_EVENT.COMPLETED,
        GRAPH_EVENT.CODE_MODIFIED,
        GRAPH_EVENT.NOT_MODIFIED,
      ];
    }
    // Neither diff branch has an intermediate executed step; prefer completed only
    // unless a single diff edge goes directly to an end node.
    if (codeModTargets.length === 1 && notModTargets.length === 0) {
      return [GRAPH_EVENT.COMPLETED, GRAPH_EVENT.CODE_MODIFIED];
    }
    if (notModTargets.length === 1 && codeModTargets.length === 0) {
      return [GRAPH_EVENT.COMPLETED, GRAPH_EVENT.NOT_MODIFIED];
    }
    return [GRAPH_EVENT.COMPLETED];
  }
  return [GRAPH_EVENT.COMPLETED];
}

/**
 * Derives the unified workflow graph execution model (node runs, loop group containers,
 * event-labeled transitions, and reached end nodes) from `steps` and `telemetryByStep`.
 */
export function deriveUnifiedWorkflowModel({
  steps = [],
  telemetryByStep = {},
  worktreeStepKey = "worktree_created",
}: {
  steps?: TimelineStepLike[] | null;
  telemetryByStep?: Record<
    string,
    TimelineTelemetryLike | null | undefined
  > | null;
  worktreeStepKey?: string;
} = {}): TimelineUnifiedWorkflowModel | null {
  const stepsList = Array.isArray(steps) ? steps : [];
  const persisted = parsePersistedWorkflowGraph(stepsList);
  if (!persisted) return null;

  const safeTelemetry =
    telemetryByStep && typeof telemetryByStep === "object"
      ? telemetryByStep
      : {};
  const slackNotifyByParent = groupSlackNotificationsByParent(stepsList);
  const issueUpdateByParent = groupIssueUpdatesByParent(stepsList);

  const nodesByKey = new Map<string, WorkflowNodeInput>();
  for (const node of persisted.graph.nodes) {
    nodesByKey.set(node.node_key, node);
  }
  const edgesBySource = new Map<string, WorkflowEdgeInput[]>();
  for (const edge of persisted.graph.edges) {
    const list = edgesBySource.get(edge.source_node_key) ?? [];
    list.push(edge);
    edgesBySource.set(edge.source_node_key, list);
  }

  const reverseNodeStepKeys = new Map<string, string>();
  for (const [nodeKey, stepKey] of Object.entries(persisted.node_step_keys)) {
    reverseNodeStepKeys.set(stepKey, nodeKey);
  }

  const mainSteps = stepsList.filter(
    (s) =>
      typeof s?.step_key === "string" &&
      s.step_key.startsWith("workflow_step_") &&
      !isSidekickSlackNotificationStep(s) &&
      s.step_type !== STEP_TYPE_WORKFLOW_GRAPH &&
      s.step_type !== STEP_TYPE_LOOP_GROUP &&
      !isSidekickIssueUpdateStep(s),
  );

  const nodeRuns: TimelineGraphNodeRun[] = [];
  const usedFallbackKeys = new Set<string>();

  for (const step of mainSteps) {
    const stepKey = String(step.step_key ?? "");
    const nodeKey = resolveMainNodeKeyForStep(
      step,
      persisted,
      reverseNodeStepKeys,
      usedFallbackKeys,
    );
    const node = nodeKey ? nodesByKey.get(nodeKey) : undefined;
    if (!node) continue;
    nodeRuns.push({
      id: stepKey,
      nodeKey: node.node_key,
      node,
      step,
      stepKey,
      telemetry: safeTelemetry[stepKey] ?? null,
      loopGroupKey: node.loop_group_key ?? null,
      loopContainerId: null,
      iterationNumber: null,
      prEventPrefix: null,
      prEventStep: null,
      slackNotifyStep: slackNotifyByParent[stepKey] ?? null,
      issueUpdateStep: issueUpdateByParent[stepKey] ?? null,
    });
  }

  const prEventGroups = collectPrEventRunGroups({
    stepsList,
    persisted,
    nodesByKey,
    edgesBySource,
    telemetryByStep: safeTelemetry,
    slackNotifyByParent,
    issueUpdateByParent,
  });

  for (const group of prEventGroups) {
    nodeRuns.push(...group.runs);
  }

  const loopGroups = buildLoopGroupRuns({
    stepsList,
    graph: persisted.graph,
    nodeRuns,
    edgesBySource,
    telemetryByStep: safeTelemetry,
  });

  const loopGroupById = new Map(loopGroups.map((g) => [g.id, g]));
  const loopGroupByKey = new Map(loopGroups.map((g) => [g.groupKey, g]));

  const transitions: TimelineGraphEdgeTransition[] = [];
  const seenTransitions = new Set<string>();
  const reachedEndsByKey = new Map<string, TimelineReachedEndNode>();

  const pushTransition = (t: Omit<TimelineGraphEdgeTransition, "id">) => {
    const key = `${t.sourceId}::${t.event}::${t.targetId}`;
    if (seenTransitions.has(key)) return;
    seenTransitions.add(key);
    transitions.push({
      id: `edge:graph:${t.sourceId}:${t.event}->${t.targetId}`,
      ...t,
    });
  };

  const markEndReached = (
    endNode: WorkflowNodeInput,
    sourceId: string,
    event: string,
  ) => {
    const endId = `end:${endNode.node_key}`;
    const existing = reachedEndsByKey.get(endNode.node_key);
    const status = event === GRAPH_EVENT.FAILED ? "failed" : "completed";
    if (existing) {
      if (!existing.reachedFromRunIds.includes(sourceId)) {
        existing.reachedFromRunIds.push(sourceId);
      }
      if (status === "failed") {
        existing.reachedStatus = "failed";
      }
      return endId;
    }
    reachedEndsByKey.set(endNode.node_key, {
      id: endId,
      nodeKey: endNode.node_key,
      node: endNode,
      label: endNode.label?.trim() || "End",
      reachedFromRunIds: [sourceId],
      reachedStatus: status,
    });
    return endId;
  };

  const runsByScopeAndNodeKey = new Map<string, TimelineGraphNodeRun[]>();
  const executedNodeKeysByScope = new Map<string, Set<string>>();
  for (const run of nodeRuns) {
    const scope = run.prEventPrefix ?? "main";
    const mapKey = `${scope}::${run.nodeKey}`;
    const list = runsByScopeAndNodeKey.get(mapKey) ?? [];
    list.push(run);
    runsByScopeAndNodeKey.set(mapKey, list);

    const keySet = executedNodeKeysByScope.get(scope) ?? new Set<string>();
    keySet.add(run.nodeKey);
    executedNodeKeysByScope.set(scope, keySet);
  }

  const resolveLoopEntryTargetId = (groupKey: string): string | null => {
    const loopRun = loopGroupByKey.get(groupKey);
    if (!loopRun) return null;
    const firstInnerRun = loopRun.iterations[0]?.runs[0];
    return firstInnerRun ? firstInnerRun.id : loopRun.id;
  };

  // Start node -> initial executed targets
  const startNode = persisted.graph.nodes.find(
    (n) => n.node_type === GRAPH_NODE_TYPE.START,
  );
  if (startNode) {
    for (const edge of edgesBySource.get(startNode.node_key) ?? []) {
      if (edge.event !== GRAPH_EVENT.COMPLETED) continue;
      const targetNode = nodesByKey.get(edge.target_node_key);
      if (!targetNode) continue;
      if (targetNode.node_type === GRAPH_NODE_TYPE.END) {
        const endId = markEndReached(targetNode, worktreeStepKey, edge.event);
        pushTransition({
          sourceId: worktreeStepKey,
          targetId: endId,
          sourceNodeKey: startNode.node_key,
          targetNodeKey: targetNode.node_key,
          event: edge.event,
          eventLabel: formatWorkflowNodeEventLabel(edge.event),
          animated: false,
          prEventStep: null,
        });
      } else if (targetNode.loop_group_key) {
        const targetId = resolveLoopEntryTargetId(targetNode.loop_group_key);
        if (targetId) {
          const loopRun = loopGroupByKey.get(targetNode.loop_group_key);
          pushTransition({
            sourceId: worktreeStepKey,
            targetId,
            sourceNodeKey: startNode.node_key,
            targetNodeKey: targetNode.node_key,
            event: edge.event,
            eventLabel: formatWorkflowNodeEventLabel(edge.event),
            animated: loopRun?.exitStatus === LOOP_EXIT_STATUS.RUNNING,
            prEventStep: null,
          });
        }
      } else {
        const targetRuns =
          runsByScopeAndNodeKey.get(`main::${targetNode.node_key}`) ?? [];
        const targetRun = targetRuns[0];
        if (targetRun) {
          pushTransition({
            sourceId: worktreeStepKey,
            targetId: targetRun.id,
            sourceNodeKey: startNode.node_key,
            targetNodeKey: targetNode.node_key,
            event: edge.event,
            eventLabel: formatWorkflowNodeEventLabel(edge.event),
            animated: targetRun.step.status === STEP_STATUS.IN_PROGRESS,
            prEventStep: null,
          });
        }
      }
    }
  }

  // Transitions from executed runs
  for (const run of nodeRuns) {
    const scope = run.prEventPrefix ?? "main";
    const outgoing = edgesBySource.get(run.nodeKey) ?? [];
    const executedKeysInScope =
      executedNodeKeysByScope.get(scope) ?? new Set<string>();
    const outcomeEvents = resolveRunOutcomeEvents({
      run,
      edges: outgoing,
      executedNodeKeysInScope: executedKeysInScope,
    });
    const outcomeSet = new Set(outcomeEvents);

    if (run.loopContainerId && run.iterationNumber !== null) {
      const loopRun = loopGroupById.get(run.loopContainerId);
      if (!loopRun) continue;
      const iterIdx = run.iterationNumber - 1;
      const currentIter = loopRun.iterations[iterIdx];
      const nextIter = loopRun.iterations[iterIdx + 1];
      const isLastIter = iterIdx === loopRun.iterations.length - 1;

      for (const edge of outgoing) {
        if (!outcomeSet.has(edge.event)) continue;
        const targetNode = nodesByKey.get(edge.target_node_key);
        if (!targetNode) continue;

        if (targetNode.loop_group_key === loopRun.groupKey) {
          if (targetNode.node_key === loopRun.entryNodeKey) {
            if (nextIter && nextIter.runs[0]) {
              const targetRun = nextIter.runs[0];
              pushTransition({
                sourceId: run.id,
                targetId: targetRun.id,
                sourceNodeKey: run.nodeKey,
                targetNodeKey: targetNode.node_key,
                event: edge.event,
                eventLabel: formatWorkflowNodeEventLabel(edge.event),
                animated: targetRun.step.status === STEP_STATUS.IN_PROGRESS,
                prEventStep: null,
              });
            }
          } else {
            const targetRun = currentIter?.runs.find(
              (r) => r.nodeKey === targetNode.node_key,
            );
            if (targetRun && targetRun.id !== run.id) {
              pushTransition({
                sourceId: run.id,
                targetId: targetRun.id,
                sourceNodeKey: run.nodeKey,
                targetNodeKey: targetNode.node_key,
                event: edge.event,
                eventLabel: formatWorkflowNodeEventLabel(edge.event),
                animated: targetRun.step.status === STEP_STATUS.IN_PROGRESS,
                prEventStep: null,
              });
            }
          }
        } else if (
          isLastIter &&
          loopRun.exitStatus === LOOP_EXIT_STATUS.EXITED
        ) {
          if (targetNode.node_type === GRAPH_NODE_TYPE.END) {
            const endId = markEndReached(targetNode, run.id, edge.event);
            pushTransition({
              sourceId: run.id,
              targetId: endId,
              sourceNodeKey: run.nodeKey,
              targetNodeKey: targetNode.node_key,
              event: edge.event,
              eventLabel: formatWorkflowNodeEventLabel(edge.event),
              animated: false,
              prEventStep: null,
            });
          } else if (targetNode.loop_group_key) {
            const targetId = resolveLoopEntryTargetId(
              targetNode.loop_group_key,
            );
            if (targetId) {
              pushTransition({
                sourceId: run.id,
                targetId,
                sourceNodeKey: run.nodeKey,
                targetNodeKey: targetNode.node_key,
                event: edge.event,
                eventLabel: formatWorkflowNodeEventLabel(edge.event),
                animated: false,
                prEventStep: null,
              });
            }
          } else {
            const targetRuns =
              runsByScopeAndNodeKey.get(`${scope}::${targetNode.node_key}`) ??
              [];
            for (const targetRun of targetRuns) {
              pushTransition({
                sourceId: run.id,
                targetId: targetRun.id,
                sourceNodeKey: run.nodeKey,
                targetNodeKey: targetNode.node_key,
                event: edge.event,
                eventLabel: formatWorkflowNodeEventLabel(edge.event),
                animated: targetRun.step.status === STEP_STATUS.IN_PROGRESS,
                prEventStep: null,
              });
            }
          }
        }
      }
      continue;
    }

    // Standard (non-loop) node run
    for (const edge of outgoing) {
      if (PR_LIFECYCLE_EVENTS.has(edge.event)) {
        if (run.step.status !== STEP_STATUS.COMPLETED) continue;
        const matchingGroups = prEventGroups.filter(
          (g) => g.prNodeKey === run.nodeKey && g.event === edge.event,
        );
        for (const group of matchingGroups) {
          const targetNode = nodesByKey.get(edge.target_node_key);
          if (!targetNode) continue;
          if (targetNode.node_type === GRAPH_NODE_TYPE.END) {
            const endId = markEndReached(targetNode, run.id, edge.event);
            pushTransition({
              sourceId: run.id,
              targetId: endId,
              sourceNodeKey: run.nodeKey,
              targetNodeKey: targetNode.node_key,
              event: edge.event,
              eventLabel: formatWorkflowNodeEventLabel(edge.event),
              animated: false,
              prEventStep: group.entryStep,
            });
          } else {
            const targetRun = group.runs.find(
              (r) => r.nodeKey === targetNode.node_key,
            );
            if (targetRun) {
              pushTransition({
                sourceId: run.id,
                targetId: targetRun.id,
                sourceNodeKey: run.nodeKey,
                targetNodeKey: targetNode.node_key,
                event: edge.event,
                eventLabel: formatWorkflowNodeEventLabel(edge.event),
                animated: targetRun.step.status === STEP_STATUS.IN_PROGRESS,
                prEventStep: group.entryStep,
              });
            }
          }
        }
        continue;
      }

      if (!outcomeSet.has(edge.event)) continue;

      const targetNode = nodesByKey.get(edge.target_node_key);
      if (!targetNode) continue;
      if (targetNode.node_type === GRAPH_NODE_TYPE.END) {
        const endId = markEndReached(targetNode, run.id, edge.event);
        pushTransition({
          sourceId: run.id,
          targetId: endId,
          sourceNodeKey: run.nodeKey,
          targetNodeKey: targetNode.node_key,
          event: edge.event,
          eventLabel: formatWorkflowNodeEventLabel(edge.event),
          animated: false,
          prEventStep: null,
        });
      } else if (targetNode.loop_group_key) {
        const targetId = resolveLoopEntryTargetId(targetNode.loop_group_key);
        if (targetId) {
          const loopRun = loopGroupByKey.get(targetNode.loop_group_key);
          pushTransition({
            sourceId: run.id,
            targetId,
            sourceNodeKey: run.nodeKey,
            targetNodeKey: targetNode.node_key,
            event: edge.event,
            eventLabel: formatWorkflowNodeEventLabel(edge.event),
            animated: loopRun?.exitStatus === LOOP_EXIT_STATUS.RUNNING,
            prEventStep: null,
          });
        }
      } else {
        const targetRuns =
          runsByScopeAndNodeKey.get(`${scope}::${targetNode.node_key}`) ?? [];
        for (const targetRun of targetRuns) {
          pushTransition({
            sourceId: run.id,
            targetId: targetRun.id,
            sourceNodeKey: run.nodeKey,
            targetNodeKey: targetNode.node_key,
            event: edge.event,
            eventLabel: formatWorkflowNodeEventLabel(edge.event),
            animated: targetRun.step.status === STEP_STATUS.IN_PROGRESS,
            prEventStep: null,
          });
        }
      }
    }
  }

  return {
    persisted,
    nodeRuns,
    loopGroups,
    reachedEndNodes: Array.from(reachedEndsByKey.values()),
    transitions,
  };
}

/**
 * Derives the complete TaskTimeline view model from task, steps, telemetry, and PR details.
 */
export function deriveTimelineModel({
  task = null,
  steps = [],
  telemetryByStep = {},
  prDetails = null,
}: DeriveTimelineModelParams = {}): TimelineModel {
  const stepsList = Array.isArray(steps) ? steps : [];
  const isPrMerged = prDetails?.state === "merged";
  const isArchived = Boolean(task?.archived_at);
  const showFinalArchiveStep = isPrMerged || isArchived;
  const totalWorkflowCost = computeTotalWorkflowCost(telemetryByStep);
  const worktreeStep = buildWorktreeStep(task, stepsList);

  const workflowScriptSteps = stepsList.filter(
    (s) =>
      typeof s?.step_key === "string" &&
      s.step_key.startsWith("workflow_step_") &&
      !isSidekickSlackNotificationStep(s) &&
      s.step_type !== STEP_TYPE_WORKFLOW_GRAPH &&
      s.step_type !== STEP_TYPE_LOOP_GROUP &&
      !isSidekickIssueUpdateStep(s),
  );
  const slackNotifyByParent = groupSlackNotificationsByParent(stepsList);
  const issueUpdateByParent = groupIssueUpdatesByParent(stepsList);
  const reviewBranchesByParent = groupReviewSubWorkflows(
    stepsList,
    telemetryByStep,
  );
  const failureBranchesByParent = groupFailureSubWorkflows(
    stepsList,
    telemetryByStep,
  );
  const conflictBranchesByParent = groupConflictSubWorkflows(
    stepsList,
    telemetryByStep,
  );
  const mergedBranchesByParent = groupMergedSubWorkflows(
    stepsList,
    telemetryByStep,
  );
  const readyForReviewBranchesByParent = groupReadyForReviewSubWorkflows(
    stepsList,
    telemetryByStep,
  );
  const actionFailureBranchesByParent = groupActionFailureSubWorkflows(
    stepsList,
    telemetryByStep,
  );
  const unifiedWorkflow = deriveUnifiedWorkflowModel({
    steps: stepsList,
    telemetryByStep,
    worktreeStepKey: worktreeStep.step_key ?? "worktree_created",
  });
  const hasReviewBranches = Object.keys(reviewBranchesByParent).length > 0;
  const legacySetupStep =
    stepsList.find((s) => s?.step_key === "project_setup") ?? null;

  const timelineSteps: TimelineStepLike[] =
    workflowScriptSteps.length > 0
      ? [worktreeStep, ...workflowScriptSteps]
      : legacySetupStep
        ? [worktreeStep, legacySetupStep]
        : [worktreeStep];

  const executionSteps =
    workflowScriptSteps.length > 0
      ? workflowScriptSteps
      : legacySetupStep
        ? [legacySetupStep]
        : [];

  let workflowStartedAt = pickBoundaryTimestamp(
    executionSteps,
    "started_at",
    "min",
  );
  let isWorkflowInProgress = executionSteps.some(
    (s) => s?.status === STEP_STATUS.IN_PROGRESS,
  );
  let hasWorkflowFailed = executionSteps.some((s) =>
    isRetryableFailureStatus(s?.status),
  );
  let isWorkflowFinished =
    !isWorkflowInProgress &&
    executionSteps.length > 0 &&
    (hasWorkflowFailed ||
      executionSteps.every(
        (s) => s?.status === "completed" || s?.status === "skipped",
      ));
  let workflowCompletedAt = isWorkflowFinished
    ? pickBoundaryTimestamp(executionSteps, "completed_at", "max")
    : null;

  if (unifiedWorkflow) {
    const loopSteps = unifiedWorkflow.loopGroups
      .map((g) => g.loopStep)
      .filter((s): s is TimelineStepLike => Boolean(s));
    const timingSteps = [...executionSteps, ...loopSteps];
    workflowStartedAt = pickBoundaryTimestamp(timingSteps, "started_at", "min");

    const loopGroupById = new Map(
      unifiedWorkflow.loopGroups.map((g) => [g.id, g]),
    );
    const failedTransitionsBySource = new Set(
      unifiedWorkflow.transitions
        .filter((t) => t.event === GRAPH_EVENT.FAILED)
        .map((t) => t.sourceId),
    );

    isWorkflowInProgress =
      unifiedWorkflow.nodeRuns.some(
        (r) => r.step.status === STEP_STATUS.IN_PROGRESS,
      ) ||
      unifiedWorkflow.loopGroups.some(
        (g) => g.exitStatus === LOOP_EXIT_STATUS.RUNNING,
      );

    const hasUnhandledRunFailure = unifiedWorkflow.nodeRuns.some((r) => {
      if (!isRetryableFailureStatus(r.step.status)) return false;
      if (r.loopContainerId) {
        const lg = loopGroupById.get(r.loopContainerId);
        if (
          lg?.exitStatus === LOOP_EXIT_STATUS.EXITED ||
          lg?.exitStatus === LOOP_EXIT_STATUS.RUNNING
        ) {
          return false;
        }
      }
      if (r.step.status === STEP_STATUS.INTERRUPTED) return true;
      return !failedTransitionsBySource.has(r.id);
    });
    const hasLoopFailure = unifiedWorkflow.loopGroups.some(
      (g) =>
        g.exitStatus === LOOP_EXIT_STATUS.LIMIT_EXPIRED ||
        g.exitStatus === LOOP_EXIT_STATUS.FAILED ||
        g.exitStatus === LOOP_EXIT_STATUS.INTERRUPTED,
    );
    hasWorkflowFailed = hasUnhandledRunFailure || hasLoopFailure;

    const hasAnyRuns =
      executionSteps.length > 0 || unifiedWorkflow.loopGroups.length > 0;
    isWorkflowFinished =
      !isWorkflowInProgress &&
      hasAnyRuns &&
      (hasWorkflowFailed ||
        (executionSteps.every(
          (s) =>
            s?.status === STEP_STATUS.COMPLETED ||
            s?.status === STEP_STATUS.SKIPPED ||
            isRetryableFailureStatus(s?.status),
        ) &&
          unifiedWorkflow.loopGroups.every(
            (g) => g.exitStatus === LOOP_EXIT_STATUS.EXITED,
          )));
    workflowCompletedAt = isWorkflowFinished
      ? pickBoundaryTimestamp(timingSteps, "completed_at", "max")
      : null;
  }

  const workflowDuration =
    workflowStartedAt && workflowCompletedAt
      ? formatDuration(workflowStartedAt, workflowCompletedAt)
      : "";

  return {
    isPrMerged,
    isArchived,
    showFinalArchiveStep,
    totalWorkflowCost,
    worktreeStep,
    workflowScriptSteps,
    slackNotifyByParent,
    issueUpdateByParent,
    reviewBranchesByParent,
    conflictBranchesByParent,
    mergedBranchesByParent,
    readyForReviewBranchesByParent,
    actionFailureBranchesByParent,
    failureBranchesByParent,
    unifiedWorkflow,
    hasReviewBranches,
    legacySetupStep,
    timelineSteps,
    executionSteps,
    workflowStartedAt,
    isWorkflowInProgress,
    hasWorkflowFailed,
    isWorkflowFinished,
    workflowCompletedAt,
    workflowDuration,
  };
}

/**
 * Checks whether a step key belongs to a workflow, loop-group, or PR-event step that can be retried from the timeline.
 */
export function isRetryableWorkflowStepKey(
  stepKey: string | null | undefined,
): boolean {
  return Boolean(
    typeof stepKey === "string" &&
    (stepKey.startsWith("workflow_step_") ||
      (stepKey.startsWith(STEP_LOOP_GROUP_PREFIX) &&
        stepKey.length > STEP_LOOP_GROUP_PREFIX.length) ||
      REVIEW_STEP_KEY_RE.test(stepKey) ||
      CONFLICT_STEP_KEY_RE.test(stepKey) ||
      MERGED_STEP_KEY_RE.test(stepKey) ||
      READY_FOR_REVIEW_STEP_KEY_RE.test(stepKey) ||
      ACTION_FAILURE_STEP_KEY_RE.test(stepKey)),
  );
}

/**
 * Checks whether a timeline step supports diff review.
 */
export function isReviewableStep(
  step: TimelineStepLike | null | undefined,
): boolean {
  return Boolean(
    typeof step?.step_key === "string" &&
    (step.step_key.startsWith("workflow_step_") ||
      REVIEW_STEP_KEY_RE.test(step.step_key) ||
      CONFLICT_STEP_KEY_RE.test(step.step_key) ||
      MERGED_STEP_KEY_RE.test(step.step_key) ||
      READY_FOR_REVIEW_STEP_KEY_RE.test(step.step_key) ||
      ACTION_FAILURE_STEP_KEY_RE.test(step.step_key) ||
      FAILURE_STEP_KEY_RE.test(step.step_key)) &&
    step.status === "completed" &&
    typeof step.step_type === "string" &&
    REVIEWABLE_STEP_TYPES.has(step.step_type),
  );
}

/**
 * Resolves the coding agent configured for a timeline step from `step.config_json`,
 * falling back to `CODING_AGENT.CLAUDE` when missing or invalid.
 */
export function resolveStepAgent(
  step: TimelineStepLike | null | undefined,
): ResumableCodingAgent {
  const raw = step?.config_json;
  if (typeof raw !== "string" || !raw.trim()) return CODING_AGENT.CLAUDE;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return CODING_AGENT.CLAUDE;
    }
    const agent = typeof parsed.agent === "string" ? parsed.agent.trim() : "";
    if (isAntigravityAgent(agent)) return CODING_AGENT.ANTIGRAVITY;
    if (isCodexAgent(agent)) return CODING_AGENT.CODEX;
    return CODING_AGENT.CLAUDE;
  } catch {
    return CODING_AGENT.CLAUDE;
  }
}

/**
 * Returns agent-specific button label and tooltip metadata for a resumable step.
 */
export function getResumeSessionMeta(
  step: TimelineStepLike | null | undefined,
  sessionId: string | null | undefined,
): ResumeSessionMeta {
  const agent = resolveStepAgent(step);
  const spec = RESUME_SESSION_SPEC[agent];
  const id = typeof sessionId === "string" ? sessionId.trim() : "";
  return {
    agent,
    label: spec.label,
    tooltip: id ? `${spec.tooltipPrefix} (${id})` : spec.tooltipPrefix,
  };
}

/**
 * Builds the terminal tab title and shell command for resuming an AI agent session,
 * or `null` when `telemetry.claude_session_id` is missing or empty.
 */
export function buildResumeSessionLaunch(
  step: TimelineStepLike | null | undefined,
  telemetry: TimelineTelemetryLike | null | undefined,
): ResumeSessionLaunch | null {
  const sessionId =
    typeof telemetry?.claude_session_id === "string"
      ? telemetry.claude_session_id.trim()
      : "";
  if (!sessionId) return null;
  const agent = resolveStepAgent(step);
  const spec = RESUME_SESSION_SPEC[agent];
  const escapedId = `'${sessionId.replace(/'/g, "'\\''")}'`;
  return {
    title: spec.label,
    initialCommand: `${spec.commandPrefix} ${escapedId}`,
  };
}

/**
 * Checks whether a step has a resumable coding agent session.
 */
export function canResumeSession(
  step: TimelineStepLike | null | undefined,
  stepTelemetry: TimelineTelemetryLike | null | undefined,
  {
    isArchived = false,
    worktreePath = null,
    hasResumeHandler = false,
  }: CanResumeSessionOptions = {},
): boolean {
  return (
    !isArchived &&
    Boolean(worktreePath) &&
    Boolean(hasResumeHandler) &&
    Boolean(stepTelemetry?.claude_session_id?.trim()) &&
    (step?.status === STEP_STATUS.COMPLETED ||
      isRetryableFailureStatus(step?.status) ||
      step?.status === "stopped")
  );
}

/**
 * Formats newline-separated skill usage tooltip text.
 */
export function formatSkillsTooltip(
  skills: Array<Partial<SkillUsage>> | null | undefined,
): string {
  if (!Array.isArray(skills) || skills.length === 0) return "";
  return skills
    .map(
      (s) =>
        `${s?.name ?? ""} (${s?.trigger === "invoked" ? "invoked" : "auto"}${s?.failed ? ", failed" : ""})`,
    )
    .join("\n");
}
