import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { Position } from "@xyflow/svelte";
import { tick } from "svelte";
import type { WorkflowEventEdgeData } from "../edges/shared.js";
import { WORKFLOW_NODE_EVENT } from "../types.js";

const flowState = vi.hoisted(() => ({
  selectedNodeId: null as string | null,
  onSelectNode: vi.fn((id: string | null) => {
    flowState.selectedNodeId = id;
  }),
}));

vi.mock("@xyflow/svelte", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@xyflow/svelte")>();
  return {
    ...actual,
    EdgeLabel: (
      anchor: unknown,
      props: { children?: (a: unknown) => void },
    ) => {
      props.children?.(anchor);
    },
  };
});

import WorkflowEventEdge from "./WorkflowEventEdge.svelte";

function makeEdgeData(
  overrides: Partial<WorkflowEventEdgeData> = {},
): WorkflowEventEdgeData {
  return {
    localKey: 1,
    sourceNodeKey: "start",
    targetNodeKey: "step_1",
    event: WORKFLOW_NODE_EVENT.COMPLETED,
    eventLabel: "Completed",
    isLoopBack: false,
    isExit: false,
    isValid: true,
    parallelIndex: 0,
    parallelCount: 1,
    sourceSlotIndex: 0,
    sourceSlotCount: 1,
    sourceOffset: 0,
    targetSlotIndex: 0,
    targetSlotCount: 1,
    targetOffset: 0,
    stepPosition: 0.5,
    labelOffsetX: 0,
    labelOffsetY: 0,
    loopBackClearance: 0,
    loopBackLaneIndex: 0,
    loopSkipArcHeight: 0,
    ...overrides,
  };
}

let reactiveSelectedNodeId = $state<string | null>(null);
let reactiveHoveredNodeIds = $state.raw<ReadonlySet<string>>(new Set());
let reactiveHoveredEdgeIds = $state.raw<ReadonlySet<string>>(new Set());
let reactiveRoutedEdgePaths = $state.raw<
  ReadonlyMap<string, { path: string; labelX: number; labelY: number }>
>(new Map());

function renderEdge(
  overrides: {
    id?: string;
    source?: string;
    target?: string;
    data?: Partial<WorkflowEventEdgeData>;
  } = {},
) {
  const targetNodeKey = overrides.target?.replace(/^node:/, "") ?? "step_1";
  return render(WorkflowEventEdge, {
    props: {
      id: overrides.id ?? "edge:1",
      source: overrides.source ?? "node:start",
      target: overrides.target ?? `node:${targetNodeKey}`,
      type: "event",
      sourceX: 100,
      sourceY: 100,
      targetX: 100,
      targetY: 240,
      sourcePosition: Position.Bottom,
      targetPosition: Position.Top,
      data: makeEdgeData({
        targetNodeKey,
        ...overrides.data,
      }),
    },
  });
}

vi.mock("../workflowFlowContext.js", () => ({
  getWorkflowFlowContext: () => ({
    get selectedElementId() {
      return reactiveSelectedNodeId;
    },
    get hoveredNodeIds() {
      return reactiveHoveredNodeIds;
    },
    get hoveredEdgeIds() {
      return reactiveHoveredEdgeIds;
    },
    get routedEdgePaths() {
      return reactiveRoutedEdgePaths;
    },
    selectElement(elementId: string | null) {
      reactiveSelectedNodeId = elementId;
      flowState.onSelectNode(elementId);
    },
    enterEdgeLabel(edgeId: string) {
      const next = new Set(reactiveHoveredEdgeIds);
      next.add(edgeId);
      reactiveHoveredEdgeIds = next;
    },
    leaveEdgeLabel(edgeId: string) {
      const next = new Set(reactiveHoveredEdgeIds);
      next.delete(edgeId);
      reactiveHoveredEdgeIds = next;
    },
  }),
}));

beforeEach(() => {
  reactiveSelectedNodeId = null;
  reactiveHoveredNodeIds = new Set();
  reactiveHoveredEdgeIds = new Set();
  reactiveRoutedEdgePaths = new Map();
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
});

