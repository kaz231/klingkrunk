<script lang="ts">
  import type { GithubAccountStatus } from "$lib/features/connectors";
  import {
    Alert,
    ALERT_SIZE,
    ALERT_VARIANT,
    Badge,
    BADGE_SIZE,
    BADGE_VARIANT,
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
  } from "$lib/ui";
  import {
    ISSUE_HOSTING,
    isGithubHosting,
    isJiraHosting,
  } from "$lib/shared/utils/issueHosting.js";
  import type { CreateTaskIssueSummary } from "../createTaskActions.js";
  import { GH_ASSIGNED_TO_ME, MY_OPEN_JQL } from "../taskPath.js";

  interface CreateTaskIssueStepProps {
    issueProvider?: string;
    isAtlassianConnected?: boolean;
    isGithubConnected?: boolean;
    detectedGithubRepo?: [string, string] | null;
    connectedGithubAccounts?: GithubAccountStatus[];
    selectedGithubConnectorId?: string;
    selectedProjectName?: string;
    query?: string;
    issues?: CreateTaskIssueSummary[];
    loadingIssues?: boolean;
    issuesError?: string;
    selectedIssueKey?: string | null;
    onChangeGithubConnector?: (connectorId: string) => void;
    onQueryChange?: (query: string) => void;
    onSearch?: (query: string) => void;
    onSelectIssue?: (issueKey: string) => void;
    onOpenConnectors?: () => void;
  }

  let {
    issueProvider = ISSUE_HOSTING.JIRA,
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
    onChangeGithubConnector,
    onQueryChange,
    onSearch,
    onSelectIssue,
    onOpenConnectors,
  }: CreateTaskIssueStepProps = $props();

  function handleFormSubmit(event?: Event) {
    event?.preventDefault();
    onSearch?.(query);
  }
</script>

