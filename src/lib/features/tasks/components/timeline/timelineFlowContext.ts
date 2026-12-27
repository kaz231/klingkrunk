import { getContext, setContext } from "svelte";
import type { AgentApprovalEvent } from "$lib/features/approvals";
import type {
  ManualSubWorkflowDefinition,
  TimelineStepLike,
  TimelineTelemetryLike,
} from "../../timeline.js";
import type { PullRequestDetails, Task, TaskStep } from "../../types.js";

const TIMELINE_FLOW_CONTEXT_KEY = Symbol("timeline-flow-context");

export interface ManualSubWorkflowDialogTarget {
  stepKey: string;
  manualSubWorkflows: ManualSubWorkflowDefinition[];
}

export interface TimelineFlowContext {
  readonly task: Task | null | undefined;
  readonly selectedStepKey: string | null | undefined;
  readonly isTaskSelected: boolean;
  readonly isArchived: boolean;
  readonly now: number;
  readonly rerunningSetup: boolean;
  readonly prDetails: PullRequestDetails | null;
  readonly prLoading: boolean;
  readonly prError: string | null;
  readonly archiving: boolean;
  readonly pendingApprovalsByRunId: Record<string, AgentApprovalEvent[]>;
  readonly onSelectTask?: (task: Task | null | undefined) => void;
  readonly onSelectStep?: (step: TaskStep | TimelineStepLike) => void;
  readonly onReviewStep?: (step: TaskStep | TimelineStepLike) => void;
  readonly onResumeSession?: (
    step: TaskStep | TimelineStepLike,
    telemetry: TimelineTelemetryLike | null | undefined,
  ) => void;
  readonly onRerunSetup?: () => void;
  readonly onRetryWorkflow?: (stepKey?: string | null) => void;
  readonly onRetrySlackNotification?: (stepKey: string) => void;
  readonly onRetryIssueUpdate?: (stepKey: string) => void;
  readonly onOpenManualSubWorkflowDialog?: (
    target: ManualSubWorkflowDialogTarget,
  ) => void;
  readonly onRefreshPr?: () => void;
  readonly onArchiveAndRemoveWorktree?: () => void;
  readonly onOpenApprovalDialog?: (approval: AgentApprovalEvent) => void;
}

/**
 * Provides reactive TaskTimeline state and action callbacks to custom Svelte Flow nodes.
 */
export function setTimelineFlowContext(context: TimelineFlowContext): void {
  setContext(TIMELINE_FLOW_CONTEXT_KEY, context);
}

/**
 * Retrieves the TaskTimeline flow context from an ancestor component.
 */
export function getTimelineFlowContext(): Partial<TimelineFlowContext> {
  return (
    getContext<TimelineFlowContext | undefined>(TIMELINE_FLOW_CONTEXT_KEY) ?? {}
  );
}
