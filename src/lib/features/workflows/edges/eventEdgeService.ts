import {
  allowGraphCapability,
  createGraphValidationResult,
  denyGraphCapability,
  GRAPH_ACTION_VARIANT,
  type GraphCapabilityCheck,
  type GraphEdgeConnectInput,
  type GraphEdgeHighlightInput,
  type GraphEdgeHighlightState,
  type GraphEdgeLayoutHints,
  type GraphEdgeLayoutHintsInput,
  type GraphEdgeMetadata,
  type GraphEdgePath,
  type GraphEdgePathInput,
  type GraphValidationIssue,
  type GraphValidationResult,
} from "$lib/shared/graph";
import { resolveWorkflowEdgeHighlight } from "../components/workflowEdgeHighlight.js";
import { computeWorkflowEdgePath } from "../components/workflowEdgePath.js";
import {
  describeWorkflowNode,
  WORKFLOW_EDGE_TYPE,
  WORKFLOW_HANDLE,
  WORKFLOW_NODE_TYPE,
} from "../nodes/shared.js";
import {
  allocLocalKey,
  getWorkflowEventLabel,
  supportsNodeEvent,
  WORKFLOW_EVENT_DESCRIPTORS,
} from "../stepSchema.js";
import {
  WORKFLOW_GRAPH_NODE_TYPE,
  WORKFLOW_NODE_EVENT,
  type WorkflowFormLike,
  type WorkflowFormState,
  type WorkflowGraphEdgeDraft,
  type WorkflowGraphNodeDraft,
  type WorkflowLoopGroupDraft,
  type WorkflowNodeEvent,
} from "../types.js";
import type {
  EdgePatch,
  EdgeRemovalPlan,
  WorkflowEdgeAction,
  WorkflowEdgeConfigPropsInput,
  WorkflowEdgeHandlerContext,
  WorkflowEventEdgeData,
  WorkflowEventEdgeRecord,
} from "./shared.js";

function isKnownWorkflowEvent(value: unknown): value is WorkflowNodeEvent {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(WORKFLOW_EVENT_DESCRIPTORS, value)
  );
}

function collectReachableNodeKeys(
  startKeys: readonly string[],
  edges: readonly WorkflowGraphEdgeDraft[],
): Set<string> {
  const adj = new Map<string, string[]>();
  for (const edge of edges) {
    const targets = adj.get(edge.sourceNodeKey);
    if (targets) {
      targets.push(edge.targetNodeKey);
    } else {
      adj.set(edge.sourceNodeKey, [edge.targetNodeKey]);
    }
  }
  const visited = new Set<string>();
  const queue: string[] = [];
  for (const key of startKeys) {
    if (!visited.has(key)) {
      visited.add(key);
      queue.push(key);
    }
  }
  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head];
    for (const next of adj.get(current) ?? []) {
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }
  return visited;
}

/**
 * Pure domain service for `workflow_event` edges: path routing delegation,
 * highlight resolution, label formatting, validation, layout hints, and form
 * mutations without `.svelte` component imports.
 */
export class EventEdgeService {
  readonly type = WORKFLOW_EDGE_TYPE.EVENT;
  readonly allowParallel = true;
  readonly metadata: GraphEdgeMetadata = Object.freeze({
    label: "Event Transition",
    description:
      "Transitions execution to a target node when a source event fires.",
    category: "flow",
    badge: "Event",
  });

  readonly routePath = (
    input: GraphEdgePathInput<WorkflowEventEdgeRecord>,
    _context: WorkflowEdgeHandlerContext = {},
  ): GraphEdgePath => {
    return computeWorkflowEdgePath({
      ...(input.edgeId !== undefined ? { edgeId: input.edgeId } : {}),
      sourceX: input.sourceX,
      sourceY: input.sourceY,
      targetX: input.targetX,
      targetY: input.targetY,
      sourcePosition: input.sourcePosition,
      targetPosition: input.targetPosition,
      data: input.data as WorkflowEventEdgeData | undefined,
      ...(input.routedPath !== undefined
        ? { routedPath: input.routedPath }
        : {}),
      ...(input.obstacles !== undefined ? { obstacles: input.obstacles } : {}),
    });
  };

