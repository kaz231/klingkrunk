export interface WorkflowEdgeHighlightParams {
  edgeId: string;
  targetId: string;
  selectedNodeId: string | null | undefined;
}

export interface WorkflowEdgeHighlightState {
  readonly isSelected: boolean;
  readonly isIncoming: boolean;
  readonly isHighlighted: boolean;
}

/**
 * Determines whether a workflow edge is directly selected or enters the
 * currently selected workflow node.
 */
export function resolveWorkflowEdgeHighlight({
  edgeId,
  targetId,
  selectedNodeId,
}: WorkflowEdgeHighlightParams): WorkflowEdgeHighlightState {
  const selectedId = selectedNodeId ?? null;
  const isSelected = selectedId !== null && selectedId === edgeId;
  const isIncoming = selectedId !== null && selectedId === targetId;
  return {
    isSelected,
    isIncoming,
    isHighlighted: isSelected || isIncoming,
  };
}
