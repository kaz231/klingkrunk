<script lang="ts">
  import { onMount } from "svelte";
  import {
    AppOverlays,
    createAppShell,
    Sidebar,
    StatusFooter,
    TitleBar,
  } from "$lib/app";
  import { IssueSpecsPanel } from "$lib/features/issue-specs";
  import { GithubIssuesPanel, IssuesPanel } from "$lib/features/issues";
  import { OrchestratorView } from "$lib/features/orchestrators";
  import { PersonasPanel } from "$lib/features/personas";
  import { ProjectPage, ProjectsPanel } from "$lib/features/projects";
  import { SETTINGS_SECTION } from "$lib/features/settings";
  import { RIGHT_SIDEBAR_MODE, TaskView } from "$lib/features/tasks";
  import { TerminalViewport } from "$lib/features/terminals";
  import { ProjectWorkflowsView } from "$lib/features/workflows";
  import { APP_VIEW, PROJECT_SUBVIEW } from "$lib/shared/state/appViews.js";
  import { Button, BUTTON_SIZE, BUTTON_VARIANT, ToastBanner } from "$lib/ui";

  interface TitleBarHandle {
    focusProjectSearch: () => void;
  }

  let titleBarRef = $state<TitleBarHandle | null>(null);

  const shell = createAppShell();
  const {
    approvalsStore,
    connectorsStore,
    issueSpecsStore,
    orchestratorsStore,
    personasStore,
    projectsStore,
    tasksStore,
  } = shell.stores;

  onMount(() =>
    shell.mountShell({
      onProjectSearch: () => titleBarRef?.focusProjectSearch(),
    }),
  );
</script>

<div
  class="flex h-screen flex-col overflow-hidden bg-surface-canvas text-text-primary"
