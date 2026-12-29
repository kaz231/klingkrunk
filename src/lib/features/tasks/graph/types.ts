import type { GraphEdge, GraphNode } from "$lib/shared/graph";
import type {
  LoopExitStatus,
  TimelineLoopGroupRun,
  TimelineModel,
  TimelineStepLike,
  TimelineTelemetryLike,
} from "../timeline.js";
import type { Task } from "../types.js";

export const START_NODE_ID = "task_start";
export const ARCHIVE_NODE_ID = "archive_step";

export const TIMELINE_NODE_TYPE = Object.freeze({
  START: "task_start",
  STEP: "timeline_step",
  SLACK_NOTIFICATION: "slack_notification",
  ISSUE_UPDATE: "issue_update",
  LOOP_GROUP: "loop_group",
  END: "workflow_end",
  ARCHIVE: "archive_step",
} as const);

export type TimelineNodeType =
  (typeof TIMELINE_NODE_TYPE)[keyof typeof TIMELINE_NODE_TYPE];

export const TIMELINE_EDGE_TYPE = Object.freeze({
  SEQUENCE: "sequence",
  EVENT: "event",
  NOTIFICATION: "notification",
  ARCHIVE: "archive",
} as const);

export type TimelineEdgeType =
  (typeof TIMELINE_EDGE_TYPE)[keyof typeof TIMELINE_EDGE_TYPE];

export const TIMELINE_HANDLE = Object.freeze({
  TOP: "top",
  BOTTOM: "bottom",
  LEFT: "left",
  RIGHT: "right",
} as const);

export type TimelineHandle =
  (typeof TIMELINE_HANDLE)[keyof typeof TIMELINE_HANDLE];

export const TIMELINE_EDGE_MARKER = Object.freeze({
  type: "arrowclosed" as const,
  width: 16,
  height: 16,
});

export interface TimelineGraphLayout {
  mainX: number;
  startY: number;
  startWidth: number;
  startHeight: number;
  stepWidth: number;
  stepHeight: number;
  prStepExtraHeight: number;
  verticalGap: number;
  horizontalGap: number;
  notifyWidth: number;
  notifyHeight: number;
  branchHorizontalGap: number;
  branchVerticalGap: number;
  loopHeaderHeight: number;
  loopPaddingX: number;
  loopPaddingTop: number;
  loopPaddingBottom: number;
  loopStepGapY: number;
  loopIterGapX: number;
  loopEmptyBodyHeight: number;
  endWidth: number;
  endHeight: number;
  archiveWidth: number;
  archiveHeight: number;
}

export const TIMELINE_GRAPH_LAYOUT: Readonly<TimelineGraphLayout> =
  Object.freeze({
    mainX: 0,
    startY: 0,
    startWidth: 360,
    startHeight: 88,
    stepWidth: 360,
    stepHeight: 120,
    prStepExtraHeight: 0,
    verticalGap: 64,
    horizontalGap: 64,
    notifyWidth: 300,
    notifyHeight: 64,
    branchHorizontalGap: 48,
    branchVerticalGap: 40,
    loopHeaderHeight: 52,
    loopPaddingX: 24,
    loopPaddingTop: 20,
    loopPaddingBottom: 24,
    loopStepGapY: 56,
    loopIterGapX: 72,
    loopEmptyBodyHeight: 64,
    endWidth: 260,
    endHeight: 76,
    archiveWidth: 360,
    archiveHeight: 104,
  });

export const TIMELINE_FLOW_LAYOUT: Readonly<TimelineGraphLayout> =
  Object.freeze({
    mainX: 0,
    startY: 0,
    startWidth: 540,
    startHeight: 96,
    stepWidth: 540,
    stepHeight: 148,
    prStepExtraHeight: 96,
    verticalGap: 68,
    horizontalGap: 72,
    notifyWidth: 360,
    notifyHeight: 72,
    branchHorizontalGap: 56,
    branchVerticalGap: 36,
    loopHeaderHeight: 56,
    loopPaddingX: 28,
    loopPaddingTop: 24,
    loopPaddingBottom: 28,
    loopStepGapY: 64,
    loopIterGapX: 88,
    loopEmptyBodyHeight: 72,
    endWidth: 300,
    endHeight: 84,
    archiveWidth: 540,
    archiveHeight: 112,
  });

