<script>
  import { onDestroy } from "svelte";
  import {
    getAtlassianIssue,
    searchAtlassianIssues,
  } from "./api/connectors.js";
  import { formatRelativeTime, formatExactDate } from "./date.js";
  import { safeHttpUrl } from "./format.js";

  const MY_OPEN_JQL =
    "assignee = currentUser() AND statusCategory != Done ORDER BY created DESC";

  let { connectorStatus = null, onOpenSettings } = $props();

  let query = $state("");
  let searching = $state(false);
  let searchError = $state("");
  let issues = $state([]);
  let hasSearched = $state(false);

  let selectedKey = $state(null);
  let loadingDetail = $state(false);
  let detailError = $state("");
  let issueDetail = $state(null);

  let searchReqSeq = 0;
  let detailReqSeq = 0;
  let disposed = false;

  onDestroy(() => {
    disposed = true;
  });

  let isConnected = $derived(connectorStatus?.status === "connected");
  let safeIssueUrl = $derived(safeHttpUrl(issueDetail?.url));

  async function handleSearch(event) {
    event?.preventDefault();
    if (!isConnected) return;
    const seq = ++searchReqSeq;
    searching = true;
    searchError = "";
    hasSearched = true;
    try {
      const results = await searchAtlassianIssues(query, 25);
      if (disposed || seq !== searchReqSeq) return;
      issues = results;
    } catch (err) {
      if (disposed || seq !== searchReqSeq) return;
      searchError = String(err);
    } finally {
      if (!disposed && seq === searchReqSeq) {
        searching = false;
      }
    }
  }

  function applyQuickFilter(jql) {
    query = jql;
    handleSearch();
  }

  async function openIssue(issueKey) {
    if (!isConnected || !issueKey) return;
    const seq = ++detailReqSeq;
    selectedKey = issueKey;
    loadingDetail = true;
    detailError = "";
    try {
      const detail = await getAtlassianIssue(issueKey);
      if (disposed || seq !== detailReqSeq) return;
      issueDetail = detail;
    } catch (err) {
      if (disposed || seq !== detailReqSeq) return;
      detailError = String(err);
      issueDetail = null;
    } finally {
      if (!disposed && seq === detailReqSeq) {
        loadingDetail = false;
      }
    }
  }
</script>

