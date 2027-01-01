<script lang="ts">
  import { onDestroy, onMount, untrack } from "svelte";
  import {
    Background,
    BackgroundVariant,
    Controls,
    SvelteFlow,
    type Edge,
    type EdgeTypes,
    type Node,
    type NodeTypes,
  } from "@xyflow/svelte";
  import "@xyflow/svelte/dist/style.css";
  import {
    collectMeasuredNodeSizes,
    ensureAvoidRouterReady,
    onAvoidRouterReady,
    routeGraphLayoutEdges,
  } from "$lib/shared/graph";
  import {
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    createFlowHoverState,
    FlowAutoFit,
  } from "$lib/ui";
  import {
    getWorkflowFlowContext,
    setWorkflowFlowContext,
    type WorkflowFlowGraphService,
  } from "../workflowFlowContext.js";
  import {
    getWorkflowGraphService,
    type WorkflowCanvasGraph,
  } from "../workflowGraphService.js";

  const FIT_VIEW_OPTIONS = {
    padding: 0.2,
    maxZoom: 1,
  };

  interface Props {
    graph?: WorkflowCanvasGraph;
    graphService?: WorkflowFlowGraphService;
    flowKey?: string;
    loading?: boolean;
    hasLoadError?: boolean;
    canCreateLoopGroup?: boolean;
    onRetry?: () => void;
    onCreateLoopGroup?: () => void;
  }

  let {
    graph = { nodes: [], edges: [] },
    graphService: graphServiceProp,
    flowKey = "none:none",
    loading = false,
    hasLoadError = false,
    canCreateLoopGroup = false,
    onRetry,
    onCreateLoopGroup,
  }: Props = $props();

  const parentCtx = getWorkflowFlowContext();
  const hoverState = createFlowHoverState();
  let avoidVersion = $state(0);

  const unsubscribeAvoid = onAvoidRouterReady(() => {
    avoidVersion += 1;
  });

  onMount(() => {
    void ensureAvoidRouterReady();
  });

  onDestroy(() => {
    unsubscribeAvoid();
  });

  let activeGraphService = $derived(
    graphServiceProp ?? parentCtx?.graphService ?? getWorkflowGraphService(),
  );
  let nodeTypes: NodeTypes = $derived(activeGraphService.getNodeTypes());
  let edgeTypes: EdgeTypes = $derived(activeGraphService.getEdgeTypes());

  let canvasEl = $state<HTMLElement | null>(null);
  let flowNodes = $state.raw<Node[]>([]);
  let flowEdges = $state.raw<Edge[]>([]);
  let nodeIdsKey = $derived(flowNodes.map((node) => node.id).join("|"));

  let routedEdgePaths = $derived.by(() => {
    void avoidVersion;
    const registry = activeGraphService.getRegistry();
    return routeGraphLayoutEdges({
      nodes: graph.nodes.map((node) => ({
        id: node.id,
        position: node.position,
        width: node.width,
        height: node.height,
        parentId: node.parentId ?? null,
        isContainer:
          registry.hasNodeHandler(node.type) &&
          Boolean(registry.getNodeHandler(node.type).isContainer),
      })),
      edges: graph.edges.map((edge) => ({
        id: edge.id,
        source: edge.source,
        target: edge.target,
        sourceHandle: edge.sourceHandle,
        targetHandle: edge.targetHandle,
        sourceOffset: edge.data?.sourceOffset,
        targetOffset: edge.data?.targetOffset,
        stepPosition: edge.data?.stepPosition,
        labelOffsetX: edge.data?.labelOffsetX,
        labelOffsetY: edge.data?.labelOffsetY,
      })),
      measuredSizes: collectMeasuredNodeSizes(flowNodes),
    });
  });

  setWorkflowFlowContext({
    get graphService() {
      return activeGraphService;
    },
    get graphInput() {
      return parentCtx?.graphInput;
    },
    get handlerContext() {
      return parentCtx?.handlerContext;
    },
    get selectedElementId() {
      return parentCtx?.selectedElementId ?? null;
    },
    get hoveredNodeIds() {
      return hoverState.hoveredNodeIds;
    },
    get hoveredEdgeIds() {
      return hoverState.hoveredEdgeIds;
    },
    get routedEdgePaths() {
      return routedEdgePaths;
    },
    selectElement(elementId) {
      parentCtx?.selectElement?.(elementId);
    },
    openAddOptions(sourceNodeId, defaultTriggerId) {
      parentCtx?.openAddOptions?.(sourceNodeId, defaultTriggerId);
    },
    enterEdgeLabel(edgeId) {
      hoverState.enterEdgeLabel(edgeId);
    },
    leaveEdgeLabel(edgeId) {
      hoverState.leaveEdgeLabel(edgeId);
    },
  });

  $effect.pre(() => {
    void flowKey;
    untrack(() => hoverState.clear());
  });

  $effect.pre(() => {
    const registry = activeGraphService.getRegistry();
    flowNodes = graph.nodes.map(({ height, ...node }) => {
      const isContainer =
        registry.hasNodeHandler(node.type) &&
        Boolean(registry.getNodeHandler(node.type).isContainer);
      return isContainer
        ? { ...node, height, initialHeight: height }
        : { ...node, initialHeight: height };
    });
  });

  $effect.pre(() => {
    const selectedElementId = parentCtx?.selectedElementId ?? null;
    const hoveredNodeIds = hoverState.hoveredNodeIds;
    const hoveredEdgeIds = hoverState.hoveredEdgeIds;
    const highlightInput = parentCtx?.graphInput ?? {
      nodes: graph.nodes as never[],
      edges: graph.edges as never[],
    };
    const highlights = activeGraphService.resolveHighlights(
      highlightInput,
      {
        selectedId: selectedElementId,
        hoveredNodeIds,
        hoveredEdgeIds,
      },
      parentCtx?.handlerContext,
    );
    const edgeHighlights = highlights.ok ? highlights.value.edges : null;
    flowEdges = graph.edges.map((edge) => {
      const isHighlighted = Boolean(
        edgeHighlights?.get(edge.id)?.isHighlighted,
      );
      if (!isHighlighted) return edge;
      return {
        ...edge,
        zIndex: 1,
        class: `${edge.class ?? ""} workflow-edge--highlighted`.trim(),
      };
    });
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
    {#if canCreateLoopGroup}
      <div class="pointer-events-none absolute top-ui-3 right-ui-3 z-10">
        <Button
          variant={BUTTON_VARIANT.HIGHLIGHT_SUBTLE}
          size={BUTTON_SIZE.SM}
          class="pointer-events-auto shadow-sm"
          data-testid="canvas-new-loop-group-button"
          onclick={() => onCreateLoopGroup?.()}
        >
          + New Loop Group
        </Button>
      </div>
    {/if}
    {#key flowKey}
      <SvelteFlow
        bind:nodes={flowNodes}
        bind:edges={flowEdges}
        {nodeTypes}
        {edgeTypes}
        fitView
        fitViewOptions={FIT_VIEW_OPTIONS}
        minZoom={0.15}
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
        onnodepointerenter={({ node }) => hoverState.enterNode(node.id)}
        onnodepointerleave={({ node }) => hoverState.leaveNode(node.id)}
        onedgepointerenter={({ edge }) => hoverState.enterEdgePath(edge.id)}
        onedgepointerleave={({ edge }) => hoverState.leaveEdgePath(edge.id)}
        onpointerleave={() => hoverState.clear()}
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

  [data-testid="workflow-flow-canvas"] :global(.workflow-edge--failed),
  [data-testid="workflow-flow-canvas"]
    :global(.workflow-edge--pr_action_failed),
  [data-testid="workflow-flow-canvas"] :global(.workflow-edge--invalid) {
    --xy-edge-stroke: var(--ui-status-danger-border);
  }

  [data-testid="workflow-flow-canvas"] :global(.workflow-edge--code_modified),
  [data-testid="workflow-flow-canvas"] :global(.workflow-edge--merged) {
    --xy-edge-stroke: var(--ui-status-success-border);
  }

  [data-testid="workflow-flow-canvas"] :global(.workflow-edge--not_modified),
  [data-testid="workflow-flow-canvas"] :global(.workflow-edge--pr_conflict) {
    --xy-edge-stroke: var(--ui-status-warning-border);
  }

  [data-testid="workflow-flow-canvas"]
    :global(.workflow-edge--code_review_assigned),
  [data-testid="workflow-flow-canvas"]
    :global(.workflow-edge--pr_ready_for_review) {
    --xy-edge-stroke: var(--ui-accent-info-border);
  }

  [data-testid="workflow-flow-canvas"] :global(.workflow-edge--loop-back) {
    --xy-edge-stroke: var(--ui-accent-secondary-border);
  }

  [data-testid="workflow-flow-canvas"] :global(.workflow-edge--loop-back path) {
    stroke-dasharray: 5 4;
  }

  [data-testid="workflow-flow-canvas"] :global(.workflow-edge--highlighted) {
    --xy-edge-stroke: var(--ui-accent-primary);
    --xy-edge-stroke-width: 2.5;
  }

  [data-testid="workflow-flow-canvas"]
    :global(.svelte-flow__node-workflow_loop_group) {
    pointer-events: none;
  }
</style>
