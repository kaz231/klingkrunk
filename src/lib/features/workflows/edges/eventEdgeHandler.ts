import EdgeConfig from "../components/EdgeConfig.svelte";
import WorkflowEventEdge from "../components/WorkflowEventEdge.svelte";
import { WORKFLOW_EDGE_TYPE } from "../nodes/shared.js";
import { EventEdgeService } from "./eventEdgeService.js";
import type { WorkflowEdgeHandler, WorkflowEventEdgeRecord } from "./shared.js";

/**
 * Edge handler for `workflow_event` transitions in the workflow graph.
 * Binds `WorkflowEventEdge.svelte` and `EdgeConfig.svelte` on top of
 * {@link EventEdgeService}.
 */
export class EventEdgeHandler
  extends EventEdgeService
  implements
    WorkflowEdgeHandler<
      WorkflowEventEdgeRecord,
      typeof WORKFLOW_EDGE_TYPE.EVENT
    >
{
  readonly canvasComponent = WorkflowEventEdge;
  readonly configComponent = EdgeConfig;
}

export const eventEdgeHandler = new EventEdgeHandler();
