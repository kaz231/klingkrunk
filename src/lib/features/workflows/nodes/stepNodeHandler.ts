import {
  allowGraphCapability,
  createGraphValidationResult,
  GRAPH_ACTION_VARIANT,
  type GraphAddTriggerOption,
  type GraphCapabilityCheck,
  type GraphNodeAddOptionsDescriptor,
  type GraphNodeAddOptionsInput,
  type GraphNodeCreateOption,
  type GraphNodeMetadata,
  type GraphSize,
  type GraphValidationIssue,
  type GraphValidationResult,
} from "$lib/shared/graph";
import { buildBlackboardTreeForGraphNode } from "../blackboardContext.js";
import WorkflowStepConfig from "../components/WorkflowStepConfig.svelte";
import WorkflowStepNode from "../components/WorkflowStepNode.svelte";
import {
  allocLocalKey,
  createWorkflowStep,
  getAllowedEventsForNodeType,
  validateIssueUpdate,
  validateScriptRetryLimit,
  WORKFLOW_EVENT_DESCRIPTORS,
} from "../stepSchema.js";
import {
  buildStepAddOptions,
  isScriptStepType,
  isStepConfigValid,
  summarizeWorkflowStep,
  WORKFLOW_STEP_TYPE,
} from "../steps/index.js";
import {
  WORKFLOW_GRAPH_NODE_TYPE,
  WORKFLOW_NODE_EVENT,
  type JsScriptStepDraft,
  type MakefileStepDraft,
  type ScriptStepDraft,
  type WorkflowFormState,
  type WorkflowGraphNodeDraft,
  type WorkflowGraphNodeType,
  type WorkflowStepAny,
  type WorkflowStepSummary,
} from "../types.js";
import {
  describeWorkflowNode,
  resolveWorkflowLayout,
  WORKFLOW_EDGE_TYPE,
  WORKFLOW_NODE_TYPE,
  type StepNodeData,
  type StepPatch,
  type WorkflowNodeAction,
  type WorkflowNodeCanvasBuildInput,
  type WorkflowNodeConfigPropsInput,
  type WorkflowNodeHandler,
  type WorkflowNodeHandlerContext,
} from "./shared.js";

function validateStepSidekicks(
  step: WorkflowStepAny,
  nodeLabel: string,
): GraphValidationIssue[] {
  const issues: GraphValidationIssue[] = [];
  if (step.slackNotification) {
    const channelId = String(step.slackNotification.channelId ?? "").trim();
    const messageTemplate = String(
      step.slackNotification.messageTemplate ?? "",
    ).trim();
    if (!channelId || !messageTemplate) {
      issues.push({
        message: `Node '${nodeLabel}' has incomplete or invalid configuration.`,
        field: "slackNotification",
      });
    }
  }
  const issueErr = validateIssueUpdate(step.issueUpdate);
  if (issueErr) {
    issues.push({
      message: `Node '${nodeLabel}' has incomplete or invalid configuration.`,
      field: "issueUpdate",
    });
  }
  return issues;
}

/**
 * Node handler for the workflow graph `step` node type.
 * Binds `WorkflowStepNode.svelte`, `WorkflowStepConfig.svelte`, and step-node
 * summary, validation, and mutations.
 */
export class StepNodeHandler implements WorkflowNodeHandler<
  WorkflowGraphNodeDraft,
  typeof WORKFLOW_NODE_TYPE.STEP
