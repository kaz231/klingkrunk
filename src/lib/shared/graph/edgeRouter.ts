import { getSmoothStepPath, Position } from "@xyflow/svelte";
import {
  AvoidLib,
  type Avoid,
  type ConnEndLike,
  type ConnRef,
  type PointLike,
  type Router,
  type ShapeRef,
} from "libavoid-js";
import libavoidWasmUrl from "virtual:libavoid-wasm";
import { logger, type FrontendLogger } from "$lib/transport";
import type { GraphEdgePath, GraphObstacleRect } from "./contracts.js";
import { GRAPH_HANDLE_POSITION, type GraphPosition } from "./types.js";

/**
 * Default SVG corner radius (px) applied when rounding orthogonal polylines.
 */
export const EDGE_ROUTER_CORNER_RADIUS = 12;

/**
 * Default `Avoid.RoutingParameter` values tuned for collision-free orthogonal routing.
 */
export const DEFAULT_AVOID_ROUTING_PARAMETERS = Object.freeze({
  shapeBufferDistance: 16,
  idealNudgingDistance: 12,
  segmentPenalty: 10,
  crossingPenalty: 200,
} as const);

/**
 * Default `Avoid.RoutingOption` flags enabled for orthogonal segment separation.
 */
export const DEFAULT_AVOID_ROUTING_OPTIONS = Object.freeze({
  nudgeOrthogonalSegmentsConnectedToShapes: true,
  nudgeOrthogonalTouchingColinearSegments: true,
  penaliseOrthogonalSharedPathsAtConnEnds: true,
} as const);

export interface AvoidRoutingParameters {
  readonly shapeBufferDistance: number;
  readonly idealNudgingDistance: number;
  readonly segmentPenalty: number;
  readonly crossingPenalty: number;
}

export interface AvoidRoutingOptions {
  readonly nudgeOrthogonalSegmentsConnectedToShapes: boolean;
  readonly nudgeOrthogonalTouchingColinearSegments: boolean;
  readonly penaliseOrthogonalSharedPathsAtConnEnds: boolean;
}

export interface GraphEdgeRouteRequest {
  readonly id: string;
  readonly sourceId?: string;
  readonly targetId?: string;
  readonly sourceX: number;
  readonly sourceY: number;
  readonly targetX: number;
  readonly targetY: number;
  readonly sourcePosition: Position;
  readonly targetPosition: Position;
  readonly sourceOffset?: number;
  readonly targetOffset?: number;
  readonly stepPosition?: number;
  readonly labelOffsetX?: number;
  readonly labelOffsetY?: number;
  readonly cornerRadius?: number;
}

export interface RoutedGraphEdgePath extends GraphEdgePath {
  readonly points: readonly PointLike[];
  readonly usedFallback: boolean;
}

export interface RouteEdgesWithLibavoidInput {
  readonly obstacles: readonly GraphObstacleRect[];
  readonly edges: readonly GraphEdgeRouteRequest[];
  readonly avoid?: Avoid | null;
  readonly cornerRadius?: number;
  readonly routingParameters?: Partial<AvoidRoutingParameters>;
  readonly routingOptions?: Partial<AvoidRoutingOptions>;
  readonly logger?: Pick<FrontendLogger, "error">;
}

export interface AvoidLoaderDeps {
  readonly loadAvoid?: (filePath?: string) => Promise<void>;
  readonly getAvoidInstance?: () => Avoid;
  readonly wasmUrl?: string;
  readonly logger?: Pick<FrontendLogger, "error">;
}

export interface GraphNodeBoundsInput {
  readonly id: string;
  readonly position: GraphPosition;
  readonly width?: number;
  readonly height?: number;
  readonly parentId?: string | null;
  readonly isContainer?: boolean;
}

export interface GraphEdgeRouteDescriptor {
  readonly id: string;
  readonly source: string;
  readonly target: string;
  readonly sourceHandle?: string | null;
  readonly targetHandle?: string | null;
  readonly sourceOffset?: number;
  readonly targetOffset?: number;
  readonly stepPosition?: number;
  readonly labelOffsetX?: number;
  readonly labelOffsetY?: number;
}

const LOG_TARGET = "graph.edgeRouter";
const POINT_EPSILON = 0.01;

