import { createGraphRegistry, type GraphRegistry } from "$lib/shared/graph";
import { eventEdgeHandler, type WorkflowEdgeHandler } from "../edges/index.js";
import {
  WORKFLOW_GRAPH_NODE_TYPE,
  type WorkflowGraphNodeType,
} from "../types.js";
import { endNodeHandler } from "./endNodeHandler.js";
import { loopGroupNodeHandler } from "./loopGroupNodeHandler.js";
import {
  WORKFLOW_EDGE_TYPE,
  WORKFLOW_NODE_TYPE,
  type WorkflowEdgeType,
  type WorkflowNodeHandler,
  type WorkflowNodeType,
} from "./shared.js";
import { startNodeHandler } from "./startNodeHandler.js";
import { stepNodeHandler } from "./stepNodeHandler.js";

export type WorkflowGraphRegistry = GraphRegistry<
  WorkflowNodeHandler,
  WorkflowEdgeHandler
>;

/**
 * Creates a fresh {@link GraphRegistry} pre-populated with all four workflow
 * node handlers (`workflow_start`, `workflow_step`, `workflow_end`,
 * `workflow_loop_group`) and the `workflow_event` edge handler.
 */
export function createWorkflowGraphRegistry(): WorkflowGraphRegistry {
  return createGraphRegistry<WorkflowNodeHandler, WorkflowEdgeHandler>({
    nodes: [
      startNodeHandler,
      stepNodeHandler,
      endNodeHandler,
      loopGroupNodeHandler,
    ],
    edges: [eventEdgeHandler],
  });
}

/**
 * Shared workflow graph registry containing all registered workflow node handlers.
 */
export const workflowGraphRegistry: WorkflowGraphRegistry =
  createWorkflowGraphRegistry();

/**
 * Maps a persisted/draft workflow node type (`start`, `end`, or any step type)
 * to its canvas handler type in {@link workflowGraphRegistry}.
 */
export function resolveWorkflowNodeHandlerType(
  nodeType: WorkflowGraphNodeType | string,
): WorkflowNodeType {
  if (nodeType === WORKFLOW_GRAPH_NODE_TYPE.START) {
    return WORKFLOW_NODE_TYPE.START;
  }
  if (nodeType === WORKFLOW_GRAPH_NODE_TYPE.END) {
    return WORKFLOW_NODE_TYPE.END;
  }
  return WORKFLOW_NODE_TYPE.STEP;
}

/**
 * Resolves the registered {@link WorkflowNodeHandler} for a draft workflow node type.
 */
export function getWorkflowNodeHandler(
  nodeType: WorkflowGraphNodeType | string,
): WorkflowNodeHandler {
  return workflowGraphRegistry.getNodeHandler(
    resolveWorkflowNodeHandlerType(nodeType),
  );
}

/**
 * Resolves the registered {@link WorkflowEdgeHandler} for a workflow edge type,
 * defaulting to {@link WORKFLOW_EDGE_TYPE.EVENT}.
 */
export function getWorkflowEdgeHandler(
  edgeType: WorkflowEdgeType | string = WORKFLOW_EDGE_TYPE.EVENT,
): WorkflowEdgeHandler {
  return workflowGraphRegistry.getEdgeHandler(edgeType);
}
