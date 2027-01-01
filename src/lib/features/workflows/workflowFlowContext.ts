import { getContext, setContext } from "svelte";
import type {
  GraphEdgePath,
  GraphInput,
  GraphService,
} from "$lib/shared/graph";
import type { WorkflowNodeHandlerContext } from "./nodes/shared.js";
import type {
  WorkflowGraphEdgeDraft,
  WorkflowGraphNodeDraft,
  WorkflowLoopGroupDraft,
} from "./types.js";

const WORKFLOW_FLOW_CONTEXT_KEY = Symbol("workflow-flow-context");

export type WorkflowFlowGraphService = GraphService<
  WorkflowGraphNodeDraft | WorkflowLoopGroupDraft,
  WorkflowGraphEdgeDraft,
  WorkflowNodeHandlerContext
>;

export type WorkflowFlowGraphInput = GraphInput<
  WorkflowGraphNodeDraft | WorkflowLoopGroupDraft,
  WorkflowGraphEdgeDraft
>;

export interface WorkflowFlowContext {
  readonly graphService?: WorkflowFlowGraphService;
  readonly graphInput?: WorkflowFlowGraphInput;
  readonly handlerContext?: WorkflowNodeHandlerContext;
  readonly selectedElementId: string | null;
  readonly hoveredNodeIds?: ReadonlySet<string>;
  readonly hoveredEdgeIds?: ReadonlySet<string>;
  readonly routedEdgePaths?: ReadonlyMap<string, GraphEdgePath>;
  selectElement?: (elementId: string | null) => void;
  openAddOptions?: (sourceNodeId: string, defaultTriggerId?: string) => void;
  enterEdgeLabel?: (edgeId: string) => void;
  leaveEdgeLabel?: (edgeId: string) => void;
}

export function setWorkflowFlowContext(
  ctx: WorkflowFlowContext,
): WorkflowFlowContext {
  return setContext(WORKFLOW_FLOW_CONTEXT_KEY, ctx);
}

export function getWorkflowFlowContext(): WorkflowFlowContext | undefined {
  return getContext<WorkflowFlowContext | undefined>(WORKFLOW_FLOW_CONTEXT_KEY);
}
