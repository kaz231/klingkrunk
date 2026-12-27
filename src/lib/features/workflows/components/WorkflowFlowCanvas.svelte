<script lang="ts">
  import {
    Background,
    BackgroundVariant,
    Controls,
    SmoothStepEdge,
    SvelteFlow,
    type Edge,
    type EdgeTypes,
    type Node,
    type NodeTypes,
  } from "@xyflow/svelte";
  import "@xyflow/svelte/dist/style.css";
  import { Button, BUTTON_SIZE, BUTTON_VARIANT, FlowAutoFit } from "$lib/ui";
  import {
    WORKFLOW_EDGE_TYPE,
    WORKFLOW_NODE_TYPE,
    type WorkflowGraph,
  } from "../workflowGraph.js";
  import WorkflowActionFailureTriggerNode from "./WorkflowActionFailureTriggerNode.svelte";
  import WorkflowAddNode from "./WorkflowAddNode.svelte";
  import WorkflowConflictTriggerNode from "./WorkflowConflictTriggerNode.svelte";
  import WorkflowFailureTriggerNode from "./WorkflowFailureTriggerNode.svelte";
  import WorkflowIssueUpdateNode from "./WorkflowIssueUpdateNode.svelte";
  import WorkflowManualTriggerNode from "./WorkflowManualTriggerNode.svelte";
  import WorkflowMergedTriggerNode from "./WorkflowMergedTriggerNode.svelte";
  import WorkflowReviewTriggerNode from "./WorkflowReviewTriggerNode.svelte";
  import WorkflowSlackNode from "./WorkflowSlackNode.svelte";
  import WorkflowStepNode from "./WorkflowStepNode.svelte";
  import WorkflowWorktreeNode from "./WorkflowWorktreeNode.svelte";

  const NODE_TYPES: NodeTypes = {
    [WORKFLOW_NODE_TYPE.WORKTREE]: WorkflowWorktreeNode,
    [WORKFLOW_NODE_TYPE.STEP]: WorkflowStepNode,
    [WORKFLOW_NODE_TYPE.SLACK_NOTIFICATION]: WorkflowSlackNode,
    [WORKFLOW_NODE_TYPE.ISSUE_UPDATE]: WorkflowIssueUpdateNode,
    [WORKFLOW_NODE_TYPE.REVIEW_TRIGGER]: WorkflowReviewTriggerNode,
    [WORKFLOW_NODE_TYPE.CONFLICT_TRIGGER]: WorkflowConflictTriggerNode,
    [WORKFLOW_NODE_TYPE.MERGED_TRIGGER]: WorkflowMergedTriggerNode,
    [WORKFLOW_NODE_TYPE.ACTION_FAILURE_TRIGGER]:
      WorkflowActionFailureTriggerNode,
    [WORKFLOW_NODE_TYPE.MANUAL_TRIGGER]: WorkflowManualTriggerNode,
    [WORKFLOW_NODE_TYPE.FAILURE_TRIGGER]: WorkflowFailureTriggerNode,
    [WORKFLOW_NODE_TYPE.ADD_NODE]: WorkflowAddNode,
  } as unknown as NodeTypes;

  const EDGE_TYPES: EdgeTypes = {
    [WORKFLOW_EDGE_TYPE.SEQUENCE]: SmoothStepEdge,
    [WORKFLOW_EDGE_TYPE.ATTACHMENT]: SmoothStepEdge,
    [WORKFLOW_EDGE_TYPE.REVIEW_BRANCH]: SmoothStepEdge,
    [WORKFLOW_EDGE_TYPE.REVIEW_SEQUENCE]: SmoothStepEdge,
    [WORKFLOW_EDGE_TYPE.CONFLICT_BRANCH]: SmoothStepEdge,
    [WORKFLOW_EDGE_TYPE.CONFLICT_SEQUENCE]: SmoothStepEdge,
    [WORKFLOW_EDGE_TYPE.MERGED_BRANCH]: SmoothStepEdge,
    [WORKFLOW_EDGE_TYPE.MERGED_SEQUENCE]: SmoothStepEdge,
    [WORKFLOW_EDGE_TYPE.ACTION_FAILURE_BRANCH]: SmoothStepEdge,
    [WORKFLOW_EDGE_TYPE.ACTION_FAILURE_SEQUENCE]: SmoothStepEdge,
    [WORKFLOW_EDGE_TYPE.MANUAL_BRANCH]: SmoothStepEdge,
    [WORKFLOW_EDGE_TYPE.MANUAL_SEQUENCE]: SmoothStepEdge,
    [WORKFLOW_EDGE_TYPE.FAILURE_BRANCH]: SmoothStepEdge,
    [WORKFLOW_EDGE_TYPE.FAILURE_SEQUENCE]: SmoothStepEdge,
    [WORKFLOW_EDGE_TYPE.ADD]: SmoothStepEdge,
  } as unknown as EdgeTypes;

  const FIT_VIEW_OPTIONS = {
    padding: 0.2,
    maxZoom: 1,
  };

  interface Props {
    graph?: WorkflowGraph;
    flowKey?: string;
    loading?: boolean;
    hasLoadError?: boolean;
    onRetry?: () => void;
  }

  let {
    graph = { nodes: [], edges: [] },
    flowKey = "none:none",
    loading = false,
    hasLoadError = false,
    onRetry,
  }: Props = $props();

  let canvasEl = $state<HTMLElement | null>(null);
  let flowNodes = $state.raw<Node[]>([]);
  let flowEdges = $state.raw<Edge[]>([]);
  let nodeIdsKey = $derived(flowNodes.map((node) => node.id).join("|"));

  $effect.pre(() => {
    flowNodes = graph.nodes.map(({ height, ...node }) => ({
      ...node,
      initialHeight: height,
    }));
    flowEdges = graph.edges;
  });
