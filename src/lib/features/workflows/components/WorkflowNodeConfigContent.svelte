<script lang="ts">
  import {
    buildBlackboardTree,
    buildBlackboardTreeForGraphNode,
  } from "../blackboardContext.js";
  import { validateWorkflowGraphDraft } from "../stepSchema.js";
  import type {
    WorkflowFormState,
    WorkflowGraphEdgeDraft,
    WorkflowLoopGroupDraft,
    WorkflowNodeEvent,
    WorkflowProjectLike,
    WorkflowStepContext,
  } from "../types.js";
  import {
    SELECTED_NODE_KIND,
    type SelectedNode,
    type StepPatch,
  } from "../workflowGraph.js";
  import EdgeConfig from "./EdgeConfig.svelte";
  import EndNodeConfig from "./EndNodeConfig.svelte";
  import LoopGroupConfig from "./LoopGroupConfig.svelte";
  import StartNodeConfig from "./StartNodeConfig.svelte";
  import WorkflowStepConfig from "./WorkflowStepConfig.svelte";

  interface Props {
    selected?: SelectedNode | null;
    form: WorkflowFormState;
    project?: WorkflowProjectLike;
    context?: WorkflowStepContext;
    onUpdateStart?: (patch: {
      branchTemplate?: string;
      baseBranch?: string;
    }) => void;
    onUpdateStep?: (nodeKey: string, patch: StepPatch) => void;
    onUpdateEndLabel?: (nodeKey: string, label: string) => void;
    onRemoveNode?: (nodeKey: string) => void;
    onOpenAddBranch?: (sourceNodeKey: string) => void;
    onAssignLoopGroup?: (nodeKey: string, groupKey: string | null) => void;
    onCreateLoopGroupFromNode?: (entryNodeKey: string) => void;
    onSelectLoopGroup?: (groupKey: string) => void;
    onUpdateLoopGroup?: (
      groupKey: string,
      patch: Partial<
        Pick<
          WorkflowLoopGroupDraft,
          "label" | "iterationLimit" | "entryNodeKey"
        >
      >,
    ) => void;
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
</script>

{#if selected?.kind === SELECTED_NODE_KIND.START}
  {@const startTree = buildBlackboardTree({ steps: [], stepIndex: 0 })}
  <StartNodeConfig
    node={selected.node}
    nodes={form.nodes}
    edges={form.edges}
    branchTemplate={form.branchTemplate}
    baseBranch={form.baseBranch}
    remoteBranches={context.remoteBranches ?? []}
    blackboardTree={startTree}
    projectId={project?.id ?? null}
    onUpdate={onUpdateStart}
    onOpenAddBranch={() => onOpenAddBranch?.(selected.node.nodeKey)}
    onRemoveEdge={(edgeKey) => onRemoveEdge?.(edgeKey)}
  />
{:else if selected?.kind === SELECTED_NODE_KIND.STEP}
  {@const stepBlackboardTree = buildBlackboardTreeForGraphNode({
    nodes: form.nodes,
    edges: form.edges,
    targetNodeKey: selected.node.nodeKey,
  })}
  <WorkflowStepConfig
    node={selected.node}
    step={selected.step}
    nodes={form.nodes}
    edges={form.edges}
    loopGroups={form.loopGroups}
    blackboardTree={stepBlackboardTree}
    {project}
    {context}
    onUpdate={(patch) => onUpdateStep?.(selected.node.nodeKey, patch)}
    onRemove={() => onRemoveNode?.(selected.node.nodeKey)}
    onAssignLoopGroup={(groupKey) =>
      onAssignLoopGroup?.(selected.node.nodeKey, groupKey)}
    onCreateLoopGroup={() => onCreateLoopGroupFromNode?.(selected.node.nodeKey)}
    onSelectLoopGroup={(groupKey) => onSelectLoopGroup?.(groupKey)}
    onOpenAddBranch={() => onOpenAddBranch?.(selected.node.nodeKey)}
    onUpdateEdge={(edgeKey, patch) => onUpdateEdge?.(edgeKey, patch)}
    onRemoveEdge={(edgeKey) => onRemoveEdge?.(edgeKey)}
  />
{:else if selected?.kind === SELECTED_NODE_KIND.END}
  <EndNodeConfig
    node={selected.node}
    nodes={form.nodes}
    edges={form.edges}
    onUpdateLabel={(label) => onUpdateEndLabel?.(selected.node.nodeKey, label)}
    onRemove={() => onRemoveNode?.(selected.node.nodeKey)}
  />
{:else if selected?.kind === SELECTED_NODE_KIND.LOOP_GROUP}
  {@const groupError =
    graphIssues.find((i) => i.groupKey === selected.group.groupKey)?.message ??
    null}
  <LoopGroupConfig
    group={selected.group}
    nodes={form.nodes}
    edges={form.edges}
    validationError={groupError}
    onUpdateGroup={(patch) =>
      onUpdateLoopGroup?.(selected.group.groupKey, patch)}
    onToggleMember={(nodeKey, included) =>
      onToggleLoopMember?.(selected.group.groupKey, nodeKey, included)}
    onAddEdge={(src, ev, tgt) => onAddEdge?.(src, ev, tgt)}
    onRemoveEdge={(edgeKey) => onRemoveEdge?.(edgeKey)}
    onRemoveGroup={() => onRemoveLoopGroup?.(selected.group.groupKey)}
  />
{:else if selected?.kind === SELECTED_NODE_KIND.EDGE}
  <EdgeConfig
    edge={selected.edge}
    nodes={form.nodes}
    onUpdateEdge={(patch) => onUpdateEdge?.(selected.edge.localKey, patch)}
    onRemoveEdge={() => onRemoveEdge?.(selected.edge.localKey)}
  />
{/if}
