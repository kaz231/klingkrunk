import { Position } from "@xyflow/svelte";
import { describe, expect, it } from "vitest";
import { WORKFLOW_NODE_EVENT } from "../types.js";
import type { WorkflowEventEdgeData } from "../workflowGraph.js";
import { computeWorkflowEdgePath } from "./workflowEdgePath.js";

function makeEdgeData(
  overrides: Partial<WorkflowEventEdgeData> = {},
): WorkflowEventEdgeData {
  return {
    localKey: 1,
    sourceNodeKey: "a",
    targetNodeKey: "b",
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

describe("computeWorkflowEdgePath", () => {
  it("routes horizontal loop-back edges cleanly below nodes and staggers multiple lanes", () => {
    const lane0 = computeWorkflowEdgePath({
      sourceX: 832,
      sourceY: 120,
      targetX: 44,
      targetY: 120,
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      data: makeEdgeData({
        isLoopBack: true,
        loopBackClearance: 80,
        loopBackLaneIndex: 0,
      }),
    });

    expect(lane0.path).toMatch(/^M 832 120 /);
    expect(lane0.path).toContain("L 44 120");
    expect(lane0.labelY).toBe(200);
    expect(lane0.labelX).toBe((832 + 24 + (44 - 24)) / 2);

    const lane1 = computeWorkflowEdgePath({
      sourceX: 832,
      sourceY: 120,
      targetX: 44,
      targetY: 120,
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      data: makeEdgeData({
        isLoopBack: true,
        loopBackClearance: 80,
        loopBackLaneIndex: 1,
      }),
    });

    expect(lane1.labelY).toBeGreaterThan(lane0.labelY);
    expect(lane1.path).not.toBe(lane0.path);
  });

  it("distributes endpoints and label offsets across vertical and horizontal edges", () => {
    const leftBranch = computeWorkflowEdgePath({
      sourceX: 170,
      sourceY: 100,
      targetX: 170,
      targetY: 260,
      sourcePosition: Position.Bottom,
      targetPosition: Position.Top,
      data: makeEdgeData({
        parallelIndex: 0,
        parallelCount: 2,
        sourceOffset: -22,
        targetOffset: -22,
        stepPosition: 0.34,
        labelOffsetY: -13,
      }),
    });
    const rightBranch = computeWorkflowEdgePath({
      sourceX: 170,
      sourceY: 100,
      targetX: 170,
      targetY: 260,
      sourcePosition: Position.Bottom,
      targetPosition: Position.Top,
      data: makeEdgeData({
        parallelIndex: 1,
        parallelCount: 2,
        sourceOffset: 22,
        targetOffset: 22,
        stepPosition: 0.66,
        labelOffsetY: 13,
      }),
    });

    expect(leftBranch.path).toContain("148");
    expect(rightBranch.path).toContain("192");
    expect(leftBranch.labelX).not.toBe(rightBranch.labelX);
    expect(leftBranch.labelY).not.toBe(rightBranch.labelY);

    const horizTop = computeWorkflowEdgePath({
      sourceX: 384,
      sourceY: 120,
      targetX: 492,
      targetY: 120,
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      data: makeEdgeData({
        sourceOffset: -12,
        targetOffset: -12,
      }),
    });
    const horizBottom = computeWorkflowEdgePath({
      sourceX: 384,
      sourceY: 120,
      targetX: 492,
      targetY: 120,
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      data: makeEdgeData({
        sourceOffset: 12,
        targetOffset: 12,
      }),
    });

    expect(horizTop.labelY).toBe(108);
    expect(horizBottom.labelY).toBe(132);
  });

  it("routes forward skip-column loop edges above intermediate nodes", () => {
    const skip = computeWorkflowEdgePath({
      sourceX: 384,
      sourceY: 120,
      targetX: 940,
      targetY: 120,
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      data: makeEdgeData({
        loopSkipArcHeight: 72,
      }),
    });

    expect(skip.labelY).toBe(48);
    expect(skip.path).toContain("L 940 120");
  });
});
