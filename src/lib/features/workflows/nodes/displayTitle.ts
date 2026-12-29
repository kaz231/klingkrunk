import { summarizeWorkflowStep } from "../steps/index.js";
import {
  WORKFLOW_GRAPH_NODE_TYPE,
  type WorkflowGraphNodeDraft,
  type WorkflowProjectLike,
  type WorkflowStepContext,
} from "../types.js";

/**
 * Returns the compact display title for any workflow graph node draft.
 */
export function getGraphNodeDisplayTitle(
  node: WorkflowGraphNodeDraft,
  opts: { project?: WorkflowProjectLike; context?: WorkflowStepContext } = {},
): string {
  if (node.nodeType === WORKFLOW_GRAPH_NODE_TYPE.START) {
    return String(node.label ?? "").trim() || "Input Task";
  }
  if (node.nodeType === WORKFLOW_GRAPH_NODE_TYPE.END) {
    return String(node.label ?? "").trim() || "End";
  }
  if (node.step) {
    return summarizeWorkflowStep(
      { ...node.step, label: node.label || node.step.label },
      opts,
    ).title;
  }
  return String(node.label ?? "").trim() || node.nodeKey;
}
