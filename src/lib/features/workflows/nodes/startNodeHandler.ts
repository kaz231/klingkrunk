import {
  createGraphValidationResult,
  denyGraphCapability,
  GRAPH_ACTION_VARIANT,
  type GraphAddTriggerOption,
  type GraphCapabilityCheck,
  type GraphContainerJoinInput,
  type GraphIncomingConnectionInput,
  type GraphNodeAddOptionsDescriptor,
  type GraphNodeAddOptionsInput,
  type GraphNodeMetadata,
  type GraphSize,
  type GraphValidationIssue,
  type GraphValidationResult,
} from "$lib/shared/graph";
import { buildBlackboardTree } from "../blackboardContext.js";
import StartNodeConfig from "../components/StartNodeConfig.svelte";
import WorkflowStartNode from "../components/WorkflowStartNode.svelte";
import {
  allocLocalKey,
  getAllowedEventsForNodeType,
  WORKFLOW_EVENT_DESCRIPTORS,
} from "../stepSchema.js";
import {
  WORKFLOW_GRAPH_NODE_TYPE,
  WORKFLOW_NODE_EVENT,
  type WorkflowFormState,
  type WorkflowGraphNodeDraft,
} from "../types.js";
import {
  resolveWorkflowLayout,
  WORKFLOW_EDGE_TYPE,
  WORKFLOW_NODE_TYPE,
  type StartNodeData,
  type StartNodePatch,
  type WorkflowNodeAction,
  type WorkflowNodeCanvasBuildInput,
  type WorkflowNodeConfigPropsInput,
  type WorkflowNodeHandler,
  type WorkflowNodeHandlerContext,
} from "./shared.js";

/**
 * Node handler for the workflow graph `start` node type.
 * Binds `WorkflowStartNode.svelte`, `StartNodeConfig.svelte`, and start-node
 * validation, layout dimensions, and configuration updates.
 */
export class StartNodeHandler implements WorkflowNodeHandler<
  WorkflowGraphNodeDraft,
  typeof WORKFLOW_NODE_TYPE.START
