<script>
  import {
    ISSUE_HOSTING,
    isGithubHosting,
    isJiraHosting,
  } from "../issueHosting.js";

  let {
    issueHosting = $bindable(ISSUE_HOSTING.JIRA),
    jiraProjectKey = $bindable(""),
    jiraIssueType = $bindable(""),
    githubRepo = $bindable(""),
    labelsText = $bindable(""),
    atlassianConnected = false,
    atlassianHasWriteScope = false,
    githubConnected = false,
    jiraProjects = [],
    loadingJiraProjects = false,
    jiraProjectsError = "",
    jiraIssueTypes = [],
    loadingJiraTypes = false,
    jiraTypesError = "",
    detectingRepo = false,
    onRefreshJiraProjects,
    onOpenSettings,
  } = $props();
</script>

<div>
  <span class="block text-xs font-medium text-slate-300">Issue Hosting</span>
  <div class="mt-1.5 flex gap-2">
    <button
      type="button"
      onclick={() => (issueHosting = ISSUE_HOSTING.JIRA)}
      class="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition {isJiraHosting(
        issueHosting,
      )
        ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
        : 'border-slate-700 bg-slate-950 text-slate-400 hover:border-slate-600 hover:text-slate-200'}"
    >
      <span>Jira (Atlassian MCP)</span>
      <span
        class="h-2 w-2 rounded-full {atlassianConnected
          ? 'bg-emerald-400'
          : 'bg-slate-600'}"
      ></span>
    </button>
    <button
      type="button"
      onclick={() => (issueHosting = ISSUE_HOSTING.GITHUB)}
      class="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition {isGithubHosting(
        issueHosting,
      )
        ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
        : 'border-slate-700 bg-slate-950 text-slate-400 hover:border-slate-600 hover:text-slate-200'}"
    >
      <span>GitHub (GitHub MCP)</span>
      <span
        class="h-2 w-2 rounded-full {githubConnected
          ? 'bg-emerald-400'
          : 'bg-slate-600'}"
      ></span>
    </button>
  </div>

  {#if isJiraHosting(issueHosting) && !atlassianConnected}
    <div
      class="mt-2 flex items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
    >
      <span>
        Connect Atlassian MCP in Settings to fetch projects and create Jira
        issues.
      </span>
      <button
        type="button"
        onclick={() => onOpenSettings?.()}
        class="shrink-0 cursor-pointer font-semibold text-amber-300 underline hover:text-amber-100"
      >
        Connector Settings
      </button>
    </div>
  {:else if isJiraHosting(issueHosting) && atlassianConnected && !atlassianHasWriteScope}
    <div
      class="mt-2 flex items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
    >
      <span>
        Atlassian MCP needs write access to create issues. Reconnect Atlassian
        in Settings.
      </span>
      <button
        type="button"
        onclick={() => onOpenSettings?.()}
        class="shrink-0 cursor-pointer font-semibold text-amber-300 underline hover:text-amber-100"
      >
        Reconnect
      </button>
    </div>
  {:else if isGithubHosting(issueHosting) && !githubConnected}
    <div
      class="mt-2 flex items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
    >
      <span>
        Connect a GitHub account in Settings to create GitHub issues.
      </span>
      <button
        type="button"
        onclick={() => onOpenSettings?.()}
        class="shrink-0 cursor-pointer font-semibold text-amber-300 underline hover:text-amber-100"
      >
        Connector Settings
      </button>
    </div>
  {/if}
</div>

{#if isJiraHosting(issueHosting)}
  <div class="space-y-3 rounded-xl border border-slate-800 bg-slate-900/40 p-4">
    <div class="grid gap-3 sm:grid-cols-2">
      <div>
        <div class="flex items-center justify-between">
          <label
            for="issue-spec-jira-project"
            class="block text-xs font-medium text-slate-300"
          >
            Jira Project
          </label>
          {#if atlassianConnected}
            <button
              type="button"
              onclick={() => onRefreshJiraProjects?.()}
              disabled={loadingJiraProjects}
              class="cursor-pointer text-[11px] text-sky-400 hover:text-sky-300 disabled:opacity-50"
            >
              {loadingJiraProjects ? "Loading..." : "Refresh"}
            </button>
          {/if}
        </div>
        {#if jiraProjects.length > 0}
          <select
            id="issue-spec-jira-project"
            bind:value={jiraProjectKey}
            class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
          >
            <option value="">Select Jira project...</option>
            {#each jiraProjects as jp (jp.key)}
              <option value={jp.key}>{jp.key} — {jp.name}</option>
            {/each}
            {#if jiraProjectKey && !jiraProjects.some((jp) => jp.key === jiraProjectKey)}
              <option value={jiraProjectKey}>{jiraProjectKey}</option>
            {/if}
          </select>
        {:else}
          <input
            id="issue-spec-jira-project"
            type="text"
            bind:value={jiraProjectKey}
            placeholder="e.g. ENG"
            class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
          />
        {/if}
        {#if jiraProjectsError}
          <p class="mt-1 text-[11px] text-amber-400">
            Using manual input ({jiraProjectsError})
          </p>
        {/if}
      </div>

      <div>
        <label
          for="issue-spec-jira-type"
          class="block text-xs font-medium text-slate-300"
        >
          Issue Type
          {#if loadingJiraTypes}
            <span class="ml-1 text-[11px] text-slate-500">(loading...)</span>
          {/if}
        </label>
        {#if jiraIssueTypes.length > 0}
          <select
            id="issue-spec-jira-type"
            bind:value={jiraIssueType}
            class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
          >
            <option value="">Select issue type...</option>
            {#each jiraIssueTypes as jt (jt.id)}
              <option value={jt.name}>{jt.name}</option>
            {/each}
            {#if jiraIssueType && !jiraIssueTypes.some((jt) => jt.name === jiraIssueType)}
              <option value={jiraIssueType}>{jiraIssueType}</option>
            {/if}
          </select>
        {:else}
          <input
            id="issue-spec-jira-type"
            type="text"
            bind:value={jiraIssueType}
            placeholder="e.g. Story, Bug, Task"
            class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
          />
        {/if}
        {#if jiraTypesError}
          <p class="mt-1 text-[11px] text-amber-400">
            Using manual input ({jiraTypesError})
          </p>
        {/if}
      </div>
    </div>

    <div>
      <label
        for="issue-spec-labels"
        class="block text-xs font-medium text-slate-300"
      >
        Labels <span class="text-slate-500">(comma-separated, optional)</span>
      </label>
      <input
        id="issue-spec-labels"
        type="text"
        bind:value={labelsText}
        placeholder="e.g. backend, api, q4"
        class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
      />
    </div>
  </div>
{:else}
  <div
    class="grid gap-3 rounded-xl border border-slate-800 bg-slate-900/40 p-4 sm:grid-cols-2"
  >
    <div>
      <label
        for="issue-spec-github-repo"
        class="block text-xs font-medium text-slate-300"
      >
        GitHub Repository
        {#if detectingRepo}
          <span class="ml-1 text-[11px] text-slate-500">(detecting...)</span>
        {/if}
      </label>
      <input
        id="issue-spec-github-repo"
        type="text"
        bind:value={githubRepo}
        placeholder="owner/repo (auto-detected from project)"
        class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
      />
    </div>

    <div>
      <label
        for="issue-spec-gh-labels"
        class="block text-xs font-medium text-slate-300"
      >
        Labels <span class="text-slate-500">(comma-separated, optional)</span>
      </label>
      <input
        id="issue-spec-gh-labels"
        type="text"
        bind:value={labelsText}
        placeholder="e.g. enhancement, frontend"
        class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
      />
    </div>
  </div>
{/if}
