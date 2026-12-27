import {
  CODING_AGENT,
  isAntigravityAgent,
  isCodexAgent,
} from "$lib/shared/utils/codingAgents.js";
import { formatDuration, parseTimestampMs } from "$lib/shared/utils/date.js";
import { isRetryableFailureStatus, STEP_STATUS } from "./stepStatus.js";
import type { SkillUsage, StepTelemetry, TaskStep } from "./types.js";

export const STEP_TYPE_AI_AGENT = "ai_agent";
export const STEP_TYPE_CREATE_PR = "create_pull_request";
export const STEP_TYPE_ISSUE_UPDATE = "issue_update";
export const STEP_TYPE_PR_REVIEW = "pr_review";
export const STEP_TYPE_PR_MANUAL = "pr_manual";
export const STEP_TYPE_FAILURE_SUB_WORKFLOW = "failure_sub_workflow";
export const STEP_TYPE_PR_CONFLICT = "pr_conflict";
export const STEP_TYPE_PR_MERGED = "pr_merged";
export const STEP_TYPE_PR_ACTION_FAILURE = "pr_action_failure";
export const STEP_TYPE_MERGEABILITY_CHECK = "mergeability_check";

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
  STEP_TYPE_PR_MANUAL,
  STEP_TYPE_PR_ACTION_FAILURE,
  STEP_TYPE_FAILURE_SUB_WORKFLOW,
]);

const REVIEW_STEP_KEY_RE = /^review_(\d+)_step_(\d+)$/;
const MANUAL_STEP_KEY_RE = /^manual_(\d+)_step_(\d+)$/;
const FAILURE_STEP_KEY_RE = /^failure_(.+)_step_(\d+)$/;
const CONFLICT_STEP_KEY_RE = /^conflict_(\d+)_step_(\d+)$/;
const MERGED_STEP_KEY_RE = /^merged_(\d+)_step_(\d+)$/;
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

export interface ManualSubWorkflowDefinition {
  id: string;
  name: string;
  steps: Record<string, unknown>[];
}

export interface PrManualStepConfig {
  parent_step_key: string;
  manual_run_id: number;
  sub_workflow_id: string;
  sub_workflow_name: string;
  prompt: string;
  triggered_at: string | null;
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

export interface ManualSubWorkflowBranch extends SubWorkflowSummary {
  manualRunId: number;
  parentStepKey: string;
  entryStep: TimelineStepLike;
  manualConfig: PrManualStepConfig | null;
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
  actionFailureBranchesByParent: Record<
    string,
    ActionFailureSubWorkflowBranch[]
  >;
  manualBranchesByParent: Record<string, ManualSubWorkflowBranch[]>;
  failureBranchesByParent: Record<string, FailureSubWorkflowBranch>;
  manualSubWorkflowsByParent: Record<string, ManualSubWorkflowDefinition[]>;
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
 * Safely parses `manual_sub_workflows` from a `create_pull_request` task step's `config_json`.
 */
export function parseManualSubWorkflowsFromPrStep(
  step: TimelineStepLike | null | undefined,
): ManualSubWorkflowDefinition[] {
  if (!step || step.step_type !== "create_pull_request") return [];
  const raw = step.config_json;
  if (typeof raw !== "string" || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return [];
    const list = Array.isArray(parsed.manual_sub_workflows)
      ? (parsed.manual_sub_workflows as Record<string, unknown>[])
      : [];
    return list
      .filter((item) => Boolean(item) && typeof item === "object")
      .map((item, idx) => ({
        id:
          typeof item.id === "string" && item.id.trim()
            ? item.id.trim()
            : `manual_${idx + 1}`,
        name: typeof item.name === "string" ? item.name.trim() : "",
        steps: Array.isArray(item.steps)
          ? (item.steps as Record<string, unknown>[])
          : [],
      }));
  } catch {
    return [];
  }
}

/**
 * Safely parses `PrManualStepConfig` from a `pr_manual` task step's `config_json`.
 */
export function parseManualStepConfig(
  step: TimelineStepLike | null | undefined,
): PrManualStepConfig | null {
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
      manual_run_id: Number(parsed.manual_run_id) || 0,
      sub_workflow_id:
        typeof parsed.sub_workflow_id === "string"
          ? parsed.sub_workflow_id
          : "",
      sub_workflow_name:
        typeof parsed.sub_workflow_name === "string"
          ? parsed.sub_workflow_name
          : "",
      prompt: typeof parsed.prompt === "string" ? parsed.prompt : "",
      triggered_at:
        typeof parsed.triggered_at === "string" ? parsed.triggered_at : null,
    };
  } catch {
    return null;
  }
}

/**
 * Groups `manual_{id}_step_{n}` task steps into horizontal sub-workflow branches keyed by parent PR step key.
 */
