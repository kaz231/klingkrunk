import { isRecord } from "$lib/shared/guards.js";
import {
  createGraphValidationResult,
  GRAPH_LAYOUT_DIRECTION,
  resolveDefaultNodeHighlight,
  type GraphAction,
  type GraphContainerLayoutConfig,
  type GraphNodeCanvasComponent,
  type GraphNodeHandler,
  type GraphNodeHighlightInput,
  type GraphNodeHighlightState,
  type GraphNodeMetadata,
  type GraphSize,
  type GraphValidationResult,
} from "$lib/shared/graph";
import TimelineArchiveStep from "../components/timeline/TimelineArchiveStep.svelte";
import TimelineEndNode from "../components/timeline/TimelineEndNode.svelte";
import TimelineIssueUpdateNode from "../components/timeline/TimelineIssueUpdateNode.svelte";
import TimelineLoopGroupNode from "../components/timeline/TimelineLoopGroupNode.svelte";
import TimelineSlackNode from "../components/timeline/TimelineSlackNode.svelte";
import TimelineStartNode from "../components/timeline/TimelineStartNode.svelte";
import TimelineStepCard from "../components/timeline/TimelineStepCard.svelte";
import { STEP_TYPE_CREATE_PR } from "../timeline.js";
import { measureLoopGroupUnit } from "./layoutHelpers.js";
import {
  TIMELINE_GRAPH_LAYOUT,
  TIMELINE_NODE_TYPE,
  type TimelineArchiveNodeData,
  type TimelineEndNodeData,
  type TimelineGraphContext,
  type TimelineGraphLayout,
  type TimelineLoopGroupNodeData,
  type TimelineSidekickNodeData,
  type TimelineStartNodeData,
  type TimelineStepNodeData,
} from "./types.js";

function resolveLayout(context?: TimelineGraphContext): TimelineGraphLayout {
  return context?.layout ?? TIMELINE_GRAPH_LAYOUT;
}

function validateStepPayload(
  data: unknown,
  label: string,
): GraphValidationResult {
  if (!isRecord(data) || !isRecord(data.step)) {
    return createGraphValidationResult([
      {
        message: `${label} requires a step payload.`,
        field: "step",
      },
    ]);
  }
  return createGraphValidationResult();
}

function resolveStepTitle(
  data: { step?: unknown; stepKey?: unknown } | null | undefined,
  fallback: string,
): string {
  if (
    isRecord(data) &&
    isRecord(data.step) &&
    typeof data.step.title === "string"
  ) {
    const trimmed = data.step.title.trim();
    if (trimmed) return trimmed;
  }
  if (
    isRecord(data) &&
    typeof data.stepKey === "string" &&
    data.stepKey.trim()
  ) {
    return data.stepKey.trim();
  }
  return fallback;
}

function resolveStepHighlight(
  input: GraphNodeHighlightInput<{
    step?: { step_key?: string | null } | Record<string, unknown> | null;
  }>,
  context?: TimelineGraphContext,
): GraphNodeHighlightState {
  const base = resolveDefaultNodeHighlight(input);
  const stepKey =
    isRecord(input.data) && isRecord(input.data.step)
      ? input.data.step.step_key
      : undefined;
  const isSelected =
    base.isSelected ||
    (typeof context?.selectedStepKey === "string" &&
      context.selectedStepKey === stepKey);
  return {
    ...base,
    isSelected,
    isHighlighted: isSelected || base.isHovered || base.isConnected,
  };
}

/**
 * Node handler for the timeline root task start card (`task_start`).
 */
export class TimelineStartNodeHandler implements GraphNodeHandler<
  TimelineStartNodeData,
  TimelineGraphContext,
  typeof TIMELINE_NODE_TYPE.START
