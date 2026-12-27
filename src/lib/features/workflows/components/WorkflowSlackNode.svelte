<script lang="ts">
  import { Handle, Position } from "@xyflow/svelte";
  import { BADGE_SIZE, BADGE_VARIANT, Badge } from "$lib/ui";
  import { getWorkflowFlowContext } from "../workflowFlowContext.js";
  import { WORKFLOW_HANDLE, type SlackNodeData } from "../workflowGraph.js";

  interface Props {
    id: string;
    data: SlackNodeData;
  }

  let { id, data }: Props = $props();

  const ctx = getWorkflowFlowContext();
  let isSelected = $derived(ctx?.selectedNodeId === id);
  let isTopConnected = $derived(data.subStepLocalKey !== null);
  let channelLabel = $derived(
    String(data.slackNotification?.channelId ?? "").trim() ||
      "Channel required",
  );
</script>

<div class="relative w-full" data-testid="workflow-slack-node">
  <Handle
    type="target"
    position={isTopConnected ? Position.Top : Position.Left}
    id={isTopConnected ? WORKFLOW_HANDLE.TOP : WORKFLOW_HANDLE.LEFT}
    isConnectable={false}
    class="pointer-events-none size-ui-2 border-accent-notify/60 bg-surface-canvas"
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
    class="group/notify w-full cursor-pointer rounded-ui-lg border px-ui-3 py-ui-2-5 text-left transition focus-visible:ring-2 focus-visible:ring-accent-notify focus-visible:outline-none {isSelected
      ? 'border-accent-notify/70 bg-surface-base/95 ring-1 ring-accent-notify/35'
      : data.isValid
        ? 'border-accent-notify/30 bg-surface-subtle hover:border-accent-notify/55 hover:bg-surface-base/80'
        : 'border-status-danger-border bg-status-danger-subtle hover:bg-surface-base/80'}"
  >
    <div class="flex items-center justify-between gap-ui-2">
      <div class="flex min-w-0 items-center gap-ui-2">
        <Badge
          variant={BADGE_VARIANT.NOTIFY}
          size={BADGE_SIZE.XS}
          class="tracking-wide uppercase"
        >
          Slack
        </Badge>
        <span class="truncate text-ui-xs font-medium text-text-primary">
          Slack Notification
        </span>
      </div>
      <span
        class="shrink-0 text-caption font-medium text-accent-notify-text opacity-80 transition group-hover/notify:opacity-100"
      >
        {isSelected ? "Editing" : "Edit →"}
      </span>
    </div>

    <p
      class="mt-ui-1 truncate font-ui-mono text-caption {data.isValid
        ? 'text-text-muted'
        : 'text-status-danger-text'}"
    >
      {channelLabel}
    </p>
  </div>
</div>