let loadedAvoid: Avoid | null = null;
let loadPromise: Promise<Avoid | null> | null = null;
let loadFailed = false;
let loadErrorLogged = false;
let cacheReset = false;
const readyListeners = new Set<() => void>();

function roundCoord(value: number): number {
  return Math.round(value * 100) / 100;
}

function clampCoord(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function isFiniteRect(rect: GraphObstacleRect): boolean {
  return (
    typeof rect.id === "string" &&
    rect.id.length > 0 &&
    Number.isFinite(rect.x) &&
    Number.isFinite(rect.y) &&
    Number.isFinite(rect.width) &&
    Number.isFinite(rect.height) &&
    rect.width > 0 &&
    rect.height > 0
  );
}

/**
 * Converts a graph handle identifier (`top`, `bottom`, `left`, `right`) to `@xyflow/svelte` {@link Position}.
 */
export function toFlowPosition(
  handle: string | Position | null | undefined,
  fallback: Position = Position.Bottom,
): Position {
  switch (handle) {
    case GRAPH_HANDLE_POSITION.TOP:
    case Position.Top:
      return Position.Top;
    case GRAPH_HANDLE_POSITION.BOTTOM:
    case Position.Bottom:
      return Position.Bottom;
    case GRAPH_HANDLE_POSITION.LEFT:
    case Position.Left:
      return Position.Left;
    case GRAPH_HANDLE_POSITION.RIGHT:
    case Position.Right:
      return Position.Right;
    default:
      return fallback;
  }
}

/**
 * Applies a lateral slot offset perpendicular to the handle orientation.
 */
export function applyHandleOffset(
  x: number,
  y: number,
  position: Position,
  offset = 0,
): PointLike {
  if (!offset) return { x, y };
  if (position === Position.Left || position === Position.Right) {
    return { x, y: y + offset };
  }
  return { x: x + offset, y };
}

/**
 * Computes the anchor point on an obstacle's border for a handle side and optional slot offset.
 */
export function resolveHandleAnchor(
  bounds: GraphObstacleRect,
  position: Position,
  offset = 0,
): PointLike {
  switch (position) {
    case Position.Top:
      return {
        x: clampCoord(
          bounds.x + bounds.width / 2 + offset,
          bounds.x,
          bounds.x + bounds.width,
        ),
        y: bounds.y,
      };
    case Position.Bottom:
      return {
        x: clampCoord(
          bounds.x + bounds.width / 2 + offset,
          bounds.x,
          bounds.x + bounds.width,
        ),
        y: bounds.y + bounds.height,
      };
    case Position.Left:
      return {
        x: bounds.x,
        y: clampCoord(
          bounds.y + bounds.height / 2 + offset,
          bounds.y,
          bounds.y + bounds.height,
        ),
      };
    case Position.Right:
      return {
        x: bounds.x + bounds.width,
        y: clampCoord(
          bounds.y + bounds.height / 2 + offset,
          bounds.y,
          bounds.y + bounds.height,
        ),
      };
  }
}

function positionToConnDirFlag(avoid: Avoid, position: Position): number {
  switch (position) {
    case Position.Top:
      return avoid.ConnDirFlag.ConnDirUp;
    case Position.Bottom:
      return avoid.ConnDirFlag.ConnDirDown;
    case Position.Left:
      return avoid.ConnDirFlag.ConnDirLeft;
    case Position.Right:
      return avoid.ConnDirFlag.ConnDirRight;
  }
}

function simplifyOrthogonalPolyline(
  rawPoints: readonly PointLike[],
): PointLike[] {
  const deduped: PointLike[] = [];
  for (const pt of rawPoints) {
    if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
    const prev = deduped[deduped.length - 1];
    if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) > POINT_EPSILON) {
      deduped.push({ x: pt.x, y: pt.y });
    }
  }
  if (deduped.length <= 2) return deduped;

  const simplified: PointLike[] = [deduped[0]];
  for (let i = 1; i < deduped.length - 1; i += 1) {
    const prev = simplified[simplified.length - 1];
    const curr = deduped[i];
    const next = deduped[i + 1];
    const sameX =
      Math.abs(prev.x - curr.x) <= POINT_EPSILON &&
      Math.abs(curr.x - next.x) <= POINT_EPSILON;
    const sameY =
      Math.abs(prev.y - curr.y) <= POINT_EPSILON &&
      Math.abs(curr.y - next.y) <= POINT_EPSILON;
    if (!sameX && !sameY) {
      simplified.push(curr);
    }
  }
  simplified.push(deduped[deduped.length - 1]);
  return simplified;
}

