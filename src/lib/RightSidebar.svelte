<script>
  import {
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    CodeBracketIcon,
    SegmentedControl,
    SideDrawer,
  } from "$lib/ui";
  import DiffReviewDrawer from "./drawer/DiffReviewDrawer.svelte";
  import IssueDetailDrawer from "./drawer/IssueDetailDrawer.svelte";
  import PrDetailsDrawer from "./drawer/PrDetailsDrawer.svelte";
  import PrReviewDetailDrawer from "./drawer/PrReviewDetailDrawer.svelte";
  import StepLogsDrawer from "./drawer/StepLogsDrawer.svelte";
  import { canOpenPrCodeReview } from "./prCodeReview.js";
  import {
    getRightSidebarAriaLabel,
    getRightSidebarTitle,
    getRightSidebarWidthRem,
    isWideRightSidebarMode,
    PR_SIDEBAR_TAB,
    PR_SIDEBAR_TAB_OPTIONS,
    RIGHT_SIDEBAR_MODE,
  } from "./rightSidebarConfig.js";
  import { STEP_TYPE_CREATE_PR } from "./timeline.js";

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
  let prTab = $state(PR_SIDEBAR_TAB.DETAILS);
  let activeTargetTaskId = null;
  let activeTargetStepKey = null;
  let activeTargetMode = null;
  let wasShown = false;

  let shouldShow = $derived(Boolean(open && mode && task));
  let activeMode = $derived(renderedMode ?? mode);
  let isWide = $derived(isWideRightSidebarMode(activeMode));
  let defaultWidthRem = $derived(getRightSidebarWidthRem(activeMode));
  let hasPrStepTabs = $derived(
    renderedMode === RIGHT_SIDEBAR_MODE.PR &&
      renderedStep?.step_type === STEP_TYPE_CREATE_PR,
  );
  let canShowPrCodeReview = $derived(
    renderedMode === RIGHT_SIDEBAR_MODE.PR &&
      canOpenPrCodeReview(renderedTask, prDetails),
  );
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
    if (!shouldShow) {
      wasShown = false;
      return;
    }

    const nextTaskId = task?.id ?? null;
    const nextStepKey = step?.step_key ?? null;
    const targetChanged =
      nextTaskId !== activeTargetTaskId || nextStepKey !== activeTargetStepKey;
    if (targetChanged) {
      collapsedFiles = {};
    }
    if (!wasShown || targetChanged || mode !== activeTargetMode) {
      prTab = PR_SIDEBAR_TAB.DETAILS;
    }
    wasShown = true;
    activeTargetTaskId = nextTaskId;
    activeTargetStepKey = nextStepKey;
    activeTargetMode = mode;

    renderedMode = mode;
    renderedTask = task;
    renderedStep = step;
    renderedTelemetry = telemetry;
  });

  function handleAfterClose() {
    renderedTask = null;
    renderedStep = null;
    renderedTelemetry = null;
    prTab = PR_SIDEBAR_TAB.DETAILS;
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
    <CodeBracketIcon />
  </Button>
{/snippet}

<SideDrawer
  open={shouldShow}
  title={drawerTitle}
  ariaLabel={getRightSidebarAriaLabel(renderedMode)}
  {defaultWidthRem}
  handleAriaLabel="Resize right sidebar"
  handleTestId="right-sidebar-resize-handle"
  headerActions={canShowPrCodeReview ? prHeaderActions : undefined}
  {onClose}
  onAfterClose={handleAfterClose}
  data-right-sidebar=""
  data-wide={isWide ? "true" : undefined}
>
  {#if renderedMode && renderedTask}
    {#if renderedMode === RIGHT_SIDEBAR_MODE.JIRA}
      <IssueDetailDrawer task={renderedTask} />
    {:else if renderedMode === RIGHT_SIDEBAR_MODE.PR}
      {#if hasPrStepTabs}
        <div
          class="flex shrink-0 items-center border-b border-border-subtle px-ui-5 py-ui-2-5"
        >
          <SegmentedControl
            options={PR_SIDEBAR_TAB_OPTIONS}
            value={prTab}
            onChange={(nextTab) => {
              prTab = nextTab;
            }}
            ariaLabel="Pull request sidebar view"
            data-testid="pr-sidebar-segmented-control"
          />
        </div>
      {/if}
      {#if hasPrStepTabs && prTab === PR_SIDEBAR_TAB.LOGS}
        <StepLogsDrawer
          open={shouldShow}
          step={renderedStep}
          {rerunningSetup}
          {onRerunSetup}
          {onRetrySlackNotification}
        />
      {:else}
        <PrDetailsDrawer
          task={renderedTask}
          {prDetails}
          {prLoading}
          {prError}
          {onRefreshPr}
        />
      {/if}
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
