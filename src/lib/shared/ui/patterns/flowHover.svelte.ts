import { untrack } from "svelte";
import { SvelteSet } from "svelte/reactivity";
import {
  isFlowEdgeHovered,
  type FlowEdgeHoverCheckParams,
} from "../../utils/flowHover.js";

export { isFlowEdgeHovered };
export type { FlowEdgeHoverCheckParams };

export interface FlowHoverState {
  readonly hoveredNodeIds: ReadonlySet<string>;
  readonly hoveredEdgeIds: ReadonlySet<string>;
  enterNode: (nodeId: string) => void;
  leaveNode: (nodeId: string) => void;
  enterEdgePath: (edgeId: string) => void;
  leaveEdgePath: (edgeId: string) => void;
  enterEdgeLabel: (edgeId: string) => void;
  leaveEdgeLabel: (edgeId: string) => void;
  clear: () => void;
}

/**
 * Tracks hovered node IDs and hovered edge IDs (across both SVG edge paths
 * and portaled edge labels) for Svelte Flow canvases.
 */
export function createFlowHoverState(): FlowHoverState {
  const hoveredNodeIds = new SvelteSet<string>();
  const hoveredEdgePathIds = new SvelteSet<string>();
  const hoveredEdgeLabelIds = new SvelteSet<string>();

  const hoveredEdgeIds = $derived.by<ReadonlySet<string>>(() => {
    if (hoveredEdgePathIds.size === 0) return hoveredEdgeLabelIds;
    if (hoveredEdgeLabelIds.size === 0) return hoveredEdgePathIds;
    const merged = new SvelteSet(hoveredEdgePathIds);
    for (const id of hoveredEdgeLabelIds) {
      merged.add(id);
    }
    return merged;
  });

  return {
    get hoveredNodeIds() {
      return hoveredNodeIds;
    },
    get hoveredEdgeIds() {
      return hoveredEdgeIds;
    },
    enterNode(nodeId: string) {
      hoveredNodeIds.add(nodeId);
    },
    leaveNode(nodeId: string) {
      hoveredNodeIds.delete(nodeId);
    },
    enterEdgePath(edgeId: string) {
      hoveredEdgePathIds.add(edgeId);
    },
    leaveEdgePath(edgeId: string) {
      hoveredEdgePathIds.delete(edgeId);
    },
    enterEdgeLabel(edgeId: string) {
      hoveredEdgePathIds.delete(edgeId);
      hoveredEdgeLabelIds.add(edgeId);
    },
    leaveEdgeLabel(edgeId: string) {
      hoveredEdgePathIds.delete(edgeId);
      hoveredEdgeLabelIds.delete(edgeId);
    },
    clear() {
      untrack(() => {
        hoveredNodeIds.clear();
        hoveredEdgePathIds.clear();
        hoveredEdgeLabelIds.clear();
      });
    },
  };
}
