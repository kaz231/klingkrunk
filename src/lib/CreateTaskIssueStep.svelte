<script>
  import { GH_ASSIGNED_TO_ME, MY_OPEN_JQL } from "./taskPath.js";

  let {
    issueProvider = "jira",
    isAtlassianConnected = false,
    isGithubConnected = false,
    detectedGithubRepo = null,
    connectedGithubAccounts = [],
    selectedGithubConnectorId = "",
    selectedProjectName = "",
    query = "",
    issues = [],
    loadingIssues = false,
    issuesError = "",
    selectedIssueKey = null,
    onSwitchProvider,
    onChangeGithubConnector,
    onQueryChange,
    onSearch,
    onSelectIssue,
    onOpenConnectors,
  } = $props();

  function handleFormSubmit(event) {
    event?.preventDefault();
    onSearch?.(query);
  }
</script>

<div class="space-y-3">
  <div class="flex flex-wrap items-center justify-between gap-2">
    <div
      class="inline-flex rounded-lg border border-slate-800 bg-slate-950 p-0.5"
    >
      <button
        type="button"
        onclick={() => onSwitchProvider?.("jira")}
        class="cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium transition {issueProvider ===
        'jira'
          ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40'
          : 'text-slate-400 hover:text-slate-200'}"
      >
        Atlassian Jira
      </button>
      <button
        type="button"
        onclick={() => onSwitchProvider?.("github")}
        class="cursor-pointer rounded-md px-3 py-1.5 text-xs font-medium transition {issueProvider ===
        'github'
          ? 'bg-sky-500/20 text-sky-300 ring-1 ring-sky-500/40'
          : 'text-slate-400 hover:text-slate-200'}"
      >
        GitHub Issues
      </button>
    </div>

    {#if issueProvider === "github"}
      <div class="flex items-center gap-2 text-xs">
        {#if detectedGithubRepo}
          <span
            class="rounded border border-slate-800 bg-slate-900 px-2 py-1 font-mono text-[11px] text-slate-300"
          >
            {detectedGithubRepo[0]}/{detectedGithubRepo[1]}
          </span>
        {/if}
        {#if connectedGithubAccounts.length > 1}
          <select
            value={selectedGithubConnectorId}
            onchange={(e) => onChangeGithubConnector?.(e.currentTarget.value)}
            aria-label="GitHub account"
            class="cursor-pointer rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-200 focus:border-sky-500 focus:outline-none"
          >
            {#each connectedGithubAccounts as acc (acc.id)}
              <option value={acc.id}>
                {acc.account_name ?? acc.account_email ?? acc.id}
              </option>
            {/each}
          </select>
        {/if}
      </div>
    {/if}
  </div>

  {#if issueProvider === "jira" && !isAtlassianConnected}
    <div
      class="rounded-xl border border-amber-500/30 bg-amber-500/10 p-5 text-center"
    >
      <p class="text-sm font-medium text-amber-200">
        Atlassian MCP v2 is not connected
      </p>
      <p class="mt-1 text-xs text-amber-200/80">
        Connect your Atlassian Cloud account in Settings to search and attach
        Jira issues.
      </p>
      <button
        type="button"
        onclick={() => onOpenConnectors?.()}
        class="mt-4 cursor-pointer rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400"
      >
        Open Connector Settings
      </button>
    </div>
  {:else if issueProvider === "github" && !isGithubConnected}
    <div
      class="rounded-xl border border-amber-500/30 bg-amber-500/10 p-5 text-center"
    >
      <p class="text-sm font-medium text-amber-200">
        No GitHub account connected
      </p>
      <p class="mt-1 text-xs text-amber-200/80">
        Connect a GitHub account in Settings to search and attach GitHub issues.
      </p>
      <button
        type="button"
        onclick={() => onOpenConnectors?.()}
        class="mt-4 cursor-pointer rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400"
      >
        Open Connector Settings
      </button>
    </div>
  {:else if issueProvider === "github" && !detectedGithubRepo}
    <div
      class="rounded-xl border border-amber-500/30 bg-amber-500/10 p-5 text-center"
    >
      <p class="text-sm font-medium text-amber-200">
        No GitHub remote detected for {selectedProjectName}
      </p>
      <p class="mt-1 text-xs text-amber-200/80">
        This project does not have a GitHub <code class="text-amber-100">
          origin
        </code> remote. Pick another project or use Atlassian Jira.
      </p>
    </div>
  {:else}
    <form onsubmit={handleFormSubmit} class="flex items-center gap-2">
      <input
        type="text"
        value={query}
        oninput={(e) => onQueryChange?.(e.currentTarget.value)}
        placeholder={issueProvider === "jira"
          ? "Search by text, key (e.g. PROJ-123), or JQL"
          : "Search by text, #number, or GitHub query (e.g. label:bug)"}
        class="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
      />
      <button
        type="submit"
        disabled={loadingIssues}
        class="shrink-0 cursor-pointer rounded-lg bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400 disabled:opacity-50"
      >
        {loadingIssues ? "Searching..." : "Search"}
      </button>
      {#if issueProvider === "jira"}
        <button
          type="button"
          disabled={loadingIssues}
          onclick={() => {
            onQueryChange?.(MY_OPEN_JQL);
            onSearch?.(MY_OPEN_JQL);
          }}
          class="shrink-0 cursor-pointer rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-300 transition hover:border-slate-600 hover:text-white disabled:opacity-50"
        >
          My Open
        </button>
      {:else}
        <button
          type="button"
          disabled={loadingIssues}
          onclick={() => {
            onQueryChange?.("");
            onSearch?.("");
          }}
          class="shrink-0 cursor-pointer rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-300 transition hover:border-slate-600 hover:text-white disabled:opacity-50"
        >
          Open
        </button>
        <button
          type="button"
          disabled={loadingIssues}
          onclick={() => {
            onQueryChange?.(GH_ASSIGNED_TO_ME);
            onSearch?.(GH_ASSIGNED_TO_ME);
          }}
          class="shrink-0 cursor-pointer rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-300 transition hover:border-slate-600 hover:text-white disabled:opacity-50"
        >
          Assigned to me
        </button>
      {/if}
    </form>

    {#if issuesError}
      <div
        class="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
      >
        {issuesError}
      </div>
    {/if}

    <div
      class="max-h-72 divide-y divide-slate-800/80 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950/60"
    >
      {#if loadingIssues && issues.length === 0}
        <div class="p-6 text-center text-xs text-slate-500">
          Loading {issueProvider === "jira" ? "Jira" : "GitHub"} issues...
        </div>
      {:else if issues.length === 0}
        <div class="p-6 text-center text-xs text-slate-500">
          No issues found. Try adjusting your search query.
        </div>
      {:else}
        {#each issues as issue (issue.key)}
          {@const isSelected = selectedIssueKey === issue.key}
          <button
            type="button"
            onclick={() => onSelectIssue?.(issue.key)}
            class="flex w-full cursor-pointer items-start justify-between gap-3 px-4 py-3 text-left transition {isSelected
              ? 'bg-sky-500/15 ring-1 ring-sky-500/40 ring-inset'
              : 'hover:bg-slate-900/80'}"
          >
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-2">
                <span class="font-mono text-xs font-semibold text-sky-400">
                  {issue.key}
                </span>
                {#if issue.issue_type}
                  <span class="text-[11px] text-slate-500">
                    {issue.issue_type}
                  </span>
                {/if}
              </div>
              <p class="mt-0.5 truncate text-sm font-medium text-slate-100">
                {issue.summary}
              </p>
            </div>
            {#if issue.status}
              <span
                class="shrink-0 rounded-full border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-300"
              >
                {issue.status}
              </span>
            {/if}
          </button>
        {/each}
      {/if}
    </div>
  {/if}
</div>
