import { Position } from "@xyflow/svelte";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ensureAvoidRouterReady,
  resetAvoidRouterCacheForTest,
  type GraphObstacleRect,
} from "$lib/shared/graph";
import type { WorkflowEventEdgeData } from "../edges/shared.js";
import { WORKFLOW_NODE_EVENT } from "../types.js";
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
  beforeEach(() => {
    resetAvoidRouterCacheForTest();
  });

  afterEach(() => {
    resetAvoidRouterCacheForTest();
  });

  it("uses precomputed routedPath when supplied by the canvas batch router", () => {
    const result = computeWorkflowEdgePath({
      edgeId: "edge:1",
      sourceX: 100,
      sourceY: 100,
      targetX: 200,
      targetY: 300,
      sourcePosition: Position.Bottom,
      targetPosition: Position.Top,
      data: makeEdgeData(),
      routedPath: {
        path: "M 100 100 L 100 180 L 200 180 L 200 300",
        labelX: 150,
        labelY: 180,
      },
    });

    expect(result).toEqual({
      path: "M 100 100 L 100 180 L 200 180 L 200 300",
      labelX: 150,
      labelY: 180,
    });
  });

  it("routes loop-back and skip edges around obstacle nodes using libavoid-js", async () => {
    const avoid = await ensureAvoidRouterReady();
    expect(avoid).toBeTruthy();

    const obstacles: GraphObstacleRect[] = [
      { id: "node:step_1", x: 44, y: 70, width: 300, height: 96 },
      { id: "node:step_2", x: 452, y: 70, width: 300, height: 96 },
      { id: "node:step_3", x: 860, y: 70, width: 300, height: 96 },
    ];

    const loopBack = computeWorkflowEdgePath({
      edgeId: "edge:loop",
      sourceX: 1160,
      sourceY: 118,
      targetX: 44,
      targetY: 118,
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      data: makeEdgeData({
        sourceNodeKey: "step_3",
        targetNodeKey: "step_1",
        isLoopBack: true,
      }),
      obstacles,
    });

    expect(loopBack.path).toMatch(/^M 1160 118 /);
    expect(loopBack.path).toContain("L 44 118");
    expect(loopBack.path).toContain(" Q ");
    expect(loopBack.labelY <= 54 || loopBack.labelY >= 182).toBe(true);

    const skip = computeWorkflowEdgePath({
      edgeId: "edge:skip",
      sourceX: 344,
      sourceY: 118,
      targetX: 860,
      targetY: 118,
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      data: makeEdgeData({
        sourceNodeKey: "step_1",
        targetNodeKey: "step_3",
      }),
      obstacles,
    });

    expect(skip.path).toMatch(/^M 344 118 /);
    expect(skip.path).toContain("L 860 118");
    expect(skip.labelY <= 54 || skip.labelY >= 182).toBe(true);
  });

  it("distributes endpoints and label offsets across vertical and horizontal edges", async () => {
    await ensureAvoidRouterReady();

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

  it("falls back to getSmoothStepPath when libavoid-js is not loaded", () => {
    const fallback = computeWorkflowEdgePath({
      sourceX: 170,
      sourceY: 100,
      targetX: 270,
      targetY: 260,
      sourcePosition: Position.Bottom,
      targetPosition: Position.Top,
      data: makeEdgeData({
        stepPosition: 0.5,
      }),
    });

    expect(fallback.path).toContain("M170 100");
    expect(fallback.labelX).toBe(220);
    expect(fallback.labelY).toBe(180);
  });
});
