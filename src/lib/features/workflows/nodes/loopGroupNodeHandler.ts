import {
  allowGraphCapability,
  createGraphValidationResult,
  denyGraphCapability,
  GRAPH_ACTION_VARIANT,
  GRAPH_LAYOUT_DIRECTION,
  type GraphCapabilityCheck,
  type GraphContainerEligibilityInput,
  type GraphContainerLayoutConfig,
  type GraphContainerReconcileInput,
  type GraphNodeMetadata,
  type GraphSize,
  type GraphValidationIssue,
  type GraphValidationResult,
} from "$lib/shared/graph";
import LoopGroupConfig from "../components/LoopGroupConfig.svelte";
import WorkflowLoopGroupNode from "../components/WorkflowLoopGroupNode.svelte";
import {
  buildIndexedAdjacency,
  getEligibleLoopGroupCandidateKeys,
  hasDirectedPathToEndOutsideGroup,
  isAdjacentToMemberSet,
  isNodeEligibleForLoopGroup,
  validateLoopGroupStructure,
} from "../loopGroupEligibility.js";
import {
  allocLocalKey,
  DEFAULT_LOOP_ITERATION_LIMIT,
  validateLoopIterationLimit,
} from "../stepSchema.js";
import {
  WORKFLOW_GRAPH_NODE_TYPE,
  type WorkflowFormLike,
  type WorkflowFormState,
  type WorkflowGraphEdgeDraft,
  type WorkflowGraphNodeDraft,
  type WorkflowLoopGroupDraft,
  type WorkflowNodeEvent,
} from "../types.js";
import {
  describeWorkflowNode,
  parseNodeCanvasId,
  resolveWorkflowLayout,
  WORKFLOW_NODE_TYPE,
  type LoopGroupNodeData,
  type LoopGroupPatch,
  type WorkflowNodeAction,
  type WorkflowNodeCanvasBuildInput,
  type WorkflowNodeConfigPropsInput,
  type WorkflowNodeHandler,
  type WorkflowNodeHandlerContext,
} from "./shared.js";

function allocUniqueGroupKey(
  groups: readonly WorkflowLoopGroupDraft[],
  prefix: string = "loop",
): string {
  const existing = new Set(groups.map((g) => g.groupKey));
  let idx = 1;
  while (existing.has(`${prefix}_${idx}`)) {
    idx += 1;
  }
  return `${prefix}_${idx}`;
}

/**
 * Node handler for the workflow graph `loop_group` container node type.
 * Binds `WorkflowLoopGroupNode.svelte`, `LoopGroupConfig.svelte`, and
 * loop-group layout, membership eligibility, and validation.
 */
export class LoopGroupNodeHandler implements WorkflowNodeHandler<
  WorkflowLoopGroupDraft,
  typeof WORKFLOW_NODE_TYPE.LOOP_GROUP