> {
  readonly type = TIMELINE_NODE_TYPE.START;
  readonly isRoot = true;
  readonly canBeOrphaned = false;
  readonly metadata: GraphNodeMetadata = Object.freeze({
    label: "Task Start",
    description: "Entry task context for the execution timeline",
    category: "flow",
  });
  readonly canvasComponent: GraphNodeCanvasComponent = TimelineStartNode;

  getTitle(data: TimelineStartNodeData): string {
    const key = typeof data?.issueKey === "string" ? data.issueKey.trim() : "";
    const summary =
      typeof data?.issueSummary === "string" ? data.issueSummary.trim() : "";
    return key || summary || "Task start";
  }

  getLayoutSize(
    _data: TimelineStartNodeData,
    context: TimelineGraphContext,
  ): GraphSize {
    const layout = resolveLayout(context);
    return { width: layout.startWidth, height: layout.startHeight };
  }

  validate(data: TimelineStartNodeData): GraphValidationResult {
    return isRecord(data)
      ? createGraphValidationResult()
      : createGraphValidationResult([
          { message: "Start node data must be an object." },
        ]);
  }

  getActions(): readonly GraphAction<
    TimelineStartNodeData,
    TimelineGraphContext
  >[] {
    return [];
  }

  getHighlightState(
    input: GraphNodeHighlightInput<TimelineStartNodeData>,
    context: TimelineGraphContext,
  ): GraphNodeHighlightState {
    const base = resolveDefaultNodeHighlight(input);
    const isSelected = base.isSelected || Boolean(context?.isTaskSelected);
    return {
      ...base,
      isSelected,
      isHighlighted: isSelected || base.isHovered || base.isConnected,
    };
  }
}

/**
 * Node handler for workflow, worktree, and sub-workflow execution step cards (`timeline_step`).
 */
export class TimelineStepNodeHandler implements GraphNodeHandler<
  TimelineStepNodeData,
  TimelineGraphContext,
  typeof TIMELINE_NODE_TYPE.STEP
> {
  readonly type = TIMELINE_NODE_TYPE.STEP;
  readonly metadata: GraphNodeMetadata = Object.freeze({
    label: "Timeline Step",
    description: "Workflow, worktree, or sub-workflow execution step",
    category: "step",
  });
  readonly canvasComponent: GraphNodeCanvasComponent = TimelineStepCard;

  getTitle(data: TimelineStepNodeData): string {
    return resolveStepTitle(data, "Timeline step");
  }

  getLayoutSize(
    data: TimelineStepNodeData,
    context: TimelineGraphContext,
  ): GraphSize {
    const layout = resolveLayout(context);
    const stepType = isRecord(data?.step) ? data.step.step_type : undefined;
    const isPrStep =
      Boolean(data?.isPrStep) || stepType === STEP_TYPE_CREATE_PR;
    const hasPrUrl = Boolean(isRecord(context?.task) && context.task.pr_url);
    return {
      width: layout.stepWidth,
      height:
        layout.stepHeight +
        (isPrStep && hasPrUrl ? layout.prStepExtraHeight : 0),
    };
  }

  validate(data: TimelineStepNodeData): GraphValidationResult {
    return validateStepPayload(data, "Timeline step node");
  }

  getActions(): readonly GraphAction<
    TimelineStepNodeData,
    TimelineGraphContext
  >[] {
    return [];
  }

  getHighlightState(
    input: GraphNodeHighlightInput<TimelineStepNodeData>,
    context: TimelineGraphContext,
  ): GraphNodeHighlightState {
    return resolveStepHighlight(input, context);
  }
}

abstract class BaseTimelineSidekickNodeHandler<
  TType extends string,
> implements GraphNodeHandler<
  TimelineSidekickNodeData,
  TimelineGraphContext,
  TType
> {
  abstract readonly type: TType;
  abstract readonly metadata: GraphNodeMetadata;
  abstract readonly canvasComponent: GraphNodeCanvasComponent;
  protected abstract readonly defaultTitle: string;

  getTitle(data: TimelineSidekickNodeData): string {
    return resolveStepTitle(data, this.defaultTitle);
  }

  getLayoutSize(
    _data: TimelineSidekickNodeData,
    context: TimelineGraphContext,
  ): GraphSize {
    const layout = resolveLayout(context);
    return { width: layout.notifyWidth, height: layout.notifyHeight };
  }

  validate(data: TimelineSidekickNodeData): GraphValidationResult {
    return validateStepPayload(data, `${this.metadata.label} node`);
  }

  getActions(): readonly GraphAction<
    TimelineSidekickNodeData,
    TimelineGraphContext
  >[] {
    return [];
  }

  getHighlightState(
    input: GraphNodeHighlightInput<TimelineSidekickNodeData>,
    context: TimelineGraphContext,
  ): GraphNodeHighlightState {
    return resolveStepHighlight(input, context);
  }
}