  readonly getHighlightState = (
    input: GraphEdgeHighlightInput<WorkflowEventEdgeRecord>,
    _context: WorkflowEdgeHandlerContext = {},
  ): GraphEdgeHighlightState => {
    return resolveWorkflowEdgeHighlight({
      edgeId: input.edgeId,
      sourceId: input.sourceId,
      targetId: input.targetId,
      selectedNodeId: input.selectedId,
      hoveredNodeIds: input.hoveredNodeIds,
      hoveredEdgeIds: input.hoveredEdgeIds,
    });
  };

  /**
   * Resolves the human-readable event label for an event edge or event name.
   */
  readonly getEventLabel = (
    edgeOrEvent:
      WorkflowEventEdgeRecord | WorkflowNodeEvent | string | null | undefined,
  ): string => {
    if (!edgeOrEvent) return "";
    if (typeof edgeOrEvent === "string") {
      return getWorkflowEventLabel(edgeOrEvent);
    }
    return edgeOrEvent.eventLabel || getWorkflowEventLabel(edgeOrEvent.event);
  };

  /**
   * Formats the canvas pill label including loop-back (`↺`) and exit (`↪`) markers.
   */
  readonly formatLabel = (
    data: WorkflowEventEdgeRecord | null | undefined,
  ): string => {
    if (!data) return "";
    const eventLabel = this.getEventLabel(data);
    if (!eventLabel) return "";
    if (data.isLoopBack) return `↺ ${eventLabel}`;
    if (data.isExit) return `↪ ${eventLabel}`;
    return eventLabel;
  };

  readonly getTitle = (
    data: WorkflowEventEdgeRecord,
    _context: WorkflowEdgeHandlerContext = {},
  ): string => {
    return this.formatLabel(data);
  };

  readonly getDrawerTitle = (
    data: WorkflowEventEdgeRecord,
    _context: WorkflowEdgeHandlerContext = {},
  ): string => {
    const eventLabel = this.getEventLabel(data);
    return eventLabel ? `Edge · ${eventLabel}` : "Edge";
  };

