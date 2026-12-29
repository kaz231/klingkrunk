import { getContext, setContext } from "svelte";
import type {
  WorkflowEdgeHandler,
  WorkflowEventEdgeRecord,
} from "./edges/shared.js";
import type { WorkflowAddTarget } from "./types.js";

const WORKFLOW_FLOW_CONTEXT_KEY = Symbol("workflow-flow-context");

export interface WorkflowFlowContext {
  readonly selectedNodeId: string | null;
  readonly hoveredNodeIds?: ReadonlySet<string>;
  readonly hoveredEdgeIds?: ReadonlySet<string>;
  readonly edgeHandler?: WorkflowEdgeHandler<WorkflowEventEdgeRecord>;
  onSelectNode?: (nodeId: string | null) => void;
  onOpenAddDialog?: (target: WorkflowAddTarget) => void;
  onRequestRemoveEdge?: (edgeLocalKey: number) => void;
  onEdgeLabelPointerEnter?: (edgeId: string) => void;
  onEdgeLabelPointerLeave?: (edgeId: string) => void;
}

export function setWorkflowFlowContext(
  ctx: WorkflowFlowContext,
): WorkflowFlowContext {
  return setContext(WORKFLOW_FLOW_CONTEXT_KEY, ctx);
}

export function getWorkflowFlowContext(): WorkflowFlowContext | undefined {
  return getContext<WorkflowFlowContext | undefined>(WORKFLOW_FLOW_CONTEXT_KEY);
}
