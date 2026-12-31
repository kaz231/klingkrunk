import {
  createDesktopCapabilities,
  getShortcutLabel,
  isMacPlatform,
  mountDesktopListeners,
  SHORTCUT_ID,
  type DesktopCapabilities,
} from "$lib/desktop/index.js";
import {
  buildPendingSpecTasks,
  type CreatedIssueForSpecResult,
  type PendingSpecTaskItem,
  type UpdatedIssueForSpecResult,
} from "$lib/features/issue-specs";
import {
  prepareOrchestratorStartPayload,
  type FormattedProjectIssueItem,
  type GitInfo,
  type GroupedProjectIssueItem,
  type OrchestratorStartPayloadItem,
  type Project,
  type ProjectActionResult,
} from "$lib/features/projects";
import { SETTINGS_SECTION, type SettingsSection } from "$lib/features/settings";
import {
  canOpenPrCodeReview,
  RIGHT_SIDEBAR_MODE,
  STEP_TYPE_CREATE_PR,
  STEP_TYPE_PR_REVIEW,
  type StepTelemetry,
  type Task,
  type TaskStep,
  type TasksSidebarTarget,
  type TimelineStepLike,
} from "$lib/features/tasks";
import { setTerminalsContext } from "$lib/features/terminals";
import { isRecord } from "$lib/shared";
import {
  APP_VIEW,
  createProjectNavState,
  navigateProjectBack,
  openProjectDetailNav,
  openProjectWorkflowsNav,
  PROJECT_SUBVIEW,
  resolveProjectNav,
  type ProjectNavState,
  type ResolvedProjectNav,
} from "$lib/shared/state/appViews.js";
import { setRouterContext } from "$lib/shared/state/router.js";
import {
  createRouterStore,
  type RouterStore,
  type RouteTarget,
} from "$lib/shared/state/routerStore.svelte.js";
import {
  buildCreateTaskPrefillFromCreatedIssue,
  buildCreateTaskPrefillFromProjectIssue,
  formatIssueCreatedToast,
  formatIssueNoChangesToast,
  formatIssueUpdatedToast,
  type CreateTaskPrefill,
} from "$lib/shared/utils/issueHosting.js";
import { TOAST_TYPE } from "$lib/ui";
import type { ToastData, ToastType } from "$lib/ui/patterns/ToastBanner.svelte";
import { logger } from "$lib/transport/index.js";
import { createAppStores, type AppStores } from "./appStores.svelte.js";
import { startStartupUpdateCheck } from "./appUpdater.js";

const TOAST_KIND = Object.freeze({
  GITHUB_CREDENTIALS_EXPIRED: "github_credentials_expired",
} as const);

const SIDEBAR_STEP_MODES = new Set<string>([
  RIGHT_SIDEBAR_MODE.LOGS,
  RIGHT_SIDEBAR_MODE.REVIEW,
  RIGHT_SIDEBAR_MODE.PR_REVIEW,
  RIGHT_SIDEBAR_MODE.PR,
]);

export interface AppToast extends ToastData {
  id: number;
  kind?: string;
}

export interface MountShellOptions {
  onProjectSearch: () => void;
}