> {
  readonly type = WORKFLOW_NODE_TYPE.LOOP_GROUP;
  readonly isContainer = true;
  readonly metadata: GraphNodeMetadata = Object.freeze({
    label: "Loop Group",
    description:
      "Repeats a bounded sequence of steps up to a configured iteration limit.",
    category: "container",
    badge: "Loop",
  });
  readonly canvasComponent = WorkflowLoopGroupNode;
  readonly configComponent = LoopGroupConfig;

  readonly getLayoutSize = (
    _data: WorkflowLoopGroupDraft,
    context: WorkflowNodeHandlerContext = {},
  ): GraphSize => {
    const layout = resolveWorkflowLayout(context);
    const innerTopY = layout.loopHeaderHeight + layout.loopPaddingTop;
    return {
      width: layout.stepWidth + layout.loopPaddingX * 2,
      height: innerTopY + layout.endHeight + layout.loopPaddingBottom,
    };
  };

  readonly getContainerLayoutConfig = (
    _data: WorkflowLoopGroupDraft,
    context: WorkflowNodeHandlerContext = {},
  ): Partial<GraphContainerLayoutConfig> => {
    const layout = resolveWorkflowLayout(context);
    return {
      direction: GRAPH_LAYOUT_DIRECTION.HORIZONTAL,
      headerHeight: layout.loopHeaderHeight,
      paddingTop: layout.loopPaddingTop,
      paddingX: layout.loopPaddingX,
      paddingBottom: layout.loopPaddingBottom,
      innerHorizontalGap: layout.loopInnerHorizontalGap,
      innerVerticalGap: layout.loopInnerVerticalGap,
      backEdgeMarginBottom: layout.loopBackMarginBottom,
    };
  };

  readonly getTitle = (
    data: WorkflowLoopGroupDraft,
    _context: WorkflowNodeHandlerContext = {},
  ): string => {
    return (
      String(data?.label ?? "").trim() ||
      String(data?.groupKey ?? "").trim() ||
      "Loop Group"
    );
  };

  readonly validate = (
    group: WorkflowLoopGroupDraft,
    context: WorkflowNodeHandlerContext = {},
  ): GraphValidationResult => {
    const issues: GraphValidationIssue[] = [];
    const groupKey = String(group?.groupKey ?? "").trim();

    if (!groupKey) {
      issues.push({
        message: "Loop group key cannot be empty.",
        field: "groupKey",
      });
      return createGraphValidationResult(issues);
    }

    const limitErr = validateLoopIterationLimit(group.iterationLimit);
    if (!context?.form) {
      const groupLabel = String(group.label ?? "").trim() || groupKey;
      if (limitErr) {
        issues.push({
          message: `Loop group '${groupLabel}': ${limitErr}`,
          field: "iterationLimit",
        });
      }
      if (!String(group.entryNodeKey ?? "").trim()) {
        issues.push({
          message: `Loop group '${groupLabel}' must specify a valid entry node.`,
          field: "entryNodeKey",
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
    const keyToIdx = new Map<string, number>();
    const endIndicesSet = new Set<number>();
    nodes.forEach((node, idx) => {
      keyToIdx.set(node.nodeKey, idx);
      if (node.nodeType === WORKFLOW_GRAPH_NODE_TYPE.END) {
        endIndicesSet.add(idx);
      }
    });
    const { adj, reverseAdj } = buildIndexedAdjacency(
      nodes.length,
      edges,
      keyToIdx,
    );

    const structuralIssues = validateLoopGroupStructure({
      group,
      nodes,
      keyToIdx,
      endIndicesSet,
      adj,
      reverseAdj,
      limitError: limitErr,
      describeNode: describeWorkflowNode,
    });
    for (const issue of structuralIssues) {
      issues.push({
        message: issue.message,
        ...(issue.field ? { field: issue.field } : {}),
      });
    }

    return createGraphValidationResult(issues);
  };

  readonly createDefaultData = (
    _context: WorkflowNodeHandlerContext = {},
    params: Record<string, unknown> = {},
  ): WorkflowLoopGroupDraft => ({
    localKey:
      typeof params.localKey === "number" ? params.localKey : allocLocalKey(),
    groupKey:
      typeof params.groupKey === "string" && params.groupKey.trim()
        ? params.groupKey.trim()
        : `loop_${allocLocalKey()}`,
    label: typeof params.label === "string" ? params.label : "Loop Group",
    iterationLimit:
      typeof params.iterationLimit === "number" ||
      typeof params.iterationLimit === "string"
        ? params.iterationLimit
        : DEFAULT_LOOP_ITERATION_LIMIT,
    entryNodeKey:
      typeof params.entryNodeKey === "string" ? params.entryNodeKey : "",
  });

  readonly updateData = (
    data: WorkflowLoopGroupDraft,
    patch: unknown,
    _context: WorkflowNodeHandlerContext = {},
  ): WorkflowLoopGroupDraft => {
    if (!patch || typeof patch !== "object") return data;
    return {
      ...data,
      ...(patch as LoopGroupPatch),
    };
  };

  readonly checkMemberEligibility = (
    input: GraphContainerEligibilityInput<WorkflowLoopGroupDraft>,
    _context: WorkflowNodeHandlerContext = {},
  ): GraphCapabilityCheck => {
    const candidateDraft = input.candidateNode.data as
      WorkflowGraphNodeDraft | undefined;
    const candidateType = candidateDraft?.nodeType ?? input.candidateNode.type;
    if (
      candidateType === WORKFLOW_GRAPH_NODE_TYPE.START ||
      candidateType === WORKFLOW_NODE_TYPE.START ||
      candidateType === WORKFLOW_GRAPH_NODE_TYPE.END ||
      candidateType === WORKFLOW_NODE_TYPE.END
    ) {
      return denyGraphCapability(
        "Start and end nodes cannot belong to a loop group.",
      );
    }

    if (
      input.candidateNode.parentId &&
      input.candidateNode.parentId !== input.containerId
    ) {
      return denyGraphCapability(
        "Candidate node already belongs to another loop group.",
      );
    }

    if (input.memberNodeIds.size === 0) {
      return allowGraphCapability();
    }

    const idToIdx = new Map(input.nodes.map((n, idx) => [n.id, idx]));
    const candidateIdx = idToIdx.get(input.candidateNode.id);
    if (candidateIdx === undefined) {
      return denyGraphCapability("Candidate node was not found in the graph.");
    }

    const adj: number[][] = Array.from(
      { length: input.nodes.length },
      () => [],
    );
    const reverseAdj: number[][] = Array.from(
      { length: input.nodes.length },
      () => [],
    );
    for (const edge of input.edges) {
      const s = idToIdx.get(edge.source);
      const t = idToIdx.get(edge.target);
      if (s === undefined || t === undefined) continue;
      adj[s].push(t);
      reverseAdj[t].push(s);
    }

    const memberIndices = new Set<number>();
    const endIndices = new Set<number>();
    input.nodes.forEach((n, idx) => {
      if (input.memberNodeIds.has(n.id)) {
        memberIndices.add(idx);
      }
      const nType =
        (n.data as WorkflowGraphNodeDraft | undefined)?.nodeType ?? n.type;
      if (
        nType === WORKFLOW_GRAPH_NODE_TYPE.END ||
        nType === WORKFLOW_NODE_TYPE.END
      ) {
        endIndices.add(idx);
      }
    });

    if (!isAdjacentToMemberSet(candidateIdx, memberIndices, adj, reverseAdj)) {
      return denyGraphCapability(
        "Candidate node must connect directly to an existing loop group member.",
      );
    }
    if (
      hasDirectedPathToEndOutsideGroup(
        candidateIdx,
        memberIndices,
        endIndices,
        adj,
      )
    ) {
      return denyGraphCapability(
        "Candidate node has a directed path to an end node outside the loop group.",
      );
    }
    return allowGraphCapability();
  };

  readonly reconcileContainer = (
    input: GraphContainerReconcileInput<WorkflowLoopGroupDraft>,
    _context: WorkflowNodeHandlerContext = {},
  ): WorkflowLoopGroupDraft => {
    const remainingKeys = input.remainingMemberIds.map(parseNodeCanvasId);
    if (remainingKeys.includes(input.containerData.entryNodeKey)) {
      return input.containerData;
    }
    return {
      ...input.containerData,
      entryNodeKey: remainingKeys[0] ?? "",
    };
  };

  readonly canRemove = (): GraphCapabilityCheck => allowGraphCapability();

  readonly getEligibleCandidateKeys = (
    form: WorkflowFormLike | null | undefined,
    groupKey: string,
  ): Set<string> => getEligibleLoopGroupCandidateKeys(form, groupKey);

  readonly isNodeEligible = (
    form: WorkflowFormLike | null | undefined,
    groupKey: string,
    nodeKey: string,
  ): boolean => isNodeEligibleForLoopGroup(form, groupKey, nodeKey);

  readonly createFromNodeInForm = (
    form: WorkflowFormState,
    entryNodeKey: string,
    label?: string,
    iterationLimit: number | string = DEFAULT_LOOP_ITERATION_LIMIT,
  ): {
    nodes: WorkflowGraphNodeDraft[];
    loopGroups: WorkflowLoopGroupDraft[];
    createdGroup: WorkflowLoopGroupDraft;
  } => {
    const groupKey = allocUniqueGroupKey(form.loopGroups, "loop");
    const entryNode = form.nodes.find((n) => n.nodeKey === entryNodeKey);
    const derivedLabel =
      String(label ?? "").trim() ||
      (entryNode
        ? `${String(entryNode.label || entryNode.step?.label || "Loop").trim()} Loop`
        : "Loop Group");
    const createdGroup: WorkflowLoopGroupDraft = {
      localKey: allocLocalKey(),
      groupKey,
      label: derivedLabel,
      iterationLimit,
      entryNodeKey,
    };
    const nodes = form.nodes.map((n) =>
      n.nodeKey === entryNodeKey ? { ...n, loopGroupKey: groupKey } : n,
    );
    return {
      nodes,
      loopGroups: [...form.loopGroups, createdGroup],
      createdGroup,
    };
  };

  readonly updateInForm = (
    form: WorkflowFormState,
    groupKey: string,
    patch: LoopGroupPatch,
  ): WorkflowLoopGroupDraft[] => {
    return form.loopGroups.map((g) =>
      g.groupKey === groupKey ? this.updateData(g, patch) : g,
    );
  };

  readonly setMembershipInForm = (
    form: WorkflowFormState,
    groupKey: string,
    nodeKey: string,
    included: boolean,
  ): Pick<WorkflowFormState, "nodes" | "loopGroups"> => {
    const target = form.nodes.find((n) => n.nodeKey === nodeKey);
    if (
      !target ||
      target.nodeType === WORKFLOW_GRAPH_NODE_TYPE.START ||
      target.nodeType === WORKFLOW_GRAPH_NODE_TYPE.END
    ) {
      return { nodes: form.nodes, loopGroups: form.loopGroups };
    }
    if (included) {
      if (target.loopGroupKey === groupKey) {
        return { nodes: form.nodes, loopGroups: form.loopGroups };
      }
      if (!this.getEligibleCandidateKeys(form, groupKey).has(nodeKey)) {
        return { nodes: form.nodes, loopGroups: form.loopGroups };
      }
    }
    const nodes = form.nodes.map((n) =>
      n.nodeKey === nodeKey
        ? {
            ...n,
            loopGroupKey: included
              ? groupKey
              : n.loopGroupKey === groupKey
                ? null
                : n.loopGroupKey,
          }
        : n,
    );
    const loopGroups = form.loopGroups.map((g) => {
      if (g.groupKey !== groupKey) return g;
      if (included && !g.entryNodeKey) {
        return { ...g, entryNodeKey: nodeKey };
      }
      if (!included && g.entryNodeKey === nodeKey) {
        const fallback = nodes.find((n) => n.loopGroupKey === groupKey);
        return { ...g, entryNodeKey: fallback?.nodeKey ?? "" };
      }
      return g;
    });
    return { nodes, loopGroups };
  };

  readonly removeFromForm = (
    form: WorkflowFormState,
    groupKey: string,
  ): Pick<WorkflowFormState, "nodes" | "loopGroups"> => ({
    nodes: form.nodes.map((n) =>
      n.loopGroupKey === groupKey ? { ...n, loopGroupKey: null } : n,
    ),
    loopGroups: form.loopGroups.filter((g) => g.groupKey !== groupKey),
  });

  readonly getActions = (
    _group: WorkflowLoopGroupDraft,
    _context: WorkflowNodeHandlerContext = {},
  ): readonly WorkflowNodeAction<WorkflowLoopGroupDraft>[] => [
    {
      id: "remove",
      label: "Remove Loop Group",
      description: "Ungroup all member steps and remove this loop container.",
      variant: GRAPH_ACTION_VARIANT.DANGER,
      testId: "loop-group-remove-button",
      execute: (group, ctx) => {
        ctx?.actions?.onRemoveLoopGroup?.(group.groupKey);
      },
    },
  ];

  readonly buildCanvasData = (
    group: WorkflowLoopGroupDraft,
    {
      memberCount,
      validationError,
    }: {
      memberCount: number;
      validationError: string | null;
    },
  ): LoopGroupNodeData => ({
    groupKey: group.groupKey,
    label: group.label,
    iterationLimit: group.iterationLimit,
    entryNodeKey: group.entryNodeKey,
    memberCount,
    isValid: validationError === null,
    validationError,
  });

  readonly toCanvasData = (
    input: WorkflowNodeCanvasBuildInput<WorkflowLoopGroupDraft>,
  ): LoopGroupNodeData =>
    this.buildCanvasData(input.data, {
      memberCount: input.memberCount,
      validationError: input.validationError,
    });

  readonly getConfigProps = ({
    data,
    form,
    graphIssues = [],
    actions,
  }: WorkflowNodeConfigPropsInput<WorkflowLoopGroupDraft>): Record<
    string,
    unknown
  > => {
    const groupError =
      graphIssues.find((i) => i.groupKey === data.groupKey)?.message ?? null;
    return {
      group: data,
      nodes: form.nodes,
      edges: form.edges,
      validationError: groupError,
      onUpdateGroup: (patch: LoopGroupPatch) =>
        actions?.onUpdateLoopGroup?.(data.groupKey, patch),
      onToggleMember: (nodeKey: string, included: boolean) =>
        actions?.onToggleLoopMember?.(data.groupKey, nodeKey, included),
      onAddEdge: (src: string, ev: WorkflowNodeEvent, tgt: string) =>
        actions?.onAddEdge?.(src, ev, tgt),
      onRemoveEdge: (edgeKey: number) => actions?.onRemoveEdge?.(edgeKey),
      onRemoveGroup: () => actions?.onRemoveLoopGroup?.(data.groupKey),
    };
  };
}

export const loopGroupNodeHandler = new LoopGroupNodeHandler();
