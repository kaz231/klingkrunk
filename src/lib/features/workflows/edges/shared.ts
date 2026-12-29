import type { GraphAction, GraphEdgeHandler } from "$lib/shared/graph";
import {
  edgeCanvasId,
  WORKFLOW_EDGE_TYPE,
  type WorkflowEdgeType,
  type WorkflowNodeActionCallbacks,
} from "../nodes/shared.js";
import type {
  WorkflowFormLike,
  WorkflowFormState,
  WorkflowGraphEdgeDraft,
  WorkflowGraphNodeDraft,
  WorkflowLoopGroupDraft,
  WorkflowNodeEvent,
  WorkflowProjectLike,
  WorkflowStepContext,
  WorkflowValidationIssue,
} from "../types.js";

export { edgeCanvasId, WORKFLOW_EDGE_TYPE, type WorkflowEdgeType };

/**
 * Canvas payload attached to each rendered `workflow_event` edge.
 */
export type WorkflowEventEdgeData = {
  localKey: number;
  sourceNodeKey: string;
  targetNodeKey: string;
  event: WorkflowNodeEvent;
  eventLabel: string;
  isLoopBack: boolean;
  isExit: boolean;
  isValid: boolean;
  parallelIndex: number;
  parallelCount: number;
  sourceSlotIndex: number;
  sourceSlotCount: number;
  sourceOffset: number;
  targetSlotIndex: number;
  targetSlotCount: number;
  targetOffset: number;
  stepPosition: number;
  labelOffsetX: number;
  labelOffsetY: number;
  loopBackClearance: number;
  loopBackLaneIndex: number;
  loopSkipArcHeight: number;
};

/**
 * Edge record accepted by workflow event edge handler operations (both draft
 * edges in form state and enriched canvas edge data).
 */
export type WorkflowEventEdgeRecord = WorkflowGraphEdgeDraft &
  Partial<WorkflowEventEdgeData>;

/**
 * Mutable fields supported when updating a workflow event edge.
 */
export type EdgePatch = Partial<
  Pick<WorkflowGraphEdgeDraft, "sourceNodeKey" | "event" | "targetNodeKey">
>;

/**
 * Impact summary produced before removing an edge from a workflow form.
 */
export interface EdgeRemovalPlan {
  edge: WorkflowGraphEdgeDraft | null;
  removedNodes: WorkflowGraphNodeDraft[];
  nodes: WorkflowGraphNodeDraft[];
  edges: WorkflowGraphEdgeDraft[];
  loopGroups: WorkflowLoopGroupDraft[];
}

export type WorkflowEdgeActionCallbacks = Pick<
  WorkflowNodeActionCallbacks,
  "onUpdateEdge" | "onRemoveEdge"
>;

export interface WorkflowEdgeHandlerContext {
  readonly form?: WorkflowFormLike | null;
  readonly project?: WorkflowProjectLike;
  readonly stepContext?: WorkflowStepContext;
  readonly actions?: WorkflowEdgeActionCallbacks;
}

export interface WorkflowEdgeConfigPropsInput<TData = WorkflowEventEdgeRecord> {
  readonly data: TData;
  readonly form: WorkflowFormState;
  readonly project?: WorkflowProjectLike;
  readonly context?: WorkflowStepContext;
  readonly graphIssues?: readonly WorkflowValidationIssue[];
  readonly actions?: WorkflowEdgeActionCallbacks;
}

export type WorkflowEdgeAction<TData = WorkflowEventEdgeRecord> = GraphAction<
  TData,
  WorkflowEdgeHandlerContext
>;

export interface WorkflowEdgeHandler<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  TData = any,
  TType extends WorkflowEdgeType = WorkflowEdgeType,
> extends GraphEdgeHandler<TData, WorkflowEdgeHandlerContext, TType> {
  readonly getEventLabel: (
    edgeOrEvent: TData | WorkflowNodeEvent | string | null | undefined,
  ) => string;
  readonly formatLabel: (data: TData | null | undefined) => string;
  readonly getDrawerTitle?: (
    data: TData,
    context: WorkflowEdgeHandlerContext,
  ) => string;
  readonly getConfigProps?: (
    input: WorkflowEdgeConfigPropsInput<TData>,
  ) => Record<string, unknown>;
}
