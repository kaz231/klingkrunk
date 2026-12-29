export interface FlowEdgeHoverCheckParams {
  edgeId: string;
  sourceId?: string | null;
  targetId: string;
  hoveredNodeIds?: ReadonlySet<string> | null;
  hoveredEdgeIds?: ReadonlySet<string> | null;
}

/**
 * Returns true when an edge itself or either of its connected nodes is hovered.
 */
export function isFlowEdgeHovered({
  edgeId,
  sourceId,
  targetId,
  hoveredNodeIds,
  hoveredEdgeIds,
}: FlowEdgeHoverCheckParams): boolean {
  if (hoveredEdgeIds?.has(edgeId)) return true;
  if (sourceId && hoveredNodeIds?.has(sourceId)) return true;
  if (hoveredNodeIds?.has(targetId)) return true;
  return false;
}