/**
 * Converts a polyline into an SVG path with rounded quadratic corners.
 */
export function polylineToRoundedSvgPath(
  rawPoints: readonly PointLike[],
  cornerRadius: number = EDGE_ROUTER_CORNER_RADIUS,
): string {
  const points = simplifyOrthogonalPolyline(rawPoints);
  if (points.length === 0) return "";
  if (points.length === 1) {
    return `M ${roundCoord(points[0].x)} ${roundCoord(points[0].y)}`;
  }
  if (points.length === 2 || cornerRadius <= 0) {
    return points
      .map(
        (pt, idx) =>
          `${idx === 0 ? "M" : "L"} ${roundCoord(pt.x)} ${roundCoord(pt.y)}`,
      )
      .join(" ");
  }

  const commands: string[] = [
    `M ${roundCoord(points[0].x)} ${roundCoord(points[0].y)}`,
  ];

  for (let i = 1; i < points.length - 1; i += 1) {
    const prev = points[i - 1];
    const curr = points[i];
    const next = points[i + 1];

    const dx1 = curr.x - prev.x;
    const dy1 = curr.y - prev.y;
    const len1 = Math.hypot(dx1, dy1);

    const dx2 = next.x - curr.x;
    const dy2 = next.y - curr.y;
    const len2 = Math.hypot(dx2, dy2);

    const radius = Math.min(cornerRadius, len1 / 2, len2 / 2);
    if (
      radius <= POINT_EPSILON ||
      len1 <= POINT_EPSILON ||
      len2 <= POINT_EPSILON
    ) {
      commands.push(`L ${roundCoord(curr.x)} ${roundCoord(curr.y)}`);
      continue;
    }

    const startX = roundCoord(curr.x - (dx1 / len1) * radius);
    const startY = roundCoord(curr.y - (dy1 / len1) * radius);
    const endX = roundCoord(curr.x + (dx2 / len2) * radius);
    const endY = roundCoord(curr.y + (dy2 / len2) * radius);

    commands.push(
      `L ${startX} ${startY}`,
      `Q ${roundCoord(curr.x)} ${roundCoord(curr.y)} ${endX} ${endY}`,
    );
  }

  const last = points[points.length - 1];
  commands.push(`L ${roundCoord(last.x)} ${roundCoord(last.y)}`);
  return commands.join(" ");
}

/**
 * Computes centered label coordinates at 50% of the polyline's arc length.
 */
export function computePolylineLabelPosition(
  rawPoints: readonly PointLike[],
): PointLike {
  const points = simplifyOrthogonalPolyline(rawPoints);
  if (points.length === 0) return { x: 0, y: 0 };
  if (points.length === 1) {
    return { x: roundCoord(points[0].x), y: roundCoord(points[0].y) };
  }

  let totalLength = 0;
  const segmentLengths: number[] = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const len = Math.hypot(
      points[i + 1].x - points[i].x,
      points[i + 1].y - points[i].y,
    );
    segmentLengths.push(len);
    totalLength += len;
  }

  if (totalLength <= POINT_EPSILON) {
    return { x: roundCoord(points[0].x), y: roundCoord(points[0].y) };
  }

  const halfLength = totalLength / 2;
  let traversed = 0;
  for (let i = 0; i < segmentLengths.length; i += 1) {
    const len = segmentLengths[i];
    if (traversed + len >= halfLength && len > POINT_EPSILON) {
      const ratio = (halfLength - traversed) / len;
      return {
        x: roundCoord(points[i].x + (points[i + 1].x - points[i].x) * ratio),
        y: roundCoord(points[i].y + (points[i + 1].y - points[i].y) * ratio),
      };
    }
    traversed += len;
  }

  const last = points[points.length - 1];
  return { x: roundCoord(last.x), y: roundCoord(last.y) };
}

/**
 * Computes the `@xyflow/svelte` `getSmoothStepPath` fallback for an edge request.
 */