/**
 * Node handler for Slack notification sidekick cards (`slack_notification`).
 */
export class TimelineSlackNodeHandler extends BaseTimelineSidekickNodeHandler<
  typeof TIMELINE_NODE_TYPE.SLACK_NOTIFICATION
> {
  readonly type = TIMELINE_NODE_TYPE.SLACK_NOTIFICATION;
  readonly metadata: GraphNodeMetadata = Object.freeze({
    label: "Slack Notification",
    description: "Sidekick Slack notification step",
    category: "sidekick",
  });
  readonly canvasComponent: GraphNodeCanvasComponent = TimelineSlackNode;
  protected readonly defaultTitle = "Slack notification";
}

/**
 * Node handler for issue update sidekick cards (`issue_update`).
 */
export class TimelineIssueUpdateNodeHandler extends BaseTimelineSidekickNodeHandler<
  typeof TIMELINE_NODE_TYPE.ISSUE_UPDATE
> {
  readonly type = TIMELINE_NODE_TYPE.ISSUE_UPDATE;
  readonly metadata: GraphNodeMetadata = Object.freeze({
    label: "Issue Update",
    description: "Sidekick issue status or comment update step",
    category: "sidekick",
  });
  readonly canvasComponent: GraphNodeCanvasComponent = TimelineIssueUpdateNode;
  protected readonly defaultTitle = "Issue update";
}

/**
 * Node handler for loop group container nodes (`loop_group`).
 */
export class TimelineLoopGroupNodeHandler implements GraphNodeHandler<
  TimelineLoopGroupNodeData,
  TimelineGraphContext,
  typeof TIMELINE_NODE_TYPE.LOOP_GROUP
> {
  readonly type = TIMELINE_NODE_TYPE.LOOP_GROUP;
  readonly isContainer = true;
  readonly metadata: GraphNodeMetadata = Object.freeze({
    label: "Loop Group",
    description: "Container grouping repeated workflow loop iterations",
    category: "container",
  });
  readonly canvasComponent: GraphNodeCanvasComponent = TimelineLoopGroupNode;

  getTitle(data: TimelineLoopGroupNodeData): string {
    const label = typeof data?.label === "string" ? data.label.trim() : "";
    const groupKey =
      typeof data?.groupKey === "string" ? data.groupKey.trim() : "";
    return label || groupKey || "Loop group";
  }

  getLayoutSize(
    data: TimelineLoopGroupNodeData,
    context: TimelineGraphContext,
  ): GraphSize {
    const layout = resolveLayout(context);
    const measured = measureLoopGroupUnit(
      data?.loopGroup,
      context?.task ?? null,
      layout,
    );
    return { width: measured.width, height: measured.height };
  }

  getContainerLayoutConfig(
    _data: TimelineLoopGroupNodeData,
    context: TimelineGraphContext,
  ): Partial<GraphContainerLayoutConfig> {
    const layout = resolveLayout(context);
    return {
      direction: GRAPH_LAYOUT_DIRECTION.HORIZONTAL,
      headerHeight: layout.loopHeaderHeight,
      paddingTop: layout.loopPaddingTop,
      paddingX: layout.loopPaddingX,
      paddingBottom: layout.loopPaddingBottom,
      innerHorizontalGap: layout.loopIterGapX,
      innerVerticalGap: layout.loopStepGapY,
    };
  }

  validate(data: TimelineLoopGroupNodeData): GraphValidationResult {
    if (
      !isRecord(data) ||
      typeof data.groupKey !== "string" ||
      !data.groupKey.trim()
    ) {
      return createGraphValidationResult([
        {
          message: "Loop group node requires a non-empty groupKey.",
          field: "groupKey",
        },
      ]);
    }
    return createGraphValidationResult();
  }

  getActions(): readonly GraphAction<
    TimelineLoopGroupNodeData,
    TimelineGraphContext
  >[] {
    return [];
  }

  getHighlightState(
    input: GraphNodeHighlightInput<TimelineLoopGroupNodeData>,
    context: TimelineGraphContext,
  ): GraphNodeHighlightState {
    return resolveStepHighlight(input, context);
  }
}

