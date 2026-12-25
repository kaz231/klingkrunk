<script>
  import { onDestroy, onMount, untrack } from "svelte";
  import {
    getAtlassianIssue,
    getGithubIssue,
    getGithubIssueSubtasks,
    isConnectorConnected,
    searchAtlassianIssues,
    searchGithubIssues,
  } from "$lib/features/connectors";
  import {
    createProjectNote,
    deleteProjectNote,
    detectProjectGithubRepo,
    listProjectNotes,
    updateProjectNote,
  } from "../api.js";
  import {
    formatGithubRepoUrl,
    parseGithubRepoPair,
  } from "$lib/shared/utils/issueHosting.js";
  import { listProjectArchivedTasks } from "$lib/features/tasks";
  import {
    detectCodingAgents,
    listCodingAgentModels,
    listProjectWorkflows,
  } from "$lib/features/workflows";
  import {
    createGuardedAction,
    resolveActionErrorMessage,
  } from "$lib/shared/utils/asyncAction.js";
  import { loadCodingAgentsAndModels } from "$lib/shared/utils/codingAgents.js";
  import { ProjectName } from "../projectName.js";
  import { IssueSpecEditor, IssueSpecRunner } from "$lib/features/issue-specs";
  import ProjectArchivedTab from "./ProjectArchivedTab.svelte";
  import ProjectHeader from "./ProjectHeader.svelte";
  import ProjectIssuesTab from "./ProjectIssuesTab.svelte";
  import ProjectNotesTab from "./ProjectNotesTab.svelte";
  import ProjectSettingsTab from "./ProjectSettingsTab.svelte";
  import ProjectSpecsTab from "./ProjectSpecsTab.svelte";
  import {
    createTerminalsStore,
    DEFAULT_TAB_ID,
    getTerminalsContext,
    TaskTabBar,
  } from "$lib/features/terminals";
  import {
    PROJECT_ARCHIVED_TAB_ID,
    PROJECT_ISSUES_TAB_ID,
    PROJECT_NOTES_TAB_ID,
    PROJECT_SETTINGS_TAB_ID,
    PROJECT_SPECS_TAB_ID,
    buildProjectExtraTabs,
    buildProjectNewTabMenuItems,
    buildProjectPageInfo,
    canPullProjectBranch,
    clearIssueTabGenerating,
    enrichProjectTabs,
    prepareArchivedTasks,
    resolveProjectActiveTabs,
    resolveProjectGithubConnector,
    setIssueTabGenerating,
  } from "../projectPageHelpers.js";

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
    onRenameProject,
    onUpdateIssueSource,
    onUpdateJiraJql,
    onUpdateOrchestratorSettings,
    onAssignGithubAccount,
    onAssignSlackAccount,
    onDeleteProject,
    onRefreshGitState,
    onSwitchBranch,
    onPullBranch,
    onOpenTask,
    onRunWorkflowForIssue,
    onRunOrchestratorForIssue,
    onCreateIssueSpec,
    onUpdateIssueSpec,
    onDeleteIssueSpec,
    onOpenSettings,
    onIssueCreated,
    onIssueUpdated,
    onRefineNoChanges,
    loadArchivedTasks = listProjectArchivedTasks,
    loadProjectWorkflows = listProjectWorkflows,
    loadProjectNotes = listProjectNotes,
    createProjectNote: createProjectNoteFn = createProjectNote,
    updateProjectNote: updateProjectNoteFn = updateProjectNote,
    deleteProjectNote: deleteProjectNoteFn = deleteProjectNote,
    detectGithubRepo = detectProjectGithubRepo,
    loadGithubIssues = searchGithubIssues,
    loadGithubIssueSubtasks = getGithubIssueSubtasks,
    loadGithubIssueDetail = getGithubIssue,
    loadJiraIssues = searchAtlassianIssues,
    loadJiraIssueDetail = getAtlassianIssue,
    checkVscodeAvailable = undefined,
    openInVscode = undefined,
    openExternal = undefined,
    openFileInVscode = undefined,
    revealFileInFinder = undefined,
  } = $props();

  const contextTerminalsStore = getTerminalsContext();
  const terminalsStore = contextTerminalsStore ?? createTerminalsStore();
  let disposed = false;
  onDestroy(() => {
    disposed = true;
    githubRepoReqSeq += 1;
    if (!contextTerminalsStore) {
      terminalsStore.destroy();
    }
  });

  let savingProjectName = $state(false);
  let projectNameError = $state("");
  let savingIssueSource = $state(false);
  let issueSourceError = $state("");
  let savingJiraJql = $state(false);
  let jiraJqlError = $state("");
  let savingOrchestratorSettings = $state(false);
  let orchestratorSettingsError = $state("");
  let projectWorkflows = $state([]);
  let loadingProjectWorkflows = $state(false);
  let loadedWorkflowsProjectId = $state(null);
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
  let githubRepo = $state(null);
  let openingGithubRepo = $state(false);
  let githubRepoError = $state("");
  let startingOrchestratorKey = $state(null);
  let orchestratorError = $state("");

  onMount(() => {
    if (typeof checkVscodeAvailable === "function") {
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
    }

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
  let lastDetectedGithubPath = "";
  let archivedReqSeq = 0;
  let workflowsReqSeq = 0;
  let githubRepoReqSeq = 0;

  const projectActionBase = {
    isDisposed: () => disposed,
    getScopeKey: () => project?.id ?? null,
  };
  const projectNameAction = createGuardedAction({
    ...projectActionBase,
    setBusy: (val) => {
      savingProjectName = val;
    },
    setError: (msg) => {
      projectNameError = msg;
    },
    fallbackError: "Failed to rename project.",
  });
  const issueSourceAction = createGuardedAction({
    ...projectActionBase,
    setBusy: (val) => {
      savingIssueSource = val;
    },
    setError: (msg) => {
      issueSourceError = msg;
    },
  });
  const jiraJqlAction = createGuardedAction({
    ...projectActionBase,
    setBusy: (val) => {
      savingJiraJql = val;
    },
    setError: (msg) => {
      jiraJqlError = msg;
    },
    fallbackError: "Failed to save Jira JQL query.",
  });
  const orchestratorSettingsAction = createGuardedAction({
    ...projectActionBase,
    setBusy: (val) => {
      savingOrchestratorSettings = val;
    },
    setError: (msg) => {
      orchestratorSettingsError = msg;
    },
    fallbackError: "Failed to save orchestrator settings.",
  });
  const githubConnectorAction = createGuardedAction({
    ...projectActionBase,
    setBusy: (val) => {
      savingGithub = val;
    },
    setError: (msg) => {
      connectorError = msg;
    },
    fallbackError: "Failed to save connector assignment.",
    checkResultFailure: true,
  });
  const slackConnectorAction = createGuardedAction({
    ...projectActionBase,
    setBusy: (val) => {
      savingSlack = val;
    },
    setError: (msg) => {
      connectorError = msg;
    },
    fallbackError: "Failed to save connector assignment.",
    checkResultFailure: true,
  });
  const deleteAction = createGuardedAction({
    ...projectActionBase,
    setBusy: (val) => {
      deletingProject = val;
    },
    setError: (msg) => {
      deleteError = msg;
    },
    fallbackError: "Failed to delete project.",
    checkResultFailure: true,
  });
  const gitAction = createGuardedAction({
    ...projectActionBase,
    setBusy: (val) => {
      if (!val) {
        switchingBranch = false;
        pullingBranch = false;
      }
    },
    setError: (msg) => {
      gitActionError = msg;
    },
  });
  const vscodeAction = createGuardedAction({
    ...projectActionBase,
    setBusy: (val) => {
      openingInVscode = val;
    },
    setError: (msg) => {
      vscodeError = msg;
    },
    fallbackError: "Failed to open project in VS Code.",
  });
  const githubRepoAction = createGuardedAction({
    ...projectActionBase,
    setBusy: (val) => {
      openingGithubRepo = val;
    },
    setError: (msg) => {
      githubRepoError = msg;
    },
    fallbackError: "Failed to open GitHub repository.",
  });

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
  let issuesRefresh = $derived(
    terminalsStore.getProjectIssuesRefresh?.(project?.id ?? null) ?? null,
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

  async function fetchProjectWorkflows(targetProjectId) {
    if (!targetProjectId) return;
    const reqSeq = ++workflowsReqSeq;
    loadingProjectWorkflows = true;
    try {
      const list = await loadProjectWorkflows(targetProjectId);
      if (
        disposed ||
        reqSeq !== workflowsReqSeq ||
        project?.id !== targetProjectId
      ) {
        return;
      }
      projectWorkflows = Array.isArray(list) ? list : [];
      loadedWorkflowsProjectId = targetProjectId;
    } catch {
      if (
        disposed ||
        reqSeq !== workflowsReqSeq ||
        project?.id !== targetProjectId
      ) {
        return;
      }
      projectWorkflows = [];
    } finally {
      if (
        !disposed &&
        reqSeq === workflowsReqSeq &&
        project?.id === targetProjectId
      ) {
        loadingProjectWorkflows = false;
      }
    }
  }

  async function fetchProjectGithubRepo(targetPath) {
    if (!targetPath) {
      githubRepo = null;
      return;
    }
    const reqSeq = ++githubRepoReqSeq;
    githubRepo = null;
    try {
      const detected = await detectGithubRepo(targetPath);
      if (disposed || reqSeq !== githubRepoReqSeq || info.path !== targetPath) {
        return;
      }
      const parsed = parseGithubRepoPair(detected);
      githubRepo = parsed ? [parsed.owner, parsed.repo] : null;
    } catch {
      if (disposed || reqSeq !== githubRepoReqSeq || info.path !== targetPath) {
        return;
      }
      githubRepo = null;
    }
  }

  $effect(() => {
    const projectId = project?.id ?? null;
    if (projectId !== lastProjectId) {
      lastProjectId = projectId;
      lastGitRefreshProjectId = null;
      projectNameAction.reset();
      issueSourceAction.reset();
      jiraJqlAction.reset();
      orchestratorSettingsAction.reset();
      githubConnectorAction.reset();
      slackConnectorAction.reset();
      deleteAction.reset();
      gitAction.reset();
      vscodeAction.reset();
      githubRepoAction.reset();
      archivedReqSeq += 1;
      workflowsReqSeq += 1;
      archivedTasks = [];
      archivedLoading = false;
      archivedError = "";
      loadedArchivedProjectId = null;
      projectWorkflows = [];
      loadingProjectWorkflows = false;
      loadedWorkflowsProjectId = null;
      generatingIssueTabs = {};
      savingNewSpec = false;
      startingOrchestratorKey = null;
      orchestratorError = "";
    }
    const projectPath = info.path;
    if (!projectPath) {
      lastDetectedGithubPath = "";
      githubRepoReqSeq += 1;
      githubRepo = null;
      githubRepoAction.reset();
    } else if (projectPath !== lastDetectedGithubPath) {
      lastDetectedGithubPath = projectPath;
      githubRepoAction.reset();
      untrack(() => {
        fetchProjectGithubRepo(projectPath);
      });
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
    if (
      activeTabById[PROJECT_SETTINGS_TAB_ID] &&
      projectId !== null &&
      loadedWorkflowsProjectId !== projectId &&
      !untrack(() => loadingProjectWorkflows)
    ) {
      untrack(() => {
        fetchProjectWorkflows(projectId);
      });
    }
  });

  async function handleProjectNameSave(nextName) {
    const targetProjectId = project?.id;
    const normalizedNext = ProjectName.parse(nextName);
    const currentName = ProjectName.normalize(project?.name);
    if (!targetProjectId || !normalizedNext || normalizedNext === currentName) {
      return;
    }
    await projectNameAction.run(() =>
      onRenameProject?.(targetProjectId, normalizedNext),
    );
  }

  async function handleIssueSourceChange(nextSource) {
    const targetProjectId = project?.id;
    if (!targetProjectId || nextSource === info.issueSource) return;
    await issueSourceAction.run(() =>
      onUpdateIssueSource?.(targetProjectId, nextSource),
    );
  }

  async function handleJiraJqlSave(nextJql) {
    const targetProjectId = project?.id;
    const normalizedNext = typeof nextJql === "string" ? nextJql.trim() : "";
    if (!targetProjectId || normalizedNext === info.jiraJql) return;
    await jiraJqlAction.run(() =>
      onUpdateJiraJql?.(targetProjectId, normalizedNext),
    );
  }

  async function handleOrchestratorSettingsChange(nextSettings) {
    const targetProjectId = project?.id;
    if (!targetProjectId || !onUpdateOrchestratorSettings) return;
    await orchestratorSettingsAction.run(() =>
      onUpdateOrchestratorSettings(targetProjectId, nextSettings),
    );
  }

  async function handleBranchSwitch(nextBranch) {
    const targetProject = project;
    if (!targetProject?.id || !nextBranch || isGitActionRunning) return;
    await gitAction.run(() => onSwitchBranch?.(targetProject, nextBranch), {
      setBusy: (val) => {
        switchingBranch = val;
      },
    });
  }

  async function handlePullClick() {
    const targetProject = project;
    if (
      !targetProject?.id ||
      isGitActionRunning ||
      !canPullProjectBranch(pullStatus, { checkingSync })
    ) {
      return;
    }
    await gitAction.run(() => onPullBranch?.(targetProject), {
      setBusy: (val) => {
        pullingBranch = val;
      },
    });
  }

  async function handleOpenInVscode(targetPath) {
    const trimmedPath = typeof targetPath === "string" ? targetPath.trim() : "";
    if (!trimmedPath || openingInVscode || typeof openInVscode !== "function") {
      return;
    }
    await vscodeAction.run(() => openInVscode(trimmedPath));
  }

  async function handleOpenGithubRepo(repo = githubRepo) {
    const url = formatGithubRepoUrl(repo);
    if (!url || openingGithubRepo || typeof openExternal !== "function") {
      return;
    }
    await githubRepoAction.run(() => openExternal(url));
  }

  async function handleDeleteProject() {
    const targetProjectId = project?.id;
    if (!targetProjectId || deletingProject || !onDeleteProject) return;
    await deleteAction.run(() => onDeleteProject(targetProjectId));
  }

  async function assignConnector({
    action,
    nextConnectorId,
    currentConnectorId,
    handler,
  }) {
    const targetProjectId = project?.id;
    const normalizedNext = nextConnectorId || null;
    const normalizedCurrent = currentConnectorId || null;
    if (!targetProjectId || normalizedNext === normalizedCurrent || !handler) {
      return;
    }
    await action.run(() => handler(targetProjectId, normalizedNext));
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

  async function handleRunOrchestrator(groupedItem) {
    const targetProject = project;
    const issueKey = groupedItem?.key ?? null;
    if (!targetProject?.id || !issueKey || !onRunOrchestratorForIssue) return;
    orchestratorError = "";
    startingOrchestratorKey = issueKey;
    try {
      await onRunOrchestratorForIssue(targetProject, groupedItem);
    } catch (err) {
      if (!disposed && project?.id === targetProject.id) {
        orchestratorError = resolveActionErrorMessage(err);
      }
    } finally {
      if (!disposed && startingOrchestratorKey === issueKey) {
        startingOrchestratorKey = null;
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
    {githubRepo}
    {openingGithubRepo}
    {githubRepoError}
    {onBack}
    {onOpenWorkflows}
    {onOpenFolder}
    onOpenInVscode={typeof openInVscode === "function"
      ? handleOpenInVscode
      : undefined}
    onOpenGithubRepo={typeof openExternal === "function"
      ? handleOpenGithubRepo
      : undefined}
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
      {issueSpecs}
      {connectorStatus}
      {resolvedGithubAccount}
      {orchestratorError}
      {startingOrchestratorKey}
      refreshTrigger={issuesRefresh?.seq ?? 0}
      createdIssues={issuesRefresh?.createdIssues ?? []}
      onCreatedIssuesIndexed={(keys) =>
        project?.id &&
        terminalsStore.clearIndexedProjectCreatedIssues?.(project.id, keys)}
      {onOpenTask}
      onRunWorkflow={(issue) => onRunWorkflowForIssue?.(project, issue)}
      onRunOrchestrator={handleRunOrchestrator}
      {onOpenSettings}
      onOpenSpecs={() =>
        project?.id &&
        terminalsStore.selectProjectTab(project.id, PROJECT_SPECS_TAB_ID)}
      {onRefineNoChanges}
      onStartIssueEdit={({ spec, editIssue, refinedDraft }) =>
        terminalsStore.openProjectRefineIssueTab(
          project,
          spec,
          editIssue,
          refinedDraft,
        )}
      {detectGithubRepo}
      {loadGithubIssues}
      {loadGithubIssueSubtasks}
      {loadGithubIssueDetail}
      {loadJiraIssues}
      {loadJiraIssueDetail}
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
  {:else if activeTabById[PROJECT_NOTES_TAB_ID]}
    <ProjectNotesTab
      {project}
      {issueSpecs}
      {now}
      loadNotes={loadProjectNotes}
      createNote={createProjectNoteFn}
      updateNote={updateProjectNoteFn}
      deleteNote={deleteProjectNoteFn}
      onCreateDraftTask={(spec, note) =>
        terminalsStore.openProjectIssueTab(project, spec, {
          initialDescription: note?.content ?? "",
        })}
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
      projectName={ProjectName.normalize(project?.name)}
      issueSource={info.issueSource}
      jiraJql={info.jiraJql}
      {githubAccounts}
      {slackAccounts}
      workflows={projectWorkflows}
      loadingWorkflows={loadingProjectWorkflows}
      {agentModels}
      {savingProjectName}
      {projectNameError}
      {savingIssueSource}
      {issueSourceError}
      {savingJiraJql}
      {jiraJqlError}
      {savingOrchestratorSettings}
      {orchestratorSettingsError}
      {savingGithub}
      {savingSlack}
      {connectorError}
      onProjectNameSave={handleProjectNameSave}
      onIssueSourceChange={handleIssueSourceChange}
      onJiraJqlSave={handleJiraJqlSave}
      onOrchestratorSettingsChange={handleOrchestratorSettingsChange}
      onAssignGithubAccount={(nextId) =>
        assignConnector({
          action: githubConnectorAction,
          nextConnectorId: nextId,
          currentConnectorId: project?.github_connector_id ?? null,
          handler: onAssignGithubAccount,
        })}
      onAssignSlackAccount={(nextId) =>
        assignConnector({
          action: slackConnectorAction,
          nextConnectorId: nextId,
          currentConnectorId: project?.slack_connector_id ?? null,
          handler: onAssignSlackAccount,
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
          githubAccount={resolvedGithubAccount}
          {checkVscodeAvailable}
          {openFileInVscode}
          {revealFileInFinder}
          onGeneratingChange={(isGenerating) =>
            handleIssueTabGeneratingChange(issueTab.id, isGenerating)}
          {onOpenSettings}
          {onIssueCreated}
          {onIssueUpdated}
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
