<script lang="ts">
  import { onDestroy } from "svelte";
  import { logger } from "$lib/transport/index.js";
  import {
    getAtlassianIssue,
    searchAtlassianIssues,
    type ConnectorStatus,
    type JiraIssueDetail,
    type JiraIssueSummary,
  } from "$lib/features/connectors";
  import {
    formatRelativeTime,
    formatExactDate,
  } from "$lib/shared/utils/date.js";
  import { safeHttpUrl } from "$lib/shared/utils/format.js";

  const MY_OPEN_JQL =
    "assignee = currentUser() AND statusCategory != Done ORDER BY created DESC";

  interface Props {
    connectorStatus?: ConnectorStatus | null;
    onOpenSettings?: (() => void) | undefined;
  }

  let { connectorStatus = null, onOpenSettings = undefined }: Props = $props();

  let query = $state("");
  let searching = $state(false);
  let searchError = $state("");
  let issues = $state<JiraIssueSummary[]>([]);
  let hasSearched = $state(false);

  let selectedKey = $state<string | null>(null);
  let loadingDetail = $state(false);
  let detailError = $state("");
  let issueDetail = $state<JiraIssueDetail | null>(null);

  let searchReqSeq = 0;
  let detailReqSeq = 0;
  let disposed = false;

  onDestroy(() => {
    disposed = true;
  });

  let isConnected = $derived(connectorStatus?.status === "connected");
  let safeIssueUrl = $derived(safeHttpUrl(issueDetail?.url));

  async function handleSearch(event?: Event): Promise<void> {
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
      logger.error(
        "features.issues",
        "Issue list could not be loaded due to error",
        { request: { query, max_results: 25 } },
        err,
      );
      searchError = String(err);
    } finally {
      if (!disposed && seq === searchReqSeq) {
        searching = false;
      }
    }
  }

  function applyQuickFilter(jql: string): void {
    query = jql;
    handleSearch();
  }

  async function openIssue(issueKey: string): Promise<void> {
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
      logger.error(
        "features.issues",
        "Issue detail could not be loaded due to error",
        { request: { issue_key: issueKey } },
        err,
      );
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
    class="flex shrink-0 flex-wrap items-center justify-between gap-4 border-b border-border-subtle px-8 py-5"
  >
    <div>
      <h1 class="text-xl font-bold tracking-tight text-text-strong">
        Atlassian Issues
      </h1>
      {#if isConnected}
        {#if connectorStatus?.account_email || connectorStatus?.account_name}
          <p class="mt-1 text-xs text-text-muted">
            Connected as
            <span class="font-medium text-text-secondary">
              {connectorStatus?.account_email ?? connectorStatus?.account_name}
            </span>
          </p>
        {/if}
      {:else}
        <p class="mt-1 text-xs text-text-muted">
          Connect Atlassian MCP v2 in Settings to search and read Jira issues.
        </p>
      {/if}
    </div>

    <button
      type="button"
      onclick={() => onOpenSettings?.()}
      class="cursor-pointer rounded-lg border border-border-default/80 bg-surface-base px-3 py-1.5 text-xs font-medium text-text-secondary transition hover:border-border-strong hover:bg-surface-elevated hover:text-text-strong focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
    >
      Connector Settings
    </button>
  </header>

  {#if !isConnected}
    <div class="flex flex-1 items-center justify-center p-8">
      <div
        class="max-w-sm rounded-2xl border border-dashed border-border-subtle bg-surface-base/40 p-8 text-center"
      >
        <h2 class="text-base font-semibold text-text-secondary">
          Atlassian MCP v2 not connected
        </h2>
        <p class="mt-2 text-sm text-text-muted">
          Connect your Atlassian Cloud account to search Jira issues and inspect
          issue details.
        </p>
        <button
          type="button"
          onclick={() => onOpenSettings?.()}
          class="mt-5 inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-accent-primary px-4 py-2 text-sm font-medium text-text-inverse transition hover:bg-accent-hover"
        >
          Connect Atlassian
        </button>
      </div>
    </div>
  {:else}
    <div
      class="shrink-0 space-y-2.5 border-b border-border-subtle bg-surface-base/40 px-8 py-3"
    >
      <form onsubmit={handleSearch} class="flex items-center gap-2">
        <input
          type="text"
          bind:value={query}
          placeholder="Search issues by text, key (e.g. PROJ-123), or JQL (e.g. status != Done ORDER BY updated DESC)"
          class="min-w-0 flex-1 rounded-lg border border-border-default/80 bg-surface-canvas px-3.5 py-2 text-sm text-text-primary placeholder-text-subtle focus-visible:border-accent-primary focus-visible:ring-2 focus-visible:ring-accent-border focus-visible:outline-none"
        />
        <button
          type="submit"
          disabled={searching}
          class="shrink-0 cursor-pointer rounded-lg bg-accent-primary px-4 py-2 text-sm font-semibold text-text-inverse transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
        >
          {searching ? "Searching..." : "Search"}
        </button>
      </form>
      <div class="flex flex-wrap items-center gap-2">
        <span class="text-caption font-medium text-text-subtle">
          Quick filters:
        </span>
        <button
          type="button"
          disabled={searching}
          onclick={() => applyQuickFilter(MY_OPEN_JQL)}
          class="cursor-pointer rounded-full border px-2.5 py-0.5 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50 {query.trim() ===
          MY_OPEN_JQL
            ? 'border-accent-border bg-accent-subtle text-accent-hover'
            : 'border-border-default/80 bg-surface-base text-text-secondary hover:border-border-strong hover:bg-surface-elevated hover:text-text-strong'}"
        >
          My Open
        </button>
      </div>
    </div>

    {#if searchError}
      <div
        class="shrink-0 border-b border-status-danger-border bg-status-danger-subtle px-8 py-2.5 text-xs text-status-danger-text"
      >
        {searchError}
      </div>
    {/if}

    <div
      class="grid min-h-0 flex-1 grid-cols-1 divide-y divide-border-subtle lg:grid-cols-12 lg:divide-x lg:divide-y-0"
    >
      <section
        class="min-h-0 overflow-y-auto lg:col-span-5"
        aria-label="Issue search results"
      >
        {#if searching && issues.length === 0}
          <div class="p-8 text-center text-sm text-text-subtle">
            Searching Atlassian issues...
          </div>
        {:else if !hasSearched}
          <div class="p-8 text-center text-sm text-text-subtle">
            Enter a query, issue key, or leave blank and click Search to list
            recent issues.
          </div>
        {:else if issues.length === 0}
          <div class="p-8 text-center text-sm text-text-subtle">
            No issues matched your query.
          </div>
        {:else}
          <ul class="divide-y divide-border-subtle/80">
            {#each issues as issue (issue.key)}
              {@const isSelected = selectedKey === issue.key}
              <li>
                <button
                  type="button"
                  onclick={() => openIssue(issue.key)}
                  class="flex w-full cursor-pointer flex-col gap-1.5 px-6 py-4 text-left transition {isSelected
                    ? 'bg-accent-subtle'
                    : 'hover:bg-surface-base/70'}"
                >
                  <div class="flex items-center justify-between gap-2">
                    <span
                      class="font-mono text-xs font-semibold text-accent-hover"
                    >
                      {issue.key}
                    </span>
                    {#if issue.status}
                      <span
                        class="rounded-full border border-border-default bg-surface-base px-2 py-0.5 text-caption font-medium text-text-secondary"
                      >
                        {issue.status}
                      </span>
                    {/if}
                  </div>
                  <p class="line-clamp-2 text-sm font-medium text-text-primary">
                    {issue.summary}
                  </p>
                  <div
                    class="flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-text-muted"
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
        class="min-h-0 overflow-y-auto bg-surface-canvas/50 p-6 lg:col-span-7"
        aria-label="Issue details"
      >
        {#if loadingDetail}
          <div
            class="flex h-full items-center justify-center text-sm text-text-subtle"
          >
            Loading {selectedKey}...
          </div>
        {:else if detailError}
          <div
            class="rounded-xl border border-status-danger-border bg-status-danger-subtle p-4 text-sm text-status-danger-text"
          >
            {detailError}
          </div>
        {:else if issueDetail}
          <article class="space-y-6">
            <div
              class="flex flex-wrap items-start justify-between gap-4 border-b border-border-subtle pb-4"
            >
              <div>
                <div class="flex items-center gap-2.5">
                  <span
                    class="font-mono text-sm font-semibold text-accent-hover"
                  >
                    {issueDetail.key}
                  </span>
                  {#if issueDetail.status}
                    <span
                      class="rounded-full border border-border-default bg-surface-base px-2.5 py-0.5 text-xs font-medium text-text-secondary"
                    >
                      {issueDetail.status}
                    </span>
                  {/if}
                  {#if issueDetail.issue_type}
                    <span
                      class="rounded-full bg-surface-elevated px-2.5 py-0.5 text-xs text-text-secondary"
                    >
                      {issueDetail.issue_type}
                    </span>
                  {/if}
                </div>
                <h2 class="mt-2 text-lg font-semibold text-text-strong">
                  {issueDetail.summary}
                </h2>
              </div>

              {#if safeIssueUrl}
                <a
                  href={safeIssueUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  class="shrink-0 rounded-lg border border-border-default bg-surface-base px-3 py-1.5 text-xs font-medium text-accent-hover transition hover:border-accent-border hover:text-accent-hover"
                >
                  Open in Jira
                </a>
              {/if}
            </div>

            <dl
              class="grid grid-cols-2 gap-4 rounded-xl border border-border-subtle bg-surface-base/40 p-4 text-xs sm:grid-cols-3"
            >
              <div>
                <dt class="text-text-subtle">Assignee</dt>
                <dd class="mt-1 font-medium text-text-secondary">
                  {issueDetail.assignee ?? "Unassigned"}
                </dd>
              </div>
              <div>
                <dt class="text-text-subtle">Reporter</dt>
                <dd class="mt-1 font-medium text-text-secondary">
                  {issueDetail.reporter ?? "—"}
                </dd>
              </div>
              <div>
                <dt class="text-text-subtle">Priority</dt>
                <dd class="mt-1 font-medium text-text-secondary">
                  {issueDetail.priority ?? "—"}
                </dd>
              </div>
              {#if issueDetail.created}
                <div>
                  <dt class="text-text-subtle">Created</dt>
                  <dd
                    class="mt-1 text-text-secondary"
                    title={formatExactDate(issueDetail.created)}
                  >
                    {formatRelativeTime(issueDetail.created)}
                  </dd>
                </div>
              {/if}
              {#if issueDetail.updated}
                <div>
                  <dt class="text-text-subtle">Updated</dt>
                  <dd
                    class="mt-1 text-text-secondary"
                    title={formatExactDate(issueDetail.updated)}
                  >
                    {formatRelativeTime(issueDetail.updated)}
                  </dd>
                </div>
              {/if}
              {#if issueDetail.labels?.length > 0}
                <div class="col-span-2 sm:col-span-3">
                  <dt class="text-text-subtle">Labels</dt>
                  <dd class="mt-1.5 flex flex-wrap gap-1.5">
                    {#each issueDetail.labels as label, i (`${label}-${i}`)}
                      <span
                        class="rounded-ui-sm bg-surface-elevated px-2 py-0.5 text-caption text-text-secondary"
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
                class="text-xs font-semibold tracking-wider text-text-muted uppercase"
              >
                Description
              </h3>
              {#if issueDetail.description}
                <div
                  class="mt-2 rounded-xl border border-border-subtle bg-surface-base/30 p-4 text-sm whitespace-pre-wrap text-text-secondary"
                >
                  {issueDetail.description}
                </div>
              {:else}
                <p class="mt-2 text-sm text-text-subtle italic">
                  No description provided.
                </p>
              {/if}
            </div>

            {#if issueDetail.comments?.length > 0}
              <div>
                <h3
                  class="text-xs font-semibold tracking-wider text-text-muted uppercase"
                >
                  Comments ({issueDetail.comments.length})
                </h3>
                <div class="mt-2 space-y-3">
                  {#each issueDetail.comments as comment, idx (idx)}
                    <div
                      class="rounded-xl border border-border-subtle bg-surface-base/30 p-4"
                    >
                      <div
                        class="flex items-center justify-between gap-2 text-xs text-text-muted"
                      >
                        <span class="font-medium text-text-secondary">
                          {comment.author ?? "Unknown"}
                        </span>
                        {#if comment.created}
                          <span title={formatExactDate(comment.created)}>
                            {formatRelativeTime(comment.created)}
                          </span>
                        {/if}
                      </div>
                      <p
                        class="mt-2 text-sm whitespace-pre-wrap text-text-secondary"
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
            class="flex h-full items-center justify-center text-sm text-text-subtle"
          >
            Select an issue from the list to read its details.
          </div>
        {/if}
      </section>
    </div>
  {/if}
</div>
