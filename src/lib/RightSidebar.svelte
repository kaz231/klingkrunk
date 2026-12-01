<script>
  import DiffReviewDrawer from "./drawer/DiffReviewDrawer.svelte";
  import IssueDetailDrawer from "./drawer/IssueDetailDrawer.svelte";
  import PrDetailsDrawer from "./drawer/PrDetailsDrawer.svelte";
  import PrReviewDetailDrawer from "./drawer/PrReviewDetailDrawer.svelte";
  import StepLogsDrawer from "./drawer/StepLogsDrawer.svelte";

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

  let asideEl = $state(null);

  // Keep the last rendered content visible while the exit animation runs.
  let renderedMode = $state(null);
  let renderedTask = $state(null);
  let renderedStep = $state(null);
  let renderedTelemetry = $state(null);
  let collapsedFiles = $state({});
  let activeTargetTaskId = null;
  let activeTargetStepKey = null;

  let supportsDisplayTransition;
  function canTransitionDisplay() {
    if (supportsDisplayTransition !== undefined)
      return supportsDisplayTransition;
    if (
      !window.CSS?.supports?.("transition-behavior", "allow-discrete") ||
      !document.body
    ) {
      return false;
    }
    const probe = document.createElement("div");
    probe.style.cssText =
      "transition: display 1s allow-discrete !important; display: block;";
    document.body.appendChild(probe);
    void getComputedStyle(probe).display;
    probe.style.display = "none";
    supportsDisplayTransition = getComputedStyle(probe).display === "block";
    probe.remove();
    return supportsDisplayTransition;
  }

  async function hideElement(el) {
    if (el.hasAttribute("data-closed") && !el.hasAttribute("data-closing")) {
      return;
    }
    el.inert = true;
    if (canTransitionDisplay()) {
      el.setAttribute("data-closed", "");
      return;
    }
    el.setAttribute("data-closing", "");
    const animations = el.getAnimations();
    if (animations.length > 0) {
      await Promise.race([
        Promise.allSettled(animations.map((a) => a.finished)),
        new Promise((r) => setTimeout(r, 2000)),
      ]);
    }
    if (el.hasAttribute("data-closing")) {
      el.removeAttribute("data-closing");
      el.setAttribute("data-closed", "");
    }
  }

  function showElement(el) {
    el.inert = false;
    el.removeAttribute("data-closing");
    el.removeAttribute("data-closed");
  }

  $effect(() => {
    const shouldShow = Boolean(open && mode && task);
    if (shouldShow) {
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
    }
    if (!asideEl) return;
    if (shouldShow) {
      showElement(asideEl);
    } else {
      hideElement(asideEl);
    }
  });

  function toggleFileCollapse(path) {
    const currentlyCollapsed =
      Object.hasOwn(collapsedFiles, path) && Boolean(collapsedFiles[path]);
    collapsedFiles = {
      ...collapsedFiles,
      [path]: !currentlyCollapsed,
    };
  }
</script>

<aside
  bind:this={asideEl}
  data-closed=""
  inert
  data-wide={renderedMode === "review" ||
  renderedMode === "pr" ||
  renderedMode === "pr_review"
    ? "true"
    : undefined}
  class="right-sidebar h-full shrink-0 overflow-hidden bg-slate-900/70"
  aria-label={renderedMode === "jira"
    ? "Jira description"
    : renderedMode === "review"
      ? "Code changes review"
      : renderedMode === "pr"
        ? "Pull request details"
        : renderedMode === "pr_review"
          ? "Pull request review details"
          : "Execution log stream"}
