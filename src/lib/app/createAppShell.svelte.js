import {
  createDesktopCapabilities,
  getShortcutLabel,
  isMacPlatform,
  mountDesktopListeners,
  SHORTCUT_ID,
} from "$lib/desktop/index.js";
import { buildPendingSpecTasks } from "$lib/features/issue-specs";
import { prepareOrchestratorStartPayload } from "$lib/features/projects";
import { SETTINGS_SECTION } from "$lib/features/settings";
import {
  canOpenPrCodeReview,
  RIGHT_SIDEBAR_MODE,
  STEP_TYPE_CREATE_PR,
  STEP_TYPE_PR_REVIEW,
} from "$lib/features/tasks";
import { setTerminalsContext } from "$lib/features/terminals";
import {
  APP_VIEW,
  createProjectNavState,
  navigateProjectBack,
  openProjectDetailNav,
  openProjectWorkflowsNav,
  PROJECT_SUBVIEW,
  resolveProjectNav,
} from "$lib/shared/state/appViews.js";
import { setRouterContext } from "$lib/shared/state/router.js";
import { createRouterStore } from "$lib/shared/state/routerStore.svelte.js";
import {
  buildCreateTaskPrefillFromCreatedIssue,
  buildCreateTaskPrefillFromProjectIssue,
  formatIssueCreatedToast,
  formatIssueNoChangesToast,
  formatIssueUpdatedToast,
} from "$lib/shared/utils/issueHosting.js";
import { TOAST_TYPE } from "$lib/ui";
import { createAppStores } from "./appStores.svelte.js";

const TOAST_KIND = Object.freeze({
  GITHUB_CREDENTIALS_EXPIRED: "github_credentials_expired",
});

const SIDEBAR_STEP_MODES = new Set([
  RIGHT_SIDEBAR_MODE.LOGS,
  RIGHT_SIDEBAR_MODE.REVIEW,
  RIGHT_SIDEBAR_MODE.PR_REVIEW,
  RIGHT_SIDEBAR_MODE.PR,
]);

/**
 * Converts a project navigation state into a router target.
 *
 * @param {import("$lib/shared/state/appViews.js").ProjectNavState} navState
 */
