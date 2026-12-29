<script lang="ts">
  import { Handle, Position } from "@xyflow/svelte";
  import { BADGE_SIZE, BADGE_VARIANT, Badge } from "$lib/ui";
  import { getWorkflowFlowContext } from "../workflowFlowContext.js";
  import { type EndNodeData, WORKFLOW_HANDLE } from "../nodes/shared.js";

  interface Props {
    id: string;
    data: EndNodeData;
  }

  let { id, data }: Props = $props();

  const ctx = getWorkflowFlowContext();
  let isSelected = $derived(ctx?.selectedElementId === id);
  let title = $derived(String(data.label ?? "").trim() || "End");
  let branchLabel = $derived(
    data.incomingCount === 0
      ? "No incoming edges"
      : `${data.incomingCount} incoming ${data.incomingCount === 1 ? "branch" : "branches"}`,
  );
</script>

<div
  class="relative w-full"
  data-testid="workflow-end-node"
  data-node-key={data.nodeKey}
>
  <Handle
    type="target"
    position={Position.Top}
    id={WORKFLOW_HANDLE.TOP}
    isConnectable={false}
    class="pointer-events-none size-ui-2 border-status-success-border bg-surface-canvas"
  />

  <div
    role="button"
    tabindex="0"
    onclick={() => ctx?.selectElement?.(id)}
    onkeydown={(e) => {
      if (e.target !== e.currentTarget) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        ctx?.selectElement?.(id);
      }
    }}
    class="group w-full cursor-pointer rounded-ui-xl border p-ui-3 text-left transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none {isSelected
      ? 'border-status-success-hover/80 bg-surface-base/95 ring-1 ring-status-success-border'
      : !data.isValid
        ? 'border-status-danger-border bg-status-danger-subtle hover:bg-surface-base/80'
        : 'border-status-success-border/70 bg-status-success-subtle/40 hover:border-status-success-hover/80 hover:bg-surface-base/80'}"
  >
    <div class="flex items-center justify-between gap-ui-2">
      <div class="flex min-w-0 items-center gap-ui-2">
        <span
          class="flex size-ui-5 shrink-0 items-center justify-center rounded-ui-full border border-status-success-border bg-surface-canvas text-2xs font-bold text-status-success-text"
          aria-hidden="true"
        >
          ■
        </span>
        <span class="truncate text-ui-sm font-semibold text-text-strong">
          {title}
        </span>
      </div>

      <Badge
        variant={data.isValid ? BADGE_VARIANT.SUCCESS : BADGE_VARIANT.DANGER}
        size={BADGE_SIZE.XS}
      >
        End
      </Badge>
    </div>

    <div
      class="mt-ui-1-5 flex items-center justify-between gap-ui-2 text-ui-xs"
    >
      <p
        class="min-w-0 truncate text-caption {data.isValid
          ? 'text-text-muted'
          : 'text-status-danger-text'}"
      >
        {data.validationError || branchLabel}
      </p>
      <span
        class="shrink-0 text-caption font-medium text-status-success-text opacity-80 transition group-hover:opacity-100"
      >
        {isSelected ? "Configuring" : "Configure →"}
      </span>
    </div>
  </div>
</div>
