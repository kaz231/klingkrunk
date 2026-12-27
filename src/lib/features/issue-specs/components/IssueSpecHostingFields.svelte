<script lang="ts">
  import { Alert, ALERT_SIZE, ALERT_VARIANT } from "$lib/ui";
  import {
    ISSUE_HOSTING,
    type IssueHosting,
    isGithubHosting,
    isJiraHosting,
  } from "$lib/shared/utils/issueHosting.js";
  import type { JiraIssueType, JiraProject } from "../types.js";

  interface Props {
    issueHosting?: IssueHosting;
    jiraProjectKey?: string;
    jiraIssueType?: string;
    githubRepo?: string;
    labelsText?: string;
    lockProjectContext?: boolean;
    atlassianConnected?: boolean;
    atlassianHasWriteScope?: boolean;
    githubConnected?: boolean;
    jiraProjects?: JiraProject[];
    loadingJiraProjects?: boolean;
    jiraProjectsError?: string;
    jiraIssueTypes?: JiraIssueType[];
    loadingJiraTypes?: boolean;
    jiraTypesError?: string;
    detectingRepo?: boolean;
    onRefreshJiraProjects?: () => void;
    onOpenSettings?: () => void;
  }

  let {
    issueHosting = $bindable<IssueHosting>(ISSUE_HOSTING.JIRA),
    jiraProjectKey = $bindable(""),
    jiraIssueType = $bindable(""),
    githubRepo = $bindable(""),
    labelsText = $bindable(""),
    lockProjectContext = false,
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
  }: Props = $props();

  let showHostingWarning = $derived(
    (isJiraHosting(issueHosting) &&
      (!atlassianConnected || !atlassianHasWriteScope)) ||
      (isGithubHosting(issueHosting) && !githubConnected),
  );
  let alertSpacingClass = $derived(lockProjectContext ? "" : "mt-ui-2");
</script>

