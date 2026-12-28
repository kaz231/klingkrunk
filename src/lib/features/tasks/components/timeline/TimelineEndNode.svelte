<script lang="ts">
  import { Handle, Position } from "@xyflow/svelte";
  import { BADGE_SIZE, BADGE_VARIANT, Badge } from "$lib/ui";
  import { TIMELINE_HANDLE } from "../../timelineGraph.js";

  interface EndNodeData {
    nodeKey: string;
    label: string;
    reachedStatus: "completed" | "failed";
    reachedFromRunIds: string[];
  }

  let { data }: { data: EndNodeData } = $props();

  let isFailed = $derived(data.reachedStatus === "failed");
</script>

<div
  class="relative w-full"
  data-testid="timeline-end-node"
  data-node-key={data.nodeKey}
  data-end-status={data.reachedStatus}
>
  <Handle
    type="target"
    position={Position.Top}
    id={TIMELINE_HANDLE.TOP}
    isConnectable={false}
    class="pointer-events-none size-ui-2 border-border-strong bg-surface-canvas"
  />
  <Handle
    type="source"
    position={Position.Bottom}
    id={TIMELINE_HANDLE.BOTTOM}
    isConnectable={false}
    class="pointer-events-none size-ui-2 border-border-strong bg-surface-canvas"
  />

  <div
    class="flex w-full items-center justify-between gap-ui-3 rounded-ui-xl border px-ui-4 py-ui-3 text-left {isFailed
      ? 'border-status-danger-border bg-status-danger/5'
      : 'border-status-success-border/70 bg-status-success/5'}"
  >
    <div class="flex min-w-0 items-center gap-ui-2-5">
      <span
        class="flex size-ui-7 shrink-0 items-center justify-center rounded-ui-full border bg-surface-canvas {isFailed
          ? 'border-status-danger-border text-status-danger'
          : 'border-status-success-border text-status-success'}"
        aria-hidden="true"
      >
        <svg
          class="size-ui-3-5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" />
          <line x1="4" y1="22" x2="4" y2="15" />
        </svg>
      </span>
      <div class="min-w-0">
        <span class="block truncate text-ui-sm font-semibold text-text-strong">
          {data.label || "End"}
        </span>
        <span class="block text-caption text-text-muted">End node</span>
      </div>
    </div>

    <Badge
      data-testid="end-node-status"
      variant={isFailed ? BADGE_VARIANT.DANGER : BADGE_VARIANT.SUCCESS}
      size={BADGE_SIZE.XS}
      class="shrink-0 rounded-ui-full font-medium"
    >
      {isFailed ? "Failed" : "Reached"}
    </Badge>
  </div>
</div>
