import { Position } from "@xyflow/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FrontendLogger } from "$lib/transport";
import type { GraphObstacleRect } from "./contracts.js";
import {
  DEFAULT_AVOID_ROUTING_OPTIONS,
  DEFAULT_AVOID_ROUTING_PARAMETERS,
  EDGE_ROUTER_CORNER_RADIUS,
  computePolylineLabelPosition,
  ensureAvoidRouterReady,
  getLoadedAvoid,
  onAvoidRouterReady,
  polylineToRoundedSvgPath,
  resetAvoidRouterCacheForTest,
  routeEdgesWithLibavoid,
  routeGraphLayoutEdges,
  routeSingleEdgeWithLibavoid,
} from "./edgeRouter.js";

function segmentIntersectsRectInterior(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  rect: GraphObstacleRect,
): boolean {
  const minX = Math.min(x1, x2);
  const maxX = Math.max(x1, x2);
  const minY = Math.min(y1, y2);
  const maxY = Math.max(y1, y2);
  const eps = 0.01;
  return (
    maxX > rect.x + eps &&
    minX < rect.x + rect.width - eps &&
    maxY > rect.y + eps &&
    minY < rect.y + rect.height - eps
  );
}

describe("edgeRouter", () => {
  beforeEach(() => {
    resetAvoidRouterCacheForTest();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("exposes expected libavoid configuration defaults", () => {
    expect(EDGE_ROUTER_CORNER_RADIUS).toBe(12);
    expect(DEFAULT_AVOID_ROUTING_PARAMETERS).toEqual({
      shapeBufferDistance: 16,
      idealNudgingDistance: 12,
      segmentPenalty: 10,
      crossingPenalty: 200,
    });
    expect(DEFAULT_AVOID_ROUTING_OPTIONS).toEqual({
      nudgeOrthogonalSegmentsConnectedToShapes: true,
      nudgeOrthogonalTouchingColinearSegments: true,
      penaliseOrthogonalSharedPathsAtConnEnds: true,
    });
  });

  it("loads libavoid-js WASM in Vitest and notifies subscribers", async () => {
    const listener = vi.fn();
    const unsub = onAvoidRouterReady(listener);

    const avoid = await ensureAvoidRouterReady();
    expect(avoid).toBeTruthy();
    expect(getLoadedAvoid()).toBe(avoid);
    expect(listener).toHaveBeenCalledTimes(1);

    unsub();
  });

  it("routes edges around intermediate obstacles without collisions", async () => {
    const avoid = await ensureAvoidRouterReady();
    expect(avoid).toBeTruthy();

    const obstacles: GraphObstacleRect[] = [
      { id: "n1", x: 0, y: 0, width: 300, height: 96 },
      { id: "n2", x: 0, y: 180, width: 300, height: 96 },
      { id: "n3", x: 0, y: 360, width: 300, height: 96 },
    ];

    const routed = routeEdgesWithLibavoid({
      avoid,
      obstacles,
      edges: [
        {
          id: "skip",
          sourceId: "n1",
          targetId: "n3",
          sourceX: 150,
          sourceY: 96,
          targetX: 150,
          targetY: 360,
          sourcePosition: Position.Bottom,
          targetPosition: Position.Top,
        },
      ],
    });

    const skip = routed.get("skip");
    expect(skip).toBeDefined();
    expect(skip!.usedFallback).toBe(false);
    expect(skip!.points.length).toBeGreaterThan(2);
    expect(skip!.path).toMatch(/^M /);
    expect(skip!.path).toContain(" Q ");

    for (let i = 0; i < skip!.points.length - 1; i += 1) {
      const a = skip!.points[i];
      const b = skip!.points[i + 1];
      expect(
        segmentIntersectsRectInterior(a.x, a.y, b.x, b.y, obstacles[1]),
      ).toBe(false);
    }

    const detourXs = skip!.points.map((pt) => pt.x);
    const minDetourX = Math.min(...detourXs);
    const maxDetourX = Math.max(...detourXs);
    expect(minDetourX <= -16 || maxDetourX >= 316).toBe(true);
  });

  it("separates parallel edges with ideal nudging distance", async () => {
    const avoid = await ensureAvoidRouterReady();
    expect(avoid).toBeTruthy();

    const obstacles: GraphObstacleRect[] = [
      { id: "n1", x: 0, y: 0, width: 300, height: 96 },
      { id: "n2", x: 0, y: 180, width: 300, height: 96 },
      { id: "n3", x: 0, y: 360, width: 300, height: 96 },
    ];

    const routed = routeEdgesWithLibavoid({
      avoid,
      obstacles,
      edges: [
        {
          id: "e1",
          sourceId: "n1",
          targetId: "n3",
          sourceX: 150,
          sourceY: 96,
          targetX: 150,
          targetY: 360,
          sourcePosition: Position.Bottom,
          targetPosition: Position.Top,
        },
        {
          id: "e2",
          sourceId: "n1",
          targetId: "n3",
          sourceX: 150,
          sourceY: 96,
          targetX: 150,
          targetY: 360,
          sourcePosition: Position.Bottom,
          targetPosition: Position.Top,
        },
      ],
    });

    const e1 = routed.get("e1")!;
    const e2 = routed.get("e2")!;
    expect(e1.usedFallback).toBe(false);
    expect(e2.usedFallback).toBe(false);
    expect(e1.path).not.toBe(e2.path);
    expect(
      Math.hypot(e1.labelX - e2.labelX, e1.labelY - e2.labelY),
    ).toBeGreaterThanOrEqual(11.5);
  });

  it("converts polylines into 12px rounded SVG paths and centered label coordinates", () => {
    const points = [
      { x: 100, y: 0 },
      { x: 100, y: 60 },
      { x: 220, y: 60 },
      { x: 220, y: 120 },
    ];
    const svg = polylineToRoundedSvgPath(points);
    expect(svg).toBe(
      "M 100 0 L 100 48 Q 100 60 112 60 L 208 60 Q 220 60 220 72 L 220 120",
    );

    const center = computePolylineLabelPosition(points);
    expect(center).toEqual({ x: 160, y: 60 });

    const shortSegmentPath = polylineToRoundedSvgPath([
      { x: 0, y: 0 },
      { x: 0, y: 12 },
      { x: 100, y: 12 },
    ]);
    expect(shortSegmentPath).toBe("M 0 0 L 0 6 Q 0 12 6 12 L 100 12");
  });

  it("configures libavoid Router flags/parameters/options and frees WASM router instances", async () => {
    const avoid = await ensureAvoidRouterReady();
    expect(avoid).toBeTruthy();

    const OriginalRouter = avoid!.Router;
    const setParamSpy = vi.spyOn(
      OriginalRouter.prototype,
      "setRoutingParameter",
    );
    const setOptionSpy = vi.spyOn(OriginalRouter.prototype, "setRoutingOption");
    const deleteSpy = vi.spyOn(OriginalRouter.prototype, "delete");
    const routerFlags: number[] = [];

    const SpyRouter = function (this: unknown, flags: number) {
      routerFlags.push(flags);
      return new OriginalRouter(flags);
    } as unknown as typeof OriginalRouter;

    const mockAvoid = {
      ...avoid!,
      Router: SpyRouter,
    };

    routeEdgesWithLibavoid({
      avoid: mockAvoid,
      obstacles: [
        { id: "a", x: 0, y: 0, width: 100, height: 50 },
        { id: "b", x: 0, y: 120, width: 100, height: 50 },
      ],
      edges: [
        {
          id: "e1",
          sourceId: "a",
          targetId: "b",
          sourceX: 50,
          sourceY: 50,
          targetX: 50,
          targetY: 120,
          sourcePosition: Position.Bottom,
          targetPosition: Position.Top,
        },
      ],
    });

    expect(routerFlags).toEqual([avoid!.RouterFlag.OrthogonalRouting]);
    expect(setParamSpy).toHaveBeenCalledWith(
      avoid!.RoutingParameter.shapeBufferDistance,
      16,
    );
    expect(setParamSpy).toHaveBeenCalledWith(
      avoid!.RoutingParameter.idealNudgingDistance,
      12,
    );
    expect(setParamSpy).toHaveBeenCalledWith(
      avoid!.RoutingParameter.segmentPenalty,
      10,
    );
    expect(setParamSpy).toHaveBeenCalledWith(
      avoid!.RoutingParameter.crossingPenalty,
      200,
    );
    expect(setOptionSpy).toHaveBeenCalledWith(
      avoid!.RoutingOption.nudgeOrthogonalSegmentsConnectedToShapes,
      true,
    );
    expect(setOptionSpy).toHaveBeenCalledWith(
      avoid!.RoutingOption.nudgeOrthogonalTouchingColinearSegments,
      true,
    );
    expect(setOptionSpy).toHaveBeenCalledWith(
      avoid!.RoutingOption.penaliseOrthogonalSharedPathsAtConnEnds,
      true,
    );
    expect(deleteSpy).toHaveBeenCalledTimes(1);
  });

  it("logs a structured error via $lib/transport and falls back to getSmoothStepPath on load or routing failure", async () => {
    const mockLogger: Pick<FrontendLogger, "error"> = {
      error: vi.fn(),
    };

    const failedAvoid = await ensureAvoidRouterReady({
      loadAvoid: async () => {
        throw new Error("WASM load failed");
      },
      logger: mockLogger,
    });
    expect(failedAvoid).toBeNull();
    expect(mockLogger.error).toHaveBeenCalledWith(
      "graph.edgeRouter",
      expect.stringContaining("Failed to load libavoid-js"),
      expect.objectContaining({ wasm_url: expect.any(String) }),
      expect.any(Error),
    );

    const fallbackFromUnavailable = routeSingleEdgeWithLibavoid(
      {
        id: "e-unavailable",
        sourceX: 100,
        sourceY: 100,
        targetX: 100,
        targetY: 220,
        sourcePosition: Position.Bottom,
        targetPosition: Position.Top,
      },
      [],
      { avoid: null, logger: mockLogger },
    );
    expect(fallbackFromUnavailable.usedFallback).toBe(true);
    expect(fallbackFromUnavailable.path).toContain("M100 100");

    const avoid = await ensureAvoidRouterReady();
    expect(avoid).toBeTruthy();

    const OriginalRouter = avoid!.Router;
    vi.spyOn(OriginalRouter.prototype, "processTransaction").mockImplementation(
      () => {
        throw new Error("Transaction exploded");
      },
    );
    const deleteSpy = vi.spyOn(OriginalRouter.prototype, "delete");

    const routeLogger: Pick<FrontendLogger, "error"> = {
      error: vi.fn(),
    };
    const fallbackFromThrow = routeSingleEdgeWithLibavoid(
      {
        id: "e-throw",
        sourceX: 100,
        sourceY: 100,
        targetX: 200,
        targetY: 220,
        sourcePosition: Position.Bottom,
        targetPosition: Position.Top,
      },
      [],
      { avoid, logger: routeLogger },
    );

    expect(fallbackFromThrow.usedFallback).toBe(true);
    expect(fallbackFromThrow.path).toContain("M100 100");
    expect(deleteSpy).toHaveBeenCalledTimes(1);
    expect(routeLogger.error).toHaveBeenCalledWith(
      "graph.edgeRouter",
      expect.stringContaining("routing pass failed"),
      expect.objectContaining({ edge_count: 1 }),
      expect.any(Error),
    );
  });

  it("excludes container nodes from solid obstacles and resolves child absolute bounds", async () => {
    const avoid = await ensureAvoidRouterReady();
    expect(avoid).toBeTruthy();

    const routed = routeGraphLayoutEdges({
      avoid,
      nodes: [
        {
          id: "loop",
          position: { x: 100, y: 100 },
          width: 800,
          height: 220,
          isContainer: true,
        },
        {
          id: "c1",
          parentId: "loop",
          position: { x: 40, y: 60 },
          width: 240,
          height: 96,
        },
        {
          id: "c2",
          parentId: "loop",
          position: { x: 360, y: 60 },
          width: 240,
          height: 96,
        },
      ],
      edges: [
        {
          id: "internal",
          source: "c1",
          target: "c2",
          sourceHandle: "right",
          targetHandle: "left",
        },
      ],
    });

    const internal = routed.get("internal");
    expect(internal).toBeDefined();
    expect(internal!.usedFallback).toBe(false);
    expect(internal!.points[0].x).toBe(380);
    expect(internal!.points[internal!.points.length - 1].x).toBe(460);
  });
});