export function computeSmoothStepFallbackPath(
  request: GraphEdgeRouteRequest,
): RoutedGraphEdgePath {
  const src = applyHandleOffset(
    request.sourceX,
    request.sourceY,
    request.sourcePosition,
    request.sourceOffset ?? 0,
  );
  const tgt = applyHandleOffset(
    request.targetX,
    request.targetY,
    request.targetPosition,
    request.targetOffset ?? 0,
  );
  const [path, lx, ly] = getSmoothStepPath({
    sourceX: src.x,
    sourceY: src.y,
    sourcePosition: request.sourcePosition,
    targetX: tgt.x,
    targetY: tgt.y,
    targetPosition: request.targetPosition,
    borderRadius: request.cornerRadius ?? EDGE_ROUTER_CORNER_RADIUS,
    stepPosition: request.stepPosition ?? 0.5,
  });
  return {
    path,
    labelX: lx + (request.labelOffsetX ?? 0),
    labelY: ly + (request.labelOffsetY ?? 0),
    points: [src, tgt],
    usedFallback: true,
  };
}

function notifyReadyListeners(): void {
  for (const listener of readyListeners) {
    try {
      listener();
    } catch {
      // Listener errors should not break WASM initialization.
    }
  }
}

/**
 * Subscribes to `libavoid-js` WASM load completion and returns an idempotent unsubscribe callback.
 */
export function onAvoidRouterReady(listener: () => void): () => void {
  readyListeners.add(listener);
  return () => {
    readyListeners.delete(listener);
  };
}

/**
 * Returns the synchronously available `Avoid` module instance if already loaded, else `null`.
 */
export function getLoadedAvoid(): Avoid | null {
  if (loadedAvoid) return loadedAvoid;
  if (loadFailed || cacheReset) return null;
  if (AvoidLib.avoidLib) {
    loadedAvoid = AvoidLib.avoidLib;
    return loadedAvoid;
  }
  return null;
}

/**
 * Loads and caches the `libavoid-js` WASM module once. Logs a structured error and
 * returns `null` if loading fails so callers can safely use the smooth-step fallback.
 */
export async function ensureAvoidRouterReady(
  deps: AvoidLoaderDeps = {},
): Promise<Avoid | null> {
  const existing = getLoadedAvoid();
  if (existing && !deps.loadAvoid && !deps.getAvoidInstance) {
    return existing;
  }
  if (loadPromise && !deps.loadAvoid && !deps.getAvoidInstance) {
    return loadPromise;
  }

  const loadFn = deps.loadAvoid ?? ((path?: string) => AvoidLib.load(path));
  const getInstanceFn = deps.getAvoidInstance ?? (() => AvoidLib.getInstance());
  const targetWasmUrl = deps.wasmUrl ?? libavoidWasmUrl;
  const activeLogger = deps.logger ?? logger;

  const task = (async () => {
    try {
      if (!deps.loadAvoid && !deps.getAvoidInstance && AvoidLib.avoidLib) {
        const instance = getInstanceFn();
        loadedAvoid = instance;
        loadFailed = false;
        loadErrorLogged = false;
        cacheReset = false;
        notifyReadyListeners();
        return instance;
      }
      await loadFn(targetWasmUrl);
      const instance = getInstanceFn();
      loadedAvoid = instance;
      loadFailed = false;
      loadErrorLogged = false;
      cacheReset = false;
      notifyReadyListeners();
      return instance;
    } catch (err) {
      loadedAvoid = null;
      loadFailed = true;
      loadErrorLogged = true;
      cacheReset = false;
      activeLogger.error(
        LOG_TARGET,
        "Failed to load libavoid-js WASM module; falling back to smooth step paths",
        { wasm_url: targetWasmUrl },
        err,
      );
      return null;
    }
  })();

  if (!deps.loadAvoid && !deps.getAvoidInstance) {
    loadPromise = task.finally(() => {
      loadPromise = null;
    });
    return loadPromise;
  }
  return task;
}

/**
 * Resets cached WASM loader state (intended for unit tests).
 */
export function resetAvoidRouterCacheForTest(): void {
  loadedAvoid = null;
  loadPromise = null;
  loadFailed = false;
  loadErrorLogged = false;
  cacheReset = true;
}

function buildFallbackMap(
  edges: readonly GraphEdgeRouteRequest[],
): Map<string, RoutedGraphEdgePath> {
  const result = new Map<string, RoutedGraphEdgePath>();
  for (const edge of edges) {
    result.set(edge.id, computeSmoothStepFallbackPath(edge));
  }
  return result;
}