> {
  readonly type = WORKFLOW_NODE_TYPE.STEP;
  readonly canBridgeOnRemove = true;
  readonly metadata: GraphNodeMetadata = Object.freeze({
    label: "Step",
    description:
      "Executes a workflow step such as a script, AI agent, or integration action.",
    category: "work",
    badge: "Step",
  });
  readonly canvasComponent = WorkflowStepNode;
  readonly configComponent = WorkflowStepConfig;

  readonly getLayoutSize = (
    _data: WorkflowGraphNodeDraft,
    context: WorkflowNodeHandlerContext = {},
  ): GraphSize => {
    const layout = resolveWorkflowLayout(context);
    return {
      width: layout.stepWidth,
      height: layout.stepHeight,
    };
  };

  readonly resolveStepInput = (
    node: WorkflowGraphNodeDraft,
  ): WorkflowStepAny => {
    return (
      node.step ?? {
        localKey: node.localKey,
        stepType: node.nodeType,
        label: node.label,
        command: "",
      }
    );
  };

  readonly summarize = (
    node: WorkflowGraphNodeDraft,
    context: WorkflowNodeHandlerContext = {},
  ): WorkflowStepSummary => {
    const stepInput = this.resolveStepInput(node);
    return summarizeWorkflowStep(
      {
        ...stepInput,
        label: node.label || stepInput.label,
      },
      {
        project: context.project ?? null,
        context: context.stepContext ?? {},
      },
    );
  };

  readonly getTitle = (
    data: WorkflowGraphNodeDraft,
    context: WorkflowNodeHandlerContext = {},
  ): string => {
    if (data?.step) {
      return this.summarize(data, context).title;
    }
    return String(data?.label ?? "").trim() || data?.nodeKey || "Step";
  };

  readonly validate = (
    data: WorkflowGraphNodeDraft,
    _context: WorkflowNodeHandlerContext = {},
  ): GraphValidationResult => {
    const issues: GraphValidationIssue[] = [];
    const nodeKey = String(data?.nodeKey ?? "").trim();
    const label = describeWorkflowNode(data);

    if (!nodeKey) {
      issues.push({
        message: "Step node key cannot be empty.",
        field: "nodeKey",
      });
    }

    if (!data?.step) {
      issues.push({
        message: `Node '${label}' configuration is missing.`,
        field: "step",
      });
      return createGraphValidationResult(issues);
    }

    if (isScriptStepType(data.step.stepType)) {
      const retryErr = validateScriptRetryLimit(
        (data.step as ScriptStepDraft | JsScriptStepDraft | MakefileStepDraft)
          .retryLimit,
      );
      if (retryErr) {
        issues.push({
          message: `${label}: ${retryErr}`,
          field: "retryLimit",
        });
      }
    }

    if (!isStepConfigValid(data.step)) {
      issues.push({
        message: `Node '${label}' has incomplete or invalid configuration.`,
        field: "step",
      });
    }

    issues.push(...validateStepSidekicks(data.step, label));
    return createGraphValidationResult(issues);
  };

  readonly createDefaultData = (
    context: WorkflowNodeHandlerContext = {},
    params: Record<string, unknown> = {},
  ): WorkflowGraphNodeDraft => {
    const stepType =
      typeof params.stepType === "string" && params.stepType.trim()
        ? params.stepType.trim()
        : WORKFLOW_STEP_TYPE.SCRIPT;
    const step = createWorkflowStep(stepType, context.stepContext ?? {});
    const label = typeof params.label === "string" ? params.label.trim() : "";
    if (label) {
      step.label = label;
    }
    return {
      localKey: step.localKey,
      nodeKey:
        typeof params.nodeKey === "string" && params.nodeKey.trim()
          ? params.nodeKey.trim()
          : `step_${allocLocalKey()}`,
      nodeType: stepType as WorkflowGraphNodeType,
      label,
      loopGroupKey:
        typeof params.loopGroupKey === "string" ? params.loopGroupKey : null,
      step,
    };
  };

  readonly updateData = (
    data: WorkflowGraphNodeDraft,
    patch: unknown,
    _context: WorkflowNodeHandlerContext = {},
  ): WorkflowGraphNodeDraft => {
    if (!data?.step || !patch || typeof patch !== "object") return data;
    const stepPatch = patch as StepPatch;
    const nextStep = {
      ...data.step,
      ...stepPatch,
    } as WorkflowGraphNodeDraft["step"];
    const nextLabel =
      typeof stepPatch.label === "string" ? stepPatch.label : data.label;
    return {
      ...data,
      label: nextLabel,
      step: nextStep,
    };
  };

  /**
   * Updates a step node's configuration inside `form.nodes`.
   */
  readonly updateInForm = (
    form: WorkflowFormState,
    nodeKey: string,
    patch: StepPatch,
  ): WorkflowGraphNodeDraft[] => {
    return form.nodes.map((node) =>
      node.nodeKey === nodeKey ? this.updateData(node, patch) : node,
    );
  };

  /**
   * Removes a step node from the workflow form and reconnects linear
   * predecessors to its outgoing bridge target when applicable.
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
    const incoming = form.edges.filter((e) => e.targetNodeKey === nodeKey);
    const outgoing = form.edges.filter((e) => e.sourceNodeKey === nodeKey);
    const remainingEdges = form.edges.filter(
      (e) => e.sourceNodeKey !== nodeKey && e.targetNodeKey !== nodeKey,
    );

    const bridgeTargetKey =
      outgoing.find((e) => e.event === WORKFLOW_NODE_EVENT.COMPLETED)
        ?.targetNodeKey ??
      outgoing[0]?.targetNodeKey ??
      null;
    const bridgeTargetNode = bridgeTargetKey
      ? nodes.find((n) => n.nodeKey === bridgeTargetKey)
      : null;
    const bridgeTargetIsStep = Boolean(
      bridgeTargetNode &&
      bridgeTargetNode.nodeType !== WORKFLOW_GRAPH_NODE_TYPE.END,
    );

    const edges = [...remainingEdges];
    if (bridgeTargetKey) {
      for (const inc of incoming) {
        if (inc.sourceNodeKey === bridgeTargetKey) continue;
        const sourceHasOtherOutgoing = edges.some(
          (e) => e.sourceNodeKey === inc.sourceNodeKey,
        );
        // Reconnect linear predecessors when deleting a step leaves them dangling
        // or when a middle step leads into another step node.
        if (!bridgeTargetIsStep && sourceHasOtherOutgoing) continue;
        const duplicate = edges.some(
          (e) =>
            e.sourceNodeKey === inc.sourceNodeKey &&
            e.event === inc.event &&
            e.targetNodeKey === bridgeTargetKey,
        );
        if (!duplicate) {
          edges.push({
            localKey: allocLocalKey(),
            sourceNodeKey: inc.sourceNodeKey,
            event: inc.event,
            targetNodeKey: bridgeTargetKey,
          });
        }
      }
    }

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

  readonly canRemove = (): GraphCapabilityCheck => allowGraphCapability();

  readonly getCreateOptions = (
    context: WorkflowNodeHandlerContext = {},
  ): readonly GraphNodeCreateOption<WorkflowGraphNodeDraft>[] =>
    buildStepAddOptions({
      project: context.project ?? null,
      context: context.stepContext ?? {},
      kind: "step",
    }).map((opt) => ({
      id: opt.id,
      label: opt.label,
      description: opt.description,
      category: "step",
      defaultData: this.createDefaultData(context, { stepType: opt.stepType }),
    }));

  readonly getAddOptions = (
    input: GraphNodeAddOptionsInput<WorkflowGraphNodeDraft>,
    _context: WorkflowNodeHandlerContext = {},
  ): GraphNodeAddOptionsDescriptor => {
    const rawAllowed = getAllowedEventsForNodeType(input.data.nodeType);
    const allowedTriggers: GraphAddTriggerOption[] = rawAllowed.map(
      (event) => ({
        id: event,
        edgeType: WORKFLOW_EDGE_TYPE.EVENT,
        label: WORKFLOW_EVENT_DESCRIPTORS[event].label,
        description: WORKFLOW_EVENT_DESCRIPTORS[event].description,
        edgeData: { event },
      }),
    );
    return {
      canAddOutgoing: allowedTriggers.length > 0,
      allowedTriggers,
      defaultTriggerId: rawAllowed[0] ?? WORKFLOW_NODE_EVENT.COMPLETED,
    };
  };

  readonly getActions = (
    data: WorkflowGraphNodeDraft,
    _context: WorkflowNodeHandlerContext = {},
  ): readonly WorkflowNodeAction<WorkflowGraphNodeDraft>[] => {
    const loopAction: WorkflowNodeAction<WorkflowGraphNodeDraft> =
      data.loopGroupKey
        ? {
            id: "configure-loop-group",
            label: "Configure Loop",
            description: "Configure the loop group containing this step.",
            variant: GRAPH_ACTION_VARIANT.DEFAULT,
            testId: "configure-node-loop-group",
            execute: (node, ctx) => {
              if (node.loopGroupKey) {
                ctx?.actions?.onSelectLoopGroup?.(node.loopGroupKey);
              }
            },
          }
        : {
            id: "create-loop-group",
            label: "Create Loop Group",
            description: "Wrap this step in a new bounded loop group.",
            variant: GRAPH_ACTION_VARIANT.DEFAULT,
            testId: "create-loop-group-from-node",
            execute: (node, ctx) => {
              ctx?.actions?.onCreateLoopGroupFromNode?.(node.nodeKey);
            },
          };

    return [
      {
        id: "add-branch",
        label: "Add Branch",
        description: "Add an outgoing branch from this step.",
        variant: GRAPH_ACTION_VARIANT.DEFAULT,
        testId: "node-add-outgoing-branch",
        execute: (node, ctx) => {
          ctx?.actions?.onOpenAddBranch?.(node.nodeKey);
        },
      },
      loopAction,
      {
        id: "remove",
        label: "Remove",
        description: "Remove this step from the workflow.",
        variant: GRAPH_ACTION_VARIANT.DANGER,
        execute: (node, ctx) => {
          ctx?.actions?.onRemoveNode?.(node.nodeKey);
        },
      },
    ];
  };

  readonly buildCanvasData = (
    node: WorkflowGraphNodeDraft,
    {
      index,
      badge,
      outgoingCount,
      validationError,
      context = {},
    }: {
      index: number;
      badge: string;
      outgoingCount: number;
      validationError: string | null;
      context?: WorkflowNodeHandlerContext;
    },
  ): StepNodeData => {
    const step = this.resolveStepInput(node);
    const summary = this.summarize(node, context);
    return {
      nodeKey: node.nodeKey,
      nodeType: node.nodeType,
      label: node.label,
      loopGroupKey: node.loopGroupKey,
      step,
      index,
      badge,
      outgoingCount,
      summary,
      validationError,
    };
  };

  readonly toCanvasData = (
    input: WorkflowNodeCanvasBuildInput<WorkflowGraphNodeDraft>,
  ): StepNodeData =>
    this.buildCanvasData(input.data, {
      index: input.stepIndex,
      badge: String(input.stepIndex + 1),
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
    const step = this.resolveStepInput(data);
    const stepBlackboardTree = buildBlackboardTreeForGraphNode({
      nodes: form.nodes,
      edges: form.edges,
      targetNodeKey: data.nodeKey,
    });
    return {
      node: data,
      step,
      nodes: form.nodes,
      edges: form.edges,
      loopGroups: form.loopGroups,
      blackboardTree: stepBlackboardTree,
      project,
      context,
      onUpdate: (patch: StepPatch) =>
        actions?.onUpdateStep?.(data.nodeKey, patch),
      onRemove: () => actions?.onRemoveNode?.(data.nodeKey),
      onAssignLoopGroup: (groupKey: string | null) =>
        actions?.onAssignLoopGroup?.(data.nodeKey, groupKey),
      onCreateLoopGroup: () =>
        actions?.onCreateLoopGroupFromNode?.(data.nodeKey),
      onSelectLoopGroup: (groupKey: string) =>
        actions?.onSelectLoopGroup?.(groupKey),
      onOpenAddBranch: () => actions?.onOpenAddBranch?.(data.nodeKey),
      onUpdateEdge: (
        edgeKey: number,
        patch: Partial<
          Pick<(typeof form.edges)[number], "event" | "targetNodeKey">
        >,
      ) => actions?.onUpdateEdge?.(edgeKey, patch),
      onRemoveEdge: (edgeKey: number) => actions?.onRemoveEdge?.(edgeKey),
    };
  };
}

export const stepNodeHandler = new StepNodeHandler();
