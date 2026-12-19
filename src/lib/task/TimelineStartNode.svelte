<script>
  import { Handle, Position } from "@xyflow/svelte";
  import {
    BADGE_SIZE,
    BADGE_VARIANT,
    Badge,
    GithubIcon,
    IssueSpecIcon,
  } from "$lib/ui";
  import { isGithubHosting } from "../issueHosting.js";
  import { TIMELINE_HANDLE } from "../timelineGraph.js";
  import { getTimelineFlowContext } from "./timelineFlowContext.js";

  let { data } = $props();

  const ctx = getTimelineFlowContext();

  let task = $derived(ctx.task ?? data.task);
  let issueKey = $derived(
    (typeof task?.issue_key === "string"
      ? task.issue_key
      : data.issueKey
    )?.trim() || "",
  );
  let issueSummary = $derived(
    (typeof task?.issue_summary === "string"
      ? task.issue_summary
      : data.issueSummary
    )?.trim() || "",
  );
  let issueProvider = $derived(
    (typeof task?.issue_provider === "string"
      ? task.issue_provider
      : data.issueProvider
    )?.trim() || "",
  );
  let isGithub = $derived(isGithubHosting(issueProvider));
  let isSelected = $derived(Boolean(ctx.isTaskSelected));
</script>

<div class="relative w-full" data-testid="timeline-start-node">
  <Handle
    type="source"
    position={Position.Bottom}
    id={TIMELINE_HANDLE.BOTTOM}
    isConnectable={false}
    class="pointer-events-none size-ui-2 border-accent-border bg-surface-canvas"
  />

  <button
    type="button"
    data-testid="timeline-start-button"
    onclick={() => ctx.onSelectTask?.(task)}
    class="group block w-full cursor-pointer rounded-ui-xl border p-ui-4 text-left transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none {isSelected
      ? 'border-accent-primary/50 bg-surface-base/90 ring-1 ring-accent-primary/30'
      : 'border-border-subtle bg-surface-subtle hover:border-border-default hover:bg-surface-base/80'}"
  >
    <div class="flex min-w-0 items-center justify-between gap-ui-2">
      <div class="flex min-w-0 items-center gap-ui-2">
        <span
          class="flex size-ui-7 shrink-0 items-center justify-center rounded-ui-full border border-accent-border bg-surface-canvas text-accent-hover"
          aria-hidden="true"
        >
          {#if isGithub}
            <GithubIcon class="size-ui-3-5" />
          {:else}
            <IssueSpecIcon class="size-ui-3-5" />
          {/if}
        </span>

        {#if issueKey}
          <Badge
            variant={BADGE_VARIANT.ACCENT}
            size={BADGE_SIZE.XS}
            data-testid="timeline-start-key"
            class="shrink-0 border border-accent-border font-ui-mono"
          >
            {issueKey}
          </Badge>
        {/if}

        <span class="shrink-0 text-ui-xs font-medium text-text-muted">
          Input task
        </span>
      </div>

      <span
        class="shrink-0 text-caption font-medium text-accent-hover opacity-80 transition group-hover:opacity-100"
      >
        {isSelected ? "Viewing task" : "View task →"}
      </span>
    </div>

    <p
      data-testid="timeline-start-summary"
      title={issueSummary || undefined}
      class="mt-ui-2 min-w-0 truncate text-ui-sm font-semibold text-text-strong"
    >
      {issueSummary || "Untitled task"}
    </p>
  </button>
</div>
