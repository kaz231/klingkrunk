import { isRecord } from "$lib/shared/guards.js";
import {
  createGraphValidationResult,
  EDGE_ROUTER_CORNER_RADIUS,
  resolveDefaultEdgeHighlight,
  routeSingleEdgeWithLibavoid,
  type GraphAction,
  type GraphEdgeCanvasComponent,
  type GraphEdgeHandler,
  type GraphEdgeHighlightInput,
  type GraphEdgeHighlightState,
  type GraphEdgeLayoutHints,
  type GraphEdgeLayoutHintsInput,
  type GraphEdgeMetadata,
  type GraphEdgePath,
  type GraphEdgePathInput,
  type GraphValidationResult,
} from "$lib/shared/graph";
import TimelineEventEdge from "../components/timeline/TimelineEventEdge.svelte";
import {
  TIMELINE_EDGE_TYPE,
  TIMELINE_HANDLE,
  type TimelineEdgeData,
  type TimelineEdgeType,
  type TimelineEventEdgeData,
  type TimelineGraphContext,
} from "./types.js";

function resolveTimelineObstacleId<TData>(
  edgeId: string | undefined,
  data: TData | undefined,
  role: "source" | "target",
): string | undefined {
  if (isRecord(data)) {
    const key = role === "source" ? data.sourceNodeKey : data.targetNodeKey;
    if (typeof key === "string" && key.trim()) {
      return key.trim();
    }
  }
  if (!edgeId) return undefined;
  const arrowIdx = edgeId.indexOf("->");
  if (arrowIdx === -1) return undefined;
  if (role === "target") {
    return edgeId.slice(arrowIdx + 2) || undefined;
  }
  const prefix = edgeId.slice(0, arrowIdx);
  const lastColon = prefix.lastIndexOf(":");
  return lastColon !== -1
    ? prefix.slice(lastColon + 1) || undefined
    : undefined;
}

function routeTimelineEdgePath<TData>(
  input: GraphEdgePathInput<TData>,
  edgeType: TimelineEdgeType,
): GraphEdgePath {
  if (input.routedPath) {
    return {
      path: input.routedPath.path,
      labelX: input.routedPath.labelX,
      labelY: input.routedPath.labelY,
    };
  }

  const obstacles = input.obstacles ?? [];
  const rawSourceId = resolveTimelineObstacleId(
    input.edgeId,
    input.data,
    "source",
  );
  const rawTargetId = resolveTimelineObstacleId(
    input.edgeId,
    input.data,
    "target",
  );
  const sourceId =
    rawSourceId && obstacles.some((o) => o.id === rawSourceId)
      ? rawSourceId
      : undefined;
  const targetId =
    rawTargetId && obstacles.some((o) => o.id === rawTargetId)
      ? rawTargetId
      : undefined;

  const routed = routeSingleEdgeWithLibavoid(
    {
      id: input.edgeId ?? `timeline-edge:${edgeType}`,
      sourceId,
      targetId,
      sourceX: input.sourceX,
      sourceY: input.sourceY,
      targetX: input.targetX,
      targetY: input.targetY,
      sourcePosition: input.sourcePosition,
      targetPosition: input.targetPosition,
      cornerRadius: EDGE_ROUTER_CORNER_RADIUS,
    },
    obstacles,
  );

  return {
    path: routed.path,
    labelX: routed.labelX,
    labelY: routed.labelY,
  };
}

/**
 * Formats the Svelte Flow CSS classes for a timeline edge based on edge type and event name.
 */
export function formatTimelineEdgeClass(
  type: TimelineEdgeType,
  data: TimelineEdgeData | null | undefined,
): string {
  const eventSuffix =
    isRecord(data) && typeof data.event === "string" && data.event
      ? ` timeline-edge--event-${data.event}`
      : "";
  return `timeline-edge timeline-edge--${type}${eventSuffix}`;
}

abstract class BaseTimelineEdgeHandler<
  TData extends TimelineEdgeData,
  TType extends TimelineEdgeType,
> implements GraphEdgeHandler<TData, TimelineGraphContext, TType> {
  abstract readonly type: TType;
  abstract readonly metadata: GraphEdgeMetadata;
  readonly canvasComponent: GraphEdgeCanvasComponent = TimelineEventEdge;
  readonly allowParallel?: boolean;

  routePath(input: GraphEdgePathInput<TData>): GraphEdgePath {
    return routeTimelineEdgePath(input, this.type);
  }

  getHighlightState(
    input: GraphEdgeHighlightInput<TData>,
  ): GraphEdgeHighlightState {
    return resolveDefaultEdgeHighlight(input);
  }

  validate(data: TData): GraphValidationResult {
    return data === undefined || isRecord(data)
      ? createGraphValidationResult()
      : createGraphValidationResult([
          { message: `${this.metadata.label} edge data must be an object.` },
        ]);
  }

  getActions(): readonly GraphAction<TData, TimelineGraphContext>[] {
    return [];
  }
}

