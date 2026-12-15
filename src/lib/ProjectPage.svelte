<script>
  import { onDestroy, onMount, untrack } from "svelte";
  import {
    searchAtlassianIssues,
    searchGithubIssues,
  } from "./api/connectors.js";
  import {
    detectProjectGithubRepo,
    openProjectInVscode,
  } from "./api/projects.js";
  import { isVscodeAvailable } from "./api/system.js";
  import { listProjectArchivedTasks } from "./api/tasks.js";
  import {
    detectCodingAgents,
    listCodingAgentModels,
  } from "./api/workflows.js";
  import { loadCodingAgentsAndModels } from "./codingAgents.js";
  import { isConnectorConnected } from "./connectors.js";
  import IssueSpecEditor from "./issueSpecs/IssueSpecEditor.svelte";
  import IssueSpecRunner from "./issueSpecs/IssueSpecRunner.svelte";
  import ProjectArchivedTab from "./ProjectArchivedTab.svelte";
  import ProjectHeader from "./ProjectHeader.svelte";
  import ProjectIssuesTab from "./ProjectIssuesTab.svelte";
  import ProjectSettingsTab from "./ProjectSettingsTab.svelte";
  import ProjectSpecsTab from "./ProjectSpecsTab.svelte";
  import TaskTabBar from "./TaskTabBar.svelte";
  import {
    createTerminalsStore,
    DEFAULT_TAB_ID,
  } from "./stores/terminalsStore.svelte.js";
  import { getTerminalsContext } from "./terminals.js";
  import {
    PROJECT_ARCHIVED_TAB_ID,
    PROJECT_ISSUES_TAB_ID,
    PROJECT_SETTINGS_TAB_ID,
    PROJECT_SPECS_TAB_ID,
    buildProjectExtraTabs,
    buildProjectNewTabMenuItems,
    buildProjectPageInfo,
    canPullProjectBranch,
    clearIssueTabGenerating,
    enrichProjectTabs,
    prepareArchivedTasks,
    resolveActionErrorMessage,
    resolveProjectActiveTabs,
    resolveProjectGithubConnector,
    setIssueTabGenerating,
  } from "./projectPageHelpers.js";

  let {
    project,
    gitInfo = null,
    localBranches = [],
    pullStatus = null,
    checkingSync = false,
    now = Date.now(),
    tasks = [],
    issueSpecs = [],
    issueSpecsLoading = false,
    issueSpecsError = "",
    connectorStatus = null,
    githubAccounts = [],
    slackAccounts = [],
    onBack,
    onOpenWorkflows,
    onOpenFolder,
    onUpdateIssueSource,
    onUpdateJiraJql,
    onAssignGithubAccount,
    onAssignSlackAccount,
    onDeleteProject,
    onRefreshGitState,
    onSwitchBranch,
    onPullBranch,
    onOpenTask,
    onRunWorkflowForIssue,
    onCreateIssueSpec,
    onUpdateIssueSpec,
    onDeleteIssueSpec,
    onOpenSettings,
    onIssueCreated,
    loadArchivedTasks = listProjectArchivedTasks,
    detectGithubRepo = detectProjectGithubRepo,
    loadGithubIssues = searchGithubIssues,
    loadJiraIssues = searchAtlassianIssues,
    checkVscodeAvailable = isVscodeAvailable,
    openInVscode = openProjectInVscode,
  } = $props();

  const contextTerminalsStore = getTerminalsContext();
  const terminalsStore = contextTerminalsStore ?? createTerminalsStore();
  let disposed = false;
  onDestroy(() => {
    disposed = true;
    if (!contextTerminalsStore) {
      terminalsStore.destroy();
    }
  });

  let savingIssueSource = $state(false);
  let issueSourceError = $state("");
  let savingJiraJql = $state(false);
  let jiraJqlError = $state("");
  let savingGithub = $state(false);
  let savingSlack = $state(false);
  let connectorError = $state("");
  let deletingProject = $state(false);
  let deleteError = $state("");
  let switchingBranch = $state(false);
  let pullingBranch = $state(false);
  let gitActionError = $state("");
  let archivedTasks = $state([]);
  let archivedLoading = $state(false);
  let archivedError = $state("");
  let loadedArchivedProjectId = $state(null);
  let generatingIssueTabs = $state({});
  let detectedAgents = $state([]);
  let agentModels = $state({});
  let savingNewSpec = $state(false);
  let vscodeAvailable = $state(false);
  let openingInVscode = $state(false);
  let vscodeError = $state("");

  onMount(() => {
    void (async () => {
      try {
        const available = await checkVscodeAvailable();
        if (!disposed) {
          vscodeAvailable = Boolean(available);
        }
      } catch {
        if (!disposed) {
          vscodeAvailable = false;
        }
      }
    })();

    void loadCodingAgentsAndModels({
      detectCodingAgents,
      listCodingAgentModels,
      onAgentsLoaded: (agents) => {
        detectedAgents = agents;
      },
      onModelsLoaded: (id, list) => {
        agentModels = { ...agentModels, [id]: list };
      },
      isCancelled: () => disposed,
    });
  });
  let lastProjectId = null;
  let lastGitRefreshProjectId = null;
  let issueSourceSaveSeq = 0;
  let jiraJqlSaveSeq = 0;
  let githubSaveSeq = 0;
  let slackSaveSeq = 0;
  let deleteReqSeq = 0;
  let gitActionSeq = 0;
  let vscodeActionSeq = 0;
  let archivedReqSeq = 0;

  let info = $derived(buildProjectPageInfo(project, gitInfo));
  let extraTabs = $derived(buildProjectExtraTabs(info.issueSource));
  let isGitActionRunning = $derived(switchingBranch || pullingBranch);
  let canOpenTerminal = $derived(Boolean(info.path));
  let atlassianConnected = $derived(isConnectorConnected(connectorStatus));
  let atlassianHasWriteScope = $derived(
    Boolean(connectorStatus?.has_jira_write_scope),
  );
  let resolvedGithubAccount = $derived(
    resolveProjectGithubConnector(project, githubAccounts),
  );
  let githubConnected = $derived(resolvedGithubAccount !== null);
  let terminalTabs = $derived(
    terminalsStore.getProjectTabs(project?.id ?? null),
  );
  let issueTabs = $derived(
    terminalsStore.getProjectIssueTabs(project?.id ?? null),
  );
  let newSpecTabs = $derived(
    terminalsStore.getProjectNewSpecTabs(project?.id ?? null),
  );
  let tabs = $derived(
    enrichProjectTabs({
      tabs: terminalsStore.getProjectAllTabs(project?.id ?? null),
      issueSpecs,
      generatingByTabId: generatingIssueTabs,
      draftsByTabId: terminalsStore.issueTabDrafts,
    }),
  );
  let activeTabId = $derived(
    terminalsStore.getProjectActiveTabId(project?.id ?? null) ?? DEFAULT_TAB_ID,
  );
  let { effectiveActiveTabId, activeTabById } = $derived(
    resolveProjectActiveTabs({ activeTabId, tabs, issueSpecs }),
  );
  let isTerminalTabActive = $derived(
    terminalTabs.some((t) => activeTabById[t.id]),
  );
  let newTabMenuItems = $derived(
    buildProjectNewTabMenuItems({
      specs: issueSpecs,
      projectId: project?.id ?? null,
      canOpenTerminal,
      onNewTerminal: () => terminalsStore.openProjectTerminalTab(project),
      onSelectSpec: (spec) => terminalsStore.openProjectIssueTab(project, spec),
      onNewSpec: () => terminalsStore.openProjectNewSpecTab(project),
    }),
  );

  async function fetchArchivedTasks(targetProjectId) {
    if (!targetProjectId) return;
    const reqSeq = ++archivedReqSeq;
    archivedLoading = true;
    archivedError = "";
    try {
      const items = await loadArchivedTasks(targetProjectId);
      if (reqSeq !== archivedReqSeq || project?.id !== targetProjectId) {
        return;
      }
      archivedTasks = prepareArchivedTasks(items, targetProjectId);
      loadedArchivedProjectId = targetProjectId;
    } catch (err) {
      if (reqSeq !== archivedReqSeq || project?.id !== targetProjectId) {
        return;
      }
      archivedTasks = [];
      archivedError = resolveActionErrorMessage(err);
    } finally {
      if (reqSeq === archivedReqSeq && project?.id === targetProjectId) {
        archivedLoading = false;
      }
    }
  }

  $effect(() => {
    const projectId = project?.id ?? null;
    if (projectId !== lastProjectId) {
      lastProjectId = projectId;
      lastGitRefreshProjectId = null;
      issueSourceSaveSeq += 1;
      savingIssueSource = false;
      issueSourceError = "";
      jiraJqlSaveSeq += 1;
      savingJiraJql = false;
      jiraJqlError = "";
      githubSaveSeq += 1;
      slackSaveSeq += 1;
      savingGithub = false;
      savingSlack = false;
      connectorError = "";
      deleteReqSeq += 1;
      deletingProject = false;
      deleteError = "";
      gitActionSeq += 1;
      switchingBranch = false;
      pullingBranch = false;
      gitActionError = "";
      vscodeActionSeq += 1;
      openingInVscode = false;
      vscodeError = "";
      archivedReqSeq += 1;
      archivedTasks = [];
      archivedLoading = false;
      archivedError = "";
      loadedArchivedProjectId = null;
      generatingIssueTabs = {};
      savingNewSpec = false;
    }
    if (!info.git.isRepo) {
      lastGitRefreshProjectId = null;
    } else if (projectId !== null && lastGitRefreshProjectId !== projectId) {
      lastGitRefreshProjectId = projectId;
      untrack(() => {
        onRefreshGitState?.(project);
      });
    }
    if (
      activeTabById[PROJECT_ARCHIVED_TAB_ID] &&
      projectId !== null &&
      loadedArchivedProjectId !== projectId &&
      !untrack(() => archivedLoading) &&
      !untrack(() => archivedError)
    ) {
      untrack(() => {
        fetchArchivedTasks(projectId);
      });
    }
  });

  async function handleIssueSourceChange(nextSource) {
    const targetProjectId = project?.id;
    const prevSource = info.issueSource;
    if (!targetProjectId || nextSource === prevSource) return;

    const reqSeq = ++issueSourceSaveSeq;
    issueSourceError = "";
    savingIssueSource = true;
    try {
      await onUpdateIssueSource?.(targetProjectId, nextSource);
    } catch (err) {
      if (reqSeq === issueSourceSaveSeq && project?.id === targetProjectId) {
        issueSourceError = resolveActionErrorMessage(err);
      }
    } finally {
      if (reqSeq === issueSourceSaveSeq) {
        savingIssueSource = false;
      }
    }
  }

  async function handleJiraJqlSave(nextJql) {
    const targetProjectId = project?.id;
    const normalizedNext = typeof nextJql === "string" ? nextJql.trim() : "";
    if (!targetProjectId || normalizedNext === info.jiraJql) return;

    const reqSeq = ++jiraJqlSaveSeq;
    jiraJqlError = "";
    savingJiraJql = true;
    try {
      await onUpdateJiraJql?.(targetProjectId, normalizedNext);
    } catch (err) {
      if (reqSeq === jiraJqlSaveSeq && project?.id === targetProjectId) {
        jiraJqlError = resolveActionErrorMessage(
          err,
          "Failed to save Jira JQL query.",
        );
      }
    } finally {
      if (reqSeq === jiraJqlSaveSeq) {
        savingJiraJql = false;
      }
    }
  }

  async function handleBranchSwitch(nextBranch) {
    const targetProject = project;
    const targetProjectId = targetProject?.id;
    if (!targetProjectId || !nextBranch || isGitActionRunning) {
      return;
    }

    const reqSeq = ++gitActionSeq;
    gitActionError = "";
    switchingBranch = true;
    try {
      await onSwitchBranch?.(targetProject, nextBranch);
    } catch (err) {
      if (reqSeq === gitActionSeq && project?.id === targetProjectId) {
        gitActionError = resolveActionErrorMessage(err);
      }
    } finally {
      if (reqSeq === gitActionSeq) {
        switchingBranch = false;
      }
    }
  }

  async function handlePullClick() {
    const targetProject = project;
    const targetProjectId = targetProject?.id;
    if (
      !targetProjectId ||
      isGitActionRunning ||
      !canPullProjectBranch(pullStatus, { checkingSync })
    ) {
      return;
    }

    const reqSeq = ++gitActionSeq;
    gitActionError = "";
    pullingBranch = true;
    try {
      await onPullBranch?.(targetProject);
    } catch (err) {
      if (reqSeq === gitActionSeq && project?.id === targetProjectId) {
        gitActionError = resolveActionErrorMessage(err);
      }
    } finally {
      if (reqSeq === gitActionSeq) {
        pullingBranch = false;
      }
    }
  }

  async function handleOpenInVscode(targetPath) {
    const trimmedPath = typeof targetPath === "string" ? targetPath.trim() : "";
    const targetProjectId = project?.id ?? null;
    if (!trimmedPath || openingInVscode) return;

    const reqSeq = ++vscodeActionSeq;
    vscodeError = "";
    openingInVscode = true;
    try {
      await openInVscode(trimmedPath);
    } catch (err) {
      if (
        !disposed &&
        reqSeq === vscodeActionSeq &&
        project?.id === targetProjectId
      ) {
        vscodeError = resolveActionErrorMessage(
          err,
          "Failed to open project in VS Code.",
        );
      }
    } finally {
      if (!disposed && reqSeq === vscodeActionSeq) {
        openingInVscode = false;
      }
    }
  }

  async function handleDeleteProject() {
    const targetProjectId = project?.id;
    if (!targetProjectId || deletingProject || !onDeleteProject) return;

    const reqSeq = ++deleteReqSeq;
    deleteError = "";
    deletingProject = true;
    try {
      const result = await onDeleteProject(targetProjectId);
      if (reqSeq !== deleteReqSeq || project?.id !== targetProjectId) {
        return;
      }
      if (
        result === false ||
        (result && typeof result === "object" && result.ok === false)
      ) {
        deleteError = resolveActionErrorMessage(
          result,
          "Failed to delete project.",
        );
      }
    } catch (err) {
      if (reqSeq === deleteReqSeq && project?.id === targetProjectId) {
        deleteError = resolveActionErrorMessage(
          err,
          "Failed to delete project.",
        );
      }
    } finally {
      if (reqSeq === deleteReqSeq) {
        deletingProject = false;
      }
    }
  }

  async function assignConnector({
    nextConnectorId,
    currentConnectorId,
    handler,
    nextSeq,
    isCurrentSeq,
    setSaving,
  }) {
    const targetProjectId = project?.id;
    const normalizedNext = nextConnectorId || null;
    const normalizedCurrent = currentConnectorId || null;
    if (!targetProjectId || normalizedNext === normalizedCurrent || !handler) {
      return;
    }

    const reqSeq = nextSeq();
    connectorError = "";
    setSaving(true);
    try {
      const result = await handler(targetProjectId, normalizedNext);
      if (!isCurrentSeq(reqSeq) || project?.id !== targetProjectId) {
        return;
      }
      if (result && typeof result === "object" && result.ok === false) {
        connectorError = resolveActionErrorMessage(
          result,
          "Failed to save connector assignment.",
        );
      }
    } catch (err) {
      if (isCurrentSeq(reqSeq) && project?.id === targetProjectId) {
        connectorError = resolveActionErrorMessage(
          err,
          "Failed to save connector assignment.",
        );
      }
    } finally {
      if (isCurrentSeq(reqSeq)) {
        setSaving(false);
      }
    }
  }

  function handleIssueTabGeneratingChange(tabId, isGenerating) {
    generatingIssueTabs = setIssueTabGenerating(
      generatingIssueTabs,
      tabId,
      isGenerating,
    );
  }

  async function handleCloseTab(tabId) {
    generatingIssueTabs = clearIssueTabGenerating(generatingIssueTabs, tabId);
    terminalsStore.closeTab(tabId);
  }

  async function handleCreateNewSpec(tabId, input) {
    const targetProjectId = project?.id ?? null;
    savingNewSpec = true;
    try {
      await onCreateIssueSpec?.(input);
      if (disposed) return;
      terminalsStore.closeTab(tabId);
      if (targetProjectId != null) {
        terminalsStore.selectProjectTab(targetProjectId, PROJECT_SPECS_TAB_ID);
      }
    } finally {
      if (!disposed) {
        savingNewSpec = false;
      }
    }
  }

  async function handleDeleteSpec(specId) {
    const matchingTabs = issueTabs.filter((tab) => tab.specId === specId);
    for (const tab of matchingTabs) {
      generatingIssueTabs = clearIssueTabGenerating(
        generatingIssueTabs,
        tab.id,
      );
      await terminalsStore.cancelIssueTabGeneration(tab.id);
    }
    const deleted = await onDeleteIssueSpec?.(specId);
    if (
      deleted === false ||
      (deleted && typeof deleted === "object" && deleted.ok === false)
    ) {
      return deleted;
    }
    terminalsStore.removeProjectIssueTabsForSpec(specId);
    return deleted ?? true;
  }
