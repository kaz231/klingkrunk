<script>
  import {
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    CodeBracketIcon,
    SegmentedControl,
    SideDrawer,
  } from "$lib/ui";
  import AgentSummaryDrawer from "./drawer/AgentSummaryDrawer.svelte";
  import BlackboardContextDrawer from "./drawer/BlackboardContextDrawer.svelte";
  import DiffReviewDrawer from "./drawer/DiffReviewDrawer.svelte";
  import IssueDetailDrawer from "./drawer/IssueDetailDrawer.svelte";
  import PrDetailsDrawer from "./drawer/PrDetailsDrawer.svelte";
  import PrReviewDetailDrawer from "./drawer/PrReviewDetailDrawer.svelte";
  import StepLogsDrawer, { STEP_TYPE } from "./drawer/StepLogsDrawer.svelte";
  import { canOpenPrCodeReview } from "../prCodeReview.js";
  import {
    AGENT_SIDEBAR_TAB,
    getRightSidebarAriaLabel,
    getRightSidebarTitle,
    getRightSidebarWidthRem,
    getSidebarTabsConfig,
    isWideRightSidebarMode,
    PR_SIDEBAR_TAB,
    REVIEW_SIDEBAR_TAB,
    RIGHT_SIDEBAR_MODE,
    RIGHT_SIDEBAR_TAB_CONTEXT,
  } from "../rightSidebarConfig.js";

  let {
    open = false,
    mode = null,
    task = null,
    step = null,
    telemetry = null,
    blackboard = null,
    prDetails = null,
    prLoading = false,
    prError = null,
    onClose,
    onRerunSetup,
    onRetrySlackNotification,
    onRetryIssueUpdate,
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
  let renderedBlackboard = $state(null);
  let collapsedFiles = $state({});
  let activeTab = $state("");
  let activeTargetTaskId = null;
  let activeTargetStepKey = null;
  let activeTargetMode = null;
  let wasShown = false;

  let shouldShow = $derived(Boolean(open && mode && task));
  let activeMode = $derived(renderedMode ?? mode);
  let isWide = $derived(isWideRightSidebarMode(activeMode));
  let defaultWidthRem = $derived(getRightSidebarWidthRem(activeMode));
  let tabsConfig = $derived(
    renderedMode && renderedTask
      ? getSidebarTabsConfig({ mode: renderedMode, step: renderedStep })
      : null,
  );
  let isContextTabActive = $derived(
    Boolean(tabsConfig && activeTab === RIGHT_SIDEBAR_TAB_CONTEXT),
  );
  let isAiAgentStep = $derived(renderedStep?.step_type === STEP_TYPE.AI_AGENT);
  let agentExitEnvelope = $derived(
    isAiAgentStep ? (renderedStep?.exit_envelope ?? null) : null,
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
      activeTab = getSidebarTabsConfig({ mode, step })?.defaultTab ?? "";
    }
    wasShown = true;
    activeTargetTaskId = nextTaskId;
    activeTargetStepKey = nextStepKey;
    activeTargetMode = mode;

    renderedMode = mode;
    renderedTask = task;
    renderedStep = step;
    renderedTelemetry = telemetry;
    renderedBlackboard = blackboard;
  });

  function handleAfterClose() {
    renderedTask = null;
    renderedStep = null;
    renderedTelemetry = null;
    renderedBlackboard = null;
    activeTab = "";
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
    {#if tabsConfig}
      <div
        class="flex shrink-0 items-center border-b border-border-subtle px-ui-5 py-ui-2-5"
      >
        <SegmentedControl
          options={tabsConfig.options}
          value={activeTab || tabsConfig.defaultTab}
          onChange={(nextTab) => {
            activeTab = nextTab;
          }}
          ariaLabel={tabsConfig.ariaLabel}
          data-testid={tabsConfig.testId}
        />
      </div>
    {/if}

    {#if isContextTabActive}
      <BlackboardContextDrawer
        mode={renderedMode}
        step={renderedStep}
        blackboard={renderedBlackboard}
      />
    {:else if renderedMode === RIGHT_SIDEBAR_MODE.JIRA}
      <IssueDetailDrawer task={renderedTask} />
    {:else if renderedMode === RIGHT_SIDEBAR_MODE.PR}
      {#if tabsConfig && activeTab === PR_SIDEBAR_TAB.LOGS}
        <StepLogsDrawer
          open={shouldShow}
          step={renderedStep}
          {rerunningSetup}
          {onRerunSetup}
          {onRetrySlackNotification}
          {onRetryIssueUpdate}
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
        {#if isAiAgentStep && activeTab === AGENT_SIDEBAR_TAB.SUMMARY}
          <AgentSummaryDrawer
            step={renderedStep}
            envelope={agentExitEnvelope}
          />
        {:else}
          <StepLogsDrawer
            open={shouldShow}
            step={renderedStep}
            {rerunningSetup}
            {onRerunSetup}
            {onRetrySlackNotification}
            {onRetryIssueUpdate}
          />
        {/if}
      {:else}
        <div
          class="flex min-h-0 flex-1 items-center justify-center p-ui-6 text-center text-ui-xs text-text-muted"
        >
          Step logs unavailable for this task.
        </div>
      {/if}
    {:else if renderedMode === RIGHT_SIDEBAR_MODE.REVIEW}
      {#if renderedStep}
        {#if isAiAgentStep && activeTab === REVIEW_SIDEBAR_TAB.LOGS}
          <StepLogsDrawer
            open={shouldShow}
            step={renderedStep}
            {rerunningSetup}
            {onRerunSetup}
            {onRetrySlackNotification}
            {onRetryIssueUpdate}
          />
        {:else}
          <DiffReviewDrawer
            task={renderedTask}
            step={renderedStep}
            telemetry={renderedTelemetry}
            {collapsedFiles}
            onToggleFileCollapse={toggleFileCollapse}
          />
        {/if}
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