{#if !lockProjectContext || showHostingWarning}
  <div>
    {#if !lockProjectContext}
      <span class="block text-ui-xs font-medium text-text-secondary">
        Issue Hosting
      </span>
      <div class="mt-ui-1-5 flex gap-ui-2">
        <button
          type="button"
          onclick={() => {
            issueHosting = ISSUE_HOSTING.JIRA;
          }}
          class="flex flex-1 cursor-pointer items-center justify-center gap-ui-2 rounded-ui-lg border px-ui-3 py-ui-2 text-ui-xs font-medium transition {isJiraHosting(
            issueHosting,
          )
            ? 'border-accent-border bg-accent-subtle text-accent-hover'
            : 'border-border-default bg-surface-canvas text-text-muted hover:border-border-strong hover:text-text-primary'}"
        >
          <span>Jira (Atlassian MCP)</span>
          <span
            class="size-2 rounded-ui-full {atlassianConnected
              ? 'bg-status-success-hover'
              : 'bg-border-strong'}"
          ></span>
        </button>
        <button
          type="button"
          onclick={() => {
            issueHosting = ISSUE_HOSTING.GITHUB;
          }}
          class="flex flex-1 cursor-pointer items-center justify-center gap-ui-2 rounded-ui-lg border px-ui-3 py-ui-2 text-ui-xs font-medium transition {isGithubHosting(
            issueHosting,
          )
            ? 'border-accent-border bg-accent-subtle text-accent-hover'
            : 'border-border-default bg-surface-canvas text-text-muted hover:border-border-strong hover:text-text-primary'}"
        >
          <span>GitHub (GitHub MCP)</span>
          <span
            class="size-2 rounded-ui-full {githubConnected
              ? 'bg-status-success-hover'
              : 'bg-border-strong'}"
          ></span>
        </button>
      </div>
    {/if}

    {#if isJiraHosting(issueHosting) && !atlassianConnected}
      <Alert
        variant={ALERT_VARIANT.WARNING}
        size={ALERT_SIZE.SM}
        class="flex items-center justify-between gap-ui-2 {alertSpacingClass}"
      >
        <span>
          Connect Atlassian MCP in Settings to fetch projects and create Jira
          issues.
        </span>
        <button
          type="button"
          onclick={() => onOpenSettings?.()}
          class="shrink-0 cursor-pointer font-semibold text-status-warning-text underline hover:text-text-strong"
        >
          Connector Settings
        </button>
      </Alert>
    {:else if isJiraHosting(issueHosting) && atlassianConnected && !atlassianHasWriteScope}
      <Alert
        variant={ALERT_VARIANT.WARNING}
        size={ALERT_SIZE.SM}
        class="flex items-center justify-between gap-ui-2 {alertSpacingClass}"
      >
        <span>
          Atlassian MCP needs write access to create issues. Reconnect Atlassian
          in Settings.
        </span>
        <button
          type="button"
          onclick={() => onOpenSettings?.()}
          class="shrink-0 cursor-pointer font-semibold text-status-warning-text underline hover:text-text-strong"
        >
          Reconnect
        </button>
      </Alert>
    {:else if isGithubHosting(issueHosting) && !githubConnected}
      <Alert
        variant={ALERT_VARIANT.WARNING}
        size={ALERT_SIZE.SM}
        class="flex items-center justify-between gap-ui-2 {alertSpacingClass}"
      >
        <span>
          Connect a GitHub account in Settings to create GitHub issues.
        </span>
        <button
          type="button"
          onclick={() => onOpenSettings?.()}
          class="shrink-0 cursor-pointer font-semibold text-status-warning-text underline hover:text-text-strong"
        >
          Connector Settings
        </button>
      </Alert>
    {/if}
  </div>
{/if}

{#if isJiraHosting(issueHosting)}
  <div
    class="space-y-ui-3 rounded-ui-xl border border-border-subtle bg-surface-subtle p-ui-4"
  >
    <div class="grid gap-ui-3 sm:grid-cols-2">
      <div>
        <div class="flex items-center justify-between">
          <label
            for="issue-spec-jira-project"
            class="block text-ui-xs font-medium text-text-secondary"
          >
            Jira Project
          </label>
          {#if atlassianConnected}
            <button
              type="button"
              onclick={() => onRefreshJiraProjects?.()}
              disabled={loadingJiraProjects}
              class="cursor-pointer text-caption text-accent-hover hover:text-accent-primary disabled:opacity-50"
            >
              {loadingJiraProjects ? "Loading..." : "Refresh"}
            </button>
          {/if}
        </div>
        {#if jiraProjects.length > 0}
          <select
            id="issue-spec-jira-project"
            bind:value={jiraProjectKey}
            class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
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
            class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
          />
        {/if}
        {#if jiraProjectsError}
          <p class="mt-ui-1 text-caption text-status-warning-hover">
            Using manual input ({jiraProjectsError})
          </p>
        {/if}
      </div>

      <div>
        <label
          for="issue-spec-jira-type"
          class="block text-ui-xs font-medium text-text-secondary"
        >
          Issue Type
          {#if loadingJiraTypes}
            <span class="ml-ui-1 text-caption text-text-subtle">
              (loading...)
            </span>
          {/if}
        </label>
        {#if jiraIssueTypes.length > 0}
          <select
            id="issue-spec-jira-type"
            bind:value={jiraIssueType}
            class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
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
            class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
          />
        {/if}
        {#if jiraTypesError}
          <p class="mt-ui-1 text-caption text-status-warning-hover">
            Using manual input ({jiraTypesError})
          </p>
        {/if}
      </div>
    </div>

    <div>
      <label
        for="issue-spec-labels"
        class="block text-ui-xs font-medium text-text-secondary"
      >
        Labels <span class="text-text-subtle">(comma-separated, optional)</span>
      </label>
      <input
        id="issue-spec-labels"
        type="text"
        bind:value={labelsText}
        placeholder="e.g. backend, api, q4"
        class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
      />
    </div>
  </div>
{:else}
  <div
    class="rounded-ui-xl border border-border-subtle bg-surface-subtle p-ui-4 {lockProjectContext
      ? ''
      : 'grid gap-ui-3 sm:grid-cols-2'}"
  >
    {#if !lockProjectContext}
      <div>
        <label
          for="issue-spec-github-repo"
          class="block text-ui-xs font-medium text-text-secondary"
        >
          GitHub Repository
          {#if detectingRepo}
            <span class="ml-ui-1 text-caption text-text-subtle">
              (detecting...)
            </span>
          {/if}
        </label>
        <input
          id="issue-spec-github-repo"
          type="text"
          bind:value={githubRepo}
          placeholder="owner/repo (auto-detected from project)"
          class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
        />
      </div>
    {/if}

    <div>
      <label
        for="issue-spec-gh-labels"
        class="block text-ui-xs font-medium text-text-secondary"
      >
        Labels <span class="text-text-subtle">(comma-separated, optional)</span>
      </label>
      <input
        id="issue-spec-gh-labels"
        type="text"
        bind:value={labelsText}
        placeholder="e.g. enhancement, frontend"
        class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
      />
    </div>
  </div>
{/if}