> {
  readonly type = WORKFLOW_NODE_TYPE.START;
  readonly isRoot = true;
  readonly canBeOrphaned = false;
  readonly metadata: GraphNodeMetadata = Object.freeze({
    label: "Start",
    description: "Creates the task worktree and starts graph execution.",
    category: "flow",
    badge: "Start",
  });
  readonly canvasComponent = WorkflowStartNode;
  readonly configComponent = StartNodeConfig;

  readonly getLayoutSize = (
    _data: WorkflowGraphNodeDraft,
    context: WorkflowNodeHandlerContext = {},
  ): GraphSize => {
    const layout = resolveWorkflowLayout(context);
    return {
      width: layout.stepWidth,
      height: layout.startHeight,
    };
  };

  readonly getTitle = (
    data: WorkflowGraphNodeDraft,
    _context: WorkflowNodeHandlerContext = {},
  ): string => {
    return String(data?.label ?? "").trim() || "Input Task";
  };

  readonly validate = (
    data: WorkflowGraphNodeDraft,
    context: WorkflowNodeHandlerContext = {},
  ): GraphValidationResult => {
    const issues: GraphValidationIssue[] = [];
    const nodeKey = String(data?.nodeKey ?? "").trim();
    if (!nodeKey) {
      issues.push({
        message: "Start node key cannot be empty.",
        field: "nodeKey",
      });
    }
    if (data?.loopGroupKey) {
      issues.push({
        message: `Start node '${nodeKey || "start"}' cannot belong to a loop group.`,
        field: "loopGroupKey",
      });
    }
    if (context?.form !== undefined && context?.form !== null) {
      if (!String(context.form.branchTemplate ?? "").trim()) {
        issues.push({
          message: "Branch naming template is required.",
          field: "branchTemplate",
        });
      }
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
        : "start",
    nodeType: WORKFLOW_GRAPH_NODE_TYPE.START,
    label: typeof params.label === "string" ? params.label : "Input Task",
    loopGroupKey: null,
    step: null,
  });

  readonly updateData = (
    data: WorkflowGraphNodeDraft,
    patch: unknown,
    _context: WorkflowNodeHandlerContext = {},
  ): WorkflowGraphNodeDraft => {
    if (!patch || typeof patch !== "object") return data;
    const typedPatch = patch as StartNodePatch;
    if (typeof typedPatch.label !== "string") return data;
    return {
      ...data,
      label: typedPatch.label,
    };
  };

  /**
   * Applies start-node configuration updates (`branchTemplate`, `baseBranch`, `label`)
   * to a workflow form state.
   */
  readonly applyFormUpdate = (
    form: WorkflowFormState,
    patch: StartNodePatch,
    nodeKey?: string,
  ): void => {
    if (patch.branchTemplate !== undefined) {
      form.branchTemplate = patch.branchTemplate;
    }
    if (patch.baseBranch !== undefined) {
      form.baseBranch = patch.baseBranch;
    }
    if (patch.label !== undefined) {
      form.nodes = form.nodes.map((node) =>
        (
          nodeKey
            ? node.nodeKey === nodeKey
            : node.nodeType === WORKFLOW_GRAPH_NODE_TYPE.START
        )
          ? this.updateData(node, patch)
          : node,
      );
    }
  };

  readonly canRemove = (
    _data?: WorkflowGraphNodeDraft,
    _context?: WorkflowNodeHandlerContext,
  ): GraphCapabilityCheck =>
    denyGraphCapability("Start node cannot be removed.");

  readonly canAcceptIncoming = (
    _input?: GraphIncomingConnectionInput<WorkflowGraphNodeDraft>,
    _context?: WorkflowNodeHandlerContext,
  ): GraphCapabilityCheck =>
    denyGraphCapability("Start node cannot accept incoming edges.");

  readonly canJoinContainer = (
    _input?: GraphContainerJoinInput<WorkflowGraphNodeDraft>,
    _context?: WorkflowNodeHandlerContext,
  ): GraphCapabilityCheck =>
    denyGraphCapability("Start node cannot belong to a loop group.");

  readonly getAddOptions = (
    _input: GraphNodeAddOptionsInput<WorkflowGraphNodeDraft>,
    _context: WorkflowNodeHandlerContext = {},
  ): GraphNodeAddOptionsDescriptor => {
    const allowedTriggers: GraphAddTriggerOption[] =
      getAllowedEventsForNodeType(WORKFLOW_GRAPH_NODE_TYPE.START).map(
        (event) => ({
          id: event,
          edgeType: WORKFLOW_EDGE_TYPE.EVENT,
          label: WORKFLOW_EVENT_DESCRIPTORS[event].label,
          description: WORKFLOW_EVENT_DESCRIPTORS[event].description,
          edgeData: { event },
        }),
      );
    return {
      canAddOutgoing: true,
      allowedTriggers,
      defaultTriggerId: WORKFLOW_NODE_EVENT.COMPLETED,
    };
  };

  readonly getActions = (
    _data: WorkflowGraphNodeDraft,
    _context: WorkflowNodeHandlerContext = {},
  ): readonly WorkflowNodeAction<WorkflowGraphNodeDraft>[] => [
    {
      id: "add-branch",
      label: "Add Branch",
      description: "Add an outgoing branch from the start node.",
      variant: GRAPH_ACTION_VARIANT.DEFAULT,
      testId: "workflow-add-node-start",
      execute: (node, ctx) => {
        ctx?.actions?.onOpenAddBranch?.(node.nodeKey);
      },
    },
  ];

  readonly buildCanvasData = (
    node: WorkflowGraphNodeDraft,
    {
      branchTemplate,
      baseBranch,
      outgoingCount,
      validationError,
      context = {},
    }: {
      branchTemplate: string;
      baseBranch: string;
      outgoingCount: number;
      validationError: string | null;
      context?: WorkflowNodeHandlerContext;
    },
  ): StartNodeData => {
    const validation = this.validate(node, {
      ...context,
      form: context.form ?? { branchTemplate, baseBranch },
    });
    const firstIssue = validation.issues[0]?.message ?? null;
    const resolvedError = validationError ?? firstIssue;
    return {
      nodeKey: node.nodeKey,
      label: node.label,
      branchTemplate,
      baseBranch,
      outgoingCount,
      isValid: branchTemplate.trim().length > 0 && resolvedError === null,
      validationError: validationError,
    };
  };

  readonly toCanvasData = (
    input: WorkflowNodeCanvasBuildInput<WorkflowGraphNodeDraft>,
  ): StartNodeData =>
    this.buildCanvasData(input.data, {
      branchTemplate: String(input.form?.branchTemplate ?? "").trim(),
      baseBranch: String(input.form?.baseBranch ?? "").trim(),
      outgoingCount: input.outgoingCount,
      validationError: input.validationError,
      context: input.context,
    });

  readonly getConfigProps = ({
    data,
    form,
    project = null,
    context = {},
    actions,
  }: WorkflowNodeConfigPropsInput<WorkflowGraphNodeDraft>): Record<
    string,
    unknown
  > => {
    const startTree = buildBlackboardTree({ steps: [], stepIndex: 0 });
    return {
      node: data,
      nodes: form.nodes,
      edges: form.edges,
      branchTemplate: form.branchTemplate,
      baseBranch: form.baseBranch,
      remoteBranches: context.remoteBranches ?? [],
      blackboardTree: startTree,
      projectId: project?.id ?? null,
      onUpdate: actions?.onUpdateStart,
      onOpenAddBranch: () => actions?.onOpenAddBranch?.(data.nodeKey),
      onRemoveEdge: (edgeKey: number) => actions?.onRemoveEdge?.(edgeKey),
    };
  };
}

export const startNodeHandler = new StartNodeHandler();