</script>

<div
  bind:this={canvasEl}
  data-testid="workflow-flow-canvas"
  class="relative min-h-0 flex-1 bg-surface-canvas"
>
  {#if loading}
    <div
      data-testid="workflow-canvas-loading"
      class="flex h-full items-center justify-center p-ui-6 text-ui-xs text-text-muted"
    >
      Loading workflow canvas...
    </div>
  {:else if hasLoadError}
    <div
      data-testid="workflow-canvas-error"
      class="flex h-full flex-col items-center justify-center gap-ui-3 p-ui-6 text-center"
    >
      <p class="text-ui-sm font-medium text-text-secondary">
        Could not load project workflows.
      </p>
      <Button
        variant={BUTTON_VARIANT.SECONDARY}
        size={BUTTON_SIZE.SM}
        onclick={() => onRetry?.()}
      >
        Retry
      </Button>
    </div>
  {:else}
    {#key flowKey}
      <SvelteFlow
        bind:nodes={flowNodes}
        bind:edges={flowEdges}
        nodeTypes={NODE_TYPES}
        edgeTypes={EDGE_TYPES}
        fitView
        fitViewOptions={FIT_VIEW_OPTIONS}
        minZoom={0.35}
        maxZoom={1.75}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        nodesFocusable={false}
        edgesFocusable={false}
        panActivationKey={[]}
        deleteKey={[]}
        defaultMarkerColor={undefined}
        forceColorMode="dark"
        proOptions={{ hideAttribution: true }}
      >
        <Background variant={BackgroundVariant.Dots} gap={20} size={1.5} />
        <Controls
          position="bottom-left"
          showLock={false}
          fitViewOptions={FIT_VIEW_OPTIONS}
        />
        <FlowAutoFit
          containerEl={canvasEl}
          {nodeIdsKey}
          fitViewOptions={FIT_VIEW_OPTIONS}
        />
      </SvelteFlow>
    {/key}
  {/if}
</div>

<style>
  [data-testid="workflow-flow-canvas"] :global(.svelte-flow) {
    --xy-background-color: var(--ui-surface-canvas);
    --xy-background-pattern-color: var(--ui-border-default);
    --xy-edge-stroke: var(--ui-border-strong);
    --xy-edge-stroke-width: 1.5;
    --xy-node-border: none;
    --xy-node-background-color: transparent;
    --xy-node-boxshadow-hover: none;
    --xy-node-boxshadow-selected: none;
    --xy-controls-button-background-color: var(--ui-surface-base);
    --xy-controls-button-background-color-hover: var(--ui-surface-elevated);
    --xy-controls-button-color: var(--ui-text-secondary);
    --xy-controls-button-color-hover: var(--ui-text-strong);
    --xy-controls-button-border-color: var(--ui-border-default);
  }

  [data-testid="workflow-flow-canvas"] :global(.svelte-flow__controls) {
    border: 1px solid var(--ui-border-default);
    border-radius: var(--ui-radius-lg);
    overflow: hidden;
  }

  [data-testid="workflow-flow-canvas"] :global(.workflow-edge--attachment) {
    --xy-edge-stroke: var(--ui-accent-notify-border);
  }

  [data-testid="workflow-flow-canvas"] :global(.workflow-edge--review_branch),
  [data-testid="workflow-flow-canvas"]
    :global(.workflow-edge--review_sequence) {
    --xy-edge-stroke: var(--ui-accent-info-border);
  }

  [data-testid="workflow-flow-canvas"] :global(.workflow-edge--conflict_branch),
  [data-testid="workflow-flow-canvas"]
    :global(.workflow-edge--conflict_sequence) {
    --xy-edge-stroke: var(--ui-status-warning-border);
  }

  [data-testid="workflow-flow-canvas"] :global(.workflow-edge--merged_branch),
  [data-testid="workflow-flow-canvas"]
    :global(.workflow-edge--merged_sequence) {
    --xy-edge-stroke: var(--ui-status-success-border);
  }

  [data-testid="workflow-flow-canvas"] :global(.workflow-edge--manual_branch),
  [data-testid="workflow-flow-canvas"]
    :global(.workflow-edge--manual_sequence) {
    --xy-edge-stroke: var(--ui-accent-border);
  }

  [data-testid="workflow-flow-canvas"] :global(.workflow-edge--failure_branch),
  [data-testid="workflow-flow-canvas"]
    :global(.workflow-edge--failure_sequence),
  [data-testid="workflow-flow-canvas"]
    :global(.workflow-edge--action_failure_branch),
  [data-testid="workflow-flow-canvas"]
    :global(.workflow-edge--action_failure_sequence) {
    --xy-edge-stroke: var(--ui-status-danger-border);
  }

  [data-testid="workflow-flow-canvas"] :global(.workflow-edge--add path) {
    stroke-dasharray: 4 4;
    --xy-edge-stroke: var(--ui-border-default);
  }
</style>
