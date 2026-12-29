<script lang="ts">
  import { BADGE_SIZE, BADGE_VARIANT, Badge } from "$lib/ui";
  import { getWorkflowFlowContext } from "../workflowFlowContext.js";
  import type { LoopGroupNodeData } from "../nodes/shared.js";

  interface Props {
    id: string;
    data: LoopGroupNodeData;
  }

  let { id, data }: Props = $props();

  const ctx = getWorkflowFlowContext();
  let isSelected = $derived(ctx?.selectedElementId === id);
  let title = $derived(
    String(data.label ?? "").trim() || data.groupKey || "Loop Group",
  );
  let limitLabel = $derived(`Max ${data.iterationLimit}×`);
</script>

<div
  class="pointer-events-none flex size-full flex-col rounded-ui-2xl border-2 border-dashed transition {isSelected
    ? 'border-accent-secondary-hover bg-accent-secondary-subtle/35 ring-1 ring-accent-secondary/40'
    : data.isValid
      ? 'border-accent-secondary-border bg-accent-secondary-subtle/20'
      : 'border-status-danger-border bg-status-danger-subtle/20'}"
  data-testid="workflow-loop-group-node"
  data-group-key={data.groupKey}
>
  <div
    role="button"
    tabindex="0"
    data-testid="workflow-loop-group-header"
    aria-label="Configure loop group {title}"
    onclick={() => ctx?.selectElement?.(id)}
    onkeydown={(e) => {
      if (e.target !== e.currentTarget) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        ctx?.selectElement?.(id);
      }
    }}
    class="pointer-events-auto flex w-full cursor-pointer items-center justify-between gap-ui-2 rounded-t-ui-2xl border-b border-border-subtle/60 bg-surface-base/80 px-ui-3-5 py-ui-2 text-left transition hover:bg-surface-elevated/80 focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
  >
    <div class="flex min-w-0 items-center gap-ui-2">
      <Badge
        variant={data.isValid ? BADGE_VARIANT.HIGHLIGHT : BADGE_VARIANT.DANGER}
        size={BADGE_SIZE.XS}
      >
        Loop
      </Badge>
      <span class="truncate text-ui-xs font-semibold text-text-strong">
        {title}
      </span>
    </div>

    <div class="flex shrink-0 items-center gap-ui-1-5">
      <Badge variant={BADGE_VARIANT.NEUTRAL} size={BADGE_SIZE.XS}>
        {limitLabel}
      </Badge>
      {#if !data.isValid}
        <Badge variant={BADGE_VARIANT.DANGER} size={BADGE_SIZE.XS}>
          Invalid
        </Badge>
      {/if}
      <span class="text-caption font-medium text-accent-secondary-text">
        {isSelected ? "Configuring" : "Configure →"}
      </span>
    </div>
  </div>
</div>