describe("WorkflowEventEdge", () => {
  it("highlights edge path and label when incoming target node is selected, preserves direct edge highlight, and clears on deselection", async () => {
    renderEdge({
      id: "edge:1",
      source: "node:start",
      target: "node:step_1",
      data: { localKey: 1, sourceNodeKey: "start", targetNodeKey: "step_1" },
    });

    const pathGroup = screen.getByTestId("workflow-edge-path");
    const svgPath = pathGroup.querySelector(".svelte-flow__edge-path");
    const labelBtn = screen.getByTestId("workflow-edge-label");

    expect(svgPath).toBeTruthy();
    expect(pathGroup.getAttribute("data-edge-highlighted")).toBeNull();
    expect(labelBtn.getAttribute("data-edge-highlighted")).toBeNull();
    expect(labelBtn.classList.contains("border-accent-primary")).toBe(false);
    expect(labelBtn.classList.contains("bg-surface-base")).toBe(true);
    expect(labelBtn.classList.contains("bg-surface-elevated")).toBe(false);
    expect(
      labelBtn.classList.contains("aria-expanded:bg-surface-elevated"),
    ).toBe(true);
    expect(labelBtn.classList.contains("aria-expanded:bg-accent-subtle")).toBe(
      false,
    );

    // Selecting target step node highlights both edge path and label
    reactiveSelectedNodeId = "node:step_1";
    await tick();

    expect(pathGroup.getAttribute("data-edge-highlighted")).toBe("true");
    expect(pathGroup.getAttribute("data-edge-incoming")).toBe("true");
    expect(labelBtn.getAttribute("data-edge-highlighted")).toBe("true");
    expect(labelBtn.classList.contains("border-accent-primary")).toBe(true);
    expect(labelBtn.classList.contains("bg-surface-elevated")).toBe(true);
    expect(labelBtn.classList.contains("bg-accent-subtle")).toBe(false);
    expect(labelBtn.classList.contains("text-text-strong")).toBe(true);
    expect(labelBtn.classList.contains("ring-1")).toBe(true);
    expect(labelBtn.classList.contains("ring-accent-primary/40")).toBe(true);

    // Selecting another node clears the highlight
    reactiveSelectedNodeId = "node:step_2";
    await tick();

    expect(pathGroup.getAttribute("data-edge-highlighted")).toBeNull();
    expect(labelBtn.getAttribute("data-edge-highlighted")).toBeNull();
    expect(labelBtn.classList.contains("border-accent-primary")).toBe(false);
    expect(labelBtn.classList.contains("bg-surface-elevated")).toBe(false);
    expect(labelBtn.classList.contains("bg-surface-base")).toBe(true);

    // Selecting the edge directly highlights both path and label
    await fireEvent.click(labelBtn);
    await tick();

    expect(flowState.onSelectNode).toHaveBeenCalledWith("edge:1");
    expect(pathGroup.getAttribute("data-edge-highlighted")).toBe("true");
    expect(pathGroup.getAttribute("data-edge-selected")).toBe("true");
    expect(labelBtn.getAttribute("data-edge-highlighted")).toBe("true");
    expect(labelBtn.classList.contains("border-accent-primary")).toBe(true);
    expect(labelBtn.classList.contains("bg-surface-elevated")).toBe(true);
    expect(labelBtn.classList.contains("text-text-strong")).toBe(true);
    expect(labelBtn.classList.contains("ring-1")).toBe(true);
    expect(labelBtn.classList.contains("ring-accent-primary/40")).toBe(true);

    // Clearing selection resets the highlight
    reactiveSelectedNodeId = null;
    await tick();

    expect(pathGroup.getAttribute("data-edge-highlighted")).toBeNull();
    expect(labelBtn.getAttribute("data-edge-highlighted")).toBeNull();
    expect(labelBtn.classList.contains("bg-surface-elevated")).toBe(false);
    expect(labelBtn.classList.contains("bg-surface-base")).toBe(true);
  });

  it("keeps loop-back and exit icons visible on highlighted incoming edges", async () => {
    renderEdge({
      id: "edge:loop",
      source: "node:step_2",
      target: "node:step_1",
      data: {
        localKey: 2,
        sourceNodeKey: "step_2",
        targetNodeKey: "step_1",
        isLoopBack: true,
      },
    });
    renderEdge({
      id: "edge:exit",
      source: "node:step_1",
      target: "node:end",
      data: {
        localKey: 3,
        sourceNodeKey: "step_1",
        targetNodeKey: "end",
        isExit: true,
      },
    });

    const labels = screen.getAllByTestId("workflow-edge-label");
    const loopBackLabel = labels[0];
    const exitLabel = labels[1];

    reactiveSelectedNodeId = "node:step_1";
    await tick();
    expect(loopBackLabel.getAttribute("data-edge-highlighted")).toBe("true");
    expect(loopBackLabel.textContent?.trim()).toBe("↺ Completed");
    expect(exitLabel.getAttribute("data-edge-highlighted")).toBeNull();

    reactiveSelectedNodeId = "node:end";
    await tick();
    expect(loopBackLabel.getAttribute("data-edge-highlighted")).toBeNull();
    expect(exitLabel.getAttribute("data-edge-highlighted")).toBe("true");
    expect(exitLabel.textContent?.trim()).toBe("↪ Completed");
  });

  it("keeps edge labels visible by default and highlights when hovering the edge, its label, source node, or target node", async () => {
    renderEdge({
      id: "edge:1",
      source: "node:start",
      target: "node:step_1",
      data: { localKey: 1, sourceNodeKey: "start", targetNodeKey: "step_1" },
    });

    const pathGroup = screen.getByTestId("workflow-edge-path");
    const labelBtn = screen.getByTestId("workflow-edge-label");

    // Visible by default and unhighlighted
    expect(labelBtn.textContent?.trim()).toBe("Completed");
    expect(pathGroup.getAttribute("data-edge-highlighted")).toBeNull();
    expect(labelBtn.getAttribute("data-edge-hovered")).toBeNull();

    // Hovering source node highlights edge path and label
    reactiveHoveredNodeIds = new Set(["node:start"]);
    await tick();
    expect(pathGroup.getAttribute("data-edge-highlighted")).toBe("true");
    expect(pathGroup.getAttribute("data-edge-hovered")).toBe("true");
    expect(labelBtn.getAttribute("data-edge-highlighted")).toBe("true");
    expect(labelBtn.getAttribute("data-edge-hovered")).toBe("true");
    expect(labelBtn.classList.contains("border-accent-primary")).toBe(true);

    // Leaving source node clears hover highlight
    reactiveHoveredNodeIds = new Set();
    await tick();
    expect(pathGroup.getAttribute("data-edge-highlighted")).toBeNull();
    expect(labelBtn.getAttribute("data-edge-highlighted")).toBeNull();

    // Hovering target node highlights edge
    reactiveHoveredNodeIds = new Set(["node:step_1"]);
    await tick();
    expect(pathGroup.getAttribute("data-edge-highlighted")).toBe("true");
    expect(labelBtn.getAttribute("data-edge-highlighted")).toBe("true");

    reactiveHoveredNodeIds = new Set();
    await tick();
    expect(pathGroup.getAttribute("data-edge-highlighted")).toBeNull();

    // Hovering the edge label directly highlights edge and clears on leave
    const labelWrapper = labelBtn.closest(
      '[data-edge-label-id="edge:1"]',
    ) as HTMLElement;
    expect(labelWrapper).toBeTruthy();
    await fireEvent.pointerEnter(labelWrapper);
    await tick();
    expect(pathGroup.getAttribute("data-edge-highlighted")).toBe("true");
    expect(labelBtn.getAttribute("data-edge-hovered")).toBe("true");

    await fireEvent.pointerLeave(labelWrapper);
    await tick();
    expect(pathGroup.getAttribute("data-edge-highlighted")).toBeNull();
    expect(labelBtn.getAttribute("data-edge-hovered")).toBeNull();
  });

  it("renders precomputed routedEdgePaths from workflow flow context", async () => {
    reactiveRoutedEdgePaths = new Map([
      [
        "edge:1",
        {
          path: "M 100 100 L 100 160 L 220 160 L 220 240",
          labelX: 160,
          labelY: 160,
        },
      ],
    ]);

    renderEdge({ id: "edge:1" });
    await tick();

    const svgPath = screen
      .getByTestId("workflow-edge-path")
      .querySelector(".svelte-flow__edge-path");
    expect(svgPath?.getAttribute("d")).toBe(
      "M 100 100 L 100 160 L 220 160 L 220 240",
    );
  });
});