export interface AppShell {
  readonly desktop: DesktopCapabilities;
  readonly isMac: boolean;
  readonly projectSearchShortcutLabel: string;
  readonly router: RouterStore;
  readonly stores: AppStores;
  readonly now: number;
  readonly activeView: string;
  readonly projectNav: ProjectNavState;
  readonly resolvedProjectNav: ResolvedProjectNav<Project>;
  readonly activeProject: Project | null;
  readonly selectedSidebarProjectId: number | null;
  readonly pendingSpecTasks: PendingSpecTaskItem[];
  readonly selectedTaskGitInfo: GitInfo | null;
  readonly selectedSidebarStepKey: string | null;
  readonly selectedSidebarStep: TaskStep | null;
  readonly selectedSidebarTelemetry: StepTelemetry | null;
  readonly canOpenSelectedPrCodeReview: boolean;
  readonly settingsOpen: boolean;
  readonly settingsSection: SettingsSection;
  readonly githubReconnectOpen: boolean;
  readonly createTaskOpen: boolean;
  readonly createTaskPrefill: CreateTaskPrefill | null;
  taskToDelete: Task | null;
  readonly rightSidebar: TasksSidebarTarget | null;
  readonly prCodeReviewOpen: boolean;
  readonly toast: AppToast | null;
  readonly RIGHT_SIDEBAR_MODE: typeof RIGHT_SIDEBAR_MODE;
  openSettings: (section?: SettingsSection) => void;
  closeSettings: () => void;
  closeGithubReconnect: () => void;
  openCreateTask: () => void;
  closeCreateTask: () => void;
  openCreateTaskForProjectIssue: (
    project: Project,
    issue: FormattedProjectIssueItem["issue"],
  ) => void;
  openProjectsView: () => void;
  openProjectDetail: (projectId: number | null | undefined) => void;
  openProjectWorkflows: (project: Project | null) => void;
  navigateBackFromProject: (clearError?: boolean) => void;
  openPendingSpecTask: (task: PendingSpecTaskItem | null | undefined) => void;
  handleAddProjectFromSidebar: () => Promise<void>;
  openTaskView: (id: number | null | undefined) => void;
  openOrchestratorView: (orchestratorId: number | null | undefined) => void;
  handleRunOrchestratorForIssue: (
    project: Project,
    groupedItem: GroupedProjectIssueItem<FormattedProjectIssueItem>,
  ) => Promise<void>;
  openIssueSpecsView: () => void;
  openPersonasView: () => void;
  handleDeleteProject: (id: number) => Promise<ProjectActionResult>;
  handleDeleteIssueSpec: (id: number) => Promise<boolean>;
  handleIssueCreated: (created: CreatedIssueForSpecResult | unknown) => void;
  handleIssueUpdated: (updated: UpdatedIssueForSpecResult | unknown) => void;
  handleIssueRefineNoChanges: (payload: { issueKey?: string | null }) => void;
  selectStepSidebar: (step: TimelineStepLike) => void;
  selectReviewSidebar: (step: TimelineStepLike) => void;
  selectTaskIssueSidebar: () => void;
  closeRightSidebar: () => void;
  openPrCodeReview: () => void;
  closePrCodeReview: () => void;
  dismissToast: () => void;
  mountShell: (options: MountShellOptions) => () => void;
}

interface IssueToastCandidate {
  hosting: string;
  key: string;
  url?: string | null;
  subtaskCount?: number | null;
  projectId?: number | null;
  number?: number | null;
  repo?: string | null;
  labels?: string[] | null;
  title?: string | null;
}

function asIssueToastCandidate(value: unknown): IssueToastCandidate | null {
  if (!isRecord(value)) return null;
  if (typeof value.hosting !== "string" || typeof value.key !== "string") {
    return null;
  }
  return value as unknown as IssueToastCandidate;
}

function getParamNumber(value: unknown): number | null {
  return typeof value === "number" ? value : null;
}

function getParamString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/**
 * Converts a project navigation state into a router target.
 */
export function toProjectRoute(navState: ProjectNavState): RouteTarget {
  return {
    view: APP_VIEW.PROJECTS,
    params: {
      subview: navState.view,
      projectId: navState.projectId,
      returnTo: navState.returnTo,
    },
  };
}

/**
 * Creates the root application shell controller managing routing, desktop capabilities,
 * root store composition, modal/drawer overlays, and global toast notifications.
 *
 * Must be called synchronously during `App.svelte` component initialization so
 * Svelte contexts (`router` and `terminals`) are bound to the root component.
 */
