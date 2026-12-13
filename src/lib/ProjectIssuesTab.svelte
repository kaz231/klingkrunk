<script>
  import { onDestroy, untrack } from "svelte";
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
    searchAtlassianIssues,
    searchGithubIssues,
  } from "./api/connectors.js";
  import { detectProjectGithubRepo } from "./api/projects.js";
  import { isConnectorConnected } from "./connectors.js";
  import {
    isGithubHosting,
    isJiraHosting,
    normalizeIssueSource,
  } from "./issueHosting.js";
  import {
    GITHUB_PROJECT_ISSUES_QUERY,
    JIRA_PROJECT_ISSUES_MAX_RESULTS,
    buildProjectIssuesRequestKey,
    buildProjectJiraIssuesRequestKey,
    composeJiraProjectJql,
    extractGithubLoginFromAccountName,
    prepareProjectGithubIssues,
    prepareProjectJiraIssues,
    resolveActionErrorMessage,
  } from "./projectPageHelpers.js";

  const assignedFilterId = $props.id();

  let {
    project = null,
    tasks = [],
    connectorStatus = null,
    resolvedGithubAccount = null,
    onOpenTask,
    onRunWorkflow,
    onOpenSettings,
    detectGithubRepo = detectProjectGithubRepo,
    loadGithubIssues = searchGithubIssues,
    loadJiraIssues = searchAtlassianIssues,
  } = $props();

  let rawGithubIssues = $state([]);
  let rawJiraIssues = $state([]);
  let detectedGithubRepo = $state(null);
  let loading = $state(false);
  let error = $state("");
  let assignedToMe = $state(false);
  let loadedIssuesKey = $state(null);
  let failedIssuesKey = $state(null);
  let inFlightIssuesKey = null;
  let lastProjectId = null;
  let lastIssueSource = null;
  let issuesReqSeq = 0;
  let disposed = false;

  onDestroy(() => {
    disposed = true;
    issuesReqSeq += 1;
  });

  let issueSource = $derived(normalizeIssueSource(project?.issue_source));
  let isJira = $derived(isJiraHosting(issueSource));
  let isGithub = $derived(isGithubHosting(issueSource));
  let jiraBaseJql = $derived(
    typeof project?.jira_jql === "string" ? project.jira_jql.trim() : "",
  );
  let atlassianConnected = $derived(isConnectorConnected(connectorStatus));
  let githubConnected = $derived(resolvedGithubAccount !== null);
  let isConnected = $derived(isJira ? atlassianConnected : githubConnected);
  let currentGithubLogin = $derived(
    extractGithubLoginFromAccountName(resolvedGithubAccount?.account_name),
  );
  let projectPath = $derived(
    typeof project?.path === "string" ? project.path.trim() : "",
  );
  let desiredIssuesKey = $derived(
    !isConnected
      ? null
      : isJira
        ? buildProjectJiraIssuesRequestKey({
            projectId: project?.id ?? null,
            jiraJql: jiraBaseJql,
            assignedToMe,
            tenantId: connectorStatus?.tenant_id ?? null,
          })
        : buildProjectIssuesRequestKey({
            projectId: project?.id ?? null,
            projectPath,
            connectorId: resolvedGithubAccount?.id ?? null,
          }),
  );
  let items = $derived(
    isJira
      ? prepareProjectJiraIssues(rawJiraIssues, {
          projectId: project?.id ?? null,
          tasks,
        })
      : prepareProjectGithubIssues(rawGithubIssues, {
          projectId: project?.id ?? null,
          repoPair: detectedGithubRepo,
          tasks,
          assignedToMe,
          currentLogin: currentGithubLogin,
        }),
  );
  let hasRepo = $derived(Boolean(detectedGithubRepo));
  let repoLabel = $derived(
    isGithub && detectedGithubRepo
      ? `${detectedGithubRepo[0]}/${detectedGithubRepo[1]}`
      : "",
  );

  async function fetchProjectIssues({
    targetProject = project,
    targetSource = issueSource,
    connector = resolvedGithubAccount,
    targetBaseJql = jiraBaseJql,
    targetAssignedToMe = assignedToMe,
    targetKey = desiredIssuesKey,
  } = {}) {
    const targetProjectId = targetProject?.id;
    if (!targetProjectId) return;
    const isTargetJira = isJiraHosting(targetSource);
    if (isTargetJira ? !isConnectorConnected(connectorStatus) : !connector) {
      return;
    }

    const reqSeq = ++issuesReqSeq;
    const isStale = () =>
      disposed ||
      reqSeq !== issuesReqSeq ||
      project?.id !== targetProjectId ||
      normalizeIssueSource(project?.issue_source) !== targetSource;

    loading = true;
    inFlightIssuesKey = targetKey;
    error = "";
    failedIssuesKey = null;
    try {
      if (isTargetJira) {
        const jql = composeJiraProjectJql(targetBaseJql, {
          assignedToMe: targetAssignedToMe,
        });
        const results = await loadJiraIssues(
          jql,
          JIRA_PROJECT_ISSUES_MAX_RESULTS,
        );
        if (isStale()) return;
        rawJiraIssues = Array.isArray(results) ? results : [];
        loadedIssuesKey = targetKey;
        return;
      }

      const targetPath =
        typeof targetProject.path === "string" ? targetProject.path.trim() : "";
      const pair = targetPath ? await detectGithubRepo(targetPath) : null;
      if (isStale()) return;
      detectedGithubRepo = pair ?? null;
      if (!pair) {
        rawGithubIssues = [];
        loadedIssuesKey = targetKey;
        return;
      }
      const results = await loadGithubIssues({
        owner: pair[0],
        repo: pair[1],
        query: GITHUB_PROJECT_ISSUES_QUERY.OPEN,
        connectorId: connector.id ?? null,
        projectId: targetProjectId,
        maxResults: 100,
      });
      if (isStale()) return;
      rawGithubIssues = Array.isArray(results) ? results : [];
      loadedIssuesKey = targetKey;
    } catch (err) {
      if (isStale()) return;
      if (isTargetJira) rawJiraIssues = [];
      else rawGithubIssues = [];
      error = resolveActionErrorMessage(err);
      failedIssuesKey = targetKey;
    } finally {
      if (
        !disposed &&
        reqSeq === issuesReqSeq &&
        project?.id === targetProjectId
      ) {
        loading = false;
        inFlightIssuesKey = null;
      }
    }
  }

  function handleToggleAssignedToMe(nextChecked) {
    const normalized = Boolean(nextChecked);
    if (normalized === assignedToMe) return;
    assignedToMe = normalized;
    if (
      isGithub &&
      error &&
      githubConnected &&
      project?.id != null &&
      desiredIssuesKey !== null &&
      !loading
    ) {
      error = "";
      fetchProjectIssues({
        targetProject: project,
        targetSource: issueSource,
        connector: resolvedGithubAccount,
        targetKey: desiredIssuesKey,
      });
    }
  }

  $effect(() => {
    const projectId = project?.id ?? null;
    const source = issueSource;
    if (projectId !== lastProjectId || source !== lastIssueSource) {
      lastProjectId = projectId;
      lastIssueSource = source;
      issuesReqSeq += 1;
      rawGithubIssues = [];
      rawJiraIssues = [];
      detectedGithubRepo = null;
      loading = false;
      error = "";
      assignedToMe = false;
      loadedIssuesKey = null;
      failedIssuesKey = null;
      inFlightIssuesKey = null;
    }
    if (!isConnected) {
      issuesReqSeq += 1;
      rawGithubIssues = [];
      rawJiraIssues = [];
      detectedGithubRepo = null;
      loading = false;
      error = "";
      loadedIssuesKey = null;
      failedIssuesKey = null;
      inFlightIssuesKey = null;
      return;
    }
    if (
      desiredIssuesKey !== null &&
      loadedIssuesKey !== desiredIssuesKey &&
      untrack(() => failedIssuesKey) !== desiredIssuesKey &&
      inFlightIssuesKey !== desiredIssuesKey
    ) {
      untrack(() => {
        fetchProjectIssues({
          targetProject: project,
          targetSource: source,
          connector: resolvedGithubAccount,
          targetBaseJql: jiraBaseJql,
          targetAssignedToMe: assignedToMe,
          targetKey: desiredIssuesKey,
        });
      });
    }
  });
