<script lang="ts">
  import { Handle, Position } from "@xyflow/svelte";
  import { BADGE_SIZE, BADGE_VARIANT, Badge } from "$lib/ui";
  import { getWorkflowFlowContext } from "../workflowFlowContext.js";
  import { WORKFLOW_HANDLE, type StartNodeData } from "../workflowGraph.js";

  interface Props {
    id: string;
    data: StartNodeData;
  }

  let { id, data }: Props = $props();

  const ctx = getWorkflowFlowContext();
  let isSelected = $derived(ctx?.selectedNodeId === id);
  let title = $derived(String(data.label ?? "").trim() || "Input Task");
  let subtitle = $derived(
    data.branchTemplate
      ? data.baseBranch
        ? `${data.branchTemplate} · base: ${data.baseBranch}`
        : data.branchTemplate
      : "Branch template required",
  );
</script>

<div
  class="relative w-full"
  data-testid="workflow-start-node"
  data-node-key={data.nodeKey}
>
  <Handle
    type="source"
    position={Position.Bottom}
    id={WORKFLOW_HANDLE.BOTTOM}
    isConnectable={false}
    class="pointer-events-none size-ui-2 border-border-strong bg-surface-canvas"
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
      : data.isValid
        ? 'border-accent-border bg-surface-subtle hover:border-accent-hover/70 hover:bg-surface-base/80'
        : 'border-status-danger-border bg-status-danger-subtle hover:bg-surface-base/80'}"
  >
    <div class="flex items-center justify-between gap-ui-2">
      <div class="flex min-w-0 items-center gap-ui-2">
        <span
          class="flex size-ui-6 shrink-0 items-center justify-center rounded-ui-full border border-accent-border bg-surface-canvas text-caption font-bold text-accent-hover"
          aria-hidden="true"
        >
          ▶
        </span>
        <span class="truncate text-ui-sm font-semibold text-text-strong">
          {title}
        </span>
      </div>
      <div class="flex shrink-0 items-center gap-ui-1-5">
        <Badge variant={BADGE_VARIANT.ACCENT} size={BADGE_SIZE.XS}>Start</Badge>
        <button
          type="button"
          data-testid="workflow-add-node-start"
          aria-label="Add outgoing branch from {title}"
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
        class="min-w-0 truncate font-ui-mono {data.isValid
          ? 'text-text-muted'
          : 'text-status-danger-text'}"
      >
        {data.validationError || subtitle}
      </p>
      <span
        class="shrink-0 text-caption font-medium text-accent-hover opacity-80 transition group-hover:opacity-100"
      >
        {isSelected ? "Configuring" : "Configure →"}
      </span>
    </div>
  </div>
</div>