/**
 * Routes a batch of edges around obstacle shapes using `libavoid-js` orthogonal
 * routing, freeing all WASM router/shape/connector instances in a `finally` block.
 * Falls back to `getSmoothStepPath` and logs a structured error via `$lib/transport`
 * when `libavoid-js` fails to load or route.
 */
export function routeEdgesWithLibavoid({
  obstacles,
  edges,
  avoid,
  cornerRadius = EDGE_ROUTER_CORNER_RADIUS,
  routingParameters,
  routingOptions,
  logger: customLogger,
}: RouteEdgesWithLibavoidInput): Map<string, RoutedGraphEdgePath> {
  if (edges.length === 0) {
    return new Map();
  }

  const activeLogger = customLogger ?? logger;
  const resolvedAvoid = avoid !== undefined ? avoid : getLoadedAvoid();

  if (!resolvedAvoid) {
    if ((avoid === null || loadFailed) && !loadErrorLogged) {
      loadErrorLogged = true;
      activeLogger.error(
        LOG_TARGET,
        "libavoid-js router unavailable; falling back to smooth step paths",
        {
          edge_count: edges.length,
          obstacle_count: obstacles.length,
        },
      );
    }
    return buildFallbackMap(edges);
  }

  const params: AvoidRoutingParameters = {
    ...DEFAULT_AVOID_ROUTING_PARAMETERS,
    ...(routingParameters ?? {}),
  };
  const opts: AvoidRoutingOptions = {
    ...DEFAULT_AVOID_ROUTING_OPTIONS,
    ...(routingOptions ?? {}),
  };

  let router: Router | null = null;
  const result = new Map<string, RoutedGraphEdgePath>();

  try {
    router = new resolvedAvoid.Router(
      resolvedAvoid.RouterFlag.OrthogonalRouting,
    );

    router.setRoutingParameter(
      resolvedAvoid.RoutingParameter.shapeBufferDistance,
      params.shapeBufferDistance,
    );
    router.setRoutingParameter(
      resolvedAvoid.RoutingParameter.idealNudgingDistance,
      params.idealNudgingDistance,
    );
    router.setRoutingParameter(
      resolvedAvoid.RoutingParameter.segmentPenalty,
      params.segmentPenalty,
    );
    router.setRoutingParameter(
      resolvedAvoid.RoutingParameter.crossingPenalty,
      params.crossingPenalty,
    );

    router.setRoutingOption(
      resolvedAvoid.RoutingOption.nudgeOrthogonalSegmentsConnectedToShapes,
      opts.nudgeOrthogonalSegmentsConnectedToShapes,
    );
    router.setRoutingOption(
      resolvedAvoid.RoutingOption.nudgeOrthogonalTouchingColinearSegments,
      opts.nudgeOrthogonalTouchingColinearSegments,
    );
    router.setRoutingOption(
      resolvedAvoid.RoutingOption.penaliseOrthogonalSharedPathsAtConnEnds,
      opts.penaliseOrthogonalSharedPathsAtConnEnds,
    );

    const validObstacles = obstacles.filter(isFiniteRect);
    const shapeById = new Map<
      string,
      { readonly shape: ShapeRef; readonly rect: GraphObstacleRect }
    >();
    for (const rect of validObstacles) {
      const shape = router.addShape({
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
      });
      shapeById.set(rect.id, { shape, rect });
    }

    const pinClassIds = new Map<string, number>();
    let nextPinClassId = 1;

    const resolveEndpoint = (
      shapeId: string | undefined,
      point: PointLike,
      position: Position,
    ): ConnEndLike => {
      const directions = positionToConnDirFlag(resolvedAvoid, position);
      const entry = shapeId ? shapeById.get(shapeId) : undefined;
      if (!entry) {
        return { x: point.x, y: point.y, directions };
      }

      const relX = roundCoord(
        clampCoord(point.x - entry.rect.x, 0, entry.rect.width),
      );
      const relY = roundCoord(
        clampCoord(point.y - entry.rect.y, 0, entry.rect.height),
      );
      const pinKey = `${entry.rect.id}:${relX}:${relY}:${directions}`;
      let classId = pinClassIds.get(pinKey);
      if (classId === undefined) {
        classId = nextPinClassId++;
        const pin = entry.shape.addPin({
          classId,
          x: relX,
          y: relY,
          proportional: false,
          directions,
        });
        pin.setExclusive(false);
        pinClassIds.set(pinKey, classId);
      }
      return { shape: entry.shape, pin: classId };
    };

    const connectors: {
      readonly edge: GraphEdgeRouteRequest;
      readonly conn: ConnRef;
    }[] = [];

    for (const edge of edges) {
      if (
        !Number.isFinite(edge.sourceX) ||
        !Number.isFinite(edge.sourceY) ||
        !Number.isFinite(edge.targetX) ||
        !Number.isFinite(edge.targetY)
      ) {
        result.set(edge.id, computeSmoothStepFallbackPath(edge));
        continue;
      }

      const srcPoint = applyHandleOffset(
        edge.sourceX,
        edge.sourceY,
        edge.sourcePosition,
        edge.sourceOffset ?? 0,
      );
      const tgtPoint = applyHandleOffset(
        edge.targetX,
        edge.targetY,
        edge.targetPosition,
        edge.targetOffset ?? 0,
      );

      const srcEnd = resolveEndpoint(
        edge.sourceId,
        srcPoint,
        edge.sourcePosition,
      );
      const tgtEnd = resolveEndpoint(
        edge.targetId,
        tgtPoint,
        edge.targetPosition,
      );

      const conn = router.addConnector(srcEnd, tgtEnd);
      connectors.push({ edge, conn });
    }

    if (connectors.length > 0) {
      router.processTransaction();
    }

    for (const { edge, conn } of connectors) {
      const route = conn.displayRoute();
      if (!conn.hasValidRoute() || !Array.isArray(route) || route.length < 2) {
        activeLogger.error(
          LOG_TARGET,
          "libavoid-js produced an invalid connector route; falling back to smooth step path",
          {
            edge_id: edge.id,
            source_id: edge.sourceId ?? null,
            target_id: edge.targetId ?? null,
          },
        );
        result.set(edge.id, computeSmoothStepFallbackPath(edge));
        continue;
      }

      const points = route.map((pt) => ({ x: pt.x, y: pt.y }));
      const path = polylineToRoundedSvgPath(
        points,
        edge.cornerRadius ?? cornerRadius,
      );
      if (!path) {
        result.set(edge.id, computeSmoothStepFallbackPath(edge));
        continue;
      }
      const center = computePolylineLabelPosition(points);
      result.set(edge.id, {
        path,
        labelX: center.x + (edge.labelOffsetX ?? 0),
        labelY: center.y + (edge.labelOffsetY ?? 0),
        points,
        usedFallback: false,
      });
    }

    return result;
  } catch (err) {
    activeLogger.error(
      LOG_TARGET,
      "libavoid-js routing pass failed; falling back to smooth step paths",
      {
        edge_count: edges.length,
        obstacle_count: obstacles.length,
      },
      err,
    );
    return buildFallbackMap(edges);
  } finally {
    if (router && !router.isDeleted()) {
      router.delete();
    }
  }
}

