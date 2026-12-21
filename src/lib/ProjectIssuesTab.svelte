<script>
  import { onDestroy, untrack } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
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
  import ProjectIssuesList from "./ProjectIssuesList.svelte";
  import RefineIssueDialog from "./RefineIssueDialog.svelte";
  import {
    getGithubIssueSubtasks,
    searchAtlassianIssues,
    searchGithubIssues,
  } from "./api/connectors.js";
  import { detectProjectGithubRepo } from "./api/projects.js";
  import { isConnectorConnected } from "./connectors.js";
  import {
    GithubIssue,
    isGithubHosting,
    isJiraHosting,
    normalizeIssueSource,
    parseGithubOwnerRepo,
    parseGithubRepoPair,
  } from "./issueHosting.js";
  import {
    GITHUB_PROJECT_ISSUES_QUERY,
    JIRA_PROJECT_ISSUES_MAX_RESULTS,
    buildProjectIssuesRequestKey,
    buildProjectJiraIssuesRequestKey,
    composeJiraProjectJql,
    extractGithubLoginFromAccountName,
    filterMatchingIssueSpecsForProject,
    findIndexedCreatedIssueKeys,
    groupProjectIssues,
    mergeCachedGithubSubtasks,
    mergeCreatedProjectIssues,
    prepareProjectGithubIssues,
    prepareProjectJiraIssues,
    resolveActionErrorMessage,
  } from "./projectPageHelpers.js";

  const assignedFilterId = $props.id();

  let {
    project = null,
    tasks = [],
    issueSpecs = [],
    connectorStatus = null,
    resolvedGithubAccount = null,
    orchestratorError = "",
    startingOrchestratorKey = null,
    refreshTrigger = 0,
    createdIssues = [],
    onCreatedIssuesIndexed = undefined,
    onOpenTask,
    onRunWorkflow,
    onRunOrchestrator,
    onOpenSettings,
    onOpenSpecs,
    onRefineNoChanges,
    onStartIssueEdit,
    detectGithubRepo = detectProjectGithubRepo,
    loadGithubIssues = searchGithubIssues,
    loadGithubIssueSubtasks = getGithubIssueSubtasks,
    loadJiraIssues = searchAtlassianIssues,
    fetchIssueDetails = undefined,
    runRefineIssue = undefined,
    cancelRefineIssue = undefined,
    listenRefineProgress = undefined,
  } = $props();

  let rawGithubIssues = $state([]);
  let rawJiraIssues = $state([]);
  let detectedGithubRepo = $state(null);
  let loading = $state(false);
  let error = $state("");
  let assignedToMe = $state(false);
  let refineTargetIssue = $state(null);
  const expandedParentKeys = new SvelteSet();
  let subtasksByParentKey = $state({});
  const loadingSubtaskKeys = new SvelteSet();
  let subtaskErrorByParentKey = $state({});
  let loadedIssuesKey = $state(null);
  let failedIssuesKey = $state(null);
  let inFlightIssuesKey = null;
  let lastProjectId = null;
  let lastIssueSource = null;
  let lastRefreshTrigger = 0;
  let issuesReqSeq = 0;
  let subtasksEpoch = 0;
  let disposed = false;

  onDestroy(() => {
    disposed = true;
    issuesReqSeq += 1;
    subtasksEpoch += 1;
  });

  function resetSubtaskState() {
    subtasksEpoch += 1;
    expandedParentKeys.clear();
    subtasksByParentKey = {};
    loadingSubtaskKeys.clear();
    subtaskErrorByParentKey = {};
  }

  let issueSource = $derived(normalizeIssueSource(project?.issue_source));
  let isJira = $derived(isJiraHosting(issueSource));
  let isGithub = $derived(isGithubHosting(issueSource));
  let jiraBaseJql = $derived(
    typeof project?.jira_jql === "string" ? project.jira_jql.trim() : "",
  );
  let atlassianConnected = $derived(isConnectorConnected(connectorStatus));
  let atlassianHasWriteScope = $derived(
    Boolean(connectorStatus?.has_jira_write_scope),
  );
  let githubConnected = $derived(resolvedGithubAccount !== null);
  let isConnected = $derived(isJira ? atlassianConnected : githubConnected);
  let matchingSpecs = $derived(
    filterMatchingIssueSpecsForProject(
      issueSpecs,
      project?.id ?? null,
      issueSource,
    ),
  );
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
  let effectiveGithubIssues = $derived(
    mergeCreatedProjectIssues(rawGithubIssues, createdIssues, {
      projectId: project?.id ?? null,
      isJira: false,
      repoPair: detectedGithubRepo,
    }),
  );
  let effectiveJiraIssues = $derived(
    mergeCreatedProjectIssues(rawJiraIssues, createdIssues, {
      projectId: project?.id ?? null,
      isJira: true,
      skipMerge: assignedToMe,
    }),
  );
  let items = $derived(
    isJira
      ? prepareProjectJiraIssues(effectiveJiraIssues, {
          projectId: project?.id ?? null,
          tasks,
        })
      : prepareProjectGithubIssues(effectiveGithubIssues, {
          projectId: project?.id ?? null,
          repoPair: detectedGithubRepo,
          tasks,
          assignedToMe,
          currentLogin: currentGithubLogin,
        }),
  );
  let groupedItems = $derived(groupProjectIssues(items, { isJira }));
  let displayGroupedItems = $derived(
    isJira
      ? groupedItems
      : mergeCachedGithubSubtasks(groupedItems, subtasksByParentKey, {
          projectId: project?.id ?? null,
          repoPair: detectedGithubRepo,
          tasks,
        }),
  );
  let hasRepo = $derived(Boolean(detectedGithubRepo));
  let repoLabel = $derived(
    isGithub && detectedGithubRepo
      ? `${detectedGithubRepo[0]}/${detectedGithubRepo[1]}`
      : "",
  );

  function notifyIndexedCreatedIssues(rawResults, isTargetJira) {
    const indexedKeys = findIndexedCreatedIssueKeys(rawResults, createdIssues, {
      isJira: isTargetJira,
    });
    if (indexedKeys.length > 0) {
      onCreatedIssuesIndexed?.(indexedKeys);
    }
  }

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
    resetSubtaskState();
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
        const nextIssues = Array.isArray(results) ? results : [];
        rawJiraIssues = nextIssues;
        loadedIssuesKey = targetKey;
        notifyIndexedCreatedIssues(nextIssues, true);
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
      const nextIssues = Array.isArray(results) ? results : [];
      rawGithubIssues = nextIssues;
      loadedIssuesKey = targetKey;
      notifyIndexedCreatedIssues(nextIssues, false);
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

  async function fetchParentSubtasks(issueKey) {
    if (!isGithub || !issueKey || !resolvedGithubAccount) return;
    const targetItem = items.find((it) => it.key === issueKey);
    if (!targetItem) return;

    const issueNumber =
      GithubIssue.parseIssueNumber(targetItem.number) ??
      GithubIssue.parseIssueNumber(targetItem.key);
    if (issueNumber === null) return;

    const ownerRepo =
      parseGithubOwnerRepo(targetItem.repo) ??
      parseGithubRepoPair(detectedGithubRepo);
    if (!ownerRepo) return;

    const targetProjectId = project?.id ?? null;
    const targetSource = issueSource;
    const reqEpoch = subtasksEpoch;
    const isStale = () =>
      disposed ||
      reqEpoch !== subtasksEpoch ||
      project?.id !== targetProjectId ||
      normalizeIssueSource(project?.issue_source) !== targetSource;

    loadingSubtaskKeys.add(issueKey);
    if (Object.hasOwn(subtaskErrorByParentKey, issueKey)) {
      const nextErrors = { ...subtaskErrorByParentKey };
      delete nextErrors[issueKey];
      subtaskErrorByParentKey = nextErrors;
    }

    try {
      const results = await loadGithubIssueSubtasks({
        owner: ownerRepo.owner,
        repo: ownerRepo.repo,
        issueNumber,
        connectorId: resolvedGithubAccount.id ?? null,
        projectId: targetProjectId,
      });
      if (isStale()) return;
      subtasksByParentKey = {
        ...subtasksByParentKey,
        [issueKey]: Array.isArray(results) ? results : [],
      };
    } catch (err) {
      if (isStale()) return;
      subtaskErrorByParentKey = {
        ...subtaskErrorByParentKey,
        [issueKey]: resolveActionErrorMessage(err),
      };
    } finally {
      if (!disposed && reqEpoch === subtasksEpoch) {
        loadingSubtaskKeys.delete(issueKey);
      }
    }
  }

  function toggleParentExpanded(issueKey) {
    if (expandedParentKeys.has(issueKey)) {
      expandedParentKeys.delete(issueKey);
      return;
    }
    expandedParentKeys.add(issueKey);
    if (!isGithub) return;
    const targetItem = groupedItems.find((it) => it.key === issueKey);
    const hasInlineSubtasks = (targetItem?.subtasks?.length ?? 0) > 0;
    const isCached = Object.hasOwn(subtasksByParentKey, issueKey);
    if (!hasInlineSubtasks && !isCached && !loadingSubtaskKeys.has(issueKey)) {
      void fetchParentSubtasks(issueKey);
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
      lastRefreshTrigger = refreshTrigger;
      issuesReqSeq += 1;
      rawGithubIssues = [];
      rawJiraIssues = [];
      detectedGithubRepo = null;
      loading = false;
      error = "";
      assignedToMe = false;
      refineTargetIssue = null;
      resetSubtaskState();
      loadedIssuesKey = null;
      failedIssuesKey = null;
      inFlightIssuesKey = null;
    }
    if (!isConnected) {
      lastRefreshTrigger = refreshTrigger;
      issuesReqSeq += 1;
      rawGithubIssues = [];
      rawJiraIssues = [];
      detectedGithubRepo = null;
      loading = false;
      error = "";
      refineTargetIssue = null;
      resetSubtaskState();
      loadedIssuesKey = null;
      failedIssuesKey = null;
      inFlightIssuesKey = null;
      return;
    }
    const refreshRequested =
      Boolean(refreshTrigger) && refreshTrigger !== lastRefreshTrigger;
    lastRefreshTrigger = refreshTrigger;
    if (
      desiredIssuesKey !== null &&
      (refreshRequested ||
        (loadedIssuesKey !== desiredIssuesKey &&
          untrack(() => failedIssuesKey) !== desiredIssuesKey &&
          inFlightIssuesKey !== desiredIssuesKey))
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

    {#if orchestratorError}
      <Alert
        variant={ALERT_VARIANT.DANGER}
        size={ALERT_SIZE.SM}
        data-testid="project-issues-orchestrator-error"
      >
        {orchestratorError}
      </Alert>
    {/if}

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
      <ProjectIssuesList
        groupedItems={displayGroupedItems}
        {isJira}
        {expandedParentKeys}
        {loadingSubtaskKeys}
        {subtaskErrorByParentKey}
        {startingOrchestratorKey}
        onToggleParent={toggleParentExpanded}
        onRetrySubtasks={(item) => void fetchParentSubtasks(item.key)}
        {onOpenTask}
        {onRunWorkflow}
        onRefineIssue={(issue) => {
          refineTargetIssue = issue;
        }}
        {onRunOrchestrator}
      />
    {/if}
  </div>

  {#if refineTargetIssue}
    <RefineIssueDialog
      open={Boolean(refineTargetIssue)}
      issue={refineTargetIssue}
      {project}
      {isJira}
      {matchingSpecs}
      {atlassianConnected}
      {atlassianHasWriteScope}
      {githubConnected}
      {resolvedGithubAccount}
      {fetchIssueDetails}
      {runRefineIssue}
      {cancelRefineIssue}
      {listenRefineProgress}
      onClose={() => {
        refineTargetIssue = null;
      }}
      {onOpenSettings}
      {onOpenSpecs}
      onNoChanges={(payload) => onRefineNoChanges?.(payload)}
      onNeedsRefinement={(payload) => onStartIssueEdit?.(payload)}
    />
  {/if}
</div>