/**
 * Edge handler for sequential main-spine transitions (`sequence`).
 */
export class TimelineSequenceEdgeHandler extends BaseTimelineEdgeHandler<
  Record<string, unknown>,
  typeof TIMELINE_EDGE_TYPE.SEQUENCE
> {
  readonly type = TIMELINE_EDGE_TYPE.SEQUENCE;
  readonly metadata: GraphEdgeMetadata = Object.freeze({
    label: "Sequence",
    description: "Sequential transition between main timeline steps",
    category: "flow",
  });

  getLayoutHints(): GraphEdgeLayoutHints {
    return {
      sourceHandle: TIMELINE_HANDLE.BOTTOM,
      targetHandle: TIMELINE_HANDLE.TOP,
    };
  }
}

/**
 * Edge handler for event-labeled workflow and branch transitions (`event`).
 */
export class TimelineEventEdgeHandler extends BaseTimelineEdgeHandler<
  TimelineEventEdgeData,
  typeof TIMELINE_EDGE_TYPE.EVENT
> {
  readonly type = TIMELINE_EDGE_TYPE.EVENT;
  readonly allowParallel = true;
  readonly metadata: GraphEdgeMetadata = Object.freeze({
    label: "Event Transition",
    description: "Event-labeled transition between workflow execution steps",
    category: "flow",
  });

  getTitle(data: TimelineEventEdgeData): string {
    const label =
      typeof data?.eventLabel === "string" ? data.eventLabel.trim() : "";
    const event = typeof data?.event === "string" ? data.event.trim() : "";
    return label || event || "Event";
  }

  isEquivalent(a: TimelineEventEdgeData, b: TimelineEventEdgeData): boolean {
    return (a?.event ?? "") === (b?.event ?? "");
  }

  getLayoutHints(
    input: GraphEdgeLayoutHintsInput<TimelineEventEdgeData>,
  ): GraphEdgeLayoutHints {
    return {
      sourceHandle: TIMELINE_HANDLE.BOTTOM,
      targetHandle: TIMELINE_HANDLE.TOP,
      isBackEdge: input.isBackEdge,
    };
  }
}

/**
 * Edge handler for horizontal sidekick notification links (`notification`).
 */
export class TimelineNotificationEdgeHandler extends BaseTimelineEdgeHandler<
  Record<string, unknown>,
  typeof TIMELINE_EDGE_TYPE.NOTIFICATION
> {
  readonly type = TIMELINE_EDGE_TYPE.NOTIFICATION;
  readonly metadata: GraphEdgeMetadata = Object.freeze({
    label: "Notification",
    description: "Connection from a timeline step to a sidekick node",
    category: "sidekick",
  });

  getLayoutHints(): GraphEdgeLayoutHints {
    return {
      participateInLayout: false,
      sourceHandle: TIMELINE_HANDLE.RIGHT,
      targetHandle: TIMELINE_HANDLE.LEFT,
    };
  }
}

/**
 * Edge handler for links into the final archive card (`archive`).
 */
export class TimelineArchiveEdgeHandler extends BaseTimelineEdgeHandler<
  Record<string, unknown>,
  typeof TIMELINE_EDGE_TYPE.ARCHIVE
> {
  readonly type = TIMELINE_EDGE_TYPE.ARCHIVE;
  readonly metadata: GraphEdgeMetadata = Object.freeze({
    label: "Archive",
    description: "Connection to the final task archive step",
    category: "flow",
  });

  getLayoutHints(): GraphEdgeLayoutHints {
    return {
      sourceHandle: TIMELINE_HANDLE.BOTTOM,
      targetHandle: TIMELINE_HANDLE.TOP,
    };
  }
}

export const timelineSequenceEdgeHandler = new TimelineSequenceEdgeHandler();
export const timelineEventEdgeHandler = new TimelineEventEdgeHandler();
export const timelineNotificationEdgeHandler =
  new TimelineNotificationEdgeHandler();
export const timelineArchiveEdgeHandler = new TimelineArchiveEdgeHandler();

export const TIMELINE_EDGE_HANDLERS = Object.freeze([
  timelineSequenceEdgeHandler,
  timelineEventEdgeHandler,
  timelineNotificationEdgeHandler,
  timelineArchiveEdgeHandler,
] as const);
