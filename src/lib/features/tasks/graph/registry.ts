import {
  createGraphRegistry,
  createGraphService,
  type GraphEdgeHandler,
  type GraphNodeHandler,
  type GraphRegistry,
  type GraphService,
} from "$lib/shared/graph";
import { TIMELINE_EDGE_HANDLERS } from "./edgeHandlers.js";
import { TIMELINE_NODE_HANDLERS } from "./nodeHandlers.js";
import {
  TIMELINE_GRAPH_LAYOUT,
  type TimelineEdgeData,
  type TimelineGraphContext,
} from "./types.js";

export type TimelineRegisteredNodeHandler = GraphNodeHandler<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  any,
  TimelineGraphContext
>;
export type TimelineRegisteredEdgeHandler = GraphEdgeHandler<
  TimelineEdgeData,
  TimelineGraphContext
>;

export type TimelineGraphRegistry = GraphRegistry<
  TimelineRegisteredNodeHandler,
  TimelineRegisteredEdgeHandler
>;

export type TimelineGraphService = GraphService<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  any,
  TimelineEdgeData,
  TimelineGraphContext
>;

/**
 * Creates a {@link GraphRegistry} populated with all timeline node and edge handlers.
 */
export function createTimelineGraphRegistry(): TimelineGraphRegistry {
  return createGraphRegistry<
    TimelineRegisteredNodeHandler,
    TimelineRegisteredEdgeHandler
  >({
    nodes: [...TIMELINE_NODE_HANDLERS],
    edges: [...TIMELINE_EDGE_HANDLERS],
  });
}

/**
 * Creates a read-only {@link GraphService} backed by the timeline graph registry.
 */
export function createTimelineGraphService(
  registry: TimelineGraphRegistry = timelineGraphRegistry,
): TimelineGraphService {
  const defaultContext: TimelineGraphContext = {
    layout: TIMELINE_GRAPH_LAYOUT,
    task: null,
  };
  return createGraphService({
    registry,
    editable: false,
    defaultContext,
  });
}

export const timelineGraphRegistry = createTimelineGraphRegistry();
export const timelineGraphService = createTimelineGraphService(
  timelineGraphRegistry,
);
