<script>
  import { onMount } from "svelte";
  import {
    createDesktopCapabilities,
    getShortcutLabel,
    isMacPlatform,
    mountDesktopListeners,
    SHORTCUT_ID,
  } from "./lib/desktop/index.js";
  import { prepareOrchestratorStartPayload } from "./lib/projectPageHelpers.js";
  import {
    APP_VIEW,
    PROJECT_SUBVIEW,
    createProjectNavState,
    navigateProjectBack,
    openProjectDetailNav,
    openProjectWorkflowsNav,
    resolveProjectNav,
  } from "./lib/shared/state/appViews.js";
  import {
    buildCreateTaskPrefillFromCreatedIssue,
    buildCreateTaskPrefillFromProjectIssue,
    formatIssueCreatedToast,
    formatIssueNoChangesToast,
    formatIssueUpdatedToast,
  } from "./lib/issueHosting.js";
  import { buildPendingSpecTasks } from "./lib/issueSpecDrafts.js";
  import { RIGHT_SIDEBAR_MODE } from "./lib/rightSidebarConfig.js";
  import { setRouterContext } from "./lib/shared/state/router.js";
  import { setTerminalsContext } from "./lib/terminals.js";
  import { STEP_TYPE_CREATE_PR, STEP_TYPE_PR_REVIEW } from "./lib/timeline.js";
  import { createAppStores } from "./lib/stores/index.js";
  import { createRouterStore } from "./lib/shared/state/routerStore.svelte.js";
  import {
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    ToastBanner,
    TOAST_TYPE,
  } from "$lib/ui";
  import Sidebar from "./lib/Sidebar.svelte";
  import TitleBar from "./lib/TitleBar.svelte";
  import SettingsDialog from "./lib/SettingsDialog.svelte";
  import CreateTaskDialog from "./lib/CreateTaskDialog.svelte";
  import DeleteTaskDialog from "./lib/DeleteTaskDialog.svelte";
  import ProjectsPanel from "./lib/ProjectsPanel.svelte";
  import ProjectPage from "./lib/ProjectPage.svelte";
  import ProjectWorkflowsView from "./lib/ProjectWorkflowsView.svelte";
  import IssuesPanel from "./lib/IssuesPanel.svelte";
  import GithubIssuesPanel from "./lib/GithubIssuesPanel.svelte";
  import IssueSpecsPanel from "./lib/IssueSpecsPanel.svelte";
  import PersonasPanel from "./lib/PersonasPanel.svelte";
  import TerminalViewport from "./lib/TerminalViewport.svelte";
  import TaskView from "./lib/TaskView.svelte";
  import RightSidebar from "./lib/RightSidebar.svelte";
  import PrCodeReviewView from "./lib/PrCodeReviewView.svelte";
  import { canOpenPrCodeReview } from "./lib/prCodeReview.js";
  import StatusFooter from "./lib/StatusFooter.svelte";
  import ForceArchiveDialog from "./lib/ForceArchiveDialog.svelte";
  import GithubReconnectDialog from "./lib/GithubReconnectDialog.svelte";
  import LocalIpcApprovalDialog from "./lib/LocalIpcApprovalDialog.svelte";
  import OrchestratorView from "./lib/OrchestratorView.svelte";

  const TOAST_KIND = Object.freeze({
    GITHUB_CREDENTIALS_EXPIRED: "github_credentials_expired",
  });

  let now = $state(Date.now());
  let settingsOpen = $state(false);
  let settingsSection = $state("connectors");
  let githubReconnectOpen = $state(false);
  let createTaskOpen = $state(false);
  let createTaskPrefill = $state(null);
  let taskToDelete = $state(null);
  let rightSidebar = $state(null);
  let prCodeReviewOpen = $state(false);
  let toast = $state(null);
  let toastSeq = 0;
  let titleBarRef = $state(null);

  const desktop = createDesktopCapabilities();
  const isMac = isMacPlatform();
  const projectSearchShortcutLabel = getShortcutLabel(
    SHORTCUT_ID.PROJECT_SEARCH,
    isMac,
  );

  /**
   * @param {import("./lib/shared/state/appViews.js").ProjectNavState} navState
   */
  function toProjectRoute(navState) {
    return {
      view: APP_VIEW.PROJECTS,
      params: {
        subview: navState.view,
        projectId: navState.projectId,
        returnTo: navState.returnTo,
      },
    };
  }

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

  function showToast(message, type = TOAST_TYPE.SUCCESS, extra = {}) {
    toast = { id: ++toastSeq, message, type, ...extra };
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

  function openSettings(section = "connectors") {
    settingsSection = section;
    settingsOpen = true;
  }

  const {
    terminalsStore,
    approvalsStore,
    localIpcApprovalsStore,
    issueSpecsStore,
    orchestratorsStore,
    personasStore,
    projectsStore,
    connectorsStore,
    tasksStore,
    init: initStores,
  } = createAppStores({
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
    openDirectoryDialog: desktop.openDirectoryDialog,
    openProjectFolder: desktop.openProjectFolder,
  });
  setTerminalsContext(terminalsStore);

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
  const SIDEBAR_STEP_MODES = new Set([
    RIGHT_SIDEBAR_MODE.LOGS,
    RIGHT_SIDEBAR_MODE.REVIEW,
    RIGHT_SIDEBAR_MODE.PR_REVIEW,
    RIGHT_SIDEBAR_MODE.PR,
  ]);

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

  onMount(() => {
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
      onProjectSearch: () => titleBarRef?.focusProjectSearch(),
      openExternal: desktop.openExternalUrl,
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
  });
</script>

<div
  class="flex h-screen flex-col overflow-hidden bg-surface-canvas text-text-primary"
>
  <TitleBar
    bind:this={titleBarRef}
    projects={projectsStore.projects}
    {pendingSpecTasks}
    canGoBack={router.canGoBack}
    canGoForward={router.canGoForward}
    {isMac}
    searchShortcutLabel={projectSearchShortcutLabel}
    onBack={() => router.back()}
    onForward={() => router.forward()}
    onSelectProject={(project) => openProjectDetail(project.id)}
    onSelectPendingSpecTask={openPendingSpecTask}
  />

  <div class="flex min-h-0 flex-1 overflow-hidden">
    <Sidebar
      tasks={tasksStore.tasks}
      stepsByTask={tasksStore.stepsByTask}
      projects={projectsStore.projects}
      orchestrators={orchestratorsStore.activeOrchestrators}
      inProgressTaskIds={tasksStore.inProgressTaskIds}
      issueSpecsCount={issueSpecsStore.specs.length}
      personasCount={personasStore.personas.length}
      selectedTaskId={tasksStore.selectedTaskId}
      selectedProjectId={selectedSidebarProjectId}
      selectedOrchestratorId={orchestratorsStore.selectedOrchestratorId}
      {activeView}
      loading={tasksStore.loading}
      onSelectTask={openTaskView}
      onSelectOrchestrator={openOrchestratorView}
      onSelectProject={openProjectDetail}
      onSelectProjects={openProjectsView}
      onAddProject={handleAddProjectFromSidebar}
      onSelectIssueSpecs={() => {
        if (router.view === APP_VIEW.ISSUE_SPECS) {
          issueSpecsStore.refresh();
          return;
        }
        router.navigate(APP_VIEW.ISSUE_SPECS);
      }}
      onSelectPersonas={() => {
        if (router.view === APP_VIEW.PERSONAS) {
          personasStore.refresh();
          return;
        }
        router.navigate(APP_VIEW.PERSONAS);
      }}
      onAddTask={() => (createTaskOpen = true)}
      onOpenSettings={() => (settingsOpen = true)}
    />

    <main class="flex min-w-80 flex-1 flex-col overflow-hidden">
      {#if activeView === APP_VIEW.PROJECTS}
        {#if resolvedProjectNav.view === PROJECT_SUBVIEW.WORKFLOWS && resolvedProjectNav.project}
          <ProjectWorkflowsView
            project={resolvedProjectNav.project}
            gitInfo={projectsStore.gitInfoByProject[
              resolvedProjectNav.project.id
            ] ?? null}
            backLabel={resolvedProjectNav.workflowsBackLabel}
            onBack={() =>
              router.navigate(toProjectRoute(navigateProjectBack(projectNav)))}
          />
        {:else if resolvedProjectNav.view === PROJECT_SUBVIEW.DETAIL && resolvedProjectNav.project}
          {@const selectedProject = resolvedProjectNav.project}
          <ProjectPage
            project={selectedProject}
            gitInfo={projectsStore.gitInfoByProject[selectedProject.id] ?? null}
            localBranches={projectsStore.localBranchesByProject[
              selectedProject.id
            ] ?? []}
            pullStatus={projectsStore.pullStatusByProject[selectedProject.id] ??
              null}
            checkingSync={Boolean(
              projectsStore.checkingPullStatusByProject[selectedProject.id],
            )}
            {now}
            tasks={tasksStore.tasks}
            issueSpecs={issueSpecsStore.specs}
            issueSpecsLoading={issueSpecsStore.loading}
            issueSpecsError={issueSpecsStore.error}
            connectorStatus={connectorsStore.connectorStatus}
            githubAccounts={connectorsStore.githubAccounts}
            slackAccounts={connectorsStore.slackAccounts}
            onBack={() =>
              router.navigate(toProjectRoute(navigateProjectBack(projectNav)), {
                onCommit: () => {
                  projectsStore.setProjectErrorMsg("");
                },
              })}
            onOpenWorkflows={(project) =>
              router.navigate(
                toProjectRoute(
                  openProjectWorkflowsNav(project.id, PROJECT_SUBVIEW.DETAIL),
                ),
              )}
            onOpenFolder={projectsStore.openFolder}
            checkVscodeAvailable={desktop.isVscodeAvailable}
            openInVscode={desktop.openProjectInVscode}
            openExternal={desktop.openExternalUrl}
            openFileInVscode={desktop.openProjectFileInVscode}
            revealFileInFinder={desktop.revealProjectFileInFinder}
            onRenameProject={projectsStore.handleRenameProject}
            onUpdateIssueSource={projectsStore.handleSetIssueSource}
            onUpdateJiraJql={projectsStore.handleSetJiraJql}
            onUpdateOrchestratorSettings={projectsStore.handleSetOrchestratorSettings}
            onAssignGithubAccount={projectsStore.handleAssignGithubAccount}
            onAssignSlackAccount={projectsStore.handleAssignSlackAccount}
            onDeleteProject={async (id) => {
              const result = await projectsStore.handleRemoveProject(id);
              if (result?.ok) {
                issueSpecsStore.refresh();
                openProjectsView();
              }
              return result;
            }}
            onRefreshGitState={projectsStore.refreshProjectGitControls}
            onSwitchBranch={projectsStore.switchProjectBranch}
            onPullBranch={projectsStore.pullProjectBranch}
            onOpenTask={openTaskView}
            onRunWorkflowForIssue={openCreateTaskForProjectIssue}
            onRunOrchestratorForIssue={handleRunOrchestratorForIssue}
            onCreateIssueSpec={(input) => issueSpecsStore.create(input)}
            onUpdateIssueSpec={(id, input) => issueSpecsStore.update(id, input)}
            onDeleteIssueSpec={async (id) => {
              const deleted = await issueSpecsStore.remove(id);
              if (deleted) {
                terminalsStore.removeProjectIssueTabsForSpec(id);
              }
              return deleted;
            }}
            onOpenSettings={() => openSettings("connectors")}
            onIssueCreated={handleIssueCreated}
            onIssueUpdated={handleIssueUpdated}
            onRefineNoChanges={handleIssueRefineNoChanges}
          />
        {:else}
          <ProjectsPanel
            projects={projectsStore.projects}
            gitInfoByProject={projectsStore.gitInfoByProject}
            techInfoByProject={projectsStore.techInfoByProject}
            loading={tasksStore.loading}
            errorMsg={projectsStore.projectErrorMsg}
            {now}
            onAddProject={projectsStore.handleAddProject}
            onOpenFolder={projectsStore.openFolder}
            onOpenProject={(project) => openProjectDetail(project.id)}
          />
        {/if}
      {:else if activeView === APP_VIEW.ORCHESTRATOR}
        <OrchestratorView
          orchestrator={orchestratorsStore.selectedOrchestrator}
          errorMsg={orchestratorsStore.errorMsg}
          onOpenTask={openTaskView}
          onOpenProject={openProjectDetail}
          onRetrySubtask={orchestratorsStore.retrySubtask}
          onArchiveOrchestrator={orchestratorsStore.archive}
        />
      {:else if activeView === APP_VIEW.ISSUE_SPECS}
        <IssueSpecsPanel
          specs={issueSpecsStore.specs}
          loading={issueSpecsStore.loading}
          error={issueSpecsStore.error}
          projects={projectsStore.projects}
          connectorStatus={connectorsStore.connectorStatus}
          githubAccounts={connectorsStore.githubAccounts}
          onCreateSpec={(input) => issueSpecsStore.create(input)}
          onUpdateSpec={(id, input) => issueSpecsStore.update(id, input)}
          onDeleteSpec={async (id) => {
            const deleted = await issueSpecsStore.remove(id);
            if (deleted) {
              terminalsStore.removeProjectIssueTabsForSpec(id);
            }
            return deleted;
          }}
          onOpenSettings={() => openSettings("connectors")}
          onIssueCreated={handleIssueCreated}
          checkVscodeAvailable={desktop.isVscodeAvailable}
          openFileInVscode={desktop.openProjectFileInVscode}
          revealFileInFinder={desktop.revealProjectFileInFinder}
        />
      {:else if activeView === APP_VIEW.PERSONAS}
        <PersonasPanel
          personas={personasStore.personas}
          loading={personasStore.loading}
          error={personasStore.error}
          onCreatePersona={(input) => personasStore.create(input)}
          onUpdatePersona={(id, input) => personasStore.update(id, input)}
        />
      {:else if activeView === APP_VIEW.ISSUES}
        <IssuesPanel
          connectorStatus={connectorsStore.connectorStatus}
          onOpenSettings={() => (settingsOpen = true)}
        />
      {:else if activeView === APP_VIEW.GITHUB_ISSUES}
        <GithubIssuesPanel
          githubAccounts={connectorsStore.githubAccounts}
          projects={projectsStore.projects}
          onOpenSettings={() => openSettings("connectors")}
          onSelectProjects={openProjectsView}
        />
      {:else if tasksStore.loading}
        <div
          class="flex h-full items-center justify-center p-ui-8 text-ui-sm text-text-subtle"
        >
          Loading tasks...
        </div>
      {:else if tasksStore.selectedTask}
        {@const selectedTask = tasksStore.selectedTask}
        <TaskView
          task={selectedTask}
          gitInfo={selectedTaskGitInfo}
          steps={tasksStore.selectedTaskSteps}
          telemetryByStep={tasksStore.selectedTaskTelemetryByStep}
          pendingApprovalsByRunId={approvalsStore.pendingByRunId}
          errorMsg={tasksStore.errorMsg}
          {now}
          selectedStepKey={SIDEBAR_STEP_MODES.has(rightSidebar?.type)
            ? rightSidebar.stepKey
            : null}
          isTaskSelected={rightSidebar?.type === RIGHT_SIDEBAR_MODE.JIRA}
          rerunningSetup={tasksStore.rerunningSetup}
          archiving={tasksStore.archivingTaskId === selectedTask.id}
          refreshingIssue={tasksStore.refreshingJira}
          prDetails={tasksStore.selectedTaskPrDetails}
          prLoading={tasksStore.selectedTaskPrLoading}
          prError={tasksStore.selectedTaskPrError}
          onArchive={() => tasksStore.handleArchiveTask(selectedTask)}
          onOpenFolder={projectsStore.openFolder}
          onOpenProject={openProjectDetail}
          onRefreshIssue={() => tasksStore.handleRefreshTaskIssue(selectedTask)}
          onDelete={() => (taskToDelete = selectedTask)}
          onSelectTask={() => {
            rightSidebar = { type: RIGHT_SIDEBAR_MODE.JIRA };
          }}
          onSelectStep={(step) => {
            rightSidebar = {
              type:
                step.step_type === STEP_TYPE_PR_REVIEW
                  ? RIGHT_SIDEBAR_MODE.PR_REVIEW
                  : step.step_type === STEP_TYPE_CREATE_PR
                    ? RIGHT_SIDEBAR_MODE.PR
                    : RIGHT_SIDEBAR_MODE.LOGS,
              stepKey: step.step_key,
            };
          }}
          onReviewStep={(step) => {
            rightSidebar = {
              type: RIGHT_SIDEBAR_MODE.REVIEW,
              stepKey: step.step_key,
            };
          }}
          onRerunSetup={selectedTask.archived_at
            ? undefined
            : () => tasksStore.handleRerunSetup(selectedTask)}
          onRetryWorkflow={selectedTask.archived_at
            ? undefined
            : (stepKey) =>
                tasksStore.handleRetryWorkflow(selectedTask, stepKey)}
          onRetrySlackNotification={selectedTask.archived_at
            ? undefined
            : (stepKey) =>
                tasksStore.handleRetrySlackNotification(selectedTask, stepKey)}
          onRetryIssueUpdate={selectedTask.archived_at
            ? undefined
            : (stepKey) =>
                tasksStore.handleRetryIssueUpdate(selectedTask, stepKey)}
          onResolveApproval={(requestId, decision, feedback) =>
            approvalsStore.resolve(requestId, decision, feedback)}
          onTriggerManualSubWorkflow={selectedTask.archived_at
            ? undefined
            : (payload) =>
                tasksStore.handleTriggerManualSubWorkflow(
                  selectedTask,
                  payload,
                )}
          onRefreshPr={() =>
            tasksStore.selectedTask &&
            tasksStore.loadTaskPrDetails(tasksStore.selectedTask, {
              forceRefresh: true,
            })}
        />
      {:else}
        <div class="flex h-full flex-col p-ui-8">
          {#if tasksStore.errorMsg}
            <div
              class="mx-auto mb-ui-6 w-full max-w-3xl rounded-ui-lg border border-status-danger-border bg-status-danger-subtle px-ui-4 py-ui-3 text-ui-sm text-status-danger-text"
            >
              {tasksStore.errorMsg}
            </div>
          {/if}

          <div class="flex flex-1 items-center justify-center">
            <div
              class="max-w-sm rounded-ui-2xl border border-dashed border-border-subtle bg-surface-subtle p-ui-8 text-center"
            >
              <h2 class="text-ui-base font-semibold text-text-primary">
                No tasks yet
              </h2>
              <p class="mt-ui-2 text-ui-sm text-text-muted">
                Create a task by pairing a Jira issue with a local project and a
                dedicated git worktree.
              </p>
              <Button
                variant={BUTTON_VARIANT.PRIMARY}
                size={BUTTON_SIZE.MD}
                class="mt-ui-5"
                onclick={() => (createTaskOpen = true)}
              >
                <span aria-hidden="true">+</span>
                <span>New Task</span>
              </Button>
            </div>
          </div>
        </div>
      {/if}

      <TerminalViewport
        activeTaskId={activeView === APP_VIEW.TASK
          ? (tasksStore.selectedTask?.id ?? null)
          : null}
        activeProjectId={activeProject?.id ?? null}
      />
    </main>

    <RightSidebar
      open={activeView === APP_VIEW.TASK &&
        tasksStore.selectedTask !== null &&
        rightSidebar !== null}
      mode={rightSidebar?.type ?? null}
      task={tasksStore.selectedTask}
      step={selectedSidebarStep}
      telemetry={selectedSidebarTelemetry}
      blackboard={tasksStore.selectedTaskBlackboard}
      prDetails={tasksStore.selectedTaskPrDetails}
      prLoading={tasksStore.selectedTaskPrLoading}
      prError={tasksStore.selectedTaskPrError}
      rerunningSetup={tasksStore.rerunningSetup}
      onClose={() => (rightSidebar = null)}
      onRerunSetup={tasksStore.selectedTask?.archived_at
        ? undefined
        : () =>
            tasksStore.selectedTask &&
            tasksStore.handleRerunSetup(tasksStore.selectedTask)}
      onRetrySlackNotification={tasksStore.selectedTask?.archived_at
        ? undefined
        : (stepKey) =>
            tasksStore.selectedTask &&
            tasksStore.handleRetrySlackNotification(
              tasksStore.selectedTask,
              stepKey,
            )}
      onRetryIssueUpdate={tasksStore.selectedTask?.archived_at
        ? undefined
        : (stepKey) =>
            tasksStore.selectedTask &&
            tasksStore.handleRetryIssueUpdate(tasksStore.selectedTask, stepKey)}
      onRefreshPr={() =>
        tasksStore.selectedTask &&
        tasksStore.loadTaskPrDetails(tasksStore.selectedTask, {
          forceRefresh: true,
        })}
      onOpenPrCodeReview={() => {
        if (canOpenSelectedPrCodeReview) {
          prCodeReviewOpen = true;
        }
      }}
    />

    <PrCodeReviewView
      open={prCodeReviewOpen &&
        activeView === APP_VIEW.TASK &&
        canOpenSelectedPrCodeReview}
      task={tasksStore.selectedTask}
      prDetails={tasksStore.selectedTaskPrDetails}
      onClose={() => (prCodeReviewOpen = false)}
    />

    <ForceArchiveDialog
      open={tasksStore.archiveForcePrompt !== null}
      task={tasksStore.archiveForcePrompt?.task ?? null}
      error={tasksStore.archiveForcePrompt?.error ?? ""}
      archiving={tasksStore.archivingTaskId !== null}
      onConfirm={(task) => tasksStore.handleArchiveTask(task, true)}
      onClose={tasksStore.dismissArchiveForcePrompt}
    />

    <CreateTaskDialog
      open={createTaskOpen}
      projects={projectsStore.projects}
      connectorStatus={connectorsStore.connectorStatus}
      githubAccounts={connectorsStore.githubAccounts}
      llmModels={connectorsStore.llmModels}
      prefill={createTaskPrefill}
      onOpenConnectors={() => openSettings("connectors")}
      onOpenLlmSettings={() => openSettings("llms")}
      onAddProject={projectsStore.handleAddProject}
      onCreated={tasksStore.handleTaskCreated}
      onClose={() => {
        createTaskOpen = false;
        createTaskPrefill = null;
      }}
    />

    <DeleteTaskDialog
      open={taskToDelete !== null}
      task={taskToDelete}
      onDeleted={tasksStore.handleTaskDeleted}
      onClose={() => (taskToDelete = null)}
    />

    <SettingsDialog
      open={settingsOpen}
      initialSection={settingsSection}
      connectorStatus={connectorsStore.connectorStatus}
      githubAccounts={connectorsStore.githubAccounts}
      slackAccounts={connectorsStore.slackAccounts}
      llmModels={connectorsStore.llmModels}
      llmDownload={connectorsStore.llmDownload}
      onConnectorChange={(status) => connectorsStore.setConnectorStatus(status)}
      onGithubAccountsChange={connectorsStore.handleGithubAccountsChanged}
      onSlackAccountsChange={connectorsStore.handleSlackAccountsChanged}
      onLlmChange={connectorsStore.loadLlmModels}
      onClose={() => {
        settingsOpen = false;
        settingsSection = "connectors";
      }}
    />

    <GithubReconnectDialog
      open={githubReconnectOpen}
      onConnected={connectorsStore.handleGithubAccountsChanged}
      onClose={() => (githubReconnectOpen = false)}
    />

    <LocalIpcApprovalDialog
      open={localIpcApprovalsStore.current !== null}
      approval={localIpcApprovalsStore.current}
      queueCount={localIpcApprovalsStore.queue.length}
      submitting={localIpcApprovalsStore.submitting}
      submitError={localIpcApprovalsStore.submitError}
      onResolve={({ requestId, decision, reason }) =>
        localIpcApprovalsStore.resolve(requestId, decision, reason)}
    />
  </div>

  <StatusFooter
    prPollStatus={tasksStore.prPollStatus}
    llmDownload={connectorsStore.llmDownload}
    onCancelDownload={connectorsStore.cancelBackgroundDownload}
    onRetryPrPoll={tasksStore.refreshTrackedPrs}
  />

  <ToastBanner {toast} onDismiss={() => (toast = null)} />
</div>
