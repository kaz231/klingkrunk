import { getSmoothStepPath, Position } from "@xyflow/svelte";
import type { WorkflowEventEdgeData } from "../workflowGraph.js";

export interface WorkflowEdgePathParams {
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
  sourcePosition: Position;
  targetPosition: Position;
  data?: WorkflowEventEdgeData;
}

export interface WorkflowEdgePathResult {
  path: string;
  labelX: number;
  labelY: number;
}

function applyHandleOffset(
  x: number,
  y: number,
  position: Position,
  offset: number,
): { x: number; y: number } {
  if (position === Position.Left || position === Position.Right) {
    return { x, y: y + offset };
  }
  return { x: x + offset, y };
}

/**
 * Computes the SVG path and label coordinates for a workflow graph edge,
 * distributing endpoints across node sides and routing loop-back and skip
 * arcs cleanly around member nodes.
 */
export function computeWorkflowEdgePath({
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
}: WorkflowEdgePathParams): WorkflowEdgePathResult {
  const src = applyHandleOffset(
    sourceX,
    sourceY,
    sourcePosition,
    data?.sourceOffset ?? 0,
  );
  const tgt = applyHandleOffset(
    targetX,
    targetY,
    targetPosition,
    data?.targetOffset ?? 0,
  );
  const r = 12;

  if (data?.isLoopBack) {
    const lane = data.loopBackLaneIndex ?? 0;
    if (sourcePosition === Position.Right && targetPosition === Position.Left) {
      const outX = src.x + 24 + lane * 12;
      const inX = tgt.x - 24 - lane * 12;
      const clearance = data.loopBackClearance || 76;
      const bottomY = Math.max(src.y, tgt.y) + clearance + lane * 26;
      const path = [
        `M ${src.x} ${src.y}`,
        `L ${outX - r} ${src.y}`,
        `Q ${outX} ${src.y} ${outX} ${src.y + r}`,
        `L ${outX} ${bottomY - r}`,
        `Q ${outX} ${bottomY} ${outX - r} ${bottomY}`,
        `L ${inX + r} ${bottomY}`,
        `Q ${inX} ${bottomY} ${inX} ${bottomY - r}`,
        `L ${inX} ${tgt.y + r}`,
        `Q ${inX} ${tgt.y} ${inX + r} ${tgt.y}`,
        `L ${tgt.x} ${tgt.y}`,
      ].join(" ");
      return { path, labelX: (outX + inX) / 2, labelY: bottomY };
    }
    const rightX = Math.max(src.x, tgt.x) + 42 + lane * 24;
    const path = `M ${src.x} ${src.y} L ${rightX - r} ${src.y} Q ${rightX} ${src.y} ${rightX} ${src.y - r} L ${rightX} ${tgt.y + r} Q ${rightX} ${tgt.y} ${rightX - r} ${tgt.y} L ${tgt.x} ${tgt.y}`;
    return { path, labelX: rightX, labelY: (src.y + tgt.y) / 2 };
  }

  const skipArcHeight = data?.loopSkipArcHeight ?? 0;
  if (
    skipArcHeight > 0 &&
    sourcePosition === Position.Right &&
    targetPosition === Position.Left
  ) {
    const outX = src.x + 20;
    const inX = tgt.x - 20;
    const topY = Math.min(src.y, tgt.y) - skipArcHeight;
    const path = [
      `M ${src.x} ${src.y}`,
      `L ${outX - r} ${src.y}`,
      `Q ${outX} ${src.y} ${outX} ${src.y - r}`,
      `L ${outX} ${topY + r}`,
      `Q ${outX} ${topY} ${outX + r} ${topY}`,
      `L ${inX - r} ${topY}`,
      `Q ${inX} ${topY} ${inX} ${topY + r}`,
      `L ${inX} ${tgt.y - r}`,
      `Q ${inX} ${tgt.y} ${inX + r} ${tgt.y}`,
      `L ${tgt.x} ${tgt.y}`,
    ].join(" ");
    return { path, labelX: (outX + inX) / 2, labelY: topY };
  }

  const [path, lx, ly] = getSmoothStepPath({
    sourceX: src.x,
    sourceY: src.y,
    sourcePosition,
    targetX: tgt.x,
    targetY: tgt.y,
    targetPosition,
    borderRadius: r,
    stepPosition: data?.stepPosition ?? 0.5,
  });
  return {
    path,
    labelX: lx + (data?.labelOffsetX ?? 0),
    labelY: ly + (data?.labelOffsetY ?? 0),
  };
}
