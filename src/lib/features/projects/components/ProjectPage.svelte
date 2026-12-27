<script lang="ts">
  import { onDestroy, onMount, untrack } from "svelte";
  import {
    getAtlassianIssue,
    getGithubIssue,
    getGithubIssueSubtasks,
    isConnectorConnected,
    searchAtlassianIssues,
    searchGithubIssues,
    type GetGithubIssueParams,
    type GithubAccountStatus,
    type GithubIssueDetail,
    type GithubIssueSummary,
    type JiraIssueDetail,
    type JiraIssueSummary,
    type SlackAccountStatus,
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
    type GithubOwnerRepo,
    type IssueHosting,
  } from "$lib/shared/utils/issueHosting.js";
  import {
    listProjectArchivedTasks,
    type ArchivedProjectTask,
  } from "$lib/features/tasks";
  import {
    detectCodingAgents,
    listCodingAgentModels,
    listProjectWorkflows,
  } from "$lib/features/workflows";
  import {
    createGuardedAction,
    resolveActionErrorMessage,
  } from "$lib/shared/utils/asyncAction.js";
  import {
    loadCodingAgentsAndModels,
    type DetectedCodingAgent,
    type DynamicModelsByAgent,
  } from "$lib/shared/utils/codingAgents.js";
  import { ProjectName } from "../projectName.js";
  import {
    IssueSpecEditor,
    IssueSpecRunner,
    type CreatedIssueForSpecResult,
    type FetchIssueDetailsForRefinementIssue,
    type IssueSpecInput,
    type UpdatedIssueForSpecResult,
  } from "$lib/features/issue-specs";
  import ProjectArchivedTab from "./ProjectArchivedTab.svelte";
  import ProjectHeader from "./ProjectHeader.svelte";
  import ProjectIssuesTab from "./ProjectIssuesTab.svelte";
  import ProjectNotesTab from "./ProjectNotesTab.svelte";
  import ProjectSettingsTab, {
    type ProjectWorkflowOption,
  } from "./ProjectSettingsTab.svelte";
  import ProjectSpecsTab, {
    type ProjectSpecItem,
  } from "./ProjectSpecsTab.svelte";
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
    type CreatedProjectIssueInput,
    type FormattedArchivedTaskItem,
    type FormattedProjectIssueItem,
    type GroupedProjectIssueItem,
    type TaskMatchList,
  } from "../projectPageHelpers.js";
  import type {
    LoadGithubIssuesParams,
    LoadGithubIssueSubtasksParams,
    ProjectIssuesConnectorStatus,
  } from "../state/projectIssuesController.svelte.js";
  import type {
    GitInfo,
    Project,
    ProjectNote,
    ProjectOrchestratorSettings,
    PullStatus,
  } from "../types.js";

  interface Props {
    project: Project;
    gitInfo?: GitInfo | null;
    localBranches?: string[];
    pullStatus?: PullStatus | null;
    checkingSync?: boolean;
    now?: number;
    tasks?: TaskMatchList;
    issueSpecs?: readonly ProjectSpecItem[];
    issueSpecsLoading?: boolean;
    issueSpecsError?: string;
    connectorStatus?: ProjectIssuesConnectorStatus | null;
    githubAccounts?: readonly GithubAccountStatus[];
    slackAccounts?: readonly SlackAccountStatus[];
    onBack?: () => void;
    onOpenWorkflows?: (project: Project | null) => void;
    onOpenFolder?: (path: string) => void;
    onRenameProject?: (
      projectId: number,
      name: string,
    ) => Promise<unknown> | unknown;
    onUpdateIssueSource?: (
      projectId: number,
      issueSource: IssueHosting,
    ) => Promise<unknown> | unknown;
    onUpdateJiraJql?: (
      projectId: number,
      jiraJql: string,
    ) => Promise<unknown> | unknown;
    onUpdateOrchestratorSettings?: (
      projectId: number,
      settings: ProjectOrchestratorSettings,
    ) => Promise<unknown> | unknown;
    onAssignGithubAccount?: (
      projectId: number,
      connectorId: string | null,
    ) => Promise<unknown> | unknown;
    onAssignSlackAccount?: (
      projectId: number,
      connectorId: string | null,
    ) => Promise<unknown> | unknown;
    onDeleteProject?: (projectId: number) => Promise<unknown> | unknown;
    onRefreshGitState?: (project: Project) => void;
    onSwitchBranch?: (
      project: Project,
      branch: string,
    ) => Promise<unknown> | unknown;
    onPullBranch?: (project: Project) => Promise<unknown> | unknown;
    onOpenTask?: (taskId: number | null) => void;
    onRunWorkflowForIssue?: (
      project: Project,
      issue: FormattedProjectIssueItem["issue"],
    ) => void;
    onRunOrchestratorForIssue?: (
      project: Project,
      groupedItem: GroupedProjectIssueItem<FormattedProjectIssueItem>,
    ) => Promise<unknown> | unknown;
    onCreateIssueSpec?: (input: IssueSpecInput) => Promise<unknown> | unknown;
    onUpdateIssueSpec?: (
      specId: number,
      input: IssueSpecInput,
    ) => Promise<unknown> | unknown;
    onDeleteIssueSpec?: (specId: number) => Promise<unknown> | unknown;
    onOpenSettings?: () => void;
    onRefineNoChanges?: (payload: {
      issueKey: string;
      issue: FetchIssueDetailsForRefinementIssue;
    }) => void;
    onIssueCreated?: (payload: CreatedIssueForSpecResult) => void;
    onIssueUpdated?: (payload: UpdatedIssueForSpecResult) => void;
    loadArchivedTasks?: (projectId: number) => Promise<ArchivedProjectTask[]>;
    loadProjectWorkflows?: (
      projectId: number,
    ) => Promise<ProjectWorkflowOption[]>;
    loadProjectNotes?: (projectId: number) => Promise<ProjectNote[]>;
    createProjectNote?: (
      projectId: number,
      content: string,
    ) => Promise<ProjectNote>;
    updateProjectNote?: (
      noteId: number,
      content: string,
    ) => Promise<ProjectNote>;
    deleteProjectNote?: (noteId: number) => Promise<void>;
    detectGithubRepo?: (path: string) => Promise<[string, string] | null>;
    loadGithubIssues?: (
      params: LoadGithubIssuesParams,
    ) => Promise<GithubIssueSummary[]>;
    loadGithubIssueSubtasks?: (
      params: LoadGithubIssueSubtasksParams,
    ) => Promise<GithubIssueSummary[]>;
    loadGithubIssueDetail?: (
      params: GetGithubIssueParams,
    ) => Promise<GithubIssueDetail | null>;
    loadJiraIssues?: (
      jql: string,
      maxResults: number,
    ) => Promise<JiraIssueSummary[]>;
    loadJiraIssueDetail?: (issueKey: string) => Promise<JiraIssueDetail | null>;
    checkVscodeAvailable?: (() => Promise<boolean>) | undefined;
    openInVscode?: ((path: string) => Promise<unknown>) | undefined;
    openExternal?: ((url: string) => Promise<unknown>) | undefined;
    openFileInVscode?:
      | ((projectPath: string, relativePath: string) => Promise<unknown>)
      | undefined;
    revealFileInFinder?:
      | ((projectPath: string, relativePath: string) => Promise<unknown>)
      | undefined;
  }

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
    onBack = undefined,
    onOpenWorkflows = undefined,
    onOpenFolder = undefined,
    onRenameProject = undefined,
    onUpdateIssueSource = undefined,
    onUpdateJiraJql = undefined,
    onUpdateOrchestratorSettings = undefined,
    onAssignGithubAccount = undefined,
    onAssignSlackAccount = undefined,
    onDeleteProject = undefined,
    onRefreshGitState = undefined,
    onSwitchBranch = undefined,
    onPullBranch = undefined,
    onOpenTask = undefined,
    onRunWorkflowForIssue = undefined,
    onRunOrchestratorForIssue = undefined,
    onCreateIssueSpec = undefined,
    onUpdateIssueSpec = undefined,
    onDeleteIssueSpec = undefined,
    onOpenSettings = undefined,
    onIssueCreated = undefined,
    onIssueUpdated = undefined,
    onRefineNoChanges = undefined,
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
  }: Props = $props();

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
  let projectWorkflows = $state<ProjectWorkflowOption[]>([]);
  let loadingProjectWorkflows = $state(false);
  let loadedWorkflowsProjectId = $state<number | null>(null);
  let savingGithub = $state(false);
  let savingSlack = $state(false);
  let connectorError = $state("");
  let deletingProject = $state(false);
  let deleteError = $state("");
  let switchingBranch = $state(false);
  let pullingBranch = $state(false);
  let gitActionError = $state("");
  let archivedTasks = $state<FormattedArchivedTaskItem[]>([]);
  let archivedLoading = $state(false);
  let archivedError = $state("");
  let loadedArchivedProjectId = $state<number | null>(null);
  let generatingIssueTabs = $state<Record<string, boolean>>({});
  let detectedAgents = $state<DetectedCodingAgent[]>([]);
  let agentModels = $state<DynamicModelsByAgent>({});
  let savingNewSpec = $state(false);
  let vscodeAvailable = $state(false);
  let openingInVscode = $state(false);
  let vscodeError = $state("");
  let githubRepo = $state<[string, string] | null>(null);
  let openingGithubRepo = $state(false);
  let githubRepoError = $state("");
  let startingOrchestratorKey = $state<string | null>(null);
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
  let lastProjectId: number | null = null;
  let lastGitRefreshProjectId: number | null = null;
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

  async function fetchArchivedTasks(targetProjectId: number): Promise<void> {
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

  async function fetchProjectWorkflows(targetProjectId: number): Promise<void> {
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

  async function fetchProjectGithubRepo(targetPath: string): Promise<void> {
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

  async function handleProjectNameSave(nextName: string): Promise<void> {
    const targetProjectId = project?.id;
    const normalizedNext = ProjectName.parse(nextName);
    const currentName = ProjectName.normalize(project?.name);
    if (!targetProjectId || !normalizedNext || normalizedNext === currentName) {
      return;
    }
    await projectNameAction.run(async () =>
      onRenameProject?.(targetProjectId, normalizedNext),
    );
  }

  async function handleIssueSourceChange(
    nextSource: IssueHosting,
  ): Promise<void> {
    const targetProjectId = project?.id;
    if (!targetProjectId || nextSource === info.issueSource) return;
    await issueSourceAction.run(async () =>
      onUpdateIssueSource?.(targetProjectId, nextSource),
    );
  }

  async function handleJiraJqlSave(nextJql: string): Promise<void> {
    const targetProjectId = project?.id;
    const normalizedNext = typeof nextJql === "string" ? nextJql.trim() : "";
    if (!targetProjectId || normalizedNext === info.jiraJql) return;
    await jiraJqlAction.run(async () =>
      onUpdateJiraJql?.(targetProjectId, normalizedNext),
    );
  }

  async function handleOrchestratorSettingsChange(
    nextSettings: ProjectOrchestratorSettings,
  ): Promise<void> {
    const targetProjectId = project?.id;
    if (!targetProjectId || !onUpdateOrchestratorSettings) return;
    await orchestratorSettingsAction.run(async () =>
      onUpdateOrchestratorSettings(targetProjectId, nextSettings),
    );
  }

  async function handleBranchSwitch(nextBranch: string): Promise<void> {
    const targetProject = project;
    if (!targetProject?.id || !nextBranch || isGitActionRunning) return;
    await gitAction.run(
      async () => onSwitchBranch?.(targetProject, nextBranch),
      {
        setBusy: (val) => {
          switchingBranch = val;
        },
      },
    );
  }

  async function handlePullClick(): Promise<void> {
    const targetProject = project;
    if (
      !targetProject?.id ||
      isGitActionRunning ||
      !canPullProjectBranch(pullStatus, { checkingSync })
    ) {
      return;
    }
    await gitAction.run(async () => onPullBranch?.(targetProject), {
      setBusy: (val) => {
        pullingBranch = val;
      },
    });
  }

  async function handleOpenInVscode(targetPath: string): Promise<void> {
    const trimmedPath = typeof targetPath === "string" ? targetPath.trim() : "";
    if (!trimmedPath || openingInVscode || typeof openInVscode !== "function") {
      return;
    }
    await vscodeAction.run(async () => openInVscode(trimmedPath));
  }

  async function handleOpenGithubRepo(
    repo: GithubOwnerRepo | readonly [string, string] | null = githubRepo,
  ): Promise<void> {
    const url = formatGithubRepoUrl(repo);
    if (!url || openingGithubRepo || typeof openExternal !== "function") {
      return;
    }
    await githubRepoAction.run(async () => openExternal(url));
  }

  async function handleDeleteProject(): Promise<void> {
    const targetProjectId = project?.id;
    if (!targetProjectId || deletingProject || !onDeleteProject) return;
    await deleteAction.run(async () => onDeleteProject(targetProjectId));
  }

  async function assignConnector({
    action,
    nextConnectorId,
    currentConnectorId,
    handler,
  }: {
    action: ReturnType<typeof createGuardedAction>;
    nextConnectorId: string | null;
    currentConnectorId: string | null;
    handler?: (
      projectId: number,
      connectorId: string | null,
    ) => Promise<unknown> | unknown;
  }): Promise<void> {
    const targetProjectId = project?.id;
    const normalizedNext = nextConnectorId || null;
    const normalizedCurrent = currentConnectorId || null;
    if (!targetProjectId || normalizedNext === normalizedCurrent || !handler) {
      return;
    }
    await action.run(async () => handler(targetProjectId, normalizedNext));
  }

  function handleIssueTabGeneratingChange(
    tabId: string,
    isGenerating: boolean,
  ): void {
    generatingIssueTabs = setIssueTabGenerating(
      generatingIssueTabs,
      tabId,
      isGenerating,
    );
  }

  async function handleCloseTab(tabId: string): Promise<void> {
    generatingIssueTabs = clearIssueTabGenerating(generatingIssueTabs, tabId);
    terminalsStore.closeTab(tabId);
  }

  async function handleCreateNewSpec(
    tabId: string,
    input: IssueSpecInput,
  ): Promise<void> {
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

  async function handleRunOrchestrator(
    groupedItem: GroupedProjectIssueItem<FormattedProjectIssueItem>,
  ): Promise<void> {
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

  async function handleDeleteSpec(specId: number): Promise<unknown> {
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
      (deleted &&
        typeof deleted === "object" &&
        "ok" in deleted &&
        deleted.ok === false)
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
      createdIssues={(issuesRefresh?.createdIssues ??
        []) as CreatedProjectIssueInput[]}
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
          onDiscardEdit={undefined}
          onBusyChange={undefined}
          onGeneratingChange={(isGenerating: boolean) =>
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
