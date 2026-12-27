<script lang="ts">
  import { Handle, Position } from "@xyflow/svelte";
  import { BADGE_SIZE, BADGE_VARIANT, Badge } from "$lib/ui";
  import { getWorkflowFlowContext } from "../workflowFlowContext.js";
  import {
    WORKFLOW_HANDLE,
    type IssueUpdateNodeData,
  } from "../workflowGraph.js";

  interface Props {
    id: string;
    data: IssueUpdateNodeData;
  }

  let { id, data }: Props = $props();

  const ctx = getWorkflowFlowContext();
  let isSelected = $derived(ctx?.selectedNodeId === id);
  let isTopConnected = $derived(data.subStepLocalKey !== null);
  let title = $derived(
    data.isGithub ? "GitHub Issue Update" : "Jira Issue Update",
  );
  let statusText = $derived(
    String(data.issueUpdate?.status ?? "").trim() || "Target status required",
  );
</script>

<div class="relative w-full" data-testid="workflow-issue-update-node">
  <Handle
    type="target"
    position={isTopConnected ? Position.Top : Position.Left}
    id={isTopConnected ? WORKFLOW_HANDLE.TOP : WORKFLOW_HANDLE.LEFT}
    isConnectable={false}
    class="pointer-events-none size-ui-2 border-accent-hover/60 bg-surface-canvas"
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
    class="group/issue w-full cursor-pointer rounded-ui-lg border px-ui-3 py-ui-2-5 text-left transition focus-visible:ring-2 focus-visible:ring-accent-hover focus-visible:outline-none {isSelected
      ? 'border-accent-hover/70 bg-surface-base/95 ring-1 ring-accent-hover/35'
      : data.isValid
        ? 'border-accent-border bg-surface-subtle hover:border-accent-hover/60 hover:bg-surface-base/80'
        : 'border-status-danger-border bg-status-danger-subtle hover:bg-surface-base/80'}"
  >
    <div class="flex items-center justify-between gap-ui-2">
      <div class="flex min-w-0 items-center gap-ui-2">
        <Badge
          variant={BADGE_VARIANT.ACCENT}
          size={BADGE_SIZE.XS}
          class="tracking-wide uppercase"
        >
          Issue
        </Badge>
        <span class="truncate text-ui-xs font-medium text-text-primary">
          {title}
        </span>
      </div>
      <span
        class="shrink-0 text-caption font-medium text-accent-hover opacity-80 transition group-hover/issue:opacity-100"
      >
        {isSelected ? "Editing" : "Edit →"}
      </span>
    </div>

    <p
      class="mt-ui-1 truncate font-ui-mono text-caption {data.isValid
        ? 'text-text-muted'
        : 'text-status-danger-text'}"
    >
      Status: {statusText}
    </p>
  </div>
</div>
