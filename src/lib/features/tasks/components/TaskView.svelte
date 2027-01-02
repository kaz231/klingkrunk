<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import type {
    AgentApprovalEvent,
    ApprovalDecision,
  } from "$lib/features/approvals";
  import { createGuardedAction } from "$lib/shared/utils/asyncAction.js";
  import TaskHeader from "./TaskHeader.svelte";
  import TaskTimeline from "./TaskTimeline.svelte";
  import {
    createTerminalsStore,
    DEFAULT_TAB_ID,
    getTerminalsContext,
    TaskTabBar,
  } from "$lib/features/terminals";
  import type { TimelineStepLike, TimelineTelemetryLike } from "../timeline.js";
  import type { GitInfo } from "$lib/features/projects";
  import type { PullRequestDetails, Task, TaskStep } from "../types.js";

  interface TaskViewProps {
    task: Task;
    gitInfo?: GitInfo | null;
    steps?: TimelineStepLike[];
    telemetryByStep?: Record<string, TimelineTelemetryLike>;
    pendingApprovalsByRunId?: Record<string, AgentApprovalEvent[]>;
    errorMsg?: string;
    now?: number;
    selectedStepKey?: string | null;
    isTaskSelected?: boolean;
    rerunningSetup?: boolean;
    archiving?: boolean;
    exporting?: boolean;
    refreshingIssue?: boolean;
    prDetails?: PullRequestDetails | null;
    prLoading?: boolean;
    prError?: string | null;
    checkVscodeAvailable?: (() => Promise<boolean>) | undefined;
    openInVscode?: ((path: string) => Promise<unknown>) | undefined;
    onArchive?: () => void;
    onExport?: () => void;
    onOpenFolder?: (path: string) => void;
    onOpenProject?: (projectId: number) => void;
    onRefreshIssue?: () => void;
    onDelete?: () => void;
    onSelectTask?: (task: Task | null | undefined) => void;
    onSelectStep?: (step: TaskStep | TimelineStepLike) => void;
    onReviewStep?: (step: TaskStep | TimelineStepLike) => void;
    onRerunSetup?: () => void;
    onRetryWorkflow?: (stepKey?: string | null) => void;
    onRetrySlackNotification?: (stepKey: string) => void;
    onRetryIssueUpdate?: (stepKey: string) => void;
    onResolveApproval?: (
      requestId: string,
      decision: ApprovalDecision,
      feedback: string | null,
    ) => Promise<void> | void;
    onRefreshPr?: () => void;
  }

  let {
    task,
    gitInfo = null,
    steps = [],
    telemetryByStep = {},
    pendingApprovalsByRunId = {},
    errorMsg = "",
    now = Date.now(),
    selectedStepKey = null,
    isTaskSelected = false,
    rerunningSetup = false,
    archiving = false,
    exporting = false,
    refreshingIssue = false,
    prDetails = null,
    prLoading = false,
    prError = null,
    checkVscodeAvailable = undefined,
    openInVscode = undefined,
    onArchive,
    onExport,
    onOpenFolder,
    onOpenProject,
    onRefreshIssue,
    onDelete,
    onSelectTask,
    onSelectStep,
    onReviewStep,
    onRerunSetup,
    onRetryWorkflow,
    onRetrySlackNotification,
    onRetryIssueUpdate,
    onResolveApproval,
    onRefreshPr,
  }: TaskViewProps = $props();

  const contextTerminalsStore = getTerminalsContext();
  const terminalsStore = contextTerminalsStore ?? createTerminalsStore();
  let disposed = false;
  onDestroy(() => {
    disposed = true;
    if (!contextTerminalsStore) {
      terminalsStore.destroy();
    }
  });

  let vscodeAvailable = $state(false);
  let openingInVscode = $state(false);
  let vscodeError = $state("");

  const vscodeAction = createGuardedAction({
    isDisposed: () => disposed,
    getScopeKey: () => task?.id ?? null,
    setBusy: (val) => {
      openingInVscode = val;
    },
    setError: (msg) => {
      vscodeError = msg;
    },
    fallbackError: "Failed to open worktree in VS Code.",
  });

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
  });

  let lastVscodeScope = "";
  $effect(() => {
    const nextScope = `${task?.id ?? ""}:${task?.worktree_path?.trim() ?? ""}:${Boolean(task?.archived_at)}`;
    if (nextScope !== lastVscodeScope) {
      lastVscodeScope = nextScope;
      vscodeAction.reset();
    }
  });

  async function handleOpenInVscode(targetPath: string): Promise<void> {
    const trimmedPath = typeof targetPath === "string" ? targetPath.trim() : "";
    if (!trimmedPath || openingInVscode || typeof openInVscode !== "function") {
      return;
    }
    await vscodeAction.run(async () => openInVscode(trimmedPath));
  }

  let tabs = $derived(terminalsStore.getTaskTabs(task?.id));
  let activeTabId = $derived(
    terminalsStore.getActiveTabId(task?.id) ?? DEFAULT_TAB_ID,
  );
  let isOverviewActive = $derived(
    activeTabId === DEFAULT_TAB_ID || !tabs.some((t) => t.id === activeTabId),
  );
  let canOpenTerminal = $derived(
    Boolean(!task?.archived_at && task?.worktree_path),
  );