export function groupManualSubWorkflows(
  steps: TimelineStepLike[],
  telemetryByStep: Record<
    string,
    TimelineTelemetryLike | null | undefined
  > | null = {},
): Record<string, ManualSubWorkflowBranch[]> {
  const byParent: Record<string, ManualSubWorkflowBranch[]> = {};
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
      manualRunId: number;
      entryStep: TimelineStepLike | null;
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
    const match = MANUAL_STEP_KEY_RE.exec(step.step_key);
    if (!match) continue;
    const manualRunId = Number(match[1]);
    const stepIdx = Number(match[2]);
    let bucket = grouped.get(manualRunId);
    if (!bucket) {
      bucket = { manualRunId, entryStep: null, entries: [] };
      grouped.set(manualRunId, bucket);
    }
    if (stepIdx === 0 || step.step_type === STEP_TYPE_PR_MANUAL) {
      bucket.entryStep = step;
    } else {
      bucket.entries.push({ idx: stepIdx, step });
    }
  }

  const branches: ManualSubWorkflowBranch[] = [];
  for (const bucket of grouped.values()) {
    if (!bucket.entryStep) continue;
    bucket.entries.sort((a, b) => a.idx - b.idx);
    const subSteps = bucket.entries.map((e) => e.step);
    const manualConfig = parseManualStepConfig(bucket.entryStep);
    const parentStepKey =
      manualConfig?.parent_step_key || fallbackPrStepKey || "workflow_step_1";

    const startedAt =
      pickBoundaryTimestamp(subSteps, "started_at", "min") ??
      bucket.entryStep.started_at ??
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
      manualRunId: bucket.manualRunId,
      parentStepKey,
      entryStep: bucket.entryStep,
      manualConfig,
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

  branches.sort((a, b) => a.manualRunId - b.manualRunId);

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
 * Groups `merged_{id}_step_{n}` task steps into horizontal sub-workflow branches keyed by parent PR step key.
 */
export function groupMergedSubWorkflows(
  steps: TimelineStepLike[],
  telemetryByStep: Record<
    string,
    TimelineTelemetryLike | null | undefined
  > | null = {},
): Record<string, MergedSubWorkflowBranch[]> {
  const byParent: Record<string, MergedSubWorkflowBranch[]> = {};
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
      mergedRunId: number;
      entryStep: TimelineStepLike | null;
      entries: Array<{ idx: number; step: TimelineStepLike }>;
    }
  >();

  for (const step of steps) {
    if (!step || typeof step.step_key !== "string") {
      continue;
    }
    const match = MERGED_STEP_KEY_RE.exec(step.step_key);
    if (!match) continue;
    const mergedRunId = Number(match[1]);
    const stepIdx = Number(match[2]);
    let bucket = grouped.get(mergedRunId);
    if (!bucket) {
      bucket = { mergedRunId, entryStep: null, entries: [] };
      grouped.set(mergedRunId, bucket);
    }
    if (stepIdx === 0 || step.step_type === STEP_TYPE_PR_MERGED) {
      bucket.entryStep = step;
    } else {
      bucket.entries.push({ idx: stepIdx, step });
    }
  }

  const branches: MergedSubWorkflowBranch[] = [];
  for (const bucket of grouped.values()) {
    if (!bucket.entryStep) continue;
    bucket.entries.sort((a, b) => a.idx - b.idx);
    const subSteps = bucket.entries.map((e) => e.step);
    const mergedConfig = parseMergedStepConfig(bucket.entryStep);
    const parentStepKey =
      mergedConfig?.parent_step_key || fallbackPrStepKey || "workflow_step_1";
    const summary = summarizeSubWorkflowBranch(
      subSteps,
      bucket.entryStep,
      telemetryByStep,
    );

    branches.push({
      mergedRunId: bucket.mergedRunId,
      parentStepKey,
      entryStep: bucket.entryStep,
      mergedConfig,
      steps: subSteps,
      ...summary,
    });
  }

  branches.sort((a, b) => a.mergedRunId - b.mergedRunId);

  for (const branch of branches) {
    if (!byParent[branch.parentStepKey]) {
      byParent[branch.parentStepKey] = [];
    }
    byParent[branch.parentStepKey].push(branch);
  }

  return byParent;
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
      s.step_type !== "slack_notification" &&
      !isSidekickIssueUpdateStep(s),
  );
  const slackNotifyByParent = groupSlackNotificationsByParent(stepsList);
  const issueUpdateByParent = groupIssueUpdatesByParent(stepsList);
  const reviewBranchesByParent = groupReviewSubWorkflows(
    stepsList,
    telemetryByStep,
  );
  const manualBranchesByParent = groupManualSubWorkflows(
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
  const actionFailureBranchesByParent = groupActionFailureSubWorkflows(
    stepsList,
    telemetryByStep,
  );
  const manualSubWorkflowsByParent: Record<
    string,
    ManualSubWorkflowDefinition[]
  > = {};
  for (const s of workflowScriptSteps) {
    if (!s.step_key) continue;
    const manualList = parseManualSubWorkflowsFromPrStep(s);
    if (manualList.length > 0) {
      manualSubWorkflowsByParent[s.step_key] = manualList;
    }
  }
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

  const workflowStartedAt = pickBoundaryTimestamp(
    executionSteps,
    "started_at",
    "min",
  );
  const isWorkflowInProgress = executionSteps.some(
    (s) => s?.status === STEP_STATUS.IN_PROGRESS,
  );
  const hasWorkflowFailed = executionSteps.some((s) =>
    isRetryableFailureStatus(s?.status),
  );
  const isWorkflowFinished =
    !isWorkflowInProgress &&
    executionSteps.length > 0 &&
    (hasWorkflowFailed ||
      executionSteps.every(
        (s) => s?.status === "completed" || s?.status === "skipped",
      ));
  const workflowCompletedAt = isWorkflowFinished
    ? pickBoundaryTimestamp(executionSteps, "completed_at", "max")
    : null;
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
    actionFailureBranchesByParent,
    manualBranchesByParent,
    failureBranchesByParent,
    manualSubWorkflowsByParent,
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
 * Checks whether a timeline step supports diff review.
 */
export function isReviewableStep(
  step: TimelineStepLike | null | undefined,
): boolean {
  return Boolean(
    typeof step?.step_key === "string" &&
    (step.step_key.startsWith("workflow_step_") ||
      REVIEW_STEP_KEY_RE.test(step.step_key) ||
      MANUAL_STEP_KEY_RE.test(step.step_key) ||
      CONFLICT_STEP_KEY_RE.test(step.step_key) ||
      MERGED_STEP_KEY_RE.test(step.step_key) ||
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