>
  <div
    class="right-sidebar-inner flex h-full shrink-0 flex-col border-l border-slate-800 {renderedMode ===
      'review' ||
    renderedMode === 'pr' ||
    renderedMode === 'pr_review'
      ? 'w-[38rem]'
      : 'w-96'}"
  >
    {#if renderedMode && renderedTask}
      <div
        class="flex shrink-0 items-center justify-between gap-3 border-b border-slate-800 px-5 py-3.5"
      >
        <div class="min-w-0">
          <p
            class="truncate text-xs font-semibold tracking-wide text-slate-200 uppercase"
          >
            {#if renderedMode === "jira"}
              {renderedTask.issue_provider === "github"
                ? "GitHub Issue"
                : "Jira Issue"} · {renderedTask.issue_key}
            {:else if renderedMode === "review"}
              Review Changes · {renderedStep?.title ?? "Step"}
            {:else if renderedMode === "pr"}
              Pull Request{prDetails?.number ? ` · #${prDetails.number}` : ""}
            {:else if renderedMode === "pr_review"}
              {renderedStep?.title ?? "PR Review"}
            {:else}
              {renderedStep?.title ?? "Step Logs"}
            {/if}
          </p>
        </div>
        <button
          type="button"
          onclick={onClose}
          aria-label="Close sidebar"
          title="Close sidebar"
          class="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-slate-400 transition hover:bg-slate-800 hover:text-white focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none"
        >
          <svg
            class="h-4 w-4"
            viewBox="0 0 20 20"
            fill="currentColor"
            aria-hidden="true"
          >
            <path
              d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22Z"
            />
          </svg>
        </button>
      </div>

      {#if renderedMode === "jira"}
        <IssueDetailDrawer task={renderedTask} />
      {:else if renderedMode === "pr"}
        <PrDetailsDrawer
          task={renderedTask}
          {prDetails}
          {prLoading}
          {prError}
          {onRefreshPr}
        />
      {:else if renderedMode === "pr_review"}
        {#if renderedStep}
          <PrReviewDetailDrawer step={renderedStep} />
        {:else}
          <div
            class="flex min-h-0 flex-1 items-center justify-center p-6 text-center text-xs text-slate-400"
          >
            Pull request review details unavailable for this task.
          </div>
        {/if}
      {:else if renderedMode === "logs"}
        {#if renderedStep}
          <StepLogsDrawer
            open={Boolean(open && mode && task)}
            step={renderedStep}
            {rerunningSetup}
            {onRerunSetup}
            {onRetrySlackNotification}
          />
        {:else}
          <div
            class="flex min-h-0 flex-1 items-center justify-center p-6 text-center text-xs text-slate-400"
          >
            Step logs unavailable for this task.
          </div>
        {/if}
      {:else if renderedMode === "review"}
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
            class="flex min-h-0 flex-1 items-center justify-center p-6 text-center text-xs text-slate-400"
          >
            Step review unavailable for this task.
          </div>
        {/if}
      {/if}
    {/if}
  </div>
</aside>

<style>
  .right-sidebar {
    display: flex;
    width: 24rem;
    opacity: 1;
    transition:
      display 240ms cubic-bezier(0.22, 1, 0.36, 1),
      width 240ms cubic-bezier(0.22, 1, 0.36, 1),
      opacity 200ms ease-out;
    transition-behavior: allow-discrete;
  }

  .right-sidebar[data-wide="true"] {
    width: 38rem;
  }

  .right-sidebar-inner {
    translate: 0;
    transition: translate 240ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  @starting-style {
    .right-sidebar {
      width: 0;
      opacity: 0;
    }

    .right-sidebar-inner {
      translate: 16px 0;
    }
  }

  .right-sidebar:where([data-closed], :global([data-closing])) {
    width: 0;
    opacity: 0;
  }

  .right-sidebar:where([data-closed], :global([data-closing]))
    .right-sidebar-inner {
    translate: 16px 0;
  }

  .right-sidebar[data-closed] {
    display: none;
  }

  @media (prefers-reduced-motion: reduce) {
    .right-sidebar {
      transition:
        display 0.1s,
        opacity 0.1s ease-out;
      transition-behavior: allow-discrete;
    }

    .right-sidebar-inner {
      translate: none;
      transition: none;
    }

    @starting-style {
      .right-sidebar-inner {
        translate: none;
      }
    }

    .right-sidebar:where([data-closed], :global([data-closing]))
      .right-sidebar-inner {
      translate: none;
    }
  }
</style>