export function createAppShell(): AppShell {
  let now = $state(Date.now());
  let settingsOpen = $state(false);
  let settingsSection = $state<SettingsSection>(SETTINGS_SECTION.CONNECTORS);
  let githubReconnectOpen = $state(false);
  let createTaskOpen = $state(false);
  let createTaskPrefill = $state<CreateTaskPrefill | null>(null);
  let taskToDelete = $state<Task | null>(null);
  let rightSidebar = $state<TasksSidebarTarget | null>(null);
  let prCodeReviewOpen = $state(false);
  let toast = $state<AppToast | null>(null);
  let toastSeq = 0;

  const desktop = createDesktopCapabilities();
  const isMac = isMacPlatform();
  const projectSearchShortcutLabel = getShortcutLabel(
    SHORTCUT_ID.PROJECT_SEARCH,
    isMac,
  );

  const router = setRouterContext(createRouterStore(APP_VIEW.TASK));
  const activeView = $derived(router.view);
  const projectNav = $derived<ProjectNavState>(
    router.view === APP_VIEW.PROJECTS
      ? {
          view:
            getParamString(router.params.subview) ??
            (router.params.projectId != null
              ? PROJECT_SUBVIEW.WORKFLOWS
              : PROJECT_SUBVIEW.LIST),
          projectId: getParamNumber(router.params.projectId),
          returnTo:
            getParamString(router.params.returnTo) ?? PROJECT_SUBVIEW.LIST,
        }
      : createProjectNavState(),
  );

  function showToast(
    message: string,
    type: ToastType = TOAST_TYPE.SUCCESS,
    extra: Record<string, unknown> = {},
  ): void {
    toast = { id: ++toastSeq, message, type, ...extra };
  }

  function dismissToast(): void {
    toast = null;
  }

  function openSettings(
    section: SettingsSection = SETTINGS_SECTION.CONNECTORS,
  ): void {
    settingsSection = section;
    settingsOpen = true;
  }

  function closeSettings(): void {
    settingsOpen = false;
    settingsSection = SETTINGS_SECTION.CONNECTORS;
  }

  function openCreateTask(): void {
    createTaskOpen = true;
  }

  function closeCreateTask(): void {
    createTaskOpen = false;
    createTaskPrefill = null;
  }

  function openCreateTaskForCreatedIssue(created: IssueToastCandidate): void {
    const prefill = buildCreateTaskPrefillFromCreatedIssue(created);
    if (!prefill) return;
    createTaskPrefill = prefill;
    createTaskOpen = true;
  }

  function openCreateTaskForProjectIssue(
    project: Project,
    issue: FormattedProjectIssueItem["issue"],
  ): void {
    const prefill = buildCreateTaskPrefillFromProjectIssue(project, issue);
    if (!prefill) return;
    createTaskPrefill = prefill;
    createTaskOpen = true;
  }

  function handleIssueCreated(
    createdRaw: CreatedIssueForSpecResult | unknown,
  ): void {
    const created = asIssueToastCandidate(createdRaw);
    if (!created) return;
    const { message, type, ...extra } = formatIssueCreatedToast(created, {
      onRunWorkflow: () => openCreateTaskForCreatedIssue(created),
    });
    showToast(message, type, extra);
  }

  function handleIssueUpdated(
    updatedRaw: UpdatedIssueForSpecResult | unknown,
  ): void {
    const updated = asIssueToastCandidate(updatedRaw);
    if (!updated) return;
    const { message, type, ...extra } = formatIssueUpdatedToast(updated);
    showToast(message, type, extra);
  }

  function handleIssueRefineNoChanges({
    issueKey,
  }: {
    issueKey?: string | null;
  }): void {
    const { message, type } = formatIssueNoChangesToast(issueKey);
    showToast(message, type);
  }

  function handleGithubCredentialsExpired(): void {
    if (githubReconnectOpen) return;
    if (toast?.kind === TOAST_KIND.GITHUB_CREDENTIALS_EXPIRED) return;
    showToast(
      "GitHub MCP credentials expired. Reconnect your account to continue.",
      TOAST_TYPE.ERROR,
      {
        kind: TOAST_KIND.GITHUB_CREDENTIALS_EXPIRED,
        persistent: true,
        actionLabel: "Reconnect",
        onAction: () => {
          githubReconnectOpen = true;
        },
      },
    );
  }

  const stores = createAppStores({
    router,
    onToast: showToast,
    onIssueCreated: handleIssueCreated,
    onIssueUpdated: handleIssueUpdated,
    onGithubCredentialsExpired: handleGithubCredentialsExpired,
    onOpenSidebar: (sidebar) => {
      rightSidebar = sidebar;
    },
    onCloseSidebar: () => {
      rightSidebar = null;
    },
    openDirectoryDialog: desktop.dialogs.openDirectory,
    saveFileDialog: desktop.dialogs.saveFile,
    openProjectFolder: desktop.fileManager.openDirectory,
  });
  const {
    terminalsStore,
    issueSpecsStore,
    orchestratorsStore,
    personasStore,
    projectsStore,
    tasksStore,
    init: initStores,
  } = stores;

  setTerminalsContext(terminalsStore);

  function openProjectsView(): void {
    router.navigate(toProjectRoute(createProjectNavState()), {
      onCommit: () => {
        projectsStore.setProjectErrorMsg("");
      },
    });
  }

  function openProjectDetail(projectId: number | null | undefined): void {
    if (projectId == null) return;
    router.navigate(toProjectRoute(openProjectDetailNav(projectId)), {
      onCommit: () => {
        projectsStore.setProjectErrorMsg("");
      },
    });
  }

  function openProjectWorkflows(project: Project | null): void {
    if (!project) return;
    router.navigate(
      toProjectRoute(
        openProjectWorkflowsNav(project.id, PROJECT_SUBVIEW.DETAIL),
      ),
    );
  }

  function navigateBackFromProject(clearError = false): void {
    router.navigate(toProjectRoute(navigateProjectBack(projectNav)), {
      onCommit: clearError
        ? () => {
            projectsStore.setProjectErrorMsg("");
          }
        : undefined,
    });
  }

  function openPendingSpecTask(
    task: PendingSpecTaskItem | null | undefined,
  ): void {
    if (!task || task.projectId == null || !task.tabId) return;
    terminalsStore.selectProjectTab(task.projectId, task.tabId);
    openProjectDetail(task.projectId);
  }

  async function handleAddProjectFromSidebar(): Promise<void> {
    const project = await projectsStore.handleAddProject();
    if (project) {
      openProjectDetail(project.id);
    } else if (projectsStore.projectErrorMsg) {
      showToast(projectsStore.projectErrorMsg, TOAST_TYPE.ERROR);
    }
  }

  function applyTaskSelection(taskId: number | null | undefined): void {
    const resolvedId =
      taskId != null &&
      (tasksStore.loading || tasksStore.tasks.some((t) => t.id === taskId))
        ? taskId
        : (tasksStore.tasks[0]?.id ?? null);

    if (
      resolvedId !== tasksStore.selectedTaskId &&
      (rightSidebar?.type === RIGHT_SIDEBAR_MODE.LOGS ||
        rightSidebar?.type === RIGHT_SIDEBAR_MODE.REVIEW)
    ) {
      rightSidebar = null;
    }
    if (resolvedId !== tasksStore.selectedTaskId) {
      prCodeReviewOpen = false;
    }
    if (resolvedId != null || tasksStore.tasks.length === 0) {
      tasksStore.selectTask(resolvedId);
    }
    tasksStore.setErrorMsg("");
  }

  function openTaskView(id: number | null | undefined): void {
    router.navigate(
      { view: APP_VIEW.TASK, params: { taskId: id } },
      {
        onCommit: () => {
          applyTaskSelection(id);
        },
      },
    );
  }

  function openOrchestratorView(
    orchestratorId: number | null | undefined,
  ): void {
    if (orchestratorId == null) return;
    router.navigate(
      { view: APP_VIEW.ORCHESTRATOR, params: { orchestratorId } },
      {
        onCommit: () => {
          orchestratorsStore.selectOrchestrator(orchestratorId);
          orchestratorsStore.setErrorMsg("");
          void orchestratorsStore.ensureLoaded(orchestratorId);
        },
      },
    );
  }

  async function handleRunOrchestratorForIssue(
    project: Project,
    groupedItem: GroupedProjectIssueItem<FormattedProjectIssueItem>,
  ): Promise<void> {
    const payload = await prepareOrchestratorStartPayload(
      project,
      groupedItem as unknown as OrchestratorStartPayloadItem,
    );
    const created = await orchestratorsStore.start(payload);
    if (created?.id != null) {
      openOrchestratorView(created.id);
    }
  }

  function openIssueSpecsView(): void {
    if (router.view === APP_VIEW.ISSUE_SPECS) {
      void issueSpecsStore.refresh();
      return;
    }
    router.navigate(APP_VIEW.ISSUE_SPECS);
  }

  function openPersonasView(): void {
    if (router.view === APP_VIEW.PERSONAS) {
      void personasStore.refresh();
      return;
    }
    router.navigate(APP_VIEW.PERSONAS);
  }

  async function handleDeleteProject(id: number): Promise<ProjectActionResult> {
    const result = await projectsStore.handleRemoveProject(id);
    if (result?.ok) {
      void issueSpecsStore.refresh();
      openProjectsView();
    }
    return result;
  }

  async function handleDeleteIssueSpec(id: number): Promise<boolean> {
    const deleted = await issueSpecsStore.remove(id);
    if (deleted) {
      terminalsStore.removeProjectIssueTabsForSpec(id);
    }
    return deleted;
  }

  function selectStepSidebar(step: TimelineStepLike): void {
    if (!step.step_key) return;
    rightSidebar = {
      type:
        step.step_type === STEP_TYPE_PR_REVIEW
          ? RIGHT_SIDEBAR_MODE.PR_REVIEW
          : step.step_type === STEP_TYPE_CREATE_PR
            ? RIGHT_SIDEBAR_MODE.PR
            : RIGHT_SIDEBAR_MODE.LOGS,
      stepKey: step.step_key,
    };
  }

  function selectReviewSidebar(step: TimelineStepLike): void {
    if (!step.step_key) return;
    rightSidebar = {
      type: RIGHT_SIDEBAR_MODE.REVIEW,
      stepKey: step.step_key,
    };
  }

  function selectTaskIssueSidebar(): void {
    rightSidebar = { type: RIGHT_SIDEBAR_MODE.JIRA };
  }

  function closeRightSidebar(): void {
    rightSidebar = null;
  }

  function openPrCodeReview(): void {
    if (canOpenSelectedPrCodeReview) {
      prCodeReviewOpen = true;
    }
  }

  function closePrCodeReview(): void {
    prCodeReviewOpen = false;
  }

  router.afterNavigate(({ from, to }) => {
    if (to.view === APP_VIEW.TASK) {
      applyTaskSelection(
        getParamNumber(to.params.taskId) ?? tasksStore.selectedTaskId,
      );
      return;
    }
    if (to.view === APP_VIEW.PROJECTS) {
      projectsStore.setProjectErrorMsg("");
      return;
    }
    if (
      to.view === APP_VIEW.ISSUE_SPECS &&
      from.view !== APP_VIEW.ISSUE_SPECS
    ) {
      void issueSpecsStore.refresh();
      return;
    }
    if (to.view === APP_VIEW.PERSONAS && from.view !== APP_VIEW.PERSONAS) {
      void personasStore.refresh();
      return;
    }
    if (to.view === APP_VIEW.ORCHESTRATOR) {
      const orchId =
        getParamNumber(to.params.orchestratorId) ??
        orchestratorsStore.selectedOrchestratorId;
      if (orchId != null) {
        orchestratorsStore.selectOrchestrator(orchId);
        void orchestratorsStore.ensureLoaded(orchId);
      }
    }
  });

  const pendingSpecTasks = $derived(
    buildPendingSpecTasks({
      issueTabs: terminalsStore.issueTabs,
      issueTabDrafts: terminalsStore.issueTabDrafts,
      projects: projectsStore.projects,
      issueSpecs: issueSpecsStore.specs,
    }),
  );
  const resolvedProjectNav = $derived(
    resolveProjectNav(projectNav, projectsStore.projects),
  );
  const activeProject = $derived(
    activeView === APP_VIEW.PROJECTS &&
      resolvedProjectNav.view === PROJECT_SUBVIEW.DETAIL
      ? resolvedProjectNav.project
      : null,
  );
  const selectedSidebarProjectId = $derived(
    activeView === APP_VIEW.PROJECTS &&
      (resolvedProjectNav.view === PROJECT_SUBVIEW.DETAIL ||
        resolvedProjectNav.view === PROJECT_SUBVIEW.WORKFLOWS)
      ? (resolvedProjectNav.project?.id ?? null)
      : null,
  );
  const selectedTaskGitInfo = $derived(
    tasksStore.selectedTask
      ? projectsStore.getTaskGitInfo(tasksStore.selectedTask.id)
      : null,
  );
  const selectedSidebarStepKey = $derived(
    rightSidebar && SIDEBAR_STEP_MODES.has(rightSidebar.type)
      ? (rightSidebar.stepKey ?? null)
      : null,
  );
  const selectedSidebarStep = $derived(
    rightSidebar && SIDEBAR_STEP_MODES.has(rightSidebar.type)
      ? rightSidebar.stepKey
        ? (tasksStore.selectedTaskSteps.find(
            (s) => s.step_key === rightSidebar?.stepKey,
          ) ?? null)
        : rightSidebar.type === RIGHT_SIDEBAR_MODE.PR
          ? (tasksStore.selectedTaskSteps.find(
              (s) => s.step_type === STEP_TYPE_CREATE_PR,
            ) ?? null)
          : null
      : null,
  );
  const selectedSidebarTelemetry = $derived(
    (rightSidebar?.type === RIGHT_SIDEBAR_MODE.REVIEW ||
      rightSidebar?.type === RIGHT_SIDEBAR_MODE.LOGS) &&
      rightSidebar.stepKey
      ? (tasksStore.selectedTaskTelemetryByStep[rightSidebar.stepKey] ?? null)
      : null,
  );
  const canOpenSelectedPrCodeReview = $derived(
    canOpenPrCodeReview(
      tasksStore.selectedTask,
      tasksStore.selectedTaskPrDetails,
    ),
  );

  $effect(() => {
    if (prCodeReviewOpen && !canOpenSelectedPrCodeReview) {
      prCodeReviewOpen = false;
    }
  });

  $effect(() => {
    if (router.view !== APP_VIEW.TASK || tasksStore.loading) return;
    const routeTaskId = getParamNumber(router.params.taskId);
    if (tasksStore.selectedTaskId == null) {
      if (routeTaskId != null) {
        router.replace(APP_VIEW.TASK);
      }
      return;
    }
    const routeTaskMissing =
      routeTaskId != null &&
      !tasksStore.tasks.some((t) => t.id === routeTaskId);
    if (routeTaskId == null || routeTaskMissing) {
      router.replace({
        view: APP_VIEW.TASK,
        params: { taskId: tasksStore.selectedTaskId },
      });
    }
  });

  function mountShell({ onProjectSearch }: MountShellOptions): () => void {
    const disposeStores = initStores();
    const e2eBridge = Reflect.get(globalThis, "__SF_E2E__") as
      { navigate?: (target: RouteTarget) => boolean } | undefined;
    if (e2eBridge && typeof e2eBridge === "object") {
      e2eBridge.navigate = (target) => router.navigate(target);
    }

    const timeInterval = setInterval(() => {
      now = Date.now();
    }, 60_000);

    const disposeDesktopListeners = mountDesktopListeners({
      isMac,
      onProjectSearch,
      openExternal: desktop.browser.openUrl,
    });

    const startupUpdater = startStartupUpdateCheck({
      checkForUpdate: () => desktop.updater.check(),
      installAndRelaunch: (update) =>
        desktop.updater.installAndRelaunch(update),
      showToast,
      logWarn: logger.warn,
      logError: logger.error,
    });

    return () => {
      if (e2eBridge && typeof e2eBridge === "object") {
        delete e2eBridge.navigate;
      }
      startupUpdater.dispose();
      disposeDesktopListeners();
      disposeStores();
      router.destroy();
      clearInterval(timeInterval);
    };
  }

  return {
    desktop,
    isMac,
    projectSearchShortcutLabel,
    router,
    stores,
    get now() {
      return now;
    },
    get activeView() {
      return activeView;
    },
    get projectNav() {
      return projectNav;
    },
    get resolvedProjectNav() {
      return resolvedProjectNav;
    },
    get activeProject() {
      return activeProject;
    },
    get selectedSidebarProjectId() {
      return selectedSidebarProjectId;
    },
    get pendingSpecTasks() {
      return pendingSpecTasks;
    },
    get selectedTaskGitInfo() {
      return selectedTaskGitInfo;
    },
    get selectedSidebarStepKey() {
      return selectedSidebarStepKey;
    },
    get selectedSidebarStep() {
      return selectedSidebarStep;
    },
    get selectedSidebarTelemetry() {
      return selectedSidebarTelemetry;
    },
    get canOpenSelectedPrCodeReview() {
      return canOpenSelectedPrCodeReview;
    },
    get settingsOpen() {
      return settingsOpen;
    },
    get settingsSection() {
      return settingsSection;
    },
    get githubReconnectOpen() {
      return githubReconnectOpen;
    },
    get createTaskOpen() {
      return createTaskOpen;
    },
    get createTaskPrefill() {
      return createTaskPrefill;
    },
    get taskToDelete() {
      return taskToDelete;
    },
    set taskToDelete(value) {
      taskToDelete = value;
    },
    get rightSidebar() {
      return rightSidebar;
    },
    get prCodeReviewOpen() {
      return prCodeReviewOpen;
    },
    get toast() {
      return toast;
    },
    openSettings,
    closeSettings,
    closeGithubReconnect: () => {
      githubReconnectOpen = false;
    },
    openCreateTask,
    closeCreateTask,
    openCreateTaskForProjectIssue,
    openProjectsView,
    openProjectDetail,
    openProjectWorkflows,
    navigateBackFromProject,
    openPendingSpecTask,
    handleAddProjectFromSidebar,
    openTaskView,
    openOrchestratorView,
    handleRunOrchestratorForIssue,
    openIssueSpecsView,
    openPersonasView,
    handleDeleteProject,
    handleDeleteIssueSpec,
    handleIssueCreated,
    handleIssueUpdated,
    handleIssueRefineNoChanges,
    selectStepSidebar,
    selectReviewSidebar,
    selectTaskIssueSidebar,
    closeRightSidebar,
    openPrCodeReview,
    closePrCodeReview,
    dismissToast,
    mountShell,
    RIGHT_SIDEBAR_MODE,
  };
}