</script>

<div
  class={isOverviewActive
    ? "flex min-h-0 flex-1 flex-col overflow-hidden"
    : "flex shrink-0 flex-col"}
>
  <TaskHeader
    {task}
    {gitInfo}
    {now}
    {archiving}
    {exporting}
    {refreshingIssue}
    {vscodeAvailable}
    {openingInVscode}
    {vscodeError}
    {onArchive}
    {onExport}
    {onOpenFolder}
    onOpenInVscode={typeof openInVscode === "function"
      ? handleOpenInVscode
      : undefined}
    {onOpenProject}
    {onRefreshIssue}
    {onDelete}
  />

  {#if errorMsg}
    <div class="shrink-0 px-ui-8 pt-ui-6">
      <div
        class="max-w-4xl rounded-ui-lg border border-status-danger-border bg-status-danger-subtle px-ui-4 py-ui-3 text-ui-sm text-status-danger-text"
      >
        {errorMsg}
      </div>
    </div>
  {/if}

  <TaskTabBar
    {tabs}
    activeTabId={isOverviewActive ? DEFAULT_TAB_ID : activeTabId}
    overviewTabId={DEFAULT_TAB_ID}
    {canOpenTerminal}
    onSelectTab={(tabId) => terminalsStore.selectTab(task.id, tabId)}
    onCloseTab={(tabId) => terminalsStore.closeTab(tabId)}
    onNewTerminal={() => terminalsStore.openTerminalTab(task)}
  />

  {#if isOverviewActive}
    <div class="flex min-h-0 flex-1 flex-col overflow-hidden" role="tabpanel">
      <TaskTimeline
        {task}
        {steps}
        {telemetryByStep}
        {pendingApprovalsByRunId}
        {selectedStepKey}
        {isTaskSelected}
        {now}
        {rerunningSetup}
        {prDetails}
        {prLoading}
        {prError}
        {onSelectTask}
        {onSelectStep}
        {onReviewStep}
        onResumeSession={task.archived_at
          ? undefined
          : (step, telemetry) =>
              terminalsStore.resumeAgentSession(
                task,
                step as TaskStep,
                telemetry as Record<string, unknown> | null | undefined,
              )}
        {onRerunSetup}
        {onRetryWorkflow}
        {onRetrySlackNotification}
        {onRetryIssueUpdate}
        {onResolveApproval}
        {onRefreshPr}
        {archiving}
        onArchiveAndRemoveWorktree={onArchive}
      />
    </div>
  {/if}
</div>