<div class="flex h-full flex-col overflow-hidden">
  <header
    class="flex shrink-0 flex-wrap items-center justify-between gap-4 border-b border-slate-800 px-8 py-5"
  >
    <div>
      <h1 class="text-xl font-bold tracking-tight text-white">
        Atlassian Issues
      </h1>
      {#if isConnected}
        {#if connectorStatus.account_email || connectorStatus.account_name}
          <p class="mt-1 text-xs text-slate-400">
            Connected as
            <span class="font-medium text-slate-200">
              {connectorStatus.account_email ?? connectorStatus.account_name}
            </span>
          </p>
        {/if}
      {:else}
        <p class="mt-1 text-xs text-slate-400">
          Connect Atlassian MCP v2 in Settings to search and read Jira issues.
        </p>
      {/if}
    </div>

    <button
      type="button"
      onclick={() => onOpenSettings?.()}
      class="cursor-pointer rounded-lg border border-slate-700/80 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-600 hover:bg-slate-800 hover:text-white focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none"
    >
      Connector Settings
    </button>
  </header>

  {#if !isConnected}
    <div class="flex flex-1 items-center justify-center p-8">
      <div
        class="max-w-sm rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 p-8 text-center"
      >
        <h2 class="text-base font-semibold text-slate-200">
          Atlassian MCP v2 not connected
        </h2>
        <p class="mt-2 text-sm text-slate-400">
          Connect your Atlassian Cloud account to search Jira issues and inspect
          issue details.
        </p>
        <button
          type="button"
          onclick={() => onOpenSettings?.()}
          class="mt-5 inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-sky-500 px-4 py-2 text-sm font-medium text-slate-950 transition hover:bg-sky-400"
        >
          Connect Atlassian
        </button>
      </div>
    </div>
  {:else}
    <div
      class="shrink-0 space-y-2.5 border-b border-slate-800 bg-slate-900/40 px-8 py-3"
    >
      <form onsubmit={handleSearch} class="flex items-center gap-2">
        <input
          type="text"
          bind:value={query}
          placeholder="Search issues by text, key (e.g. PROJ-123), or JQL (e.g. status != Done ORDER BY updated DESC)"
          class="min-w-0 flex-1 rounded-lg border border-slate-700/80 bg-slate-950 px-3.5 py-2 text-sm text-slate-100 placeholder-slate-500 focus-visible:border-sky-500 focus-visible:ring-2 focus-visible:ring-sky-500/40 focus-visible:outline-none"
        />
        <button
          type="submit"
          disabled={searching}
          class="shrink-0 cursor-pointer rounded-lg bg-sky-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {searching ? "Searching..." : "Search"}
        </button>
      </form>
      <div class="flex flex-wrap items-center gap-2">
        <span class="text-[11px] font-medium text-slate-500">
          Quick filters:
        </span>
        <button
          type="button"
          disabled={searching}
          onclick={() => applyQuickFilter(MY_OPEN_JQL)}
          class="cursor-pointer rounded-full border px-2.5 py-0.5 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50 {query.trim() ===
          MY_OPEN_JQL
            ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
            : 'border-slate-700/80 bg-slate-900 text-slate-300 hover:border-slate-600 hover:bg-slate-800 hover:text-white'}"
        >
          My Open
        </button>
      </div>
    </div>

    {#if searchError}
      <div
        class="shrink-0 border-b border-rose-500/30 bg-rose-500/10 px-8 py-2.5 text-xs text-rose-300"
      >
        {searchError}
      </div>
    {/if}

    <div
      class="grid min-h-0 flex-1 grid-cols-1 divide-y divide-slate-800 lg:grid-cols-12 lg:divide-x lg:divide-y-0"
    >
      <section
        class="min-h-0 overflow-y-auto lg:col-span-5"
        aria-label="Issue search results"
      >
        {#if searching && issues.length === 0}
          <div class="p-8 text-center text-sm text-slate-500">
            Searching Atlassian issues...
          </div>
        {:else if !hasSearched}
          <div class="p-8 text-center text-sm text-slate-500">
            Enter a query, issue key, or leave blank and click Search to list
            recent issues.
          </div>
        {:else if issues.length === 0}
          <div class="p-8 text-center text-sm text-slate-500">
            No issues matched your query.
          </div>
        {:else}
          <ul class="divide-y divide-slate-800/80">
            {#each issues as issue (issue.key)}
              {@const isSelected = selectedKey === issue.key}
              <li>
                <button
                  type="button"
                  onclick={() => openIssue(issue.key)}
                  class="flex w-full cursor-pointer flex-col gap-1.5 px-6 py-4 text-left transition {isSelected
                    ? 'bg-sky-500/10'
                    : 'hover:bg-slate-900/70'}"
                >
                  <div class="flex items-center justify-between gap-2">
                    <span class="font-mono text-xs font-semibold text-sky-400">
                      {issue.key}
                    </span>
                    {#if issue.status}
                      <span
                        class="rounded-full border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] font-medium text-slate-300"
                      >
                        {issue.status}
                      </span>
                    {/if}
                  </div>
                  <p class="line-clamp-2 text-sm font-medium text-slate-100">
                    {issue.summary}
                  </p>
                  <div
                    class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400"
                  >
                    {#if issue.issue_type}
                      <span>{issue.issue_type}</span>
                    {/if}
                    {#if issue.priority}
                      <span>Priority: {issue.priority}</span>
                    {/if}
                    {#if issue.assignee}
                      <span>Assignee: {issue.assignee}</span>
                    {/if}
                  </div>
                </button>
              </li>
            {/each}
          </ul>
        {/if}
      </section>

      <section
        class="min-h-0 overflow-y-auto bg-slate-950/50 p-6 lg:col-span-7"
        aria-label="Issue details"
      >
        {#if loadingDetail}
          <div
            class="flex h-full items-center justify-center text-sm text-slate-500"
          >
            Loading {selectedKey}...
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
                  {#if issueDetail.status}
                    <span
                      class="rounded-full border border-slate-700 bg-slate-900 px-2.5 py-0.5 text-xs font-medium text-slate-200"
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
                  Open in Jira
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
                <dt class="text-slate-500">Reporter</dt>
                <dd class="mt-1 font-medium text-slate-200">
                  {issueDetail.reporter ?? "—"}
                </dd>
              </div>
              <div>
                <dt class="text-slate-500">Priority</dt>
                <dd class="mt-1 font-medium text-slate-200">
                  {issueDetail.priority ?? "—"}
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
              {#if issueDetail.description}
                <div
                  class="mt-2 rounded-xl border border-slate-800 bg-slate-900/30 p-4 text-sm whitespace-pre-wrap text-slate-200"
                >
                  {issueDetail.description}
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
                      <p
                        class="mt-2 text-sm whitespace-pre-wrap text-slate-300"
                      >
                        {comment.body}
                      </p>
                    </div>
                  {/each}
                </div>
              </div>
            {/if}
          </article>
        {:else}
          <div
            class="flex h-full items-center justify-center text-sm text-slate-500"
          >
            Select an issue from the list to read its details.
          </div>
        {/if}
      </section>
    </div>
  {/if}
</div>
