import type { GraphAction, GraphNodeHandler } from "$lib/shared/graph";
import type {
  WorkflowFormLike,
  WorkflowFormState,
  WorkflowGraphEdgeDraft,
  WorkflowGraphNodeDraft,
  WorkflowGraphNodeType,
  WorkflowLoopGroupDraft,
  WorkflowNodeEvent,
  WorkflowProjectLike,
  WorkflowStepAny,
  WorkflowStepContext,
  WorkflowStepSummary,
  WorkflowValidationIssue,
} from "../types.js";

export const WORKFLOW_NODE_TYPE = Object.freeze({
  START: "workflow_start",
  STEP: "workflow_step",
  END: "workflow_end",
  LOOP_GROUP: "workflow_loop_group",
} as const);

export type WorkflowNodeType =
  (typeof WORKFLOW_NODE_TYPE)[keyof typeof WORKFLOW_NODE_TYPE];

export const WORKFLOW_EDGE_TYPE = Object.freeze({
  EVENT: "workflow_event",
} as const);

export type WorkflowEdgeType =
  (typeof WORKFLOW_EDGE_TYPE)[keyof typeof WORKFLOW_EDGE_TYPE];

export const WORKFLOW_HANDLE = Object.freeze({
  TOP: "top",
  BOTTOM: "bottom",
  LEFT: "left",
  RIGHT: "right",
} as const);

export type WorkflowHandle =
  (typeof WORKFLOW_HANDLE)[keyof typeof WORKFLOW_HANDLE];

export interface WorkflowGraphLayout {
  readonly mainX: number;
  readonly startY: number;
  readonly stepWidth: number;
  readonly stepHeight: number;
  readonly startHeight: number;
  readonly endWidth: number;
  readonly endHeight: number;
  readonly verticalGap: number;
  readonly horizontalGap: number;
  readonly loopHeaderHeight: number;
  readonly loopPaddingTop: number;
  readonly loopPaddingX: number;
  readonly loopPaddingBottom: number;
  readonly loopBackMarginBottom: number;
  readonly loopInnerVerticalGap: number;
  readonly loopInnerHorizontalGap: number;
}

export const WORKFLOW_GRAPH_LAYOUT: Readonly<WorkflowGraphLayout> =
  Object.freeze({
    mainX: 0,
    startY: 0,
    stepWidth: 340,
    stepHeight: 100,
    startHeight: 100,
    endWidth: 260,
    endHeight: 84,
    verticalGap: 84,
    horizontalGap: 84,
    loopHeaderHeight: 52,
    loopPaddingTop: 18,
    loopPaddingX: 44,
    loopPaddingBottom: 28,
    loopBackMarginBottom: 56,
    loopInnerVerticalGap: 48,
    loopInnerHorizontalGap: 108,
  });

export const NODE_CANVAS_ID_PREFIX = "node:";

export function nodeCanvasId(nodeKey: string): string {
  return `${NODE_CANVAS_ID_PREFIX}${nodeKey}`;
}

export function parseNodeCanvasId(nodeId: string): string {
  return nodeId.startsWith(NODE_CANVAS_ID_PREFIX)
    ? nodeId.slice(NODE_CANVAS_ID_PREFIX.length)
    : nodeId;
}

export function loopGroupCanvasId(groupKey: string): string {
  return `loop_group:${groupKey}`;
}

export function edgeCanvasId(localKey: number | string): string {
  return `edge:${localKey}`;
}

export type StartNodeData = {
  nodeKey: string;
  label: string;
  branchTemplate: string;
  baseBranch: string;
  outgoingCount: number;
  isValid: boolean;
  validationError: string | null;
};

export type StepNodeData = {
  nodeKey: string;
  nodeType: WorkflowGraphNodeType;
  label: string;
  loopGroupKey: string | null;
  step: WorkflowStepAny;
  index: number;
  badge: string;
  outgoingCount: number;
  summary: WorkflowStepSummary;
  validationError: string | null;
};

export type EndNodeData = {
  nodeKey: string;
  label: string;
  incomingCount: number;
  isValid: boolean;
  validationError: string | null;
};

export type LoopGroupNodeData = {
  groupKey: string;
  label: string;
  iterationLimit: number | string;
  entryNodeKey: string;
  memberCount: number;
  isValid: boolean;
  validationError: string | null;
};

