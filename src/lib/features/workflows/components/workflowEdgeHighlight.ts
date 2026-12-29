import { isFlowEdgeHovered } from "$lib/ui";

export interface WorkflowEdgeHighlightParams {
  edgeId: string;
  sourceId?: string | null;
  targetId: string;
  selectedNodeId: string | null | undefined;
  hoveredNodeIds?: ReadonlySet<string> | null;
  hoveredEdgeIds?: ReadonlySet<string> | null;
}

export interface WorkflowEdgeHighlightState {
  readonly isSelected: boolean;
  readonly isIncoming: boolean;
  readonly isHovered: boolean;
  readonly isHighlighted: boolean;
}

/**
 * Determines whether a workflow edge is highlighted via selection (directly
 * selected or incoming to the selected node) or hover (over the edge or either
 * connected node).
 */
export function resolveWorkflowEdgeHighlight({
  edgeId,
  sourceId,
  targetId,
  selectedNodeId,
  hoveredNodeIds,
  hoveredEdgeIds,
}: WorkflowEdgeHighlightParams): WorkflowEdgeHighlightState {
  const selectedId = selectedNodeId ?? null;
  const isSelected = selectedId !== null && selectedId === edgeId;
  const isIncoming = selectedId !== null && selectedId === targetId;
  const isHovered = isFlowEdgeHovered({
    edgeId,
    sourceId,
    targetId,
    hoveredNodeIds,
    hoveredEdgeIds,
  });
  return {
    isSelected,
    isIncoming,
    isHovered,
    isHighlighted: isSelected || isIncoming || isHovered,
  };
}
