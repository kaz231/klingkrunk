<script lang="ts">
  import { LocalIpcApprovalDialog } from "$lib/features/approvals";
  import { GithubReconnectDialog } from "$lib/features/connectors";
  import { SettingsDialog, SETTINGS_SECTION } from "$lib/features/settings";
  import {
    CreateTaskDialog,
    DeleteTaskDialog,
    ForceArchiveDialog,
    PrCodeReviewView,
    RightSidebar,
  } from "$lib/features/tasks";
  import { APP_VIEW } from "$lib/shared/state/appViews.js";
  import type { AppShell } from "../createAppShell.svelte.js";

  interface Props {
    shell: AppShell;
  }

  let { shell }: Props = $props();

  const { connectorsStore, localIpcApprovalsStore, projectsStore, tasksStore } =
    $derived(shell.stores);
</script>

<RightSidebar
  open={shell.activeView === APP_VIEW.TASK &&
    tasksStore.selectedTask !== null &&
    shell.rightSidebar !== null}
  mode={shell.rightSidebar?.type ?? null}
  task={tasksStore.selectedTask}
  step={shell.selectedSidebarStep}
  telemetry={shell.selectedSidebarTelemetry}
  blackboard={tasksStore.selectedTaskBlackboard}
  prDetails={tasksStore.selectedTaskPrDetails}
  prLoading={tasksStore.selectedTaskPrLoading}
  prError={tasksStore.selectedTaskPrError}
  rerunningSetup={tasksStore.rerunningSetup}
  onClose={shell.closeRightSidebar}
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
  onOpenPrCodeReview={shell.openPrCodeReview}
/>

<PrCodeReviewView
  open={shell.prCodeReviewOpen &&
    shell.activeView === APP_VIEW.TASK &&
    shell.canOpenSelectedPrCodeReview}
  task={tasksStore.selectedTask}
  prDetails={tasksStore.selectedTaskPrDetails}
  onClose={shell.closePrCodeReview}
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
  open={shell.createTaskOpen}
  projects={projectsStore.projects}
  connectorStatus={connectorsStore.connectorStatus}
  githubAccounts={connectorsStore.githubAccounts}
  llmModels={connectorsStore.llmModels}
  prefill={shell.createTaskPrefill}
  onOpenConnectors={() => shell.openSettings(SETTINGS_SECTION.CONNECTORS)}
  onOpenLlmSettings={() => shell.openSettings(SETTINGS_SECTION.LLMS)}
  onAddProject={projectsStore.handleAddProject}
  onCreated={tasksStore.handleTaskCreated}
  onClose={shell.closeCreateTask}
/>

<DeleteTaskDialog
  open={shell.taskToDelete !== null}
  task={shell.taskToDelete}
  onDeleted={tasksStore.handleTaskDeleted}
  onClose={() => (shell.taskToDelete = null)}
/>

<SettingsDialog
  open={shell.settingsOpen}
  initialSection={shell.settingsSection}
  connectorStatus={connectorsStore.connectorStatus}
  githubAccounts={connectorsStore.githubAccounts}
  slackAccounts={connectorsStore.slackAccounts}
  llmModels={connectorsStore.llmModels}
  llmDownload={connectorsStore.llmDownload}
  updater={shell.desktop.updater}
  onConnectorChange={(status) => connectorsStore.setConnectorStatus(status)}
  onGithubAccountsChange={connectorsStore.handleGithubAccountsChanged}
  onSlackAccountsChange={connectorsStore.handleSlackAccountsChanged}
  onLlmChange={connectorsStore.loadLlmModels}
  onClose={shell.closeSettings}
/>

<GithubReconnectDialog
  open={shell.githubReconnectOpen}
  onConnected={connectorsStore.handleGithubAccountsChanged}
  onClose={shell.closeGithubReconnect}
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
