<script>
  import { Button, BUTTON_SIZE, BUTTON_VARIANT, SideDrawer } from "$lib/ui";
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
    onOpenPrCodeReview = undefined,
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

{#snippet prHeaderActions()}
  <Button
    variant={BUTTON_VARIANT.GHOST}
    size={BUTTON_SIZE.ICON}
    onclick={() => onOpenPrCodeReview?.()}
    aria-label="Code review"
    title="Code review"
    data-testid="pr-code-review-button"
    class="shrink-0"
  >
    <svg
      class="size-4"
      viewBox="0 0 20 20"
      fill="currentColor"
      aria-hidden="true"
    >
      <path
        fill-rule="evenodd"
        d="M6.28 5.22a.75.75 0 0 1 0 1.06L2.56 10l3.72 3.72a.75.75 0 0 1-1.06 1.06L.97 10.53a.75.75 0 0 1 0-1.06l4.25-4.25a.75.75 0 0 1 1.06 0Zm7.44 0a.75.75 0 0 1 1.06 0l4.25 4.25a.75.75 0 0 1 0 1.06l-4.25 4.25a.75.75 0 0 1-1.06-1.06L17.44 10l-3.72-3.72a.75.75 0 0 1 0-1.06ZM11.377 2.011a.75.75 0 0 1 .612.867l-2.5 14.5a.75.75 0 0 1-1.478-.255l2.5-14.5a.75.75 0 0 1 .866-.612Z"
        clip-rule="evenodd"
      />
    </svg>
  </Button>
{/snippet}

<SideDrawer
  open={shouldShow}
  title={drawerTitle}
  ariaLabel={getRightSidebarAriaLabel(renderedMode)}
  {defaultWidthRem}
  handleAriaLabel="Resize right sidebar"
  handleTestId="right-sidebar-resize-handle"
  headerActions={renderedMode === RIGHT_SIDEBAR_MODE.PR
    ? prHeaderActions
    : undefined}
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