export interface TimelineStartNodeData {
  task: Task | Record<string, unknown> | null;
  issueKey: string;
  issueSummary: string;
  issueProvider: string;
}

export interface TimelineStepNodeData {
  step: TimelineStepLike | Record<string, unknown>;
  stepKey: string;
  nodeKey?: string;
  telemetry: TimelineTelemetryLike | unknown | null;
  iterationNumber?: number | null;
  loopGroupKey?: string | null;
  loopContainerId?: string | null;
  prEventStep?: TimelineStepLike | null;
  isWorktree: boolean;
  isPrStep: boolean;
}

export interface TimelineSidekickNodeData {
  step: TimelineStepLike | Record<string, unknown>;
  stepKey: string;
  parentStepKey: string;
}

export interface TimelineLoopGroupNodeData {
  loopGroup: TimelineLoopGroupRun;
  step: TimelineStepLike | null;
  stepKey: string;
  groupKey: string;
  label: string;
  iterationCount: number;
  iterationLimit: number;
  exitStatus: LoopExitStatus;
  exitLabel: string;
  duration: string;
  totalCost: number;
}

export interface TimelineEndNodeData {
  nodeKey: string;
  label: string;
  reachedStatus: "completed" | "failed";
  reachedFromRunIds: string[];
}

export interface TimelineArchiveNodeData {
  task: Task | Record<string, unknown> | null;
  isArchived: boolean;
  isPrMerged: boolean;
}

export type TimelineNodeData =
  | TimelineStartNodeData
  | TimelineStepNodeData
  | TimelineSidekickNodeData
  | TimelineLoopGroupNodeData
  | TimelineEndNodeData
  | TimelineArchiveNodeData;

export interface TimelineEventEdgeData {
  event?: string;
  eventLabel?: string;
  sourceNodeKey?: string;
  targetNodeKey?: string;
  prEventStep?: TimelineStepLike | null;
  [key: string]: unknown;
}

export type TimelineEdgeData = TimelineEventEdgeData | Record<string, unknown>;

export interface TimelineGraphContext {
  readonly layout: TimelineGraphLayout;
  readonly task?: Task | Record<string, unknown> | null;
  readonly selectedStepKey?: string | null;
  readonly isTaskSelected?: boolean;
}

export interface TimelineGraphNode
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  extends Omit<GraphNode<Record<string, any>>, "type" | "parentId"> {
  type: TimelineNodeType;
  parentId?: string | null;
}

export interface TimelineGraphEdge extends Omit<
  GraphEdge<Record<string, unknown>>,
  "type"
> {
  type: TimelineEdgeType;
  sourceHandle: TimelineHandle;
  targetHandle: TimelineHandle;
  animated: boolean;
  markerEnd: { type: "arrowclosed"; width: number; height: number };
  class: string;
}

export interface TimelineGraphBounds {
  width: number;
  height: number;
}

export interface TimelineGraphResult {
  nodes: TimelineGraphNode[];
  edges: TimelineGraphEdge[];
  bounds: TimelineGraphBounds;
}

export interface BuildTimelineGraphResult extends TimelineGraphResult {
  model: TimelineModel;
}

export interface LayoutTimelineGraphOptions {
  task?: Task | Record<string, unknown> | null;
  telemetryByStep?: Record<
    string,
    TimelineTelemetryLike | null | undefined
  > | null;
  layout?: Partial<TimelineGraphLayout> | null;
}

export interface BuildTimelineGraphParams {
  task?: Task | Record<string, unknown> | null;
  steps?: TimelineStepLike[] | null;
  telemetryByStep?: Record<
    string,
    TimelineTelemetryLike | null | undefined
  > | null;
  prDetails?: { state?: string | null } | null;
  layout?: Partial<TimelineGraphLayout> | null;
}
