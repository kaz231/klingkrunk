import {
  allowGraphCapability,
  createGraphValidationResult,
  denyGraphCapability,
  GRAPH_ACTION_VARIANT,
  type GraphCapabilityCheck,
  type GraphContainerJoinInput,
  type GraphNodeAddOptionsDescriptor,
  type GraphNodeAddOptionsInput,
  type GraphNodeCreateOption,
  type GraphNodeMetadata,
  type GraphSize,
  type GraphValidationIssue,
  type GraphValidationResult,
} from "$lib/shared/graph";
import EndNodeConfig from "../components/EndNodeConfig.svelte";
import WorkflowEndNode from "../components/WorkflowEndNode.svelte";
import { allocLocalKey } from "../stepSchema.js";
import {
  WORKFLOW_GRAPH_NODE_TYPE,
  type WorkflowFormState,
  type WorkflowGraphNodeDraft,
} from "../types.js";
import {
  describeWorkflowNode,
  resolveWorkflowLayout,
  WORKFLOW_NODE_TYPE,
  type EndNodeData,
  type WorkflowNodeAction,
  type WorkflowNodeCanvasBuildInput,
  type WorkflowNodeConfigPropsInput,
  type WorkflowNodeHandler,
  type WorkflowNodeHandlerContext,
} from "./shared.js";

/**
 * Node handler for the workflow graph `end` node type.
 * Binds `WorkflowEndNode.svelte`, `EndNodeConfig.svelte`, and end-node label
 * updates and terminal removal behavior.
 */
export class EndNodeHandler implements WorkflowNodeHandler<
  WorkflowGraphNodeDraft,
  typeof WORKFLOW_NODE_TYPE.END
