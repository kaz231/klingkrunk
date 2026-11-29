<script>
  import { formatExactDate, formatRelativeTime } from "./date.js";
  import { safeHttpUrl } from "./format.js";
  import MarkdownContent from "./MarkdownContent.svelte";

  let {
    loadingDetail = false,
    detailError = "",
    issueDetail = null,
    selectedNumber = null,
  } = $props();

  let safeIssueUrl = $derived(safeHttpUrl(issueDetail?.url));
</script>

<section
  class="min-h-0 overflow-y-auto bg-slate-950/50 p-6 lg:col-span-7"
  aria-label="GitHub issue details"
>
  {#if loadingDetail}
    <div class="flex h-full items-center justify-center text-sm text-slate-500">
      Loading #{selectedNumber}...
    </div>
  {:else if detailError}
    <div
      class="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-300"
    >
      {detailError}
    </div>
  {:else if issueDetail}
    <article class="space-y-6">
      <div
        class="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800 pb-4"
      >
        <div>
          <div class="flex items-center gap-2.5">
            <span class="font-mono text-sm font-semibold text-sky-400">
              {issueDetail.key}
            </span>
            <span class="text-xs text-slate-500">{issueDetail.repo}</span>
            {#if issueDetail.status}
              <span
                class="rounded-full border px-2.5 py-0.5 text-xs font-medium capitalize {issueDetail.status ===
                'open'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : 'border-slate-700 bg-slate-900 text-slate-200'}"
              >
                {issueDetail.status}
              </span>
            {/if}
            {#if issueDetail.issue_type}
              <span
                class="rounded-full bg-slate-800 px-2.5 py-0.5 text-xs text-slate-300"
              >
                {issueDetail.issue_type}
              </span>
            {/if}
          </div>
          <h2 class="mt-2 text-lg font-semibold text-white">
            {issueDetail.summary}
          </h2>
        </div>

        {#if safeIssueUrl}
          <a
            href={safeIssueUrl}
            target="_blank"
            rel="noopener noreferrer"
            class="shrink-0 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-sky-400 transition hover:border-sky-500/50 hover:text-sky-300"
          >
            Open in GitHub
          </a>
        {/if}
      </div>

      <dl
        class="grid grid-cols-2 gap-4 rounded-xl border border-slate-800 bg-slate-900/40 p-4 text-xs sm:grid-cols-3"
      >
        <div>
          <dt class="text-slate-500">Assignee</dt>
          <dd class="mt-1 font-medium text-slate-200">
            {issueDetail.assignee ?? "Unassigned"}
          </dd>
        </div>
        <div>
          <dt class="text-slate-500">Author</dt>
          <dd class="mt-1 font-medium text-slate-200">
            {issueDetail.reporter ?? "—"}
          </dd>
        </div>
        {#if issueDetail.created}
          <div>
            <dt class="text-slate-500">Created</dt>
            <dd
              class="mt-1 text-slate-300"
              title={formatExactDate(issueDetail.created)}
            >
              {formatRelativeTime(issueDetail.created)}
            </dd>
          </div>
        {/if}
        {#if issueDetail.updated}
          <div>
            <dt class="text-slate-500">Updated</dt>
            <dd
              class="mt-1 text-slate-300"
              title={formatExactDate(issueDetail.updated)}
            >
              {formatRelativeTime(issueDetail.updated)}
            </dd>
          </div>
        {/if}
        {#if issueDetail.labels?.length > 0}
          <div class="col-span-2 sm:col-span-3">
            <dt class="text-slate-500">Labels</dt>
            <dd class="mt-1.5 flex flex-wrap gap-1.5">
              {#each issueDetail.labels as label, i (`${label}-${i}`)}
                <span
                  class="rounded bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300"
                >
                  {label}
                </span>
              {/each}
            </dd>
          </div>
        {/if}
      </dl>

      <div>
        <h3
          class="text-xs font-semibold tracking-wider text-slate-400 uppercase"
        >
          Description
        </h3>
        {#if issueDetail.description?.trim()}
          <div
            class="mt-2 rounded-xl border border-slate-800 bg-slate-900/30 p-4"
          >
            <MarkdownContent content={issueDetail.description} />
          </div>
        {:else}
          <p class="mt-2 text-sm text-slate-500 italic">
            No description provided.
          </p>
        {/if}
      </div>

      {#if issueDetail.comments?.length > 0}
        <div>
          <h3
            class="text-xs font-semibold tracking-wider text-slate-400 uppercase"
          >
            Comments ({issueDetail.comments.length})
          </h3>
          <div class="mt-2 space-y-3">
            {#each issueDetail.comments as comment, idx (idx)}
              <div
                class="rounded-xl border border-slate-800 bg-slate-900/30 p-4"
              >
                <div
                  class="flex items-center justify-between gap-2 text-xs text-slate-400"
                >
                  <span class="font-medium text-slate-200">
                    {comment.author ?? "Unknown"}
                  </span>
                  {#if comment.created}
                    <span title={formatExactDate(comment.created)}>
                      {formatRelativeTime(comment.created)}
                    </span>
                  {/if}
                </div>
                <div class="mt-2">
                  <MarkdownContent content={comment.body} />
                </div>
              </div>
            {/each}
          </div>
        </div>
      {/if}
    </article>
  {:else}
    <div class="flex h-full items-center justify-center text-sm text-slate-500">
      Select an issue from the list to read its details.
    </div>
  {/if}
</section>