/**
 * Convenience helper to route a single edge with `libavoid-js` and optional obstacles.
 */
export function routeSingleEdgeWithLibavoid(
  request: GraphEdgeRouteRequest,
  obstacles: readonly GraphObstacleRect[] = [],
  options: Omit<RouteEdgesWithLibavoidInput, "obstacles" | "edges"> = {},
): RoutedGraphEdgePath {
  const routed = routeEdgesWithLibavoid({
    obstacles,
    edges: [request],
    ...options,
  });
  return routed.get(request.id) ?? computeSmoothStepFallbackPath(request);
}

export interface MeasuredFlowNodeLike {
  readonly id: string;
  readonly width?: number;
  readonly height?: number;
  readonly measured?: {
    readonly width?: number;
    readonly height?: number;
  };
}

/**
 * Extracts positive node dimensions from Svelte Flow node objects, preferring
 * DOM-measured sizes and falling back to initial/layout sizes when provided.
 */
export function collectMeasuredNodeSizes(
  flowNodes: readonly MeasuredFlowNodeLike[],
  fallbackSizes?: ReadonlyMap<
    string,
    { readonly width: number; readonly height: number }
  >,
): Map<string, { width: number; height: number }> {
  const sizes = new Map<string, { width: number; height: number }>();
  for (const flowNode of flowNodes) {
    const width = flowNode.measured?.width ?? flowNode.width;
    const height = flowNode.measured?.height ?? flowNode.height;
    if (width && height && width > 0 && height > 0) {
      sizes.set(flowNode.id, { width, height });
    }
  }
  if (fallbackSizes) {
    for (const [id, size] of fallbackSizes) {
      if (!sizes.has(id) && size.width > 0 && size.height > 0) {
        sizes.set(id, { width: size.width, height: size.height });
      }
    }
  }
  return sizes;
}

