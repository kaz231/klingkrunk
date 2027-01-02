import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { Position } from "@xyflow/svelte";
import { tick } from "svelte";
import { GRAPH_EVENT, type TimelineStepLike } from "../../timeline.js";

const mockSelectStep = vi.fn();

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

let reactiveHoveredNodeIds = $state.raw<ReadonlySet<string>>(new Set());
let reactiveHoveredEdgePathIds = $state.raw<ReadonlySet<string>>(new Set());
let reactiveHoveredEdgeLabelIds = $state.raw<ReadonlySet<string>>(new Set());
let reactiveRoutedEdgePaths = $state.raw<
  ReadonlyMap<string, { path: string; labelX: number; labelY: number }>
>(new Map());

vi.mock("./timelineFlowContext.js", () => ({
  getTimelineFlowContext: () => ({
    get hoveredNodeIds() {
      return reactiveHoveredNodeIds;
    },
    get hoveredEdgeIds() {
      const merged = new Set(reactiveHoveredEdgePathIds);
      for (const id of reactiveHoveredEdgeLabelIds) {
        merged.add(id);
      }
      return merged;
    },
    get routedEdgePaths() {
      return reactiveRoutedEdgePaths;
    },
    onEdgeLabelPointerEnter(edgeId: string) {
      const next = new Set(reactiveHoveredEdgeLabelIds);
      next.add(edgeId);
      reactiveHoveredEdgeLabelIds = next;
    },
    onEdgeLabelPointerLeave(edgeId: string) {
      const next = new Set(reactiveHoveredEdgeLabelIds);
      next.delete(edgeId);
      reactiveHoveredEdgeLabelIds = next;
    },
    onSelectStep(step: TimelineStepLike) {
      mockSelectStep(step);
    },
  }),
}));

import TimelineEventEdge from "./TimelineEventEdge.svelte";

function renderTimelineEdge(
  overrides: {
    id?: string;
    source?: string;
    target?: string;
    event?: string;
    eventLabel?: string;
    prEventStep?: TimelineStepLike | null;
  } = {},
) {
  return render(TimelineEventEdge, {
    props: {
      id: overrides.id ?? "edge:event:completed:step_1->step_2",
      source: overrides.source ?? "step_1",
      target: overrides.target ?? "step_2",
      type: "event",
      sourceX: 100,
      sourceY: 100,
      targetX: 100,
      targetY: 240,
      sourcePosition: Position.Bottom,
      targetPosition: Position.Top,
      data: {
        event: overrides.event ?? GRAPH_EVENT.COMPLETED,
        eventLabel: overrides.eventLabel ?? "Completed",
        prEventStep: overrides.prEventStep ?? null,
      },
    },
  });
}

beforeEach(() => {
  reactiveHoveredNodeIds = new Set();
  reactiveHoveredEdgePathIds = new Set();
  reactiveHoveredEdgeLabelIds = new Set();
  reactiveRoutedEdgePaths = new Map();
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
});