export type StepPatch = Record<string, unknown>;

export interface StartNodePatch {
  branchTemplate?: string;
  baseBranch?: string;
  label?: string;
}

export type LoopGroupPatch = Partial<
  Pick<WorkflowLoopGroupDraft, "label" | "iterationLimit" | "entryNodeKey">
>;

export interface WorkflowNodeActionCallbacks {
  readonly onUpdateStart?: (patch: StartNodePatch) => void;
  readonly onUpdateStep?: (nodeKey: string, patch: StepPatch) => void;
  readonly onUpdateEndLabel?: (nodeKey: string, label: string) => void;
  readonly onRemoveNode?: (nodeKey: string) => void;
  readonly onOpenAddBranch?: (sourceNodeKey: string) => void;
  readonly onAssignLoopGroup?: (
    nodeKey: string,
    groupKey: string | null,
  ) => void;
  readonly onCreateLoopGroupFromNode?: (entryNodeKey: string) => void;
  readonly onSelectLoopGroup?: (groupKey: string) => void;
  readonly onUpdateLoopGroup?: (
    groupKey: string,
    patch: LoopGroupPatch,
  ) => void;
  readonly onToggleLoopMember?: (
    groupKey: string,
    nodeKey: string,
    included: boolean,
  ) => void;
  readonly onRemoveLoopGroup?: (groupKey: string) => void;
  readonly onAddEdge?: (
    sourceNodeKey: string,
    event: WorkflowNodeEvent,
    targetNodeKey: string,
  ) => void;
  readonly onUpdateEdge?: (
    edgeLocalKey: number,
    patch: Partial<Pick<WorkflowGraphEdgeDraft, "event" | "targetNodeKey">>,
  ) => void;
  readonly onRemoveEdge?: (edgeLocalKey: number) => void;
}

export interface WorkflowNodeHandlerContext {
  readonly form?: WorkflowFormLike | null;
  readonly project?: WorkflowProjectLike;
  readonly stepContext?: WorkflowStepContext;
  readonly layout?: WorkflowGraphLayout;
  readonly actions?: WorkflowNodeActionCallbacks;
}

export interface WorkflowNodeConfigPropsInput<TData = unknown> {
  readonly data: TData;
  readonly form: WorkflowFormState;
  readonly project?: WorkflowProjectLike;
  readonly context?: WorkflowStepContext;
  readonly graphIssues?: readonly WorkflowValidationIssue[];
  readonly actions?: WorkflowNodeActionCallbacks;
}

export interface WorkflowNodeCanvasBuildInput<TData = unknown> {
  readonly data: TData;
  readonly form?: WorkflowFormLike | null;
  readonly stepIndex: number;
  readonly outgoingCount: number;
  readonly incomingCount: number;
  readonly memberCount: number;
  readonly validationError: string | null;
  readonly context?: WorkflowNodeHandlerContext;
}

export type WorkflowNodeAction<TData = unknown> = GraphAction<
  TData,
  WorkflowNodeHandlerContext
>;

export interface WorkflowNodeHandler<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  TData = any,
  TType extends WorkflowNodeType = WorkflowNodeType,
> extends GraphNodeHandler<TData, WorkflowNodeHandlerContext, TType> {
  readonly getDrawerTitle?: (
    data: TData,
    context: WorkflowNodeHandlerContext,
  ) => string;
  readonly toCanvasData?: (
    input: WorkflowNodeCanvasBuildInput<TData>,
  ) => unknown;
  readonly getConfigProps?: (
    input: WorkflowNodeConfigPropsInput<TData>,
  ) => Record<string, unknown>;
}

/**
 * Resolves the layout configuration from handler context, falling back to
 * {@link WORKFLOW_GRAPH_LAYOUT}.
 */
export function resolveWorkflowLayout(
  context?: WorkflowNodeHandlerContext,
): WorkflowGraphLayout {
  return context?.layout ?? WORKFLOW_GRAPH_LAYOUT;
}

/**
 * Formats a human-readable identifier for a workflow node in validation errors.
 */
export function describeWorkflowNode(node: WorkflowGraphNodeDraft): string {
  const label = String(node.label ?? node.step?.label ?? "").trim();
  return label || node.nodeKey;
}
