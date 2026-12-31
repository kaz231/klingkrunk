<script lang="ts">
  import { onDestroy } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import { logger } from "$lib/transport/index.js";
  import {
    getGithubIssue,
    searchGithubIssues,
    type GithubAccountStatus,
    type GithubIssueDetail as GithubIssueDetailType,
    type GithubIssueSummary,
  } from "$lib/features/connectors";
  import {
    listProjectGithubRepos,
    type Project,
    type ProjectGithubRepo,
  } from "$lib/features/projects";
  import { GH_ASSIGNED_TO_ME } from "$lib/shared/utils/issueHosting.js";
  import GithubIssueDetail from "./GithubIssueDetail.svelte";

  const ASSIGNED_TO_ME_QUERY = GH_ASSIGNED_TO_ME;
  const CREATED_BY_ME_QUERY = "is:open author:@me";

  interface Props {
    githubAccounts?: GithubAccountStatus[];
    projects?: Array<Pick<Project, "id">>;
    onOpenSettings?: (() => void) | undefined;
    onSelectProjects?: (() => void) | undefined;
  }

  let {
    githubAccounts = [],
    projects = [],
    onOpenSettings = undefined,
    onSelectProjects = undefined,
  }: Props = $props();

  let projectRepos = $state<ProjectGithubRepo[]>([]);
  let loadingRepos = $state(false);
  let selectedRepoKey = $state(""); // "owner/repo"
  let selectedConnectorId = $state("");

  let query = $state("");
  let searching = $state(false);
  let searchError = $state("");
  let issues = $state<GithubIssueSummary[]>([]);
  let hasSearched = $state(false);

  let selectedNumber = $state<number | null>(null);
  let loadingDetail = $state(false);
  let detailError = $state("");
  let issueDetail = $state<GithubIssueDetailType | null>(null);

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

  function resetRepoIssueState(): void {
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

  async function loadProjectRepos(): Promise<void> {
    const seq = ++reposReqSeq;
    loadingRepos = true;
    try {
      const repos = await listProjectGithubRepos();
      if (disposed || seq !== reposReqSeq) return;
      // Deduplicate by full_name while preserving first project's connector
      const seen = new SvelteSet<string>();
      const unique: ProjectGithubRepo[] = [];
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
      logger.warn(
        "features.issues",
        "Project GitHub repositories could not be loaded due to error",
        undefined,
        err,
      );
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

  function handleRepoChange(): void {
    if (selectedRepo?.github_connector_id) {
      selectedConnectorId = selectedRepo.github_connector_id;
    }
    resetRepoIssueState();
  }

  async function handleSearch(event?: Event): Promise<void> {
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
      logger.error(
        "features.issues",
        "GitHub issue list could not be loaded due to error",
        {
          project_id: selectedRepo.project_id,
          request: {
            owner: selectedRepo.owner,
            repo: selectedRepo.repo,
            query,
          },
        },
        err,
      );
      searchError = String(err);
    } finally {
      if (!disposed && seq === searchReqSeq) {
        searching = false;
      }
    }
  }

  function applyQuickFilter(nextQuery: string): void {
    query = nextQuery;
    handleSearch();
  }

  async function openIssue(issue: GithubIssueSummary): Promise<void> {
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
      logger.error(
        "features.issues",
        "GitHub issue detail could not be loaded due to error",
        {
          project_id: selectedRepo.project_id,
          request: {
            owner: selectedRepo.owner,
            repo: selectedRepo.repo,
            issue_number: issue.number,
          },
        },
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
    class="flex shrink-0 flex-wrap items-center justify-between gap-ui-4 border-b border-border-subtle px-ui-8 py-ui-5"
  >
    <div>
      <h1 class="text-ui-xl font-bold tracking-tight text-text-strong">
        GitHub Issues
      </h1>
      {#if isConnected}
        <p class="mt-ui-1 text-ui-xs text-text-muted">
          Search and inspect issues from your project GitHub repositories.
        </p>
      {:else}
        <p class="mt-ui-1 text-ui-xs text-text-muted">
          Connect a GitHub account in Settings to search and read GitHub issues.
        </p>
      {/if}
    </div>

    <div class="flex items-center gap-ui-2-5">
      {#if isConnected}
        <label class="flex items-center gap-ui-2 text-ui-xs text-text-muted">
          <span>Account:</span>
          <select
            bind:value={selectedConnectorId}
            class="cursor-pointer rounded-ui-lg border border-border-default bg-surface-base px-ui-2-5 py-ui-1-5 text-ui-xs font-medium text-text-primary focus-visible:border-accent-primary focus-visible:outline-none"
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
        class="cursor-pointer rounded-ui-lg border border-border-default bg-surface-base px-ui-3 py-ui-1-5 text-ui-xs font-medium text-text-secondary transition hover:border-border-strong hover:bg-surface-elevated hover:text-text-strong focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
      >
        Connector Settings
      </button>
    </div>
  </header>

  {#if !isConnected}
    <div class="flex flex-1 items-center justify-center p-ui-8">
      <div
        class="max-w-sm rounded-ui-2xl border border-dashed border-border-subtle bg-surface-subtle p-ui-8 text-center"
      >
        <h2 class="text-ui-base font-semibold text-text-primary">
          GitHub not connected
        </h2>
        <p class="mt-ui-2 text-ui-sm text-text-muted">
          Connect a GitHub account in Settings to search and inspect repository
          issues.
        </p>
        <button
          type="button"
          onclick={() => onOpenSettings?.()}
          class="mt-ui-5 inline-flex cursor-pointer items-center gap-ui-1-5 rounded-ui-lg bg-accent-primary px-ui-4 py-ui-2 text-ui-sm font-medium text-text-inverse transition hover:bg-accent-hover"
        >
          Connect GitHub
        </button>
      </div>
    </div>
  {:else if !loadingRepos && projectRepos.length === 0}
    <div class="flex flex-1 items-center justify-center p-ui-8">
      <div
        class="max-w-md rounded-ui-2xl border border-dashed border-border-subtle bg-surface-subtle p-ui-8 text-center"
      >
        <h2 class="text-ui-base font-semibold text-text-primary">
          No GitHub project repositories found
        </h2>
        <p class="mt-ui-2 text-ui-sm text-text-muted">
          Add a local project with a GitHub <code class="text-text-secondary">
            origin
          </code> remote in Projects to browse its issues here.
        </p>
        <button
          type="button"
          onclick={() => onSelectProjects?.()}
          class="mt-ui-5 inline-flex cursor-pointer items-center gap-ui-1-5 rounded-ui-lg bg-accent-primary px-ui-4 py-ui-2 text-ui-sm font-medium text-text-inverse transition hover:bg-accent-hover"
        >
          Go to Projects
        </button>
      </div>
    </div>
  {:else}
    <div
      class="shrink-0 space-y-ui-2-5 border-b border-border-subtle bg-surface-subtle px-ui-8 py-ui-3"
    >
      <form
        onsubmit={handleSearch}
        class="flex flex-wrap items-center gap-ui-2"
      >
        <select
          bind:value={selectedRepoKey}
          onchange={handleRepoChange}
          aria-label="Select repository"
          class="cursor-pointer rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-sm font-medium text-text-primary focus-visible:border-accent-primary focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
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
          class="min-w-0 flex-1 rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3-5 py-ui-2 text-ui-sm text-text-primary placeholder-text-subtle focus-visible:border-accent-primary focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
        />
        <button
          type="submit"
          disabled={searching || !selectedRepo}
          class="shrink-0 cursor-pointer rounded-ui-lg bg-accent-primary px-ui-4 py-ui-2 text-ui-sm font-semibold text-text-inverse transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
        >
          {searching ? "Searching..." : "Search"}
        </button>
      </form>
      <div class="flex flex-wrap items-center gap-ui-2">
        <span class="text-caption font-medium text-text-subtle">
          Quick filters:
        </span>
        <button
          type="button"
          disabled={searching || !selectedRepo}
          onclick={() => applyQuickFilter("")}
          class="cursor-pointer rounded-full border px-ui-2-5 py-0.5 text-ui-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50 {hasSearched &&
          query.trim() === ''
            ? 'border-accent-border bg-accent-subtle text-accent-hover'
            : 'border-border-default bg-surface-base text-text-secondary hover:border-border-strong hover:bg-surface-elevated hover:text-text-strong'}"
        >
          Open Issues
        </button>
        <button
          type="button"
          disabled={searching || !selectedRepo}
          onclick={() => applyQuickFilter(ASSIGNED_TO_ME_QUERY)}
          class="cursor-pointer rounded-full border px-ui-2-5 py-0.5 text-ui-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50 {query.trim() ===
          ASSIGNED_TO_ME_QUERY
            ? 'border-accent-border bg-accent-subtle text-accent-hover'
            : 'border-border-default bg-surface-base text-text-secondary hover:border-border-strong hover:bg-surface-elevated hover:text-text-strong'}"
        >
          Assigned to me
        </button>
        <button
          type="button"
          disabled={searching || !selectedRepo}
          onclick={() => applyQuickFilter(CREATED_BY_ME_QUERY)}
          class="cursor-pointer rounded-full border px-ui-2-5 py-0.5 text-ui-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50 {query.trim() ===
          CREATED_BY_ME_QUERY
            ? 'border-accent-border bg-accent-subtle text-accent-hover'
            : 'border-border-default bg-surface-base text-text-secondary hover:border-border-strong hover:bg-surface-elevated hover:text-text-strong'}"
        >
          Created by me
        </button>
      </div>
    </div>

    {#if searchError}
      <div
        class="shrink-0 border-b border-status-danger-border bg-status-danger-subtle px-ui-8 py-ui-2-5 text-ui-xs text-status-danger-text"
      >
        {searchError}
      </div>
    {/if}

    <div
      class="grid min-h-0 flex-1 grid-cols-1 divide-y divide-border-subtle lg:grid-cols-12 lg:divide-x lg:divide-y-0"
    >
      <section
        class="min-h-0 overflow-y-auto lg:col-span-5"
        aria-label="GitHub issue search results"
      >
        {#if searching && issues.length === 0}
          <div class="p-ui-8 text-center text-ui-sm text-text-subtle">
            Searching GitHub issues...
          </div>
        {:else if !hasSearched}
          <div class="p-ui-8 text-center text-ui-sm text-text-subtle">
            Select a repository and enter a query, #number, or leave blank and
            click Search to list open issues.
          </div>
        {:else if issues.length === 0}
          <div class="p-ui-8 text-center text-ui-sm text-text-subtle">
            No issues matched your query.
          </div>
        {:else}
          <ul class="divide-y divide-border-subtle">
            {#each issues as issue (issue.number)}
              {@const isSelected = selectedNumber === issue.number}
              <li>
                <button
                  type="button"
                  onclick={() => openIssue(issue)}
                  class="flex w-full cursor-pointer flex-col gap-ui-1-5 px-ui-6 py-ui-4 text-left transition {isSelected
                    ? 'bg-accent-subtle'
                    : 'hover:bg-surface-base/70'}"
                >
                  <div class="flex items-center justify-between gap-ui-2">
                    <span
                      class="font-ui-mono text-ui-xs font-semibold text-accent-hover"
                    >
                      {issue.key}
                    </span>
                    {#if issue.status}
                      <span
                        class="rounded-full border px-ui-2 py-0.5 text-caption font-medium capitalize {issue.status ===
                        'open'
                          ? 'border-status-success-border bg-status-success-subtle text-status-success-text'
                          : 'border-border-default bg-surface-base text-text-secondary'}"
                      >
                        {issue.status}
                      </span>
                    {/if}
                  </div>
                  <p
                    class="line-clamp-2 text-ui-sm font-medium text-text-primary"
                  >
                    {issue.summary}
                  </p>
                  <div
                    class="flex flex-wrap items-center gap-x-ui-3 gap-y-ui-1 text-caption text-text-muted"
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
