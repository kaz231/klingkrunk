<script lang="ts">
  import { Handle, Position } from "@xyflow/svelte";
  import { BADGE_SIZE, BADGE_VARIANT, Badge } from "$lib/ui";
  import goIconUrl from "../../../../assets/go.svg";
  import javascriptIconUrl from "../../../../assets/javascript.svg";
  import { getWorkflowFlowContext } from "../workflowFlowContext.js";
  import { WORKFLOW_HANDLE, type StepNodeData } from "../workflowGraph.js";

  interface Props {
    id: string;
    data: StepNodeData;
  }

  let { id, data }: Props = $props();

  const ctx = getWorkflowFlowContext();
  let summary = $derived(data.summary);
  let isSelected = $derived(ctx?.selectedNodeId === id);
  let hasError = $derived(!summary.isValid || Boolean(data.validationError));
</script>

<div
  class="relative w-full"
  data-testid="workflow-step-node"
  data-step-index={data.index}
  data-step-type={data.nodeType}
  data-node-key={data.nodeKey}
  data-step-local-key={data.step.localKey}
>
  <Handle
    type="target"
    position={Position.Top}
    id={WORKFLOW_HANDLE.TOP}
    isConnectable={false}
    class="pointer-events-none size-ui-2 border-border-strong bg-surface-canvas"
  />
  <Handle
    type="source"
    position={Position.Bottom}
    id={WORKFLOW_HANDLE.BOTTOM}
    isConnectable={false}
    class="pointer-events-none size-ui-2 border-border-strong bg-surface-canvas"
  />
  <Handle
    type="target"
    position={Position.Left}
    id={WORKFLOW_HANDLE.LEFT}
    isConnectable={false}
    class="pointer-events-none size-ui-2 border-accent-secondary-border bg-surface-canvas"
  />
  <Handle
    type="source"
    position={Position.Left}
    id={WORKFLOW_HANDLE.LEFT}
    isConnectable={false}
    class="pointer-events-none size-ui-2 border-accent-secondary-border bg-surface-canvas"
  />
  <Handle
    type="target"
    position={Position.Right}
    id={WORKFLOW_HANDLE.RIGHT}
    isConnectable={false}
    class="pointer-events-none size-ui-2 border-accent-secondary-border bg-surface-canvas"
  />
  <Handle
    type="source"
    position={Position.Right}
    id={WORKFLOW_HANDLE.RIGHT}
    isConnectable={false}
    class="pointer-events-none size-ui-2 border-accent-secondary-border bg-surface-canvas"
  />

  <div
    role="button"
    tabindex="0"
    onclick={() => ctx?.onSelectNode?.(id)}
    onkeydown={(e) => {
      if (e.target !== e.currentTarget) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        ctx?.onSelectNode?.(id);
      }
    }}
    class="group w-full cursor-pointer rounded-ui-xl border p-ui-3-5 text-left transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none {isSelected
      ? 'border-accent-primary/60 bg-surface-base/95 ring-1 ring-accent-primary/35'
      : hasError
        ? 'border-status-danger-border bg-status-danger-subtle hover:bg-surface-base/80'
        : data.loopGroupKey
          ? 'border-accent-secondary-border/80 bg-surface-base/90 hover:border-accent-secondary-hover hover:bg-surface-base'
          : 'border-border-subtle bg-surface-subtle hover:border-border-default hover:bg-surface-base/80'}"
  >
    <div class="flex items-center justify-between gap-ui-2">
      <div class="flex min-w-0 items-center gap-ui-2">
        <span
          class="flex size-ui-6 shrink-0 items-center justify-center rounded-ui-full border bg-surface-canvas text-caption font-semibold {data.loopGroupKey
            ? 'border-accent-secondary-border text-accent-secondary-text'
            : 'border-border-default text-text-secondary'}"
          aria-hidden="true"
        >
          {data.badge}
        </span>
        <span class="truncate text-ui-sm font-semibold text-text-strong">
          {summary.title}
        </span>
      </div>

      <div class="flex shrink-0 items-center gap-ui-1-5">
        <Badge
          variant={summary.badgeVariant}
          size={BADGE_SIZE.XS}
          class="shrink-0 gap-ui-1"
        >
          {#if summary.isJs}
            <img src={javascriptIconUrl} alt="" class="size-3 shrink-0" />
          {:else if summary.isGo}
            <img src={goIconUrl} alt="" class="size-3 shrink-0" />
          {/if}
          <span>{summary.typeLabel}</span>
        </Badge>
        <button
          type="button"
          data-testid="workflow-add-node-step"
          data-node-key={data.nodeKey}
          data-step-index={data.index}
          aria-label="Add outgoing branch from {summary.title}"
          title="Add outgoing branch"
          onclick={(e) => {
            e.stopPropagation();
            ctx?.onOpenAddDialog?.({ sourceNodeKey: data.nodeKey });
          }}
          class="flex size-ui-6 cursor-pointer items-center justify-center rounded-ui-full border border-dashed border-accent-border bg-surface-canvas text-ui-xs font-semibold text-accent-hover transition hover:border-accent-hover hover:bg-accent-subtle hover:text-text-strong focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
        >
          +
        </button>
      </div>
    </div>

    <div class="mt-ui-2 flex items-center justify-between gap-ui-2 text-ui-xs">
      <p
        class="min-w-0 truncate font-ui-mono {hasError
          ? 'text-status-danger-text'
          : 'text-text-muted'}"
      >
        {data.validationError || summary.subtitle}
      </p>
      <span
        class="shrink-0 text-caption font-medium text-accent-hover opacity-80 transition group-hover:opacity-100"
      >
        {isSelected ? "Configuring" : "Configure →"}
      </span>
    </div>

    {#if summary.warning}
      <div class="mt-ui-1-5">
        <Badge variant={BADGE_VARIANT.WARNING} size={BADGE_SIZE.XS}>
          {summary.warning}
        </Badge>
      </div>
    {/if}
  </div>
</div>