> {
  readonly type = WORKFLOW_NODE_TYPE.END;
  readonly canBridgeOnRemove = false;
  readonly metadata: GraphNodeMetadata = Object.freeze({
    label: "End",
    description: "Terminates a workflow execution branch.",
    category: "flow",
    badge: "End",
  });
  readonly canvasComponent = WorkflowEndNode;
  readonly configComponent = EndNodeConfig;

  readonly getLayoutSize = (
    _data: WorkflowGraphNodeDraft,
    context: WorkflowNodeHandlerContext = {},
  ): GraphSize => {
    const layout = resolveWorkflowLayout(context);
    return {
      width: layout.endWidth,
      height: layout.endHeight,
    };
  };

  readonly getTitle = (
    data: WorkflowGraphNodeDraft,
    _context: WorkflowNodeHandlerContext = {},
  ): string => {
    return String(data?.label ?? "").trim() || "End";
  };

  readonly getDrawerTitle = (
    data: WorkflowGraphNodeDraft,
    _context: WorkflowNodeHandlerContext = {},
  ): string => {
    return String(data?.label ?? "").trim() || "End Node";
  };

  readonly validate = (
    data: WorkflowGraphNodeDraft,
    _context: WorkflowNodeHandlerContext = {},
  ): GraphValidationResult => {
    const issues: GraphValidationIssue[] = [];
    const nodeKey = String(data?.nodeKey ?? "").trim();
    if (!nodeKey) {
      issues.push({
        message: "End node key cannot be empty.",
        field: "nodeKey",
      });
    }
    if (data?.loopGroupKey) {
      issues.push({
        message: `End node '${describeWorkflowNode(data)}' cannot belong to a loop group.`,
        field: "loopGroupKey",
      });
    }
    return createGraphValidationResult(issues);
  };

  readonly createDefaultData = (
    _context: WorkflowNodeHandlerContext = {},
    params: Record<string, unknown> = {},
  ): WorkflowGraphNodeDraft => ({
    localKey:
      typeof params.localKey === "number" ? params.localKey : allocLocalKey(),
    nodeKey:
      typeof params.nodeKey === "string" && params.nodeKey.trim()
        ? params.nodeKey.trim()
        : `end_${allocLocalKey()}`,
    nodeType: WORKFLOW_GRAPH_NODE_TYPE.END,
    label: typeof params.label === "string" ? params.label.trim() : "",
    loopGroupKey: null,
    step: null,
  });

  readonly updateData = (
    data: WorkflowGraphNodeDraft,
    patch: unknown,
    _context: WorkflowNodeHandlerContext = {},
  ): WorkflowGraphNodeDraft => {
    if (typeof patch === "string") {
      return { ...data, label: patch };
    }
    if (
      patch &&
      typeof patch === "object" &&
      typeof (patch as { label?: unknown }).label === "string"
    ) {
      return { ...data, label: (patch as { label: string }).label };
    }
    return data;
  };

  /**
   * Updates an end node's label in `form.nodes`.
   */
  readonly updateLabelInForm = (
    form: WorkflowFormState,
    nodeKey: string,
    label: string,
  ): WorkflowGraphNodeDraft[] => {
    return form.nodes.map((node) =>
      node.nodeKey === nodeKey ? this.updateData(node, { label }) : node,
    );
  };

  /**
   * Removes an end node and all incident edges from `form` without bridging
   * across incoming edges.
   */
  readonly removeFromForm = (
    form: WorkflowFormState,
    nodeKey: string,
  ): Pick<WorkflowFormState, "nodes" | "edges" | "loopGroups"> => {
    const target = form.nodes.find((n) => n.nodeKey === nodeKey);
    if (!target) {
      return {
        nodes: form.nodes,
        edges: form.edges,
        loopGroups: form.loopGroups,
      };
    }
    const nodes = form.nodes.filter((n) => n.nodeKey !== nodeKey);
    const edges = form.edges.filter(
      (e) => e.sourceNodeKey !== nodeKey && e.targetNodeKey !== nodeKey,
    );
    const loopGroups = form.loopGroups.map((g) => {
      if (g.entryNodeKey !== nodeKey) return g;
      const nextMember = nodes.find((n) => n.loopGroupKey === g.groupKey);
      return {
        ...g,
        entryNodeKey: nextMember?.nodeKey ?? "",
      };
    });
    return { nodes, edges, loopGroups };
  };

  readonly canRemove = (
    _data?: WorkflowGraphNodeDraft,
    _context?: WorkflowNodeHandlerContext,
  ): GraphCapabilityCheck => allowGraphCapability();

  readonly canJoinContainer = (
    _input?: GraphContainerJoinInput<WorkflowGraphNodeDraft>,
    _context?: WorkflowNodeHandlerContext,
  ): GraphCapabilityCheck =>
    denyGraphCapability("End node cannot belong to a loop group.");

  readonly getCreateOptions = (
    context: WorkflowNodeHandlerContext = {},
  ): readonly GraphNodeCreateOption<WorkflowGraphNodeDraft>[] => [
    {
      id: "end",
      label: "End Node",
      description: "Add a new terminal end node for this branch.",
      category: "terminal",
      defaultData: this.createDefaultData(context),
    },
  ];

  readonly getAddOptions = (
    _input: GraphNodeAddOptionsInput<WorkflowGraphNodeDraft>,
    _context: WorkflowNodeHandlerContext = {},
  ): GraphNodeAddOptionsDescriptor => ({
    canAddOutgoing: false,
    reason: "End nodes cannot have outgoing edges.",
    allowedTriggers: [],
    allowExistingTargets: false,
  });

  readonly getActions = (
    _data: WorkflowGraphNodeDraft,
    _context: WorkflowNodeHandlerContext = {},
  ): readonly WorkflowNodeAction<WorkflowGraphNodeDraft>[] => [
    {
      id: "remove",
      label: "Remove End Node",
      description: "Remove this terminal end node from the workflow.",
      variant: GRAPH_ACTION_VARIANT.DANGER,
      testId: "remove-end-node-button",
      execute: (node, ctx) => {
        ctx?.actions?.onRemoveNode?.(node.nodeKey);
      },
    },
  ];

  readonly buildCanvasData = (
    node: WorkflowGraphNodeDraft,
    {
      incomingCount,
      validationError,
    }: {
      incomingCount: number;
      validationError: string | null;
    },
  ): EndNodeData => ({
    nodeKey: node.nodeKey,
    label: node.label,
    incomingCount,
    isValid: validationError === null,
    validationError,
  });

  readonly toCanvasData = (
    input: WorkflowNodeCanvasBuildInput<WorkflowGraphNodeDraft>,
  ): EndNodeData =>
    this.buildCanvasData(input.data, {
      incomingCount: input.incomingCount,
      validationError: input.validationError,
    });

  readonly getConfigProps = ({
    data,
    form,
    actions,
  }: WorkflowNodeConfigPropsInput<WorkflowGraphNodeDraft>): Record<
    string,
    unknown
  > => ({
    node: data,
    nodes: form.nodes,
    edges: form.edges,
    onUpdateLabel: (label: string) =>
      actions?.onUpdateEndLabel?.(data.nodeKey, label),
    onRemove: () => actions?.onRemoveNode?.(data.nodeKey),
  });
}

export const endNodeHandler = new EndNodeHandler();