</script>

<div
  class={!isTerminalTabActive
    ? "flex min-h-0 flex-1 flex-col overflow-hidden"
    : "flex shrink-0 flex-col"}
  data-testid="project-page"
>
  <ProjectHeader
    {project}
    {info}
    {localBranches}
    {pullStatus}
    {checkingSync}
    {switchingBranch}
    {pullingBranch}
    {gitActionError}
    {deletingProject}
    {deleteError}
    {vscodeAvailable}
    {openingInVscode}
    {vscodeError}
    {onBack}
    {onOpenWorkflows}
    {onOpenFolder}
    onOpenInVscode={handleOpenInVscode}
    onSwitchBranch={handleBranchSwitch}
    onPullBranch={handlePullClick}
    onDeleteProject={handleDeleteProject}
  />

  <TaskTabBar
    {tabs}
    {extraTabs}
    activeTabId={effectiveActiveTabId}
    overviewTabId={DEFAULT_TAB_ID}
    {canOpenTerminal}
    {newTabMenuItems}
    ariaLabel="Project tabs"
    onSelectTab={(tabId) => {
      terminalsStore.selectProjectTab(project.id, tabId);
      if (tabId === PROJECT_ARCHIVED_TAB_ID && archivedError && project?.id) {
        fetchArchivedTasks(project.id);
      }
    }}
    onCloseTab={handleCloseTab}
    onNewTerminal={() => terminalsStore.openProjectTerminalTab(project)}
  />

  {#if activeTabById[PROJECT_ISSUES_TAB_ID]}
    <ProjectIssuesTab
      {project}
      {tasks}
      {connectorStatus}
      {resolvedGithubAccount}
      {onOpenTask}
      onRunWorkflow={(issue) => onRunWorkflowForIssue?.(project, issue)}
      {onOpenSettings}
      {detectGithubRepo}
      {loadGithubIssues}
      {loadJiraIssues}
    />
  {:else if activeTabById[PROJECT_SPECS_TAB_ID]}
    <ProjectSpecsTab
      {project}
      specs={issueSpecs}
      loading={issueSpecsLoading}
      error={issueSpecsError}
      {connectorStatus}
      {githubAccounts}
      {detectedAgents}
      {agentModels}
      onNewTask={(spec) => terminalsStore.openProjectIssueTab(project, spec)}
      onCreateSpec={onCreateIssueSpec}
      onUpdateSpec={onUpdateIssueSpec}
      onDeleteSpec={handleDeleteSpec}
      {onOpenSettings}
    />
  {:else if activeTabById[PROJECT_ARCHIVED_TAB_ID]}
    <ProjectArchivedTab
      items={archivedTasks}
      loading={archivedLoading}
      error={archivedError}
      {now}
      {onOpenTask}
      onRetry={() => project?.id && fetchArchivedTasks(project.id)}
    />
  {:else if activeTabById[PROJECT_SETTINGS_TAB_ID]}
    <ProjectSettingsTab
      {project}
      issueSource={info.issueSource}
      jiraJql={info.jiraJql}
      {githubAccounts}
      {slackAccounts}
      {savingIssueSource}
      {issueSourceError}
      {savingJiraJql}
      {jiraJqlError}
      {savingGithub}
      {savingSlack}
      {connectorError}
      onIssueSourceChange={handleIssueSourceChange}
      onJiraJqlSave={handleJiraJqlSave}
      onAssignGithubAccount={(nextId) =>
        assignConnector({
          nextConnectorId: nextId,
          currentConnectorId: project?.github_connector_id ?? null,
          handler: onAssignGithubAccount,
          nextSeq: () => ++githubSaveSeq,
          isCurrentSeq: (seq) => seq === githubSaveSeq,
          setSaving: (val) => {
            savingGithub = val;
          },
        })}
      onAssignSlackAccount={(nextId) =>
        assignConnector({
          nextConnectorId: nextId,
          currentConnectorId: project?.slack_connector_id ?? null,
          handler: onAssignSlackAccount,
          nextSeq: () => ++slackSaveSeq,
          isCurrentSeq: (seq) => seq === slackSaveSeq,
          setSaving: (val) => {
            savingSlack = val;
          },
        })}
      {onOpenSettings}
    />
  {:else if activeTabById[DEFAULT_TAB_ID]}
    <div
      class="min-h-0 flex-1 overflow-y-auto px-ui-8 py-ui-6"
      role="tabpanel"
      data-testid="project-overview-panel"
    >
      <div class="mx-auto max-w-4xl">
        <section
          class="rounded-ui-xl border border-border-subtle bg-surface-subtle p-ui-6"
        >
          <h2 class="text-ui-sm font-semibold text-text-strong">
            Project Overview
          </h2>
          <p class="mt-ui-1 text-ui-xs text-text-muted">
            Open workflows to configure task automation, or launch terminal
            sessions in this project directory from the tab bar.
          </p>
        </section>
      </div>
    </div>
  {/if}

  {#each issueTabs as issueTab (issueTab.id)}
    {@const resolvedSpec =
      issueSpecs.find((s) => s.id === issueTab.specId) ?? null}
    {#if resolvedSpec}
      {@const isTabActive = Boolean(activeTabById[issueTab.id])}
      <div
        class="min-h-0 flex-1 overflow-hidden"
        class:hidden={!isTabActive}
        role="tabpanel"
        data-testid="project-issue-spec-panel"
        data-tab-id={issueTab.id}
        data-spec-id={resolvedSpec.id}
      >
        <IssueSpecRunner
          spec={resolvedSpec}
          {project}
          tabId={issueTab.id}
          tabStore={terminalsStore}
          {atlassianConnected}
          {atlassianHasWriteScope}
          {githubConnected}
          onGeneratingChange={(isGenerating) =>
            handleIssueTabGeneratingChange(issueTab.id, isGenerating)}
          {onOpenSettings}
          {onIssueCreated}
        />
      </div>
    {/if}
  {/each}

  {#each newSpecTabs as newSpecTab (newSpecTab.id)}
    {@const isTabActive = Boolean(activeTabById[newSpecTab.id])}
    <div
      class="min-h-0 flex-1 overflow-hidden"
      class:hidden={!isTabActive}
      role="tabpanel"
      data-testid="project-new-spec-panel"
      data-tab-id={newSpecTab.id}
    >
      <IssueSpecEditor
        projects={project ? [project] : []}
        lockedProject={project}
        {detectedAgents}
        {agentModels}
        {atlassianConnected}
        {atlassianHasWriteScope}
        {githubConnected}
        saving={savingNewSpec}
        {detectGithubRepo}
        onSave={(input) => handleCreateNewSpec(newSpecTab.id, input)}
        onCancel={() => handleCloseTab(newSpecTab.id)}
        {onOpenSettings}
      />
    </div>
  {/each}
</div>