  readonly validate = (
    data: WorkflowEventEdgeRecord,
    context: WorkflowEdgeHandlerContext = {},
  ): GraphValidationResult => {
    const issues: GraphValidationIssue[] = [];
    const srcKey = String(data?.sourceNodeKey ?? "").trim();
    const tgtKey = String(data?.targetNodeKey ?? "").trim();

    if (!context?.form) {
      if (!srcKey) {
        issues.push({
          message: "Edge source node key cannot be empty.",
          field: "sourceNodeKey",
        });
      }
      if (!tgtKey) {
        issues.push({
          message: "Edge target node key cannot be empty.",
          field: "targetNodeKey",
        });
      }
      if (!isKnownWorkflowEvent(data?.event)) {
        issues.push({
          message: `Unsupported edge event '${String(data?.event ?? "")}'.`,
          field: "event",
        });
      }
      return createGraphValidationResult(issues);
    }

    const nodes: readonly WorkflowGraphNodeDraft[] = Array.isArray(
      context.form.nodes,
    )
      ? context.form.nodes
      : [];
    const edges: readonly WorkflowGraphEdgeDraft[] = Array.isArray(
      context.form.edges,
    )
      ? context.form.edges
      : [];

    const srcNode = nodes.find((n) => n.nodeKey === srcKey);
    const tgtNode = nodes.find((n) => n.nodeKey === tgtKey);

    if (!srcNode) {
      issues.push({
        message: `Edge references unknown source node '${srcKey}'.`,
        field: "sourceNodeKey",
      });
    }
    if (!tgtNode) {
      issues.push({
        message: `Edge references unknown target node '${tgtKey}'.`,
        field: "targetNodeKey",
      });
    }

    if (srcNode && tgtNode) {
      if (srcNode.nodeType === WORKFLOW_GRAPH_NODE_TYPE.END) {
        issues.push({
          message: `End node '${describeWorkflowNode(srcNode)}' cannot have outgoing edges.`,
          field: "sourceNodeKey",
        });
      } else if (tgtNode.nodeType === WORKFLOW_GRAPH_NODE_TYPE.START) {
        issues.push({
          message: `Start node '${describeWorkflowNode(tgtNode)}' cannot accept incoming edges.`,
          field: "targetNodeKey",
        });
      } else if (!supportsNodeEvent(srcNode.nodeType, data.event)) {
        issues.push({
          message: `Node '${describeWorkflowNode(srcNode)}' (type '${srcNode.nodeType}') does not support outgoing event '${data.event}'.`,
          field: "event",
        });
      } else {
        const duplicate = edges.some(
          (other) =>
            other !== data &&
            other.localKey !== data.localKey &&
            other.sourceNodeKey === srcKey &&
            other.event === data.event &&
            other.targetNodeKey === tgtKey,
        );
        if (duplicate) {
          issues.push({
            message: `Duplicate edge from '${describeWorkflowNode(srcNode)}' on event '${data.event}' to '${describeWorkflowNode(tgtNode)}'.`,
            field: "targetNodeKey",
          });
        }
      }
    }

    return createGraphValidationResult(issues);
  };

  readonly canConnect = (
    input: GraphEdgeConnectInput<WorkflowEventEdgeRecord>,
    _context: WorkflowEdgeHandlerContext = {},
  ): GraphCapabilityCheck => {
    const sourceDraft = input.sourceData as WorkflowGraphNodeDraft | undefined;
    const targetDraft = input.targetData as WorkflowGraphNodeDraft | undefined;
    const sourceType = sourceDraft?.nodeType ?? input.sourceType;
    const targetType = targetDraft?.nodeType ?? input.targetType;

    if (
      sourceType === WORKFLOW_GRAPH_NODE_TYPE.END ||
      sourceType === WORKFLOW_NODE_TYPE.END
    ) {
      return denyGraphCapability("End nodes cannot have outgoing edges.");
    }
    if (
      targetType === WORKFLOW_GRAPH_NODE_TYPE.START ||
      targetType === WORKFLOW_NODE_TYPE.START
    ) {
      return denyGraphCapability("Start nodes cannot accept incoming edges.");
    }
    if (
      sourceDraft?.nodeType &&
      !supportsNodeEvent(sourceDraft.nodeType, input.edgeData?.event)
    ) {
      return denyGraphCapability(
        `Source node type '${sourceDraft.nodeType}' does not support event '${String(input.edgeData?.event ?? "")}'.`,
      );
    }
    return allowGraphCapability();
  };

  readonly isEquivalent = (
    a: WorkflowEventEdgeRecord,
    b: WorkflowEventEdgeRecord,
  ): boolean => {
    if (a.event !== b.event) return false;
    if (
      a.sourceNodeKey &&
      b.sourceNodeKey &&
      a.sourceNodeKey !== b.sourceNodeKey
    ) {
      return false;
    }
    if (
      a.targetNodeKey &&
      b.targetNodeKey &&
      a.targetNodeKey !== b.targetNodeKey
    ) {
      return false;
    }
    return true;
  };