export function toProjectRoute(navState) {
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
export function createAppShell() {
  let now = $state(Date.now());
  let settingsOpen = $state(false);
  let settingsSection = $state(SETTINGS_SECTION.CONNECTORS);
  let githubReconnectOpen = $state(false);
  let createTaskOpen = $state(false);
  let createTaskPrefill = $state(null);
  let taskToDelete = $state(null);
  let rightSidebar = $state(null);
  let prCodeReviewOpen = $state(false);
  let toast = $state(null);
  let toastSeq = 0;

  const desktop = createDesktopCapabilities();
  const isMac = isMacPlatform();
  const projectSearchShortcutLabel = getShortcutLabel(
    SHORTCUT_ID.PROJECT_SEARCH,
    isMac,
  );

  const router = setRouterContext(createRouterStore(APP_VIEW.TASK));
  let activeView = $derived(router.view);
  let projectNav = $derived(
    router.view === APP_VIEW.PROJECTS
      ? {
          view:
            router.params.subview ??
            (router.params.projectId != null
              ? PROJECT_SUBVIEW.WORKFLOWS
              : PROJECT_SUBVIEW.LIST),
          projectId: router.params.projectId ?? null,
          returnTo: router.params.returnTo ?? PROJECT_SUBVIEW.LIST,
        }
      : createProjectNavState(),
  );

  function showToast(message, type = TOAST_TYPE.SUCCESS, extra = {}) {
    toast = { id: ++toastSeq, message, type, ...extra };
  }

  function dismissToast() {
    toast = null;
  }

  function openSettings(section = SETTINGS_SECTION.CONNECTORS) {
    settingsSection = section;
    settingsOpen = true;
  }

  function closeSettings() {
    settingsOpen = false;
    settingsSection = SETTINGS_SECTION.CONNECTORS;
  }

  function openCreateTask() {
    createTaskOpen = true;
  }

  function closeCreateTask() {
    createTaskOpen = false;
    createTaskPrefill = null;
  }

  function openCreateTaskForCreatedIssue(created) {
    const prefill = buildCreateTaskPrefillFromCreatedIssue(created);
    if (!prefill) return;
    createTaskPrefill = prefill;
    createTaskOpen = true;
  }

  function openCreateTaskForProjectIssue(project, issue) {
    const prefill = buildCreateTaskPrefillFromProjectIssue(project, issue);
    if (!prefill) return;
    createTaskPrefill = prefill;
    createTaskOpen = true;
  }

  function handleIssueCreated(created) {
    const { message, type, ...extra } = formatIssueCreatedToast(created, {
      onRunWorkflow: () => openCreateTaskForCreatedIssue(created),
    });
    showToast(message, type, extra);
  }

  function handleIssueUpdated(updated) {
    const { message, type, ...extra } = formatIssueUpdatedToast(updated);
    showToast(message, type, extra);
  }

  function handleIssueRefineNoChanges({ issueKey }) {
    const { message, type } = formatIssueNoChangesToast(issueKey);
    showToast(message, type);
  }

  function handleGithubCredentialsExpired() {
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

  function openProjectsView() {
    router.navigate(toProjectRoute(createProjectNavState()), {
      onCommit: () => {
        projectsStore.setProjectErrorMsg("");
      },
    });
  }

  function openProjectDetail(projectId) {
    if (projectId == null) return;
    router.navigate(toProjectRoute(openProjectDetailNav(projectId)), {
      onCommit: () => {
        projectsStore.setProjectErrorMsg("");
      },
    });
  }

  function openProjectWorkflows(project) {
    router.navigate(
      toProjectRoute(
        openProjectWorkflowsNav(project.id, PROJECT_SUBVIEW.DETAIL),
      ),
    );
  }

  function navigateBackFromProject(clearError = false) {
    router.navigate(toProjectRoute(navigateProjectBack(projectNav)), {
      onCommit: clearError
        ? () => {
            projectsStore.setProjectErrorMsg("");
          }
        : undefined,
    });
  }

  function openPendingSpecTask(task) {
    if (!task || task.projectId == null || !task.tabId) return;
    terminalsStore.selectProjectTab(task.projectId, task.tabId);
    openProjectDetail(task.projectId);
  }

  async function handleAddProjectFromSidebar() {
    const project = await projectsStore.handleAddProject();
    if (project) {
      openProjectDetail(project.id);
    } else if (projectsStore.projectErrorMsg) {
      showToast(projectsStore.projectErrorMsg, TOAST_TYPE.ERROR);
    }
  }

  function applyTaskSelection(taskId) {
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

  function openTaskView(id) {
    router.navigate(
      { view: APP_VIEW.TASK, params: { taskId: id } },
      {
        onCommit: () => {
          applyTaskSelection(id);
        },
      },
    );
  }

  function openOrchestratorView(orchestratorId) {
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

  async function handleRunOrchestratorForIssue(project, groupedItem) {
    const payload = await prepareOrchestratorStartPayload(project, groupedItem);
    const created = await orchestratorsStore.start(payload);
    if (created?.id != null) {
      openOrchestratorView(created.id);
    }
  }

  function openIssueSpecsView() {
    if (router.view === APP_VIEW.ISSUE_SPECS) {
      issueSpecsStore.refresh();
      return;
    }
    router.navigate(APP_VIEW.ISSUE_SPECS);
  }

  function openPersonasView() {
    if (router.view === APP_VIEW.PERSONAS) {
      personasStore.refresh();
      return;
    }
    router.navigate(APP_VIEW.PERSONAS);
  }

  async function handleDeleteProject(id) {
    const result = await projectsStore.handleRemoveProject(id);
    if (result?.ok) {
      issueSpecsStore.refresh();
      openProjectsView();
    }
    return result;
  }

  async function handleDeleteIssueSpec(id) {
    const deleted = await issueSpecsStore.remove(id);
    if (deleted) {
      terminalsStore.removeProjectIssueTabsForSpec(id);
    }
    return deleted;
  }

  function selectStepSidebar(step) {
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

  function selectReviewSidebar(step) {
    rightSidebar = {
      type: RIGHT_SIDEBAR_MODE.REVIEW,
      stepKey: step.step_key,
    };
  }

  function selectTaskIssueSidebar() {
    rightSidebar = { type: RIGHT_SIDEBAR_MODE.JIRA };
  }

  function closeRightSidebar() {
    rightSidebar = null;
  }

  function openPrCodeReview() {
    if (canOpenSelectedPrCodeReview) {
      prCodeReviewOpen = true;
    }
  }

  function closePrCodeReview() {
    prCodeReviewOpen = false;
  }

  router.afterNavigate(({ from, to }) => {
    if (to.view === APP_VIEW.TASK) {
      applyTaskSelection(to.params.taskId ?? tasksStore.selectedTaskId);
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
      issueSpecsStore.refresh();
      return;
    }
    if (to.view === APP_VIEW.PERSONAS && from.view !== APP_VIEW.PERSONAS) {
      personasStore.refresh();
      return;
    }
    if (to.view === APP_VIEW.ORCHESTRATOR) {
      const orchId =
        to.params.orchestratorId ?? orchestratorsStore.selectedOrchestratorId;
      if (orchId != null) {
        orchestratorsStore.selectOrchestrator(orchId);
        void orchestratorsStore.ensureLoaded(orchId);
      }
    }
  });

  let pendingSpecTasks = $derived(
    buildPendingSpecTasks({
      issueTabs: terminalsStore.issueTabs,
      issueTabDrafts: terminalsStore.issueTabDrafts,
      projects: projectsStore.projects,
      issueSpecs: issueSpecsStore.specs,
    }),
  );
  let resolvedProjectNav = $derived(
    resolveProjectNav(projectNav, projectsStore.projects),
  );
  let activeProject = $derived(
    activeView === APP_VIEW.PROJECTS &&
      resolvedProjectNav.view === PROJECT_SUBVIEW.DETAIL
      ? resolvedProjectNav.project
      : null,
  );
  let selectedSidebarProjectId = $derived(
    activeView === APP_VIEW.PROJECTS &&
      (resolvedProjectNav.view === PROJECT_SUBVIEW.DETAIL ||
        resolvedProjectNav.view === PROJECT_SUBVIEW.WORKFLOWS)
      ? (resolvedProjectNav.project?.id ?? null)
      : null,
  );
  let selectedTaskGitInfo = $derived(
    tasksStore.selectedTask
      ? projectsStore.getTaskGitInfo(tasksStore.selectedTask.id)
      : null,
  );
  let selectedSidebarStepKey = $derived(
    SIDEBAR_STEP_MODES.has(rightSidebar?.type) ? rightSidebar.stepKey : null,
  );
  let selectedSidebarStep = $derived(
    SIDEBAR_STEP_MODES.has(rightSidebar?.type)
      ? rightSidebar.stepKey
        ? (tasksStore.selectedTaskSteps.find(
            (s) => s.step_key === rightSidebar.stepKey,
          ) ?? null)
        : rightSidebar.type === RIGHT_SIDEBAR_MODE.PR
          ? (tasksStore.selectedTaskSteps.find(
              (s) => s.step_type === STEP_TYPE_CREATE_PR,
            ) ?? null)
          : null
      : null,
  );
  let selectedSidebarTelemetry = $derived(
    rightSidebar?.type === RIGHT_SIDEBAR_MODE.REVIEW ||
      rightSidebar?.type === RIGHT_SIDEBAR_MODE.LOGS
      ? (tasksStore.selectedTaskTelemetryByStep[rightSidebar.stepKey] ?? null)
      : null,
  );
  let canOpenSelectedPrCodeReview = $derived(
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
    const routeTaskId = router.params.taskId ?? null;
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

  function mountShell({ onProjectSearch }) {
    const disposeStores = initStores();
    const e2eBridge =
      /** @type {{ navigate?: (target: unknown) => boolean } | undefined} */ (
        Reflect.get(globalThis, "__SF_E2E__")
      );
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

    return () => {
      if (e2eBridge && typeof e2eBridge === "object") {
        delete e2eBridge.navigate;
      }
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
