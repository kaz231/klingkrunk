<script>
  import { safeHttpUrl } from "../format.js";
  import MarkdownContent from "../MarkdownContent.svelte";

  let { task } = $props();

  let safeIssueUrl = $derived(safeHttpUrl(task?.issue_url));
  let safePrUrl = $derived(safeHttpUrl(task?.pr_url));
</script>

<div class="min-h-0 flex-1 overflow-y-auto px-5 py-5">
  <div class="flex items-start justify-between gap-2">
    <h2 class="text-sm font-semibold text-white">
      {task.issue_summary}
    </h2>
    {#if safeIssueUrl}
      <a
        href={safeIssueUrl}
        target="_blank"
        rel="noopener noreferrer"
        class="shrink-0 text-xs font-medium text-sky-400 transition hover:text-sky-300 hover:underline"
      >
        Open &nearr;
      </a>
    {/if}
  </div>

  <dl
    class="mt-4 grid grid-cols-2 gap-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 text-xs"
  >
    <div>
      <dt class="text-slate-500">Status</dt>
      <dd class="mt-0.5 font-medium text-slate-200">
        {task.issue_status ?? "—"}
      </dd>
    </div>
    <div>
      <dt class="text-slate-500">Priority</dt>
      <dd class="mt-0.5 font-medium text-slate-200">
        {task.issue_priority ?? "—"}
      </dd>
    </div>
    <div>
      <dt class="text-slate-500">Type</dt>
      <dd class="mt-0.5 font-medium text-slate-200">
        {task.issue_type ?? "—"}
      </dd>
    </div>
    <div>
      <dt class="text-slate-500">Assignee</dt>
      <dd class="mt-0.5 font-medium text-slate-200">
        {task.issue_assignee ?? "Unassigned"}
      </dd>
    </div>
    {#if task.issue_repo}
      <div class="col-span-2 border-t border-slate-800/80 pt-2">
        <dt class="text-slate-500">Repository</dt>
        <dd class="mt-0.5 font-mono text-slate-200">
          {task.issue_repo}
        </dd>
      </div>
    {/if}
    {#if task.pr_url}
      <div class="col-span-2 border-t border-slate-800/80 pt-2">
        <dt class="text-slate-500">Pull Request</dt>
        <dd class="mt-0.5">
          {#if safePrUrl}
            <a
              href={safePrUrl}
              target="_blank"
              rel="noopener noreferrer"
              class="inline-flex items-center gap-1 font-medium break-all text-teal-400 transition hover:text-teal-300 hover:underline"
            >
              <span>{safePrUrl}</span>
              <span aria-hidden="true">&nearr;</span>
            </a>
          {:else}
            <span class="font-medium break-all text-slate-300">
              {task.pr_url}
            </span>
          {/if}
        </dd>
      </div>
    {/if}
  </dl>

  <div class="mt-5">
    <h3 class="text-xs font-medium tracking-wide text-slate-400 uppercase">
      Description
    </h3>
    {#if task.issue_description?.trim()}
      <MarkdownContent content={task.issue_description} class="mt-2.5" />
    {:else}
      <p class="mt-2.5 text-xs text-slate-500 italic">
        No description cached. Click "Refresh Issue" to fetch the latest
        details.
      </p>
    {/if}
  </div>
</div>
