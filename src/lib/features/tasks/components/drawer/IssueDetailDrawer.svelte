<script lang="ts">
  import { MarkdownContent } from "$lib/ui";
  import { safeHttpUrl } from "$lib/shared/utils/format.js";
  import type { Task } from "../../types.js";

  interface Props {
    task: Task;
  }

  let { task }: Props = $props();

  let safeIssueUrl = $derived(safeHttpUrl(task?.issue_url));
  let safePrUrl = $derived(safeHttpUrl(task?.pr_url));
</script>

<div class="min-h-0 flex-1 overflow-y-auto p-5">
  <div class="flex items-start justify-between gap-2">
    <h2 class="text-sm font-semibold text-text-strong">
      {task.issue_summary}
    </h2>
    {#if safeIssueUrl}
      <a
        href={safeIssueUrl}
        target="_blank"
        rel="noopener noreferrer"
        class="shrink-0 text-xs font-medium text-accent-hover transition hover:text-accent-hover hover:underline"
      >
        Open &nearr;
      </a>
    {/if}
  </div>

  <dl
    class="mt-4 grid grid-cols-2 gap-3 rounded-lg border border-border-subtle bg-surface-canvas/60 p-3.5 text-xs"
  >
    <div>
      <dt class="text-text-subtle">Status</dt>
      <dd class="mt-0.5 font-medium text-text-secondary">
        {task.issue_status ?? "—"}
      </dd>
    </div>
    <div>
      <dt class="text-text-subtle">Priority</dt>
      <dd class="mt-0.5 font-medium text-text-secondary">
        {task.issue_priority ?? "—"}
      </dd>
    </div>
    <div>
      <dt class="text-text-subtle">Type</dt>
      <dd class="mt-0.5 font-medium text-text-secondary">
        {task.issue_type ?? "—"}
      </dd>
    </div>
    <div>
      <dt class="text-text-subtle">Assignee</dt>
      <dd class="mt-0.5 font-medium text-text-secondary">
        {task.issue_assignee ?? "Unassigned"}
      </dd>
    </div>
    {#if task.issue_repo}
      <div class="col-span-2 border-t border-border-subtle/80 pt-2">
        <dt class="text-text-subtle">Repository</dt>
        <dd class="mt-0.5 font-mono text-text-secondary">
          {task.issue_repo}
        </dd>
      </div>
    {/if}
    {#if task.pr_url}
      <div class="col-span-2 border-t border-border-subtle/80 pt-2">
        <dt class="text-text-subtle">Pull Request</dt>
        <dd class="mt-0.5">
          {#if safePrUrl}
            <a
              href={safePrUrl}
              target="_blank"
              rel="noopener noreferrer"
              class="inline-flex items-center gap-1 font-medium break-all text-accent-info transition hover:text-accent-info-hover hover:underline"
            >
              <span>{safePrUrl}</span>
              <span aria-hidden="true">&nearr;</span>
            </a>
          {:else}
            <span class="font-medium break-all text-text-secondary">
              {task.pr_url}
            </span>
          {/if}
        </dd>
      </div>
    {/if}
  </dl>

  <div class="mt-5">
    <h3 class="text-xs font-medium tracking-wide text-text-muted uppercase">
      Description
    </h3>
    {#if task.issue_description?.trim()}
      <MarkdownContent content={task.issue_description} class="mt-2.5" />
    {:else}
      <p class="mt-2.5 text-xs text-text-subtle italic">
        No description cached. Click "Refresh Issue" to fetch the latest
        details.
      </p>
    {/if}
  </div>
</div>
