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
  import { STEP_TYPE_PR_REVIEW } from "./lib/timeline.js";
  import {
    createConnectorsStore,
    createIssueSpecsStore,
    createProjectsStore,
    createTasksStore,
    createTerminalsStore,
    DEFAULT_TAB_ID,
  } from "./lib/stores/index.js";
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
  let activeView = $state("task");
  let projectNav = $state(createProjectNavState());
  let rightSidebar = $state(null);
  let toast = $state(null);
  let toastSeq = 0;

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
      activeView = "task";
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
      clearInterval(timeInterval);
      document.removeEventListener("click", handleExternalLinkClick, true);
    };
  });
</script>

<div class="flex h-screen flex-col overflow-hidden bg-slate-950 text-slate-100">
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
      onSelectTask={(id) => {
        if (
          id !== tasksStore.selectedTaskId &&
          (rightSidebar?.type === "logs" || rightSidebar?.type === "review")
        ) {
          rightSidebar = null;
        }
        tasksStore.selectTask(id);
        activeView = "task";
        tasksStore.setErrorMsg("");
      }}
      onSelectProjects={() => {
        activeView = APP_VIEW.PROJECTS;
        projectNav = createProjectNavState();
        projectsStore.setProjectErrorMsg("");
      }}
      onSelectIssueSpecs={() => {
        activeView = APP_VIEW.ISSUE_SPECS;
        issueSpecsStore.refresh();
      }}
      onSelectIssues={() => (activeView = "issues")}
      onSelectGithubIssues={() => (activeView = "github-issues")}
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
            onBack={() => (projectNav = navigateProjectBack(projectNav))}
          />
        {:else if resolvedProjectNav.view === PROJECT_SUBVIEW.DETAIL && resolvedProjectNav.project}
          <ProjectPage
            project={resolvedProjectNav.project}
            gitInfo={projectsStore.gitInfoByProject[
              resolvedProjectNav.project.id
            ] ?? null}
            onBack={() => (projectNav = navigateProjectBack(projectNav))}
            onOpenWorkflows={(project) =>
              (projectNav = openProjectWorkflowsNav(
                project.id,
                PROJECT_SUBVIEW.DETAIL,
              ))}
            onOpenFolder={projectsStore.openFolder}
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
              (projectNav = openProjectDetailNav(project.id))}
            onSelectProject={(project) =>
              (projectNav = openProjectWorkflowsNav(
                project.id,
                PROJECT_SUBVIEW.LIST,
              ))}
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
      {:else if activeView === "issues"}
        <IssuesPanel
          connectorStatus={connectorsStore.connectorStatus}
          onOpenSettings={() => (settingsOpen = true)}
        />
      {:else if activeView === "github-issues"}
        <GithubIssuesPanel
          githubAccounts={connectorsStore.githubAccounts}
          projects={projectsStore.projects}
          onOpenSettings={() => openSettings("connectors")}
          onSelectProjects={() => {
            activeView = APP_VIEW.PROJECTS;
            projectNav = createProjectNavState();
            projectsStore.setProjectErrorMsg("");
          }}
        />
      {:else if tasksStore.loading}
        <div
          class="flex h-full items-center justify-center p-8 text-sm text-slate-500"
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
          <div class="shrink-0 px-8 pt-6">
            <div
              class="max-w-4xl rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-300"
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
        <div class="flex h-full flex-col p-8">
          {#if tasksStore.errorMsg}
            <div
              class="mx-auto mb-6 w-full max-w-3xl rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-300"
            >
              {tasksStore.errorMsg}
            </div>
          {/if}

          <div class="flex flex-1 items-center justify-center">
            <div
              class="max-w-sm rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 p-8 text-center"
            >
              <h2 class="text-base font-semibold text-slate-200">
                No tasks yet
              </h2>
              <p class="mt-2 text-sm text-slate-400">
                Create a task by pairing a Jira issue with a local project and a
                dedicated git worktree.
              </p>
              <button
                type="button"
                onclick={() => (createTaskOpen = true)}
                class="mt-5 inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-sky-500 px-4 py-2 text-sm font-medium text-slate-950 transition hover:bg-sky-400 active:bg-sky-600"
              >
                <span aria-hidden="true">+</span>
                <span>New Task</span>
              </button>
            </div>
          </div>
        </div>
      {/if}

      <div
        class="relative min-h-0 flex-1"
        class:hidden={activeView !== "task" ||
          !tasksStore.selectedTask ||
          taskTabs.length === 0 ||
          activeTabId === DEFAULT_TAB_ID}
      >
        {#each terminalsStore.tabs as tab (tab.id)}
          {@const isActive =
            activeView === "task" &&
            tasksStore.selectedTask !== null &&
            tab.taskId === tasksStore.selectedTask.id &&
            tab.id === activeTabId}
          <div
            class="h-full w-full"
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
      open={activeView === "task" &&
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