  readonly getLayoutHints = (
    input: GraphEdgeLayoutHintsInput<WorkflowEventEdgeRecord>,
    _context: WorkflowEdgeHandlerContext = {},
  ): GraphEdgeLayoutHints => {
    const inSameGroup = Boolean(
      input.sourceParentId && input.sourceParentId === input.targetParentId,
    );
    const isLoopBack = Boolean(inSameGroup && input.isBackEdge);
    const isInternalContainerEdge = Boolean(inSameGroup && !isLoopBack);
    const isContainerExitEdge = Boolean(
      input.sourceParentId && input.sourceParentId !== input.targetParentId,
    );
    const isHorizontal = isLoopBack || isInternalContainerEdge;
    return {
      sourceHandle: isHorizontal
        ? WORKFLOW_HANDLE.RIGHT
        : WORKFLOW_HANDLE.BOTTOM,
      targetHandle: isHorizontal ? WORKFLOW_HANDLE.LEFT : WORKFLOW_HANDLE.TOP,
      participateInLayout: !isLoopBack,
      isBackEdge: isLoopBack,
      isInternalContainerEdge,
      isContainerExitEdge,
    };
  };

  readonly createDefaultData = (
    _context: WorkflowEdgeHandlerContext = {},
    params: Record<string, unknown> = {},
  ): WorkflowGraphEdgeDraft => ({
    localKey:
      typeof params.localKey === "number" ? params.localKey : allocLocalKey(),
    sourceNodeKey:
      typeof params.sourceNodeKey === "string" ? params.sourceNodeKey : "",
    event: isKnownWorkflowEvent(params.event)
      ? params.event
      : WORKFLOW_NODE_EVENT.COMPLETED,
    targetNodeKey:
      typeof params.targetNodeKey === "string" ? params.targetNodeKey : "",
  });

  readonly updateData = (
    data: WorkflowEventEdgeRecord,
    patch: unknown,
    _context: WorkflowEdgeHandlerContext = {},
  ): WorkflowEventEdgeRecord => {
    if (!patch || typeof patch !== "object") return data;
    const typedPatch = patch as EdgePatch;
    const nextEvent = isKnownWorkflowEvent(typedPatch.event)
      ? typedPatch.event
      : data.event;
    const nextSource =
      typeof typedPatch.sourceNodeKey === "string"
        ? typedPatch.sourceNodeKey
        : data.sourceNodeKey;
    const nextTarget =
      typeof typedPatch.targetNodeKey === "string"
        ? typedPatch.targetNodeKey
        : data.targetNodeKey;
    const hasEventLabel = data.eventLabel !== undefined;
    const nextEventLabel =
      hasEventLabel && nextEvent !== data.event
        ? getWorkflowEventLabel(nextEvent)
        : data.eventLabel;
    return {
      ...data,
      sourceNodeKey: nextSource,
      event: nextEvent,
      targetNodeKey: nextTarget,
      ...(hasEventLabel ? { eventLabel: nextEventLabel } : {}),
    };
  };

  /**
   * Appends a new event edge to `form.edges` unless an equivalent edge already exists.
   */
  readonly addToForm = (
    form: WorkflowFormState,
    sourceNodeKey: string,
    event: WorkflowNodeEvent,
    targetNodeKey: string,
  ): WorkflowGraphEdgeDraft[] => {
    const candidate = this.createDefaultData(
      {},
      { sourceNodeKey, event, targetNodeKey },
    );
    if (
      form.edges.some(
        (edge) =>
          edge.sourceNodeKey === sourceNodeKey &&
          edge.targetNodeKey === targetNodeKey &&
          this.isEquivalent(edge, candidate),
      )
    ) {
      return form.edges;
    }
    return [...form.edges, candidate];
  };

  /**
   * Updates an existing event edge in `form.edges` matching `edgeLocalKey`.
   */
  readonly updateInForm = (
    form: WorkflowFormState,
    edgeLocalKey: number,
    patch: EdgePatch,
  ): WorkflowGraphEdgeDraft[] => {
    return form.edges.map((edge) =>
      edge.localKey === edgeLocalKey
        ? (this.updateData(edge, patch) as WorkflowGraphEdgeDraft)
        : edge,
    );
  };

