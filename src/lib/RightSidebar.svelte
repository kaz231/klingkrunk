<script>
  import { SideDrawer } from "$lib/ui";
  import DiffReviewDrawer from "./drawer/DiffReviewDrawer.svelte";
  import IssueDetailDrawer from "./drawer/IssueDetailDrawer.svelte";
  import PrDetailsDrawer from "./drawer/PrDetailsDrawer.svelte";
  import PrReviewDetailDrawer from "./drawer/PrReviewDetailDrawer.svelte";
  import StepLogsDrawer from "./drawer/StepLogsDrawer.svelte";
  import {
    getRightSidebarAriaLabel,
    getRightSidebarTitle,
    getRightSidebarWidthRem,
    isWideRightSidebarMode,
    RIGHT_SIDEBAR_MODE,
  } from "./rightSidebarConfig.js";

  let {
    open = false,
    mode = null,
    task = null,
    step = null,
    telemetry = null,
    prDetails = null,
    prLoading = false,
    prError = null,
    onClose,
    onRerunSetup,
    onRetrySlackNotification,
    onRefreshPr,
    rerunningSetup = false,
  } = $props();

  // Keep the last rendered content visible while the exit animation runs,
  // then clear it once SideDrawer fires onAfterClose.
  let renderedMode = $state(null);
  let renderedTask = $state(null);
  let renderedStep = $state(null);
  let renderedTelemetry = $state(null);
  let collapsedFiles = $state({});
  let activeTargetTaskId = null;
  let activeTargetStepKey = null;

  let shouldShow = $derived(Boolean(open && mode && task));
  let activeMode = $derived(renderedMode ?? mode);
  let isWide = $derived(isWideRightSidebarMode(activeMode));
  let defaultWidthRem = $derived(getRightSidebarWidthRem(activeMode));
  let drawerTitle = $derived(
    renderedMode && renderedTask
      ? getRightSidebarTitle({
          mode: renderedMode,
          task: renderedTask,
          step: renderedStep,
          prDetails,
        })
      : "",
  );

  $effect(() => {
    if (!shouldShow) return;

    const nextTaskId = task?.id ?? null;
    const nextStepKey = step?.step_key ?? null;
    if (
      nextTaskId !== activeTargetTaskId ||
      nextStepKey !== activeTargetStepKey
    ) {
      collapsedFiles = {};
    }
    activeTargetTaskId = nextTaskId;
    activeTargetStepKey = nextStepKey;

    renderedMode = mode;
    renderedTask = task;
    renderedStep = step;
    renderedTelemetry = telemetry;
  });

  function handleAfterClose() {
    renderedTask = null;
    renderedStep = null;
    renderedTelemetry = null;
  }

  function toggleFileCollapse(path) {
    const currentlyCollapsed =
      Object.hasOwn(collapsedFiles, path) && Boolean(collapsedFiles[path]);
    collapsedFiles = {
      ...collapsedFiles,
      [path]: !currentlyCollapsed,
    };
  }
</script>

<SideDrawer
  open={shouldShow}
  title={drawerTitle}
  ariaLabel={getRightSidebarAriaLabel(renderedMode)}
  {defaultWidthRem}
  handleAriaLabel="Resize right sidebar"
  handleTestId="right-sidebar-resize-handle"
  {onClose}
  onAfterClose={handleAfterClose}
  data-right-sidebar=""
  data-wide={isWide ? "true" : undefined}
>
  {#if renderedMode && renderedTask}
    {#if renderedMode === RIGHT_SIDEBAR_MODE.JIRA}
      <IssueDetailDrawer task={renderedTask} />
    {:else if renderedMode === RIGHT_SIDEBAR_MODE.PR}
      <PrDetailsDrawer
        task={renderedTask}
        {prDetails}
        {prLoading}
        {prError}
        {onRefreshPr}
      />
    {:else if renderedMode === RIGHT_SIDEBAR_MODE.PR_REVIEW}
      {#if renderedStep}
        <PrReviewDetailDrawer step={renderedStep} />
      {:else}
        <div
          class="flex min-h-0 flex-1 items-center justify-center p-ui-6 text-center text-ui-xs text-text-muted"
        >
          Pull request review details unavailable for this task.
        </div>
      {/if}
    {:else if renderedMode === RIGHT_SIDEBAR_MODE.LOGS}
      {#if renderedStep}
        <StepLogsDrawer
          open={shouldShow}
          step={renderedStep}
          {rerunningSetup}
          {onRerunSetup}
          {onRetrySlackNotification}
        />
      {:else}
        <div
          class="flex min-h-0 flex-1 items-center justify-center p-ui-6 text-center text-ui-xs text-text-muted"
        >
          Step logs unavailable for this task.
        </div>
      {/if}
    {:else if renderedMode === RIGHT_SIDEBAR_MODE.REVIEW}
      {#if renderedStep}
        <DiffReviewDrawer
          task={renderedTask}
          step={renderedStep}
          telemetry={renderedTelemetry}
          {collapsedFiles}
          onToggleFileCollapse={toggleFileCollapse}
        />
      {:else}
        <div
          class="flex min-h-0 flex-1 items-center justify-center p-ui-6 text-center text-ui-xs text-text-muted"
        >
          Step review unavailable for this task.
        </div>
      {/if}
    {/if}
  {/if}
</SideDrawer>
