<script>
  import { onDestroy } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import { getGithubIssue, searchGithubIssues } from "./api/connectors.js";
  import { listProjectGithubRepos } from "./api/projects.js";
  import GithubIssueDetail from "./GithubIssueDetail.svelte";

  const ASSIGNED_TO_ME_QUERY = "is:open assignee:@me";
  const CREATED_BY_ME_QUERY = "is:open author:@me";

  let {
    githubAccounts = [],
    projects = [],
    onOpenSettings,
    onSelectProjects,
  } = $props();

  let projectRepos = $state([]);
  let loadingRepos = $state(false);
  let selectedRepoKey = $state(""); // "owner/repo"
  let selectedConnectorId = $state("");

  let query = $state("");
  let searching = $state(false);
  let searchError = $state("");
  let issues = $state([]);
  let hasSearched = $state(false);

  let selectedNumber = $state(null);
  let loadingDetail = $state(false);
  let detailError = $state("");
  let issueDetail = $state(null);

  let reposReqSeq = 0;
  let searchReqSeq = 0;
  let detailReqSeq = 0;
  let disposed = false;

  onDestroy(() => {
    disposed = true;
  });

  let connectedAccounts = $derived(
    githubAccounts.filter((a) => a.status === "connected"),
  );
  let isConnected = $derived(connectedAccounts.length > 0);
  let selectedRepo = $derived(
    projectRepos.find((r) => r.full_name === selectedRepoKey) ?? null,
  );

  function resetRepoIssueState() {
    searchReqSeq += 1;
    detailReqSeq += 1;
    issues = [];
    hasSearched = false;
    searching = false;
    searchError = "";
    selectedNumber = null;
    issueDetail = null;
    loadingDetail = false;
    detailError = "";
  }

  async function loadProjectRepos() {
    const seq = ++reposReqSeq;
    loadingRepos = true;
    try {
      const repos = await listProjectGithubRepos();
      if (disposed || seq !== reposReqSeq) return;
      // Deduplicate by full_name while preserving first project's connector
      const seen = new SvelteSet();
      const unique = [];
      for (const r of repos) {
        if (!seen.has(r.full_name)) {
          seen.add(r.full_name);
          unique.push(r);
        }
      }
      projectRepos = unique;
      const nextRepoKey =
        !selectedRepoKey || !unique.some((r) => r.full_name === selectedRepoKey)
          ? (unique[0]?.full_name ?? "")
          : selectedRepoKey;
      if (nextRepoKey !== selectedRepoKey) {
        selectedRepoKey = nextRepoKey;
        resetRepoIssueState();
        const nextRepo =
          unique.find((r) => r.full_name === nextRepoKey) ?? null;
        if (nextRepo?.github_connector_id) {
          selectedConnectorId = nextRepo.github_connector_id;
        }
      }
    } catch (err) {
      if (disposed || seq !== reposReqSeq) return;
      console.warn("Failed to load project GitHub repositories:", err);
      projectRepos = [];
      if (selectedRepoKey) {
        selectedRepoKey = "";
        resetRepoIssueState();
      }
    } finally {
      if (!disposed && seq === reposReqSeq) {
        loadingRepos = false;
      }
    }
  }

  $effect(() => {
    // Re-run whenever projects list changes
    for (const project of projects) {
      void project.id;
    }
    loadProjectRepos();
  });

  $effect(() => {
    if (connectedAccounts.length === 0) {
      if (selectedConnectorId) {
        selectedConnectorId = "";
      }
      return;
    }
    if (!connectedAccounts.some((a) => a.id === selectedConnectorId)) {
      const preferred = selectedRepo?.github_connector_id;
      selectedConnectorId =
        preferred && connectedAccounts.some((a) => a.id === preferred)
          ? preferred
          : connectedAccounts[0].id;
    }
  });

  function handleRepoChange() {
    if (selectedRepo?.github_connector_id) {
      selectedConnectorId = selectedRepo.github_connector_id;
    }
    resetRepoIssueState();
  }

  async function handleSearch(event) {
    event?.preventDefault();
    if (!isConnected || !selectedRepo) return;
    const seq = ++searchReqSeq;
    searching = true;
    searchError = "";
    hasSearched = true;
    try {
      const results = await searchGithubIssues({
        owner: selectedRepo.owner,
        repo: selectedRepo.repo,
        query,
        connectorId: selectedConnectorId || null,
        projectId: selectedRepo.project_id,
        maxResults: 25,
      });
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

  function applyQuickFilter(nextQuery) {
    query = nextQuery;
    handleSearch();
  }

  async function openIssue(issue) {
    if (!isConnected || !selectedRepo || !issue) return;
    const seq = ++detailReqSeq;
    selectedNumber = issue.number;
    loadingDetail = true;
    detailError = "";
    try {
      const detail = await getGithubIssue({
        owner: selectedRepo.owner,
        repo: selectedRepo.repo,
        issueNumber: issue.number,
        connectorId: selectedConnectorId || null,
        projectId: selectedRepo.project_id,
      });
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
      <h1 class="text-xl font-bold tracking-tight text-white">GitHub Issues</h1>
      {#if isConnected}
        <p class="mt-1 text-xs text-slate-400">
          Search and inspect issues from your project GitHub repositories.
        </p>
      {:else}
        <p class="mt-1 text-xs text-slate-400">
          Connect a GitHub account in Settings to search and read GitHub issues.
        </p>
      {/if}
    </div>

    <div class="flex items-center gap-2.5">
      {#if isConnected}
        <label class="flex items-center gap-2 text-xs text-slate-400">
          <span>Account:</span>
          <select
            bind:value={selectedConnectorId}
            class="cursor-pointer rounded-lg border border-slate-700/80 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 focus-visible:border-sky-500 focus-visible:outline-none"
          >
            {#each connectedAccounts as acc (acc.id)}
              <option value={acc.id}>
                {acc.account_name ?? acc.account_email ?? acc.id}
              </option>
            {/each}
          </select>
        </label>
      {/if}

      <button
        type="button"
        onclick={() => onOpenSettings?.()}
        class="cursor-pointer rounded-lg border border-slate-700/80 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-600 hover:bg-slate-800 hover:text-white focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none"
      >
        Connector Settings
      </button>
    </div>
  </header>

  {#if !isConnected}
    <div class="flex flex-1 items-center justify-center p-8">
      <div
        class="max-w-sm rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 p-8 text-center"
      >
        <h2 class="text-base font-semibold text-slate-200">
          GitHub not connected
        </h2>
        <p class="mt-2 text-sm text-slate-400">
          Connect a GitHub account in Settings to search and inspect repository
          issues.
        </p>
        <button
          type="button"
          onclick={() => onOpenSettings?.()}
          class="mt-5 inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-sky-500 px-4 py-2 text-sm font-medium text-slate-950 transition hover:bg-sky-400"
        >
          Connect GitHub
        </button>
      </div>
    </div>
  {:else if !loadingRepos && projectRepos.length === 0}
    <div class="flex flex-1 items-center justify-center p-8">
      <div
        class="max-w-md rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 p-8 text-center"
      >
        <h2 class="text-base font-semibold text-slate-200">
          No GitHub project repositories found
        </h2>
        <p class="mt-2 text-sm text-slate-400">
          Add a local project with a GitHub <code class="text-slate-300">
            origin
          </code> remote in Projects to browse its issues here.
        </p>
        <button
          type="button"
          onclick={() => onSelectProjects?.()}
          class="mt-5 inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-sky-500 px-4 py-2 text-sm font-medium text-slate-950 transition hover:bg-sky-400"
        >
          Go to Projects
        </button>
      </div>
    </div>
  {:else}
    <div
      class="shrink-0 space-y-2.5 border-b border-slate-800 bg-slate-900/40 px-8 py-3"
    >
      <form onsubmit={handleSearch} class="flex flex-wrap items-center gap-2">
        <select
          bind:value={selectedRepoKey}
          onchange={handleRepoChange}
          aria-label="Select repository"
          class="cursor-pointer rounded-lg border border-slate-700/80 bg-slate-950 px-3 py-2 text-sm font-medium text-slate-200 focus-visible:border-sky-500 focus-visible:ring-2 focus-visible:ring-sky-500/40 focus-visible:outline-none"
        >
          {#each projectRepos as repo (repo.full_name)}
            <option value={repo.full_name}>
              {repo.full_name} ({repo.project_name})
            </option>
          {/each}
        </select>

        <input
          type="text"
          bind:value={query}
          placeholder="Search issues by text, #number (e.g. #123), or GitHub query (e.g. label:bug is:open)"
          class="min-w-0 flex-1 rounded-lg border border-slate-700/80 bg-slate-950 px-3.5 py-2 text-sm text-slate-100 placeholder-slate-500 focus-visible:border-sky-500 focus-visible:ring-2 focus-visible:ring-sky-500/40 focus-visible:outline-none"
        />
        <button
          type="submit"
          disabled={searching || !selectedRepo}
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
          disabled={searching || !selectedRepo}
          onclick={() => applyQuickFilter("")}
          class="cursor-pointer rounded-full border px-2.5 py-0.5 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50 {hasSearched &&
          query.trim() === ''
            ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
            : 'border-slate-700/80 bg-slate-900 text-slate-300 hover:border-slate-600 hover:bg-slate-800 hover:text-white'}"
        >
          Open Issues
        </button>
        <button
          type="button"
          disabled={searching || !selectedRepo}
          onclick={() => applyQuickFilter(ASSIGNED_TO_ME_QUERY)}
          class="cursor-pointer rounded-full border px-2.5 py-0.5 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50 {query.trim() ===
          ASSIGNED_TO_ME_QUERY
            ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
            : 'border-slate-700/80 bg-slate-900 text-slate-300 hover:border-slate-600 hover:bg-slate-800 hover:text-white'}"
        >
          Assigned to me
        </button>
        <button
          type="button"
          disabled={searching || !selectedRepo}
          onclick={() => applyQuickFilter(CREATED_BY_ME_QUERY)}
          class="cursor-pointer rounded-full border px-2.5 py-0.5 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50 {query.trim() ===
          CREATED_BY_ME_QUERY
            ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
            : 'border-slate-700/80 bg-slate-900 text-slate-300 hover:border-slate-600 hover:bg-slate-800 hover:text-white'}"
        >
          Created by me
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
        aria-label="GitHub issue search results"
      >
        {#if searching && issues.length === 0}
          <div class="p-8 text-center text-sm text-slate-500">
            Searching GitHub issues...
          </div>
        {:else if !hasSearched}
          <div class="p-8 text-center text-sm text-slate-500">
            Select a repository and enter a query, #number, or leave blank and
            click Search to list open issues.
          </div>
        {:else if issues.length === 0}
          <div class="p-8 text-center text-sm text-slate-500">
            No issues matched your query.
          </div>
        {:else}
          <ul class="divide-y divide-slate-800/80">
            {#each issues as issue (issue.number)}
              {@const isSelected = selectedNumber === issue.number}
              <li>
                <button
                  type="button"
                  onclick={() => openIssue(issue)}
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
                        class="rounded-full border px-2 py-0.5 text-[11px] font-medium capitalize {issue.status ===
                        'open'
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                          : 'border-slate-700 bg-slate-900 text-slate-300'}"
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
                    {#if issue.labels?.length > 0}
                      <span>{issue.labels.slice(0, 3).join(", ")}</span>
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

      <GithubIssueDetail
        {loadingDetail}
        {detailError}
        {issueDetail}
        {selectedNumber}
      />
    </div>
  {/if}
</div>