/**
 * Computes absolute obstacle bounds for non-container graph nodes (resolving
 * relative positions inside parent containers) and routes all graph edges
 * together in a single `libavoid-js` pass.
 */
export function routeGraphLayoutEdges({
  nodes,
  edges,
  measuredSizes,
  avoid,
  cornerRadius = EDGE_ROUTER_CORNER_RADIUS,
  logger: customLogger,
}: {
  readonly nodes: readonly GraphNodeBoundsInput[];
  readonly edges: readonly GraphEdgeRouteDescriptor[];
  readonly measuredSizes?: ReadonlyMap<
    string,
    { readonly width: number; readonly height: number }
  >;
  readonly avoid?: Avoid | null;
  readonly cornerRadius?: number;
  readonly logger?: Pick<FrontendLogger, "error">;
}): Map<string, RoutedGraphEdgePath> {
  if (edges.length === 0) {
    return new Map();
  }

  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const absPosCache = new Map<string, GraphPosition>();

  const resolveAbsPosition = (
    node: GraphNodeBoundsInput,
    visited: Set<string> = new Set(),
  ): GraphPosition => {
    const cached = absPosCache.get(node.id);
    if (cached) return cached;
    if (!node.parentId || visited.has(node.id)) {
      absPosCache.set(node.id, node.position);
      return node.position;
    }
    const parent = nodeById.get(node.parentId);
    if (!parent) {
      absPosCache.set(node.id, node.position);
      return node.position;
    }
    visited.add(node.id);
    const parentPos = resolveAbsPosition(parent, visited);
    const absPos = {
      x: parentPos.x + node.position.x,
      y: parentPos.y + node.position.y,
    };
    absPosCache.set(node.id, absPos);
    return absPos;
  };

  const boundsById = new Map<string, GraphObstacleRect>();
  const obstacles: GraphObstacleRect[] = [];

  for (const node of nodes) {
    const absPos = resolveAbsPosition(node);
    const measured = measuredSizes?.get(node.id);
    const width =
      measured?.width && measured.width > 0
        ? measured.width
        : (node.width ?? 0);
    const height =
      measured?.height && measured.height > 0
        ? measured.height
        : (node.height ?? 0);
    const rect: GraphObstacleRect = {
      id: node.id,
      x: absPos.x,
      y: absPos.y,
      width,
      height,
    };
    boundsById.set(node.id, rect);
    if (!node.isContainer && isFiniteRect(rect)) {
      obstacles.push(rect);
    }
  }

  const routeRequests: GraphEdgeRouteRequest[] = [];
  for (const edge of edges) {
    const srcBounds = boundsById.get(edge.source);
    const tgtBounds = boundsById.get(edge.target);
    if (!srcBounds || !tgtBounds) continue;

    const sourcePosition = toFlowPosition(edge.sourceHandle, Position.Bottom);
    const targetPosition = toFlowPosition(edge.targetHandle, Position.Top);
    const srcAnchor = resolveHandleAnchor(srcBounds, sourcePosition);
    const tgtAnchor = resolveHandleAnchor(tgtBounds, targetPosition);

    routeRequests.push({
      id: edge.id,
      sourceId: edge.source,
      targetId: edge.target,
      sourceX: srcAnchor.x,
      sourceY: srcAnchor.y,
      targetX: tgtAnchor.x,
      targetY: tgtAnchor.y,
      sourcePosition,
      targetPosition,
      sourceOffset: edge.sourceOffset,
      targetOffset: edge.targetOffset,
      stepPosition: edge.stepPosition,
      labelOffsetX: edge.labelOffsetX,
      labelOffsetY: edge.labelOffsetY,
      cornerRadius,
    });
  }

  return routeEdgesWithLibavoid({
    obstacles,
    edges: routeRequests,
    avoid,
    cornerRadius,
    logger: customLogger,
  });
}