<div class="space-y-ui-3">
  <div class="flex flex-wrap items-center justify-between gap-ui-2">
    <div class="flex items-center gap-ui-2" data-testid="issue-source-display">
      <span class="text-ui-xs font-medium text-text-muted">Issue source:</span>
      <Badge variant={BADGE_VARIANT.ACCENT} size={BADGE_SIZE.SM}>
        {isJiraHosting(issueProvider) ? "Atlassian Jira" : "GitHub Issues"}
      </Badge>
    </div>

    {#if isGithubHosting(issueProvider)}
      <div class="flex items-center gap-ui-2 text-ui-xs">
        {#if detectedGithubRepo}
          <span
            class="rounded-ui-sm border border-border-subtle bg-surface-base px-ui-2 py-ui-1 font-ui-mono text-caption text-text-secondary"
          >
            {detectedGithubRepo[0]}/{detectedGithubRepo[1]}
          </span>
        {/if}
        {#if connectedGithubAccounts.length > 1}
          <select
            value={selectedGithubConnectorId}
            onchange={(e) => onChangeGithubConnector?.(e.currentTarget.value)}
            aria-label="GitHub account"
            class="cursor-pointer rounded-ui-sm border border-border-default bg-surface-base px-ui-2 py-ui-1 text-caption text-text-primary focus:border-accent-primary focus:outline-none"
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

  {#if isJiraHosting(issueProvider) && !isAtlassianConnected}
    <div
      class="rounded-ui-xl border border-status-warning-border bg-status-warning-subtle p-ui-5 text-center"
    >
      <p class="text-ui-sm font-medium text-status-warning-text">
        Atlassian MCP v2 is not connected
      </p>
      <p class="mt-ui-1 text-ui-xs text-status-warning-text">
        Connect your Atlassian Cloud account in Settings to search and attach
        Jira issues.
      </p>
      <Button
        variant={BUTTON_VARIANT.PRIMARY}
        size={BUTTON_SIZE.MD}
        class="mt-ui-4"
        onclick={() => onOpenConnectors?.()}
      >
        Open Connector Settings
      </Button>
    </div>
  {:else if isGithubHosting(issueProvider) && !isGithubConnected}
    <div
      class="rounded-ui-xl border border-status-warning-border bg-status-warning-subtle p-ui-5 text-center"
    >
      <p class="text-ui-sm font-medium text-status-warning-text">
        No GitHub account connected
      </p>
      <p class="mt-ui-1 text-ui-xs text-status-warning-text">
        Connect a GitHub account in Settings to search and attach GitHub issues.
      </p>
      <Button
        variant={BUTTON_VARIANT.PRIMARY}
        size={BUTTON_SIZE.MD}
        class="mt-ui-4"
        onclick={() => onOpenConnectors?.()}
      >
        Open Connector Settings
      </Button>
    </div>
  {:else if isGithubHosting(issueProvider) && !detectedGithubRepo}
    <div
      class="rounded-ui-xl border border-status-warning-border bg-status-warning-subtle p-ui-5 text-center"
    >
      <p class="text-ui-sm font-medium text-status-warning-text">
        No GitHub remote detected for {selectedProjectName}
      </p>
      <p class="mt-ui-1 text-ui-xs text-status-warning-text">
        This project does not have a GitHub
        <code class="text-text-strong">origin</code> remote. Pick another project
        or update the project's issue source.
      </p>
    </div>
  {:else}
    <form onsubmit={handleFormSubmit} class="flex items-center gap-ui-2">
      <input
        type="text"
        value={query}
        oninput={(e) => onQueryChange?.(e.currentTarget.value)}
        placeholder={isJiraHosting(issueProvider)
          ? "Search by text, key (e.g. PROJ-123), or JQL"
          : "Search by text, #number, or GitHub query (e.g. label:bug)"}
        class="min-w-0 flex-1 rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-sm text-text-primary placeholder-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
      />
      <Button
        type="submit"
        variant={BUTTON_VARIANT.PRIMARY}
        size={BUTTON_SIZE.MD}
        disabled={loadingIssues}
        class="shrink-0"
      >
        {loadingIssues ? "Searching..." : "Search"}
      </Button>
      {#if isJiraHosting(issueProvider)}
        <Button
          variant={BUTTON_VARIANT.SECONDARY}
          size={BUTTON_SIZE.MD}
          disabled={loadingIssues}
          onclick={() => {
            onQueryChange?.(MY_OPEN_JQL);
            onSearch?.(MY_OPEN_JQL);
          }}
          class="shrink-0"
        >
          My Open
        </Button>
      {:else}
        <Button
          variant={BUTTON_VARIANT.SECONDARY}
          size={BUTTON_SIZE.MD}
          disabled={loadingIssues}
          onclick={() => {
            onQueryChange?.("");
            onSearch?.("");
          }}
          class="shrink-0"
        >
          Open
        </Button>
        <Button
          variant={BUTTON_VARIANT.SECONDARY}
          size={BUTTON_SIZE.MD}
          disabled={loadingIssues}
          onclick={() => {
            onQueryChange?.(GH_ASSIGNED_TO_ME);
            onSearch?.(GH_ASSIGNED_TO_ME);
          }}
          class="shrink-0"
        >
          Assigned to me
        </Button>
      {/if}
    </form>

    {#if issuesError}
      <Alert variant={ALERT_VARIANT.DANGER} size={ALERT_SIZE.SM}>
        {issuesError}
      </Alert>
    {/if}

    <div
      class="max-h-72 divide-y divide-border-subtle overflow-y-auto rounded-ui-lg border border-border-subtle bg-surface-subtle"
    >
      {#if loadingIssues && issues.length === 0}
        <div class="p-ui-6 text-center text-ui-xs text-text-subtle">
          Loading {isJiraHosting(issueProvider) ? "Jira" : "GitHub"} issues...
        </div>
      {:else if issues.length === 0}
        <div class="p-ui-6 text-center text-ui-xs text-text-subtle">
          No issues found. Try adjusting your search query.
        </div>
      {:else}
        {#each issues as issue (issue.key)}
          {@const isSelected = selectedIssueKey === issue.key}
          <button
            type="button"
            onclick={() => onSelectIssue?.(issue.key)}
            class="flex w-full cursor-pointer items-start justify-between gap-ui-3 px-ui-4 py-ui-3 text-left transition {isSelected
              ? 'bg-accent-subtle ring-1 ring-accent-border ring-inset'
              : 'hover:bg-surface-elevated'}"
          >
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-ui-2">
                <span
                  class="font-ui-mono text-ui-xs font-semibold text-accent-hover"
                >
                  {issue.key}
                </span>
                {#if issue.issue_type}
                  <span class="text-caption text-text-subtle">
                    {issue.issue_type}
                  </span>
                {/if}
              </div>
              <p
                class="mt-0.5 truncate text-ui-sm font-medium text-text-primary"
              >
                {issue.summary}
              </p>
            </div>
            {#if issue.status}
              <Badge
                variant={BADGE_VARIANT.NEUTRAL}
                size={BADGE_SIZE.SM}
                class="shrink-0"
              >
                {issue.status}
              </Badge>
            {/if}
          </button>
        {/each}
      {/if}
    </div>
  {/if}
</div>