>
  <TitleBar
    bind:this={titleBarRef}
    projects={projectsStore.projects}
    pendingSpecTasks={shell.pendingSpecTasks}
    canGoBack={shell.router.canGoBack}
    canGoForward={shell.router.canGoForward}
    isMac={shell.isMac}
    searchShortcutLabel={shell.projectSearchShortcutLabel}
    onBack={() => shell.router.back()}
    onForward={() => shell.router.forward()}
    onSelectProject={(project) => shell.openProjectDetail(project.id)}
    onSelectPendingSpecTask={shell.openPendingSpecTask}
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
      selectedProjectId={shell.selectedSidebarProjectId}
      selectedOrchestratorId={orchestratorsStore.selectedOrchestratorId}
      activeView={shell.activeView}
      loading={tasksStore.loading}
      onSelectTask={shell.openTaskView}
      onSelectOrchestrator={shell.openOrchestratorView}
      onSelectProject={shell.openProjectDetail}
      onSelectProjects={shell.openProjectsView}
      onAddProject={shell.handleAddProjectFromSidebar}
      onSelectIssueSpecs={shell.openIssueSpecsView}
      onSelectPersonas={shell.openPersonasView}
      onAddTask={shell.openCreateTask}
      onOpenSettings={() => shell.openSettings(SETTINGS_SECTION.CONNECTORS)}
    />

    <main class="flex min-w-80 flex-1 flex-col overflow-hidden">
      {#if shell.activeView === APP_VIEW.PROJECTS}
        {#if shell.resolvedProjectNav.view === PROJECT_SUBVIEW.WORKFLOWS && shell.resolvedProjectNav.project}
          <ProjectWorkflowsView
            project={shell.resolvedProjectNav.project}
            gitInfo={projectsStore.gitInfoByProject[
              shell.resolvedProjectNav.project.id
            ] ?? null}
            backLabel={shell.resolvedProjectNav.workflowsBackLabel}
            onBack={() => shell.navigateBackFromProject(false)}
          />
        {:else if shell.resolvedProjectNav.view === PROJECT_SUBVIEW.DETAIL && shell.resolvedProjectNav.project}
          {@const selectedProject = shell.resolvedProjectNav.project}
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
            now={shell.now}
            tasks={tasksStore.tasks}
            issueSpecs={issueSpecsStore.specs}
            issueSpecsLoading={issueSpecsStore.loading}
            issueSpecsError={issueSpecsStore.error}
            connectorStatus={connectorsStore.connectorStatus}
            githubAccounts={connectorsStore.githubAccounts}
            slackAccounts={connectorsStore.slackAccounts}
            onBack={() => shell.navigateBackFromProject(true)}
            onOpenWorkflows={shell.openProjectWorkflows}
            onOpenFolder={projectsStore.openFolder}
            checkVscodeAvailable={shell.desktop.vscode.isAvailable}
            openInVscode={shell.desktop.vscode.openDirectory}
            openExternal={shell.desktop.browser.openUrl}
            openFileInVscode={shell.desktop.vscode.openFile}
            revealFileInFinder={shell.desktop.fileManager.revealFile}
            onRenameProject={projectsStore.handleRenameProject}
            onUpdateIssueSource={projectsStore.handleSetIssueSource}
            onUpdateJiraJql={projectsStore.handleSetJiraJql}
            onUpdateOrchestratorSettings={projectsStore.handleSetOrchestratorSettings}
            onAssignGithubAccount={projectsStore.handleAssignGithubAccount}
            onAssignSlackAccount={projectsStore.handleAssignSlackAccount}
            onDeleteProject={shell.handleDeleteProject}
            onRefreshGitState={projectsStore.refreshProjectGitControls}
            onSwitchBranch={projectsStore.switchProjectBranch}
            onPullBranch={projectsStore.pullProjectBranch}
            onOpenTask={shell.openTaskView}
            onRunWorkflowForIssue={shell.openCreateTaskForProjectIssue}
            onRunOrchestratorForIssue={shell.handleRunOrchestratorForIssue}
            onCreateIssueSpec={(input) => issueSpecsStore.create(input)}
            onUpdateIssueSpec={(id, input) => issueSpecsStore.update(id, input)}
            onDeleteIssueSpec={shell.handleDeleteIssueSpec}
            onOpenSettings={() =>
              shell.openSettings(SETTINGS_SECTION.CONNECTORS)}
            onIssueCreated={shell.handleIssueCreated}
            onIssueUpdated={shell.handleIssueUpdated}
            onRefineNoChanges={shell.handleIssueRefineNoChanges}
          />
        {:else}
          <ProjectsPanel
            projects={projectsStore.projects}
            gitInfoByProject={projectsStore.gitInfoByProject}
            techInfoByProject={projectsStore.techInfoByProject}
            loading={tasksStore.loading}
            errorMsg={projectsStore.projectErrorMsg}
            now={shell.now}
            onAddProject={projectsStore.handleAddProject}
            onOpenFolder={projectsStore.openFolder}
            onOpenProject={(project) => shell.openProjectDetail(project.id)}
          />
        {/if}
      {:else if shell.activeView === APP_VIEW.ORCHESTRATOR}
        <OrchestratorView
          orchestrator={orchestratorsStore.selectedOrchestrator}
          errorMsg={orchestratorsStore.errorMsg}
          onOpenTask={shell.openTaskView}
          onOpenProject={shell.openProjectDetail}
          onRetrySubtask={orchestratorsStore.retrySubtask}
          onArchiveOrchestrator={orchestratorsStore.archive}
        />
      {:else if shell.activeView === APP_VIEW.ISSUE_SPECS}
        <IssueSpecsPanel
          specs={issueSpecsStore.specs}
          loading={issueSpecsStore.loading}
          error={issueSpecsStore.error}
          projects={projectsStore.projects}
          connectorStatus={connectorsStore.connectorStatus}
          githubAccounts={connectorsStore.githubAccounts}
          onCreateSpec={(input) => issueSpecsStore.create(input)}
          onUpdateSpec={(id, input) => issueSpecsStore.update(id, input)}
          onDeleteSpec={shell.handleDeleteIssueSpec}
          onOpenSettings={() => shell.openSettings(SETTINGS_SECTION.CONNECTORS)}
          onIssueCreated={shell.handleIssueCreated}
          checkVscodeAvailable={shell.desktop.vscode.isAvailable}
          openFileInVscode={shell.desktop.vscode.openFile}
          revealFileInFinder={shell.desktop.fileManager.revealFile}
        />
      {:else if shell.activeView === APP_VIEW.PERSONAS}
        <PersonasPanel
          personas={personasStore.personas}
          loading={personasStore.loading}
          error={personasStore.error}
          onCreatePersona={(input) => personasStore.create(input)}
          onUpdatePersona={(id, input) => personasStore.update(id, input)}
        />
      {:else if shell.activeView === APP_VIEW.ISSUES}
        <IssuesPanel
          connectorStatus={connectorsStore.connectorStatus}
          onOpenSettings={() => shell.openSettings(SETTINGS_SECTION.CONNECTORS)}
        />
      {:else if shell.activeView === APP_VIEW.GITHUB_ISSUES}
        <GithubIssuesPanel
          githubAccounts={connectorsStore.githubAccounts}
          projects={projectsStore.projects}
          onOpenSettings={() => shell.openSettings(SETTINGS_SECTION.CONNECTORS)}
          onSelectProjects={shell.openProjectsView}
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
          gitInfo={shell.selectedTaskGitInfo}
          steps={tasksStore.selectedTaskSteps}
          telemetryByStep={tasksStore.selectedTaskTelemetryByStep}
          pendingApprovalsByRunId={approvalsStore.pendingByRunId}
          errorMsg={tasksStore.errorMsg}
          now={shell.now}
          selectedStepKey={shell.selectedSidebarStepKey}
          isTaskSelected={shell.rightSidebar?.type === RIGHT_SIDEBAR_MODE.JIRA}
          rerunningSetup={tasksStore.rerunningSetup}
          archiving={tasksStore.archivingTaskId === selectedTask.id}
          refreshingIssue={tasksStore.refreshingJira}
          prDetails={tasksStore.selectedTaskPrDetails}
          prLoading={tasksStore.selectedTaskPrLoading}
          prError={tasksStore.selectedTaskPrError}
          onArchive={() => tasksStore.handleArchiveTask(selectedTask)}
          onOpenFolder={projectsStore.openFolder}
          onOpenProject={shell.openProjectDetail}
          onRefreshIssue={() => tasksStore.handleRefreshTaskIssue(selectedTask)}
          onDelete={() => (shell.taskToDelete = selectedTask)}
          onSelectTask={shell.selectTaskIssueSidebar}
          onSelectStep={shell.selectStepSidebar}
          onReviewStep={shell.selectReviewSidebar}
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
          onResolveApproval={async (requestId, decision, feedback) => {
            await approvalsStore.resolve(requestId, decision, feedback);
          }}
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
                onclick={shell.openCreateTask}
              >
                <span aria-hidden="true">+</span>
                <span>New Task</span>
              </Button>
            </div>
          </div>
        </div>
      {/if}

      <TerminalViewport
        activeTaskId={shell.activeView === APP_VIEW.TASK
          ? (tasksStore.selectedTask?.id ?? null)
          : null}
        activeProjectId={shell.activeProject?.id ?? null}
      />
    </main>

    <AppOverlays {shell} />
  </div>

  <StatusFooter
    prPollStatus={tasksStore.prPollStatus}
    llmDownload={connectorsStore.llmDownload}
    onCancelDownload={connectorsStore.cancelBackgroundDownload}
    onRetryPrPoll={tasksStore.refreshTrackedPrs}
  />

  <ToastBanner toast={shell.toast} onDismiss={shell.dismissToast} />
</div>