</script>

<div
  class="min-h-0 flex-1 overflow-y-auto px-ui-8 py-ui-6"
  role="tabpanel"
  data-testid="project-issues-panel"
>
  <div class="mx-auto max-w-5xl space-y-ui-4">
    <div class="flex flex-wrap items-center justify-between gap-ui-3">
      <div class="flex flex-wrap items-center gap-ui-2">
        <h2 class="text-ui-sm font-semibold text-text-strong">
          {isJira ? "Jira Issues" : "Open Issues"}
        </h2>
        {#if repoLabel}
          <span
            class="rounded-ui-sm border border-border-subtle bg-surface-base px-ui-2 py-0.5 font-ui-mono text-caption text-text-muted"
            data-testid="project-issues-repo"
          >
            {repoLabel}
          </span>
        {:else if isJira && jiraBaseJql}
          <span
            class="rounded-ui-sm border border-border-subtle bg-surface-base px-ui-2 py-0.5 font-ui-mono text-caption text-text-muted"
            data-testid="project-issues-jql"
          >
            {jiraBaseJql}
          </span>
        {/if}
        {#if isConnected && (isJira || hasRepo) && !loading && !error}
          <Badge
            variant={BADGE_VARIANT.NEUTRAL}
            size={BADGE_SIZE.XS}
            data-testid="project-issues-count"
          >
            {items.length}
          </Badge>
        {/if}
      </div>

      <label
        for={assignedFilterId}
        class="inline-flex cursor-pointer items-center gap-ui-2 text-ui-xs text-text-secondary"
      >
        <input
          id={assignedFilterId}
          type="checkbox"
          checked={assignedToMe}
          disabled={!isConnected}
          onchange={(e) => handleToggleAssignedToMe(e.currentTarget.checked)}
          data-testid="project-issues-assigned-to-me"
          class="size-ui-3-5 rounded-ui-sm border-border-default bg-surface-canvas text-accent-primary focus:ring-focus-ring disabled:cursor-not-allowed disabled:opacity-50"
        />
        <span>Assigned to me</span>
      </label>
    </div>

    {#if !isConnected}
      <div
        class="rounded-ui-xl border border-dashed border-border-default bg-surface-subtle p-ui-8 text-center"
        data-testid="project-issues-disconnected"
      >
        <h3 class="text-ui-sm font-semibold text-text-primary">
          {isJira
            ? "Atlassian MCP v2 not connected"
            : "GitHub account not connected"}
        </h3>
        <p class="mt-ui-1 text-ui-xs text-text-muted">
          {isJira
            ? "Connect an Atlassian account in Settings to view Jira issues for this project."
            : "Connect a GitHub account in Settings to view open issues for this project."}
        </p>
        {#if onOpenSettings}
          <Button
            variant={BUTTON_VARIANT.PRIMARY}
            size={BUTTON_SIZE.SM}
            class="mt-ui-4"
            onclick={() => onOpenSettings?.()}
          >
            Open Connector Settings
          </Button>
        {/if}
      </div>
    {:else if error}
      <Alert
        variant={ALERT_VARIANT.DANGER}
        size={ALERT_SIZE.MD}
        data-testid="project-issues-error"
        class="flex flex-wrap items-center justify-between gap-ui-3"
      >
        <div class="min-w-0 flex-1">
          <p class="font-medium">
            {isJira
              ? "Failed to load Jira issues"
              : "Failed to load GitHub issues"}
          </p>
          <p class="mt-0.5 text-ui-xs opacity-90">{error}</p>
        </div>
        <Button
          variant={BUTTON_VARIANT.SECONDARY}
          size={BUTTON_SIZE.SM}
          onclick={() => fetchProjectIssues()}
        >
          Retry
        </Button>
      </Alert>
    {:else if loading}
      <div
        class="rounded-ui-xl border border-border-subtle bg-surface-subtle p-ui-8 text-center text-ui-xs text-text-muted"
        data-testid="project-issues-loading"
      >
        {isJira ? "Loading Jira issues..." : "Loading open GitHub issues..."}
      </div>
    {:else if isGithub && !hasRepo}
      <div
        class="rounded-ui-xl border border-dashed border-border-default bg-surface-subtle p-ui-8 text-center"
        data-testid="project-issues-no-repo"
      >
        <h3 class="text-ui-sm font-semibold text-text-primary">
          No GitHub repository detected
        </h3>
        <p class="mt-ui-1 text-ui-xs text-text-muted">
          Add a GitHub
          <code class="font-ui-mono text-text-primary">origin</code>
          remote to this project directory to list open issues.
        </p>
      </div>
    {:else if items.length === 0}
      <div
        class="rounded-ui-xl border border-dashed border-border-default bg-surface-subtle p-ui-8 text-center"
        data-testid="project-issues-empty"
      >
        <h3 class="text-ui-sm font-semibold text-text-primary">
          {#if isJira}
            {assignedToMe
              ? "No Jira issues assigned to you"
              : "No Jira issues found"}
          {:else}
            {assignedToMe ? "No open issues assigned to you" : "No open issues"}
          {/if}
        </h3>
        <p class="mt-ui-1 text-ui-xs text-text-muted">
          {#if isJira}
            {assignedToMe
              ? "No Jira issues matching your query are assigned to your Atlassian account."
              : jiraBaseJql
                ? "No Jira issues matched the configured base JQL query."
                : "There are no Jira issues available for this Atlassian connection."}
          {:else}
            {assignedToMe
              ? "No open GitHub issues in this repository are assigned to your GitHub account."
              : "There are no open GitHub issues for this project repository."}
          {/if}
        </p>
      </div>
    {:else}
      <ul class="space-y-ui-2-5" data-testid="project-issues-list">
        {#each items as item, index (`${item.key}:${index}`)}
          <li
            data-testid="project-issue-item"
            data-issue-key={item.key}
            class="flex flex-wrap items-center justify-between gap-ui-4 rounded-ui-xl border border-border-subtle bg-surface-subtle px-ui-4 py-ui-3-5 transition hover:border-border-default"
          >
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-ui-2">
                {#if item.url}
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="project-issue-link"
                    title={isJira
                      ? "Open issue in Jira"
                      : "Open issue on GitHub"}
                    class="inline-flex items-center gap-ui-1 rounded-ui-sm bg-accent-subtle px-ui-2 py-0.5 font-ui-mono text-ui-xs font-semibold text-accent-hover transition hover:underline focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
                  >
                    <span>{item.key}</span>
                    <span aria-hidden="true">&nearr;</span>
                  </a>
                {:else}
                  <span
                    class="inline-flex items-center gap-ui-1-5"
                    data-testid="project-issue-fallback"
                  >
                    <Badge
                      variant={BADGE_VARIANT.NEUTRAL}
                      size={BADGE_SIZE.XS}
                      class="font-ui-mono"
                    >
                      {item.key}
                    </Badge>
                    <span class="text-caption text-text-subtle">
                      {item.issueLinkFallback}
                    </span>
                  </span>
                {/if}

                <Badge
                  variant={BADGE_VARIANT.SUCCESS}
                  size={BADGE_SIZE.SM}
                  data-testid="project-issue-status"
                  class="capitalize"
                >
                  {item.status}
                </Badge>

                {#if item.assignee}
                  <span
                    class="text-caption text-text-subtle"
                    data-testid="project-issue-assignee"
                  >
                    Assignee: {item.assignee}
                  </span>
                {/if}
              </div>

              <p
                data-testid="project-issue-title"
                class="mt-ui-1-5 truncate text-ui-sm font-medium text-text-strong"
                title={item.summary}
              >
                {item.summary}
              </p>
            </div>

            <div class="flex shrink-0 items-center gap-ui-2">
              {#if item.taskId != null}
                <Button
                  variant={BUTTON_VARIANT.SECONDARY}
                  size={BUTTON_SIZE.SM}
                  data-testid="project-issue-open-workflow"
                  onclick={() => onOpenTask?.(item.taskId)}
                >
                  <span>Open Workflow</span>
                </Button>
              {:else}
                <Button
                  variant={BUTTON_VARIANT.SUBTLE}
                  size={BUTTON_SIZE.SM}
                  data-testid="project-issue-run-workflow"
                  onclick={() => onRunWorkflow?.(item.issue)}
                >
                  <span>Run Workflow</span>
                </Button>
              {/if}
            </div>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</div>
