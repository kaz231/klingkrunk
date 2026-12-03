<script>
  import { onMount } from "svelte";
  import { openExternalUrl } from "./lib/api/system.js";
  import {
    APP_VIEW,
    PROJECT_SUBVIEW,
    createProjectNavState,
    navigateProjectBack,
    openProjectDetailNav,
    openProjectWorkflowsNav,
    resolveProjectNav,
  } from "./lib/appViews.js";
  import { formatIssueCreatedToast } from "./lib/issueHosting.js";
  import { setRouterContext } from "./lib/router.js";
  import { STEP_TYPE_PR_REVIEW } from "./lib/timeline.js";
  import {
    createConnectorsStore,
    createIssueSpecsStore,
    createProjectsStore,
    createRouterStore,
    createTasksStore,
    createTerminalsStore,
    DEFAULT_TAB_ID,
  } from "./lib/stores/index.js";
  import { Button, BUTTON_SIZE, BUTTON_VARIANT } from "$lib/ui";
  import Sidebar from "./lib/Sidebar.svelte";
  import SettingsDialog from "./lib/SettingsDialog.svelte";
  import CreateTaskDialog from "./lib/CreateTaskDialog.svelte";
  import DeleteTaskDialog from "./lib/DeleteTaskDialog.svelte";
  import ProjectsPanel from "./lib/ProjectsPanel.svelte";
  import ProjectPage from "./lib/ProjectPage.svelte";
  import ProjectWorkflowsView from "./lib/ProjectWorkflowsView.svelte";
  import IssuesPanel from "./lib/IssuesPanel.svelte";
  import GithubIssuesPanel from "./lib/GithubIssuesPanel.svelte";
  import IssueSpecsPanel from "./lib/IssueSpecsPanel.svelte";
  import Terminal from "./lib/Terminal.svelte";
  import TaskTimeline from "./lib/TaskTimeline.svelte";
  import RightSidebar from "./lib/RightSidebar.svelte";
  import TaskHeader from "./lib/TaskHeader.svelte";
  import TaskTabBar from "./lib/TaskTabBar.svelte";
  import StatusFooter from "./lib/StatusFooter.svelte";
  import ForceArchiveDialog from "./lib/ForceArchiveDialog.svelte";
  import ToastBanner, { TOAST_TYPE } from "./lib/ToastBanner.svelte";

  let now = $state(Date.now());
  let settingsOpen = $state(false);
  let settingsSection = $state("connectors");
  let createTaskOpen = $state(false);
  let taskToDelete = $state(null);
  let rightSidebar = $state(null);
  let toast = $state(null);
  let toastSeq = 0;

  /**
   * @param {import("./lib/appViews.js").ProjectNavState} navState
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

  function showToast(message, type = TOAST_TYPE.SUCCESS, extra = {}) {
    toast = { id: ++toastSeq, message, type, ...extra };
  }

  function openSettings(section = "connectors") {
    settingsSection = section;
    settingsOpen = true;
  }

  const terminalsStore = createTerminalsStore();
  const issueSpecsStore = createIssueSpecsStore();
  const projectsStore = createProjectsStore({
    onGithubAccountsChanged: () => connectorsStore.loadGithubAccounts(),
    onSlackAccountsChanged: () => connectorsStore.loadSlackAccounts(),
    onOpenFolderError: (msg) => tasksStore.setErrorMsg(msg),
    onClearProjectTabs: (projectId, opts) =>
      terminalsStore.clearProjectTabs(projectId, opts),
  });
  const connectorsStore = createConnectorsStore({
    onProjectsRefresh: () => projectsStore.loadProjects(),
    onToast: showToast,
  });
  const tasksStore = createTasksStore({
    onLoadProjects: () => projectsStore.loadProjects(),
    onRefreshProjectsMeta: (list) => projectsStore.refreshAllProjectsMeta(list),
    onRefreshTaskGitInfo: (task) => projectsStore.refreshTaskGitInfo(task),
    onClearTaskGitInfo: (taskId) => projectsStore.clearTaskGitInfo(taskId),
    onTaskAgentTerminal: (payload, task) =>
      terminalsStore.handleTaskAgentTerminal(payload, task),
    onClearTaskTabs: (taskId, opts) =>
      terminalsStore.clearTaskTabs(taskId, opts),
    onOpenTaskView: () => {
      router.navigate({
        view: APP_VIEW.TASK,
        params: { taskId: tasksStore.selectedTaskId },
      });
    },
    onOpenSidebar: (sidebar) => {
      rightSidebar = sidebar;
    },
    onCloseSidebar: () => {
      rightSidebar = null;
    },
  });

  let resolvedProjectNav = $derived(
    resolveProjectNav(projectNav, projectsStore.projects),
  );
  let activeProject = $derived(
    activeView === APP_VIEW.PROJECTS &&
      resolvedProjectNav.view === PROJECT_SUBVIEW.DETAIL
      ? resolvedProjectNav.project
      : null,
  );
  let selectedTaskGitInfo = $derived(
    tasksStore.selectedTask
      ? projectsStore.getTaskGitInfo(tasksStore.selectedTask.id)
      : null,
  );
  let taskTabs = $derived(
    terminalsStore.getTaskTabs(tasksStore.selectedTask?.id),
  );
  let activeTabId = $derived(
    terminalsStore.getActiveTabId(tasksStore.selectedTask?.id),
  );
  let projectTabs = $derived(
    terminalsStore.getProjectTabs(activeProject?.id ?? null),
  );
  let activeProjectTabId = $derived(
    terminalsStore.getProjectActiveTabId(activeProject?.id ?? null),
  );
  let showingTaskTerminal = $derived(
    activeView === APP_VIEW.TASK &&
      tasksStore.selectedTask !== null &&
      taskTabs.length > 0 &&
      activeTabId !== DEFAULT_TAB_ID,
  );
  let showingProjectTerminal = $derived(
    activeProject !== null &&
      projectTabs.length > 0 &&
      activeProjectTabId !== DEFAULT_TAB_ID,
  );
  let selectedSidebarStep = $derived(
    rightSidebar?.type === "logs" ||
      rightSidebar?.type === "review" ||
      rightSidebar?.type === "pr_review"
      ? (tasksStore.selectedTaskSteps.find(
          (s) => s.step_key === rightSidebar.stepKey,
        ) ?? null)
      : null,
  );
  let selectedSidebarTelemetry = $derived(
    rightSidebar?.type === "review" || rightSidebar?.type === "logs"
      ? (tasksStore.selectedTaskTelemetryByStep[rightSidebar.stepKey] ?? null)
      : null,
  );

  onMount(() => {
    const disposeProjects = projectsStore.init();
    const disposeConnectors = connectorsStore.init();
    const disposeTasks = tasksStore.init();
    issueSpecsStore.refresh();

    const timeInterval = setInterval(() => {
      now = Date.now();
    }, 60_000);

    const handleExternalLinkClick = (event) => {
      if (event.defaultPrevented || event.button !== 0) return;
      const target =
        event.target instanceof Element
          ? event.target.closest("a[href]")
          : null;
      if (!target) return;
      const href = target.getAttribute("href")?.trim();
      if (
        !href ||
        (!href.startsWith("https://") && !href.startsWith("http://"))
      )
        return;
      event.preventDefault();
      openExternalUrl(href).catch((err) => {
        console.error("Failed to open external URL:", err);
      });
    };

    document.addEventListener("click", handleExternalLinkClick, true);
    return () => {
      disposeProjects();
      disposeConnectors();
      disposeTasks();
      issueSpecsStore.destroy();
      router.destroy();
      clearInterval(timeInterval);
      document.removeEventListener("click", handleExternalLinkClick, true);
    };
  });
</script>

<div
  class="flex h-screen flex-col overflow-hidden bg-surface-canvas text-text-primary"
>
  <div class="flex min-h-0 flex-1 overflow-hidden">
    <Sidebar
      tasks={tasksStore.tasks}
      inProgressTaskIds={tasksStore.inProgressTaskIds}
      projectsCount={projectsStore.projects.length}
      issueSpecsCount={issueSpecsStore.specs.length}
      selectedTaskId={tasksStore.selectedTaskId}
      {activeView}
      atlassianConnected={connectorsStore.atlassianConnected}
      githubConnected={connectorsStore.githubConnected}
      loading={tasksStore.loading}
      onSelectTask={(id) =>
        router.navigate(
          { view: APP_VIEW.TASK, params: { taskId: id } },
          {
            onCommit: () => {
              if (
                id !== tasksStore.selectedTaskId &&
                (rightSidebar?.type === "logs" ||
                  rightSidebar?.type === "review")
              ) {
                rightSidebar = null;
              }
              tasksStore.selectTask(id);
              tasksStore.setErrorMsg("");
            },
          },
        )}
      onSelectProjects={openProjectsView}
      onSelectIssueSpecs={() => {
        if (router.view === APP_VIEW.ISSUE_SPECS) {
          issueSpecsStore.refresh();
          return;
        }
        router.navigate(APP_VIEW.ISSUE_SPECS, {
          onCommit: () => {
            issueSpecsStore.refresh();
          },
        });
      }}
      onSelectIssues={() => router.navigate(APP_VIEW.ISSUES)}
      onSelectGithubIssues={() => router.navigate(APP_VIEW.GITHUB_ISSUES)}
      onAddTask={() => (createTaskOpen = true)}
      onOpenSettings={() => (settingsOpen = true)}
    />

    <main class="flex flex-1 flex-col overflow-hidden">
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
            tabs={projectTabs}
            activeTabId={activeProjectTabId ?? DEFAULT_TAB_ID}
            overviewTabId={DEFAULT_TAB_ID}
            onBack={() =>
              router.navigate(toProjectRoute(navigateProjectBack(projectNav)))}
            onOpenWorkflows={(project) =>
              router.navigate(
                toProjectRoute(
                  openProjectWorkflowsNav(project.id, PROJECT_SUBVIEW.DETAIL),
                ),
              )}
            onOpenFolder={projectsStore.openFolder}
            onOpenTerminal={() =>
              terminalsStore.openProjectTerminalTab(selectedProject)}
            onSelectTab={(tabId) =>
              terminalsStore.selectProjectTab(selectedProject.id, tabId)}
            onCloseTab={(tabId) => terminalsStore.closeTab(tabId)}
            onNewTerminal={() =>
              terminalsStore.openProjectTerminalTab(selectedProject)}
          />
        {:else}
          <ProjectsPanel
            projects={projectsStore.projects}
            gitInfoByProject={projectsStore.gitInfoByProject}
            techInfoByProject={projectsStore.techInfoByProject}
            githubAccounts={connectorsStore.githubAccounts}
            slackAccounts={connectorsStore.slackAccounts}
            loading={tasksStore.loading}
            errorMsg={projectsStore.projectErrorMsg}
            {now}
            onAddProject={projectsStore.handleAddProject}
            onRemoveProject={async (id) => {
              await projectsStore.handleRemoveProject(id);
              issueSpecsStore.refresh();
            }}
            onOpenFolder={projectsStore.openFolder}
            onAssignGithubAccount={projectsStore.handleAssignGithubAccount}
            onAssignSlackAccount={projectsStore.handleAssignSlackAccount}
            onOpenSettings={() => openSettings("connectors")}
            onOpenProject={(project) =>
              router.navigate(toProjectRoute(openProjectDetailNav(project.id)))}
            onSelectProject={(project) =>
              router.navigate(
                toProjectRoute(
                  openProjectWorkflowsNav(project.id, PROJECT_SUBVIEW.LIST),
                ),
              )}
          />
        {/if}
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
          onDeleteSpec={(id) => issueSpecsStore.remove(id)}
          onOpenSettings={() => openSettings("connectors")}
          onIssueCreated={(created) => {
            const { message, type, ...extra } =
              formatIssueCreatedToast(created);
            showToast(message, type, extra);
          }}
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
        <TaskHeader
          task={selectedTask}
          gitInfo={selectedTaskGitInfo}
          {now}
          issueSidebarOpen={rightSidebar?.type === "jira"}
          archiving={tasksStore.archivingTaskId === selectedTask.id}
          refreshingIssue={tasksStore.refreshingJira}
          onToggleIssueSidebar={() =>
            (rightSidebar =
              rightSidebar?.type === "jira" ? null : { type: "jira" })}
          onOpenTerminal={() => terminalsStore.openTerminalTab(selectedTask)}
          onArchive={() => tasksStore.handleArchiveTask(selectedTask)}
          onOpenFolder={projectsStore.openFolder}
          onRefreshIssue={() => tasksStore.handleRefreshTaskIssue(selectedTask)}
          onDelete={() => (taskToDelete = selectedTask)}
        />

        {#if tasksStore.errorMsg}
          <div class="shrink-0 px-ui-8 pt-ui-6">
            <div
              class="max-w-4xl rounded-ui-lg border border-status-danger-border bg-status-danger-subtle px-ui-4 py-ui-3 text-ui-sm text-status-danger-text"
            >
              {tasksStore.errorMsg}
            </div>
          </div>
        {/if}

        <TaskTabBar
          tabs={taskTabs}
          {activeTabId}
          overviewTabId={DEFAULT_TAB_ID}
          canOpenTerminal={Boolean(
            !selectedTask.archived_at && selectedTask.worktree_path,
          )}
          onSelectTab={(tabId) =>
            terminalsStore.selectTab(selectedTask.id, tabId)}
          onCloseTab={(tabId) => terminalsStore.closeTab(tabId)}
          onNewTerminal={() => terminalsStore.openTerminalTab(selectedTask)}
        />

        {#if activeTabId === DEFAULT_TAB_ID}
          <div class="min-h-0 flex-1 overflow-y-auto px-8 py-6" role="tabpanel">
            <TaskTimeline
              task={selectedTask}
              steps={tasksStore.selectedTaskSteps}
              telemetryByStep={tasksStore.selectedTaskTelemetryByStep}
              selectedStepKey={rightSidebar?.type === "logs" ||
              rightSidebar?.type === "review" ||
              rightSidebar?.type === "pr_review"
                ? rightSidebar.stepKey
                : null}
              {now}
              rerunningSetup={tasksStore.rerunningSetup}
              prDetails={tasksStore.selectedTaskPrDetails}
              prLoading={tasksStore.selectedTaskPrLoading}
              prError={tasksStore.selectedTaskPrError}
              onSelectStep={(step) => {
                rightSidebar = {
                  type:
                    step.step_type === STEP_TYPE_PR_REVIEW
                      ? "pr_review"
                      : "logs",
                  stepKey: step.step_key,
                };
              }}
              onReviewStep={(step) => {
                rightSidebar = { type: "review", stepKey: step.step_key };
              }}
              onResumeSession={selectedTask.archived_at
                ? undefined
                : (step, telemetry) =>
                    terminalsStore.resumeAgentSession(
                      selectedTask,
                      step,
                      telemetry,
                    )}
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
                    tasksStore.handleRetrySlackNotification(
                      selectedTask,
                      stepKey,
                    )}
              onOpenPrDetails={() => {
                rightSidebar = { type: "pr" };
              }}
              onRefreshPr={() =>
                tasksStore.selectedTask &&
                tasksStore.loadTaskPrDetails(tasksStore.selectedTask)}
              archiving={tasksStore.archivingTaskId === selectedTask.id}
              onArchiveAndRemoveWorktree={() =>
                tasksStore.handleArchiveTask(selectedTask)}
            />
          </div>
        {/if}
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

      <div
        class="relative min-h-0 flex-1"
        class:hidden={!showingTaskTerminal && !showingProjectTerminal}
      >
        {#each terminalsStore.tabs as tab (tab.id)}
          {@const isActive =
            (showingTaskTerminal &&
              tab.taskId === tasksStore.selectedTask?.id &&
              tab.id === activeTabId) ||
            (showingProjectTerminal &&
              tab.projectId === activeProject?.id &&
              tab.id === activeProjectTabId)}
          <div
            class="size-full"
            class:hidden={!isActive}
            role="tabpanel"
            data-testid="terminal-panel"
            data-active={isActive ? "true" : "false"}
          >
            <Terminal
              id={tab.id}
              cwd={tab.cwd}
              active={isActive}
              attach={Boolean(tab.attach)}
              initialCommand={tab.initialCommand ?? null}
            />
          </div>
        {/each}
      </div>
    </main>

    <RightSidebar
      open={activeView === APP_VIEW.TASK &&
        tasksStore.selectedTask !== null &&
        rightSidebar !== null}
      mode={rightSidebar?.type ?? null}
      task={tasksStore.selectedTask}
      step={selectedSidebarStep}
      telemetry={selectedSidebarTelemetry}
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
      onRefreshPr={() =>
        tasksStore.selectedTask &&
        tasksStore.loadTaskPrDetails(tasksStore.selectedTask)}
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
      onOpenConnectors={() => openSettings("connectors")}
      onOpenLlmSettings={() => openSettings("llms")}
      onAddProject={projectsStore.handleAddProject}
      onCreated={tasksStore.handleTaskCreated}
      onClose={() => (createTaskOpen = false)}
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
  </div>

  <StatusFooter
    prPollStatus={tasksStore.prPollStatus}
    llmDownload={connectorsStore.llmDownload}
    onCancelDownload={connectorsStore.cancelBackgroundDownload}
  />

  <ToastBanner {toast} onDismiss={() => (toast = null)} />
</div>