  /**
   * Computes the effect of deleting `edgeLocalKey`, including any unshared
   * downstream nodes that become unreachable after the edge is removed while
   * keeping downstream nodes still reached by another path.
   */
  readonly planRemovalFromForm = (
    form: WorkflowFormLike,
    edgeLocalKey: number,
  ): EdgeRemovalPlan => {
    const nodes: readonly WorkflowGraphNodeDraft[] = Array.isArray(form?.nodes)
      ? form.nodes
      : [];
    const edges: readonly WorkflowGraphEdgeDraft[] = Array.isArray(form?.edges)
      ? form.edges
      : [];
    const loopGroups: readonly WorkflowLoopGroupDraft[] = Array.isArray(
      form?.loopGroups,
    )
      ? form.loopGroups
      : [];

    const targetEdge = edges.find((e) => e.localKey === edgeLocalKey) ?? null;
    if (!targetEdge) {
      return {
        edge: null,
        removedNodes: [],
        nodes: [...nodes],
        edges: [...edges],
        loopGroups: [...loopGroups],
      };
    }

    const edgesWithoutTarget = edges.filter((e) => e.localKey !== edgeLocalKey);
    const nodeKeySet = new Set(nodes.map((n) => n.nodeKey));
    const downstreamKeys = nodeKeySet.has(targetEdge.targetNodeKey)
      ? collectReachableNodeKeys([targetEdge.targetNodeKey], edgesWithoutTarget)
      : new Set<string>();

    const startKeys = nodes
      .filter((n) => n.nodeType === WORKFLOW_GRAPH_NODE_TYPE.START)
      .map((n) => n.nodeKey);

    const removedNodeKeys = new Set<string>();
    if (startKeys.length > 0) {
      const reachableFromStart = collectReachableNodeKeys(
        startKeys,
        edgesWithoutTarget,
      );
      for (const node of nodes) {
        if (
          node.nodeType !== WORKFLOW_GRAPH_NODE_TYPE.START &&
          downstreamKeys.has(node.nodeKey) &&
          !reachableFromStart.has(node.nodeKey)
        ) {
          removedNodeKeys.add(node.nodeKey);
        }
      }
    } else {
      let changed = true;
      while (changed) {
        changed = false;
        const incomingCounts = new Map<string, number>();
        for (const edge of edgesWithoutTarget) {
          if (
            removedNodeKeys.has(edge.sourceNodeKey) ||
            removedNodeKeys.has(edge.targetNodeKey) ||
            edge.sourceNodeKey === edge.targetNodeKey
          ) {
            continue;
          }
          incomingCounts.set(
            edge.targetNodeKey,
            (incomingCounts.get(edge.targetNodeKey) ?? 0) + 1,
          );
        }
        for (const key of downstreamKeys) {
          if (
            !removedNodeKeys.has(key) &&
            (incomingCounts.get(key) ?? 0) === 0
          ) {
            removedNodeKeys.add(key);
            changed = true;
          }
        }
      }
    }

    const removedNodes = nodes.filter((n) => removedNodeKeys.has(n.nodeKey));
    const nextNodes = nodes.filter((n) => !removedNodeKeys.has(n.nodeKey));
    const nextEdges = edgesWithoutTarget.filter(
      (e) =>
        !removedNodeKeys.has(e.sourceNodeKey) &&
        !removedNodeKeys.has(e.targetNodeKey),
    );
    const nextLoopGroups: WorkflowLoopGroupDraft[] = [];
    for (const group of loopGroups) {
      const lostMember = removedNodes.some(
        (n) => n.loopGroupKey === group.groupKey,
      );
      const remainingMembers = nextNodes.filter(
        (n) => n.loopGroupKey === group.groupKey,
      );
      if (lostMember && remainingMembers.length === 0) {
        continue;
      }
      if (removedNodeKeys.has(group.entryNodeKey)) {
        nextLoopGroups.push({
          ...group,
          entryNodeKey: remainingMembers[0]?.nodeKey ?? "",
        });
      } else {
        nextLoopGroups.push(group);
      }
    }

    return {
      edge: targetEdge,
      removedNodes,
      nodes: nextNodes,
      edges: nextEdges,
      loopGroups: nextLoopGroups,
    };
  };

