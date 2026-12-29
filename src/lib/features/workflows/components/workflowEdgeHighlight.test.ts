import { describe, expect, it } from "vitest";
import { resolveWorkflowEdgeHighlight } from "./workflowEdgeHighlight.js";

describe("resolveWorkflowEdgeHighlight", () => {
  it("highlights an edge when it is directly selected", () => {
    expect(
      resolveWorkflowEdgeHighlight({
        edgeId: "edge:1",
        targetId: "node:step_1",
        selectedNodeId: "edge:1",
      }),
    ).toEqual({
      isSelected: true,
      isIncoming: false,
      isHovered: false,
      isHighlighted: true,
    });
  });

  it("highlights an incoming edge when its target step or end node is selected", () => {
    expect(
      resolveWorkflowEdgeHighlight({
        edgeId: "edge:1",
        targetId: "node:step_1",
        selectedNodeId: "node:step_1",
      }),
    ).toEqual({
      isSelected: false,
      isIncoming: true,
      isHovered: false,
      isHighlighted: true,
    });

    expect(
      resolveWorkflowEdgeHighlight({
        edgeId: "edge:2",
        targetId: "node:end",
        selectedNodeId: "node:end",
      }),
    ).toEqual({
      isSelected: false,
      isIncoming: true,
      isHovered: false,
      isHighlighted: true,
    });
  });

  it("does not highlight edges targeting other nodes or when selection is cleared", () => {
    expect(
      resolveWorkflowEdgeHighlight({
        edgeId: "edge:1",
        targetId: "node:step_1",
        selectedNodeId: "node:step_2",
      }),
    ).toEqual({
      isSelected: false,
      isIncoming: false,
      isHovered: false,
      isHighlighted: false,
    });

    expect(
      resolveWorkflowEdgeHighlight({
        edgeId: "edge:1",
        targetId: "node:step_1",
        selectedNodeId: null,
      }),
    ).toEqual({
      isSelected: false,
      isIncoming: false,
      isHovered: false,
      isHighlighted: false,
    });

    expect(
      resolveWorkflowEdgeHighlight({
        edgeId: "edge:1",
        targetId: "node:step_1",
        selectedNodeId: undefined,
      }),
    ).toEqual({
      isSelected: false,
      isIncoming: false,
      isHovered: false,
      isHighlighted: false,
    });
  });

  it("highlights an edge when the edge or either connected node is hovered", () => {
    expect(
      resolveWorkflowEdgeHighlight({
        edgeId: "edge:1",
        sourceId: "node:start",
        targetId: "node:step_1",
        selectedNodeId: null,
        hoveredEdgeIds: new Set(["edge:1"]),
        hoveredNodeIds: new Set(),
      }),
    ).toEqual({
      isSelected: false,
      isIncoming: false,
      isHovered: true,
      isHighlighted: true,
    });

    expect(
      resolveWorkflowEdgeHighlight({
        edgeId: "edge:1",
        sourceId: "node:start",
        targetId: "node:step_1",
        selectedNodeId: null,
        hoveredEdgeIds: new Set(),
        hoveredNodeIds: new Set(["node:start"]),
      }),
    ).toEqual({
      isSelected: false,
      isIncoming: false,
      isHovered: true,
      isHighlighted: true,
    });

    expect(
      resolveWorkflowEdgeHighlight({
        edgeId: "edge:1",
        sourceId: "node:start",
        targetId: "node:step_1",
        selectedNodeId: null,
        hoveredEdgeIds: new Set(),
        hoveredNodeIds: new Set(["node:step_1"]),
      }),
    ).toEqual({
      isSelected: false,
      isIncoming: false,
      isHovered: true,
      isHighlighted: true,
    });

    expect(
      resolveWorkflowEdgeHighlight({
        edgeId: "edge:1",
        sourceId: "node:start",
        targetId: "node:step_1",
        selectedNodeId: null,
        hoveredEdgeIds: new Set(["edge:other"]),
        hoveredNodeIds: new Set(["node:unrelated"]),
      }),
    ).toEqual({
      isSelected: false,
      isIncoming: false,
      isHovered: false,
      isHighlighted: false,
    });
  });
});
