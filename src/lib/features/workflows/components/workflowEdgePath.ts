import type { Position } from "@xyflow/svelte";
import {
  EDGE_ROUTER_CORNER_RADIUS,
  routeSingleEdgeWithLibavoid,
  type GraphEdgePath,
  type GraphObstacleRect,
} from "$lib/shared/graph";
import type { WorkflowEventEdgeData } from "../edges/shared.js";
import { nodeCanvasId } from "../nodes/shared.js";

export interface WorkflowEdgePathParams {
  edgeId?: string;
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
  sourcePosition: Position;
  targetPosition: Position;
  data?: WorkflowEventEdgeData;
  routedPath?: GraphEdgePath;
  obstacles?: readonly GraphObstacleRect[];
}

export interface WorkflowEdgePathResult {
  path: string;
  labelX: number;
  labelY: number;
}

function resolveObstacleId(
  nodeKey: string | undefined,
  obstacles: readonly GraphObstacleRect[],
): string | undefined {
  if (!nodeKey || obstacles.length === 0) return undefined;
  const canvasId = nodeCanvasId(nodeKey);
  if (obstacles.some((o) => o.id === canvasId)) return canvasId;
  if (obstacles.some((o) => o.id === nodeKey)) return nodeKey;
  return undefined;
}

/**
 * Computes the SVG path and label coordinates for a workflow graph edge using
 * the shared `libavoid-js` router (or its `getSmoothStepPath` fallback when
 * `libavoid-js` is unavailable or fails to route).
 */
export function computeWorkflowEdgePath({
  edgeId,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  routedPath,
  obstacles = [],
}: WorkflowEdgePathParams): WorkflowEdgePathResult {
  if (routedPath) {
    return {
      path: routedPath.path,
      labelX: routedPath.labelX,
      labelY: routedPath.labelY,
    };
  }

  const resolvedId =
    edgeId ??
    (data?.localKey !== undefined
      ? `workflow-edge:${data.localKey}`
      : "workflow-edge");

  const routed = routeSingleEdgeWithLibavoid(
    {
      id: resolvedId,
      sourceId: resolveObstacleId(data?.sourceNodeKey, obstacles),
      targetId: resolveObstacleId(data?.targetNodeKey, obstacles),
      sourceX,
      sourceY,
      targetX,
      targetY,
      sourcePosition,
      targetPosition,
      sourceOffset: data?.sourceOffset,
      targetOffset: data?.targetOffset,
      stepPosition: data?.stepPosition,
      labelOffsetX: data?.labelOffsetX,
      labelOffsetY: data?.labelOffsetY,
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