describe("TimelineEventEdge", () => {
  it("hides edge labels by default and reveals and highlights when hovering source, target, or edge", async () => {
    renderTimelineEdge({
      id: "edge:event:failed:step_1->step_2",
      source: "step_1",
      target: "step_2",
      event: GRAPH_EVENT.FAILED,
      eventLabel: "Failed",
    });

    const pathGroup = screen.getByTestId("timeline-edge-path");
    expect(pathGroup.getAttribute("data-edge-highlighted")).toBeNull();
    expect(screen.queryByTestId("timeline-edge-label")).toBeNull();

    // Unrelated node hover keeps label hidden and edge unhighlighted
    reactiveHoveredNodeIds = new Set(["step_unrelated"]);
    await tick();
    expect(pathGroup.getAttribute("data-edge-highlighted")).toBeNull();
    expect(screen.queryByTestId("timeline-edge-label")).toBeNull();

    // Hovering source node reveals and highlights edge + label
    reactiveHoveredNodeIds = new Set(["step_1"]);
    await tick();
    expect(pathGroup.getAttribute("data-edge-highlighted")).toBe("true");
    const labelAfterSourceHover = screen.getByTestId("timeline-edge-label");
    expect(labelAfterSourceHover.textContent?.trim()).toBe("Failed");
    expect(labelAfterSourceHover.getAttribute("data-edge-highlighted")).toBe(
      "true",
    );
    expect(
      labelAfterSourceHover.classList.contains("border-accent-primary"),
    ).toBe(true);

    // Leaving source node hides label and clears highlight
    reactiveHoveredNodeIds = new Set();
    await tick();
    expect(pathGroup.getAttribute("data-edge-highlighted")).toBeNull();
    expect(screen.queryByTestId("timeline-edge-label")).toBeNull();

    // Hovering target node reveals and highlights edge + label
    reactiveHoveredNodeIds = new Set(["step_2"]);
    await tick();
    expect(pathGroup.getAttribute("data-edge-highlighted")).toBe("true");
    expect(screen.getByTestId("timeline-edge-label")).toBeTruthy();

    reactiveHoveredNodeIds = new Set();
    await tick();
    expect(screen.queryByTestId("timeline-edge-label")).toBeNull();
  });

  it("keeps the edge label visible while pointer moves from edge path onto label and hides on leave", async () => {
    const edgeId = "edge:event:completed:step_1->step_2";
    renderTimelineEdge({ id: edgeId });

    const pathGroup = screen.getByTestId("timeline-edge-path");
    expect(screen.queryByTestId("timeline-edge-label")).toBeNull();

    // Pointer enters edge path
    reactiveHoveredEdgePathIds = new Set([edgeId]);
    await tick();
    const label = screen.getByTestId("timeline-edge-label");
    expect(pathGroup.getAttribute("data-edge-highlighted")).toBe("true");
    expect(label.getAttribute("data-edge-highlighted")).toBe("true");

    // Pointer moves onto label wrapper, then leaves edge path
    const labelWrapper = label.closest(
      `[data-edge-label-id="${edgeId}"]`,
    ) as HTMLElement;
    expect(labelWrapper).toBeTruthy();
    await fireEvent.pointerEnter(labelWrapper);
    reactiveHoveredEdgePathIds = new Set();
    await tick();

    // Label remains visible and highlighted while pointer is on label
    expect(screen.getByTestId("timeline-edge-label")).toBeTruthy();
    expect(pathGroup.getAttribute("data-edge-highlighted")).toBe("true");

    // Pointer leaves label -> hides label and clears highlight
    await fireEvent.pointerLeave(labelWrapper);
    await tick();
    expect(screen.queryByTestId("timeline-edge-label")).toBeNull();
    expect(pathGroup.getAttribute("data-edge-highlighted")).toBeNull();
  });

  it("renders clickable PR event button when prEventStep is present and revealed on hover", async () => {
    const prEventStep: TimelineStepLike = {
      step_key: "review_1_step_0",
      step_type: "pr_review",
      title: "PR Review · @alice",
      status: "completed",
    };

    renderTimelineEdge({
      id: "edge:event:code_review_assigned:pr_1->review_1_step_0",
      source: "pr_1",
      target: "review_1_step_0",
      event: GRAPH_EVENT.CODE_REVIEW_ASSIGNED,
      eventLabel: "Code review",
      prEventStep,
    });

    expect(screen.queryByTestId("timeline-edge-label")).toBeNull();

    reactiveHoveredNodeIds = new Set(["review_1_step_0"]);
    await tick();

    const labelButton = screen.getByTestId("timeline-edge-label");
    expect(labelButton.tagName).toBe("BUTTON");
    const labelWrapper = labelButton.closest(
      '[data-edge-label-id="edge:event:code_review_assigned:pr_1->review_1_step_0"]',
    ) as HTMLElement;
    expect(labelWrapper.classList.contains("bg-surface-base")).toBe(true);
    expect(labelWrapper.classList.contains("rounded-ui-sm")).toBe(true);
    const badge = labelButton.querySelector('[data-variant="accent"]');
    expect(badge?.classList.contains("border-accent-primary")).toBe(true);

    await fireEvent.click(labelButton);
    expect(mockSelectStep).toHaveBeenCalledWith(prEventStep);
  });

  it("renders routedEdgePaths for sequence edges without showing a label pill", async () => {
    reactiveRoutedEdgePaths = new Map([
      [
        "edge:sequence:task_start->step_1",
        {
          path: "M 270 96 L 270 130 L 340 130 L 340 200",
          labelX: 305,
          labelY: 130,
        },
      ],
    ]);

    render(TimelineEventEdge, {
      props: {
        id: "edge:sequence:task_start->step_1",
        source: "task_start",
        target: "step_1",
        type: "sequence",
        sourceX: 270,
        sourceY: 96,
        targetX: 270,
        targetY: 200,
        sourcePosition: Position.Bottom,
        targetPosition: Position.Top,
        data: {},
      },
    });
    await tick();

    const pathGroup = screen.getByTestId("timeline-edge-path");
    const svgPath = pathGroup.querySelector(".svelte-flow__edge-path");
    expect(svgPath?.getAttribute("d")).toBe(
      "M 270 96 L 270 130 L 340 130 L 340 200",
    );
    expect(screen.queryByTestId("timeline-edge-label")).toBeNull();
  });
});
