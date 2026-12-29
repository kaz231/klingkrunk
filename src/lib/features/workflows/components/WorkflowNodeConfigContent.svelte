<script lang="ts">
  import {
    resolveHandlerTypeForSelectedKind,
    WORKFLOW_EDGE_TYPE,
    workflowGraphRegistry,
    type LoopGroupPatch,
    type StartNodePatch,
    type StepPatch,
    type WorkflowNodeActionCallbacks,
  } from "../nodes/index.js";
  import { validateWorkflowGraphDraft } from "../stepSchema.js";
  import type {
    WorkflowFormState,
    WorkflowGraphEdgeDraft,
    WorkflowNodeEvent,
    WorkflowProjectLike,
    WorkflowStepContext,
  } from "../types.js";
  import { SELECTED_NODE_KIND, type SelectedNode } from "../workflowGraph.js";

  interface Props {
    selected?: SelectedNode | null;
    form: WorkflowFormState;
    project?: WorkflowProjectLike;
    context?: WorkflowStepContext;
    onUpdateStart?: (patch: StartNodePatch) => void;
    onUpdateStep?: (nodeKey: string, patch: StepPatch) => void;
    onUpdateEndLabel?: (nodeKey: string, label: string) => void;
    onRemoveNode?: (nodeKey: string) => void;
    onOpenAddBranch?: (sourceNodeKey: string) => void;
    onAssignLoopGroup?: (nodeKey: string, groupKey: string | null) => void;
    onCreateLoopGroupFromNode?: (entryNodeKey: string) => void;
    onSelectLoopGroup?: (groupKey: string) => void;
    onUpdateLoopGroup?: (groupKey: string, patch: LoopGroupPatch) => void;
    onToggleLoopMember?: (
      groupKey: string,
      nodeKey: string,
      included: boolean,
    ) => void;
    onRemoveLoopGroup?: (groupKey: string) => void;
    onAddEdge?: (
      sourceNodeKey: string,
      event: WorkflowNodeEvent,
      targetNodeKey: string,
    ) => void;
    onUpdateEdge?: (
      edgeLocalKey: number,
      patch: Partial<Pick<WorkflowGraphEdgeDraft, "event" | "targetNodeKey">>,
    ) => void;
    onRemoveEdge?: (edgeLocalKey: number) => void;
  }

  let {
    selected = null,
    form,
    project = null,
    context = {},
    onUpdateStart,
    onUpdateStep,
    onUpdateEndLabel,
    onRemoveNode,
    onOpenAddBranch,
    onAssignLoopGroup,
    onCreateLoopGroupFromNode,
    onSelectLoopGroup,
    onUpdateLoopGroup,
    onToggleLoopMember,
    onRemoveLoopGroup,
    onAddEdge,
    onUpdateEdge,
    onRemoveEdge,
  }: Props = $props();

  let graphIssues = $derived(validateWorkflowGraphDraft(form));
  let actionCallbacks = $derived<WorkflowNodeActionCallbacks>({
    onUpdateStart,
    onUpdateStep,
    onUpdateEndLabel,
    onRemoveNode,
    onOpenAddBranch,
    onAssignLoopGroup,
    onCreateLoopGroupFromNode,
    onSelectLoopGroup,
    onUpdateLoopGroup,
    onToggleLoopMember,
    onRemoveLoopGroup,
    onAddEdge,
    onUpdateEdge,
    onRemoveEdge,
  });

  let resolvedConfig = $derived.by(() => {
    if (!selected) return null;
    if (selected.kind === SELECTED_NODE_KIND.EDGE) {
      if (!workflowGraphRegistry.hasEdgeHandler(WORKFLOW_EDGE_TYPE.EVENT)) {
        return null;
      }
      const handler = workflowGraphRegistry.getEdgeHandler(
        WORKFLOW_EDGE_TYPE.EVENT,
      );
      const ConfigComponent = handler.configComponent;
      if (!ConfigComponent) return null;
      const props =
        handler.getConfigProps?.({
          data: selected.edge,
          form,
          project,
          context,
          graphIssues,
          actions: actionCallbacks,
        }) ?? {};
      return { ConfigComponent, props };
    }
    const handlerType = resolveHandlerTypeForSelectedKind(selected.kind);
    if (!handlerType || !workflowGraphRegistry.hasNodeHandler(handlerType)) {
      return null;
    }
    const handler = workflowGraphRegistry.getNodeHandler(handlerType);
    const ConfigComponent = handler.configComponent;
    if (!ConfigComponent) return null;
    const data =
      selected.kind === SELECTED_NODE_KIND.LOOP_GROUP
        ? selected.group
        : selected.node;
    const props =
      handler.getConfigProps?.({
        data,
        form,
        project,
        context,
        graphIssues,
        actions: actionCallbacks,
      }) ?? {};
    return { ConfigComponent, props };
  });
</script>

{#if resolvedConfig}
  {@const ConfigComponent = resolvedConfig.ConfigComponent}
  <ConfigComponent {...resolvedConfig.props} />
{/if}
