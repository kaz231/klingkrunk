import type { Position } from "@xyflow/svelte";
import type { Component } from "svelte";
import { isFlowEdgeHovered } from "../utils/flowHover.js";

/**
 * Graph element kinds managed by the shared graph contracts and registry.
 */
export const GRAPH_ELEMENT_KIND = Object.freeze({
  NODE: "node",
  EDGE: "edge",
} as const);

export type GraphElementKind =
  (typeof GRAPH_ELEMENT_KIND)[keyof typeof GRAPH_ELEMENT_KIND];

/**
 * Severity levels for node and edge validation issues.
 */
export const GRAPH_VALIDATION_SEVERITY = Object.freeze({
  ERROR: "error",
  WARNING: "warning",
} as const);

export type GraphValidationSeverity =
  (typeof GRAPH_VALIDATION_SEVERITY)[keyof typeof GRAPH_VALIDATION_SEVERITY];

/**
 * Visual intent variants for graph node and edge actions.
 */
export const GRAPH_ACTION_VARIANT = Object.freeze({
  DEFAULT: "default",
  DANGER: "danger",
} as const);

export type GraphActionVariant =
  (typeof GRAPH_ACTION_VARIANT)[keyof typeof GRAPH_ACTION_VARIANT];

/**
 * Layout dimensions of a graph node in canvas coordinates.
 */
export interface GraphSize {
  readonly width: number;
  readonly height: number;
}

/**
 * Descriptive metadata for a registered graph node or edge type.
 */
export interface GraphElementMetadata {
  readonly label: string;
  readonly description?: string;
  readonly category?: string;
  readonly badge?: string;
}

export type GraphNodeMetadata = GraphElementMetadata;
export type GraphEdgeMetadata = GraphElementMetadata;

/**
 * Single validation diagnostic reported for a node or edge instance.
 */
export interface GraphValidationIssue {
  readonly message: string;
  readonly severity?: GraphValidationSeverity;
  readonly field?: string;
  readonly code?: string;
}

/**
 * Aggregate validation outcome for a node or edge instance.
 */
export interface GraphValidationResult {
  readonly isValid: boolean;
  readonly issues: readonly GraphValidationIssue[];
}

/**
 * Builds a frozen {@link GraphValidationResult} from an issue list.
 * Warnings alone do not mark the element invalid.
 */
export function createGraphValidationResult(
  issues: readonly GraphValidationIssue[] = [],
): GraphValidationResult {
  const normalizedIssues = Object.freeze([...issues]);
  const hasError = normalizedIssues.some(
    (issue) =>
      (issue.severity ?? GRAPH_VALIDATION_SEVERITY.ERROR) ===
      GRAPH_VALIDATION_SEVERITY.ERROR,
  );
  return Object.freeze({
    isValid: !hasError,
    issues: normalizedIssues,
  });
}

/**
 * Action descriptor exposed by a graph node or edge handler.
 */
export interface GraphAction<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  TData = any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  TContext = any,
> {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly variant?: GraphActionVariant;
  readonly disabled?: boolean;
  readonly testId?: string;
  readonly execute: (data: TData, context: TContext) => void | Promise<void>;
}

/**
 * Svelte component rendered on a `@xyflow/svelte` canvas for a graph element.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type GraphCanvasComponent = Component<any>;

/**
 * Svelte component rendered on the `@xyflow/svelte` canvas for a node.
 */
export type GraphNodeCanvasComponent = GraphCanvasComponent;

/**
 * Svelte component rendered on the `@xyflow/svelte` canvas for an edge.
 */
export type GraphEdgeCanvasComponent = GraphCanvasComponent;

/**
 * Optional Svelte component rendered in an inspector/drawer to configure an element.
 */
export type GraphConfigComponent = GraphCanvasComponent;

/**
 * Abstract contract implemented by every graph node type handler.
 */
export interface GraphNodeHandler<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  TData = any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  TContext = any,
  TType extends string = string,
> {
  readonly type: TType;
  readonly metadata: GraphNodeMetadata;
  readonly getLayoutSize: (data: TData, context: TContext) => GraphSize;
  readonly validate: (data: TData, context: TContext) => GraphValidationResult;
  readonly getActions: (
    data: TData,
    context: TContext,
  ) => readonly GraphAction<TData, TContext>[];
  readonly canvasComponent: GraphNodeCanvasComponent;
  readonly configComponent?: GraphConfigComponent;
}

/**
 * Geometry and payload inputs passed to an edge handler's path router.
 */
export interface GraphEdgePathInput<TData = unknown> {
  readonly sourceX: number;
  readonly sourceY: number;
  readonly targetX: number;
  readonly targetY: number;
  readonly sourcePosition: Position;
  readonly targetPosition: Position;
  readonly data?: TData;
}

/**
 * Computed SVG path and label coordinates returned by an edge path router.
 */
export interface GraphEdgePath {
  readonly path: string;
  readonly labelX: number;
  readonly labelY: number;
}

/**
 * Selection and hover inputs passed to an edge handler's highlight resolver.
 */
export interface GraphEdgeHighlightInput<TData = unknown> {
  readonly edgeId: string;
  readonly sourceId?: string | null;
  readonly targetId: string;
  readonly selectedId?: string | null;
  readonly hoveredNodeIds?: ReadonlySet<string> | null;
  readonly hoveredEdgeIds?: ReadonlySet<string> | null;
  readonly data?: TData;
}

/**
 * Visual highlight state derived for an edge on the canvas.
 */
export interface GraphEdgeHighlightState {
  readonly isSelected: boolean;
  readonly isIncoming: boolean;
  readonly isHovered: boolean;
  readonly isHighlighted: boolean;
}

/**
 * Default edge highlight resolver based on direct selection, incoming target
 * selection, and edge or endpoint node hover state.
 */
export function resolveDefaultEdgeHighlight(
  input: GraphEdgeHighlightInput,
): GraphEdgeHighlightState {
  const selectedId = input.selectedId ?? null;
  const isSelected = selectedId !== null && selectedId === input.edgeId;
  const isIncoming = selectedId !== null && selectedId === input.targetId;
  const isHovered = isFlowEdgeHovered({
    edgeId: input.edgeId,
    sourceId: input.sourceId,
    targetId: input.targetId,
    hoveredNodeIds: input.hoveredNodeIds,
    hoveredEdgeIds: input.hoveredEdgeIds,
  });
  return {
    isSelected,
    isIncoming,
    isHovered,
    isHighlighted: isSelected || isIncoming || isHovered,
  };
}

/**
 * Abstract contract implemented by every graph edge type handler.
 */
export interface GraphEdgeHandler<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  TData = any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  TContext = any,
  TType extends string = string,
> {
  readonly type: TType;
  readonly metadata: GraphEdgeMetadata;
  readonly routePath: (
    input: GraphEdgePathInput<TData>,
    context: TContext,
  ) => GraphEdgePath;
  readonly getHighlightState: (
    input: GraphEdgeHighlightInput<TData>,
    context: TContext,
  ) => GraphEdgeHighlightState;
  readonly validate: (data: TData, context: TContext) => GraphValidationResult;
  readonly getActions: (
    data: TData,
    context: TContext,
  ) => readonly GraphAction<TData, TContext>[];
  readonly canvasComponent: GraphEdgeCanvasComponent;
  readonly configComponent?: GraphConfigComponent;
}
