import { describe, expect, it } from "vitest";
import { createFlowHoverState, isFlowEdgeHovered } from "./flowHover.svelte.js";

describe("isFlowEdgeHovered", () => {
  it("matches hovered edge, source node, or target node", () => {
    expect(
      isFlowEdgeHovered({
        edgeId: "edge:1",
        sourceId: "node:a",
        targetId: "node:b",
        hoveredEdgeIds: new Set(["edge:1"]),
        hoveredNodeIds: new Set(),
      }),
    ).toBe(true);

    expect(
      isFlowEdgeHovered({
        edgeId: "edge:1",
        sourceId: "node:a",
        targetId: "node:b",
        hoveredEdgeIds: new Set(),
        hoveredNodeIds: new Set(["node:a"]),
      }),
    ).toBe(true);

    expect(
      isFlowEdgeHovered({
        edgeId: "edge:1",
        sourceId: "node:a",
        targetId: "node:b",
        hoveredEdgeIds: new Set(),
        hoveredNodeIds: new Set(["node:b"]),
      }),
    ).toBe(true);

    expect(
      isFlowEdgeHovered({
        edgeId: "edge:1",
        sourceId: "node:a",
        targetId: "node:b",
        hoveredEdgeIds: new Set(["edge:other"]),
        hoveredNodeIds: new Set(["node:c"]),
      }),
    ).toBe(false);
  });
});

describe("createFlowHoverState", () => {
  it("tracks node hover and keeps edge hovered while pointer moves from path to label", () => {
    const state = createFlowHoverState();
    expect(state.hoveredNodeIds.size).toBe(0);
    expect(state.hoveredEdgeIds.size).toBe(0);

    state.enterNode("node:start");
    expect(state.hoveredNodeIds.has("node:start")).toBe(true);
    state.leaveNode("node:start");
    expect(state.hoveredNodeIds.has("node:start")).toBe(false);

    // Enter edge path, then move onto label, then leave path, then leave label
    state.enterEdgePath("edge:1");
    expect(state.hoveredEdgeIds.has("edge:1")).toBe(true);

    state.enterEdgeLabel("edge:1");
    state.leaveEdgePath("edge:1");
    expect(state.hoveredEdgeIds.has("edge:1")).toBe(true);

    state.leaveEdgeLabel("edge:1");
    expect(state.hoveredEdgeIds.has("edge:1")).toBe(false);

    // Leaving label clears hover even if path leave event was occluded by the label
    state.enterEdgePath("edge:2");
    state.enterEdgeLabel("edge:2");
    state.leaveEdgeLabel("edge:2");
    expect(state.hoveredEdgeIds.has("edge:2")).toBe(false);
  });

  it("clears all hovered nodes and edges on reset", () => {
    const state = createFlowHoverState();
    state.enterNode("node:1");
    state.enterEdgePath("edge:1");
    state.enterEdgeLabel("edge:2");

    state.clear();
    expect(state.hoveredNodeIds.size).toBe(0);
    expect(state.hoveredEdgeIds.size).toBe(0);
  });
});