  /**
   * Removes an edge and any unshared downstream nodes from `form`.
   */
  readonly removeFromForm = (
    form: WorkflowFormState,
    edgeLocalKey: number,
  ): Pick<WorkflowFormState, "nodes" | "edges" | "loopGroups"> => {
    const { nodes, edges, loopGroups } = this.planRemovalFromForm(
      form,
      edgeLocalKey,
    );
    return { nodes, edges, loopGroups };
  };

  readonly getActions = (
    _data: WorkflowEventEdgeRecord,
    _context: WorkflowEdgeHandlerContext = {},
  ): readonly WorkflowEdgeAction<WorkflowEventEdgeRecord>[] => [
    {
      id: "delete-edge",
      label: "Delete",
      description: "Remove this transition edge from the workflow.",
      variant: GRAPH_ACTION_VARIANT.DANGER,
      testId: "workflow-edge-delete-action",
      execute: (edge, ctx) => {
        ctx?.actions?.onRemoveEdge?.(edge.localKey);
      },
    },
  ];

  /**
   * Builds the CSS class string applied to a rendered `workflow_event` edge.
   */
  readonly getCanvasClass = ({
    event,
    isLoopBack,
    isExit,
    isValid,
  }: {
    event: WorkflowNodeEvent;
    isLoopBack: boolean;
    isExit: boolean;
    isValid: boolean;
  }): string =>
    `workflow-edge workflow-edge--${event}${isLoopBack ? " workflow-edge--loop-back" : ""}${isExit ? " workflow-edge--exit" : ""}${!isValid ? " workflow-edge--invalid" : ""}`;

  /**
   * Builds the canvas data payload for a rendered `workflow_event` edge.
   */
  readonly buildCanvasData = (
    edge: WorkflowGraphEdgeDraft,
    {
      isLoopBack,
      isExit,
      isValid,
      parallelIndex,
      parallelCount,
      sourceSlotIndex,
      sourceSlotCount,
      sourceOffset,
      targetSlotIndex,
      targetSlotCount,
      targetOffset,
      stepPosition,
      labelOffsetX,
      labelOffsetY,
      loopBackClearance,
      loopBackLaneIndex,
      loopSkipArcHeight,
    }: Omit<
      WorkflowEventEdgeData,
      "localKey" | "sourceNodeKey" | "targetNodeKey" | "event" | "eventLabel"
    >,
  ): WorkflowEventEdgeData => ({
    localKey: edge.localKey,
    sourceNodeKey: edge.sourceNodeKey,
    targetNodeKey: edge.targetNodeKey,
    event: edge.event,
    eventLabel: this.getEventLabel(edge.event),
    isLoopBack,
    isExit,
    isValid,
    parallelIndex,
    parallelCount,
    sourceSlotIndex,
    sourceSlotCount,
    sourceOffset,
    targetSlotIndex,
    targetSlotCount,
    targetOffset,
    stepPosition,
    labelOffsetX,
    labelOffsetY,
    loopBackClearance,
    loopBackLaneIndex,
    loopSkipArcHeight,
  });

  readonly getConfigProps = ({
    data,
    form,
    actions,
  }: WorkflowEdgeConfigPropsInput<WorkflowEventEdgeRecord>): Record<
    string,
    unknown
  > => ({
    edge: data,
    nodes: form.nodes,
    onUpdateEdge: (patch: EdgePatch) =>
      actions?.onUpdateEdge?.(data.localKey, patch),
    onRemoveEdge: () => actions?.onRemoveEdge?.(data.localKey),
  });
}

export const eventEdgeService = new EventEdgeService();