/**
 * Node handler for reached terminal end nodes (`workflow_end`).
 */
export class TimelineEndNodeHandler implements GraphNodeHandler<
  TimelineEndNodeData,
  TimelineGraphContext,
  typeof TIMELINE_NODE_TYPE.END
> {
  readonly type = TIMELINE_NODE_TYPE.END;
  readonly canBridgeOnRemove = false;
  readonly metadata: GraphNodeMetadata = Object.freeze({
    label: "Workflow End",
    description: "Reached terminal node in the workflow execution graph",
    category: "flow",
  });
  readonly canvasComponent: GraphNodeCanvasComponent = TimelineEndNode;

  getTitle(data: TimelineEndNodeData): string {
    const label = typeof data?.label === "string" ? data.label.trim() : "";
    const nodeKey =
      typeof data?.nodeKey === "string" ? data.nodeKey.trim() : "";
    return label || nodeKey || "End";
  }

  getLayoutSize(
    _data: TimelineEndNodeData,
    context: TimelineGraphContext,
  ): GraphSize {
    const layout = resolveLayout(context);
    return { width: layout.endWidth, height: layout.endHeight };
  }

  validate(data: TimelineEndNodeData): GraphValidationResult {
    if (
      !isRecord(data) ||
      typeof data.nodeKey !== "string" ||
      !data.nodeKey.trim()
    ) {
      return createGraphValidationResult([
        {
          message: "End node requires a non-empty nodeKey.",
          field: "nodeKey",
        },
      ]);
    }
    return createGraphValidationResult();
  }

  getActions(): readonly GraphAction<
    TimelineEndNodeData,
    TimelineGraphContext
  >[] {
    return [];
  }
}

/**
 * Node handler for the final task archive and worktree cleanup card (`archive_step`).
 */
export class TimelineArchiveNodeHandler implements GraphNodeHandler<
  TimelineArchiveNodeData,
  TimelineGraphContext,
  typeof TIMELINE_NODE_TYPE.ARCHIVE
> {
  readonly type = TIMELINE_NODE_TYPE.ARCHIVE;
  readonly canBridgeOnRemove = false;
  readonly metadata: GraphNodeMetadata = Object.freeze({
    label: "Archive Step",
    description: "Final task archive and worktree removal step",
    category: "flow",
  });
  readonly canvasComponent: GraphNodeCanvasComponent = TimelineArchiveStep;

  getTitle(data: TimelineArchiveNodeData): string {
    return data?.isArchived ? "Task archived & worktree removed" : "PR merged";
  }

  getLayoutSize(
    _data: TimelineArchiveNodeData,
    context: TimelineGraphContext,
  ): GraphSize {
    const layout = resolveLayout(context);
    return { width: layout.archiveWidth, height: layout.archiveHeight };
  }

  validate(data: TimelineArchiveNodeData): GraphValidationResult {
    return isRecord(data)
      ? createGraphValidationResult()
      : createGraphValidationResult([
          { message: "Archive node data must be an object." },
        ]);
  }

  getActions(): readonly GraphAction<
    TimelineArchiveNodeData,
    TimelineGraphContext
  >[] {
    return [];
  }
}

export const timelineStartNodeHandler = new TimelineStartNodeHandler();
export const timelineStepNodeHandler = new TimelineStepNodeHandler();
export const timelineSlackNodeHandler = new TimelineSlackNodeHandler();
export const timelineIssueUpdateNodeHandler =
  new TimelineIssueUpdateNodeHandler();
export const timelineLoopGroupNodeHandler = new TimelineLoopGroupNodeHandler();
export const timelineEndNodeHandler = new TimelineEndNodeHandler();
export const timelineArchiveNodeHandler = new TimelineArchiveNodeHandler();

export const TIMELINE_NODE_HANDLERS = Object.freeze([
  timelineStartNodeHandler,
  timelineStepNodeHandler,
  timelineSlackNodeHandler,
  timelineIssueUpdateNodeHandler,
  timelineLoopGroupNodeHandler,
  timelineEndNodeHandler,
  timelineArchiveNodeHandler,
] as const);
