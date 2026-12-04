<script>
  import { untrack } from "svelte";
  import { Button, BUTTON_SIZE, BUTTON_VARIANT } from "$lib/ui";
  import DiffReviewDrawer from "./drawer/DiffReviewDrawer.svelte";
  import IssueDetailDrawer from "./drawer/IssueDetailDrawer.svelte";
  import PrDetailsDrawer from "./drawer/PrDetailsDrawer.svelte";
  import PrReviewDetailDrawer from "./drawer/PrReviewDetailDrawer.svelte";
  import StepLogsDrawer from "./drawer/StepLogsDrawer.svelte";
  import {
    clampRightSidebarWidth,
    computeRightSidebarKeyboardWidth,
    getRightSidebarAriaLabel,
    getRightSidebarTitle,
    isWideRightSidebarMode,
    measureRightSidebarBounds,
    resolveRightSidebarWidthOnStateChange,
    RIGHT_SIDEBAR_MODE,
  } from "./rightSidebarResize.js";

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
  let wasShowing = false;

  let customWidthPx = $state(null);
  let isResizing = $state(false);
  let stopActiveDrag = null;

  let activeMode = $derived(renderedMode ?? mode);
  let isWide = $derived(isWideRightSidebarMode(activeMode));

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

  function stopResize() {
    if (stopActiveDrag) {
      const cleanup = stopActiveDrag;
      stopActiveDrag = null;
      cleanup();
    }
    isResizing = false;
    document.body?.removeAttribute("data-resizing-sidebar");
  }

  function syncBoundsAndClamp() {
    if (!asideEl) return;
    const currentMode = untrack(() => activeMode);
    const bounds = measureRightSidebarBounds(asideEl, currentMode);
    const currentWidth = untrack(() => customWidthPx);
    if (currentWidth !== null) {
      customWidthPx = clampRightSidebarWidth(currentWidth, bounds);
    }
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

    const nextMode = shouldShow ? mode : untrack(() => renderedMode);
    const bounds = measureRightSidebarBounds(asideEl, nextMode);
    customWidthPx = resolveRightSidebarWidthOnStateChange({
      wasOpen: wasShowing,
      isOpen: shouldShow,
      customWidthPx: untrack(() => customWidthPx),
      bounds,
    });
    wasShowing = shouldShow;

    if (!shouldShow) {
      stopResize();
    }

    if (!asideEl) return;
    if (shouldShow) {
      showElement(asideEl);
    } else {
      hideElement(asideEl);
    }
  });

  $effect(() => {
    if (!asideEl) return;
    if (customWidthPx === null) {
      asideEl.style.removeProperty("--right-sidebar-width");
    } else {
      asideEl.style.setProperty("--right-sidebar-width", `${customWidthPx}px`);
    }
  });

  $effect(() => {
    if (!asideEl) return;
    const parentEl = asideEl.parentElement;
    const observer =
      typeof ResizeObserver !== "undefined" && parentEl
        ? new ResizeObserver(() => {
            syncBoundsAndClamp();
          })
        : null;
    if (observer && parentEl) {
      observer.observe(parentEl);
    }
    window.addEventListener("resize", syncBoundsAndClamp);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", syncBoundsAndClamp);
      stopResize();
    };
  });

  function startResize(event) {
    if (event.button !== 0 || !open || !mode || !task || !asideEl) return;
    event.preventDefault();
    stopResize();

    const bounds = measureRightSidebarBounds(asideEl, activeMode);
    const measuredWidth = Math.round(asideEl.getBoundingClientRect().width);
    const startWidth = clampRightSidebarWidth(
      customWidthPx ?? Math.max(bounds.minWidthPx, measuredWidth),
      bounds,
    );
    const startX = event.clientX;

    isResizing = true;
    document.body?.toggleAttribute("data-resizing-sidebar", true);
    const handleEl = event.currentTarget;
    const pointerId = event.pointerId;
    handleEl?.setPointerCapture?.(pointerId);

    const handlePointerMove = (moveEvent) => {
      const currentBounds = measureRightSidebarBounds(asideEl, activeMode);
      customWidthPx = clampRightSidebarWidth(
        startWidth + (startX - moveEvent.clientX),
        currentBounds,
      );
    };

    const handlePointerEnd = () => {
      stopResize();
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerEnd);
    window.addEventListener("pointercancel", handlePointerEnd);
    window.addEventListener("blur", handlePointerEnd);

    stopActiveDrag = () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerEnd);
      window.removeEventListener("pointercancel", handlePointerEnd);
      window.removeEventListener("blur", handlePointerEnd);
      if (handleEl?.hasPointerCapture?.(pointerId)) {
        handleEl.releasePointerCapture(pointerId);
      }
    };
  }

  function handleResizeKeyDown(event) {
    if (!open || !mode || !task || !asideEl) return;
    const bounds = measureRightSidebarBounds(asideEl, activeMode);
    const nextWidth = computeRightSidebarKeyboardWidth({
      key: event.key,
      shiftKey: event.shiftKey,
      customWidthPx,
      bounds,
    });
    if (nextWidth === undefined) return;
    event.preventDefault();
    customWidthPx = nextWidth;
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

<aside
  bind:this={asideEl}
  data-right-sidebar=""
  data-closed=""
  inert
  data-wide={isWide ? "true" : undefined}
  data-resizing={isResizing ? "true" : undefined}
  class="flex h-full shrink-0 overflow-hidden bg-surface-base/70"
  aria-label={getRightSidebarAriaLabel(renderedMode)}
>
  <div
    data-right-sidebar-inner=""
    class="relative flex h-full shrink-0 flex-col border-l border-border-subtle"
  >
    <button
      type="button"
      aria-label="Resize right sidebar"
      title="Drag to resize sidebar (ArrowLeft / ArrowRight to adjust)"
      tabindex={open ? 0 : -1}
      data-testid="right-sidebar-resize-handle"
      onpointerdown={startResize}
      onkeydown={handleResizeKeyDown}
      class="group absolute inset-y-0 left-0 z-10 w-2 cursor-ew-resize touch-none bg-transparent p-0 select-none focus-visible:outline-none"
    >
      <span
        aria-hidden="true"
        class="block h-full w-0.5 transition-colors {isResizing
          ? 'bg-accent-primary'
          : 'bg-transparent group-hover:bg-accent-primary/60 group-focus-visible:bg-accent-primary'}"
      ></span>
    </button>

    {#if renderedMode && renderedTask}
      <div
        class="flex shrink-0 items-center justify-between gap-ui-3 border-b border-border-subtle px-ui-5 py-ui-3-5"
      >
        <div class="min-w-0">
          <p
            class="truncate text-ui-xs font-semibold tracking-wide text-text-primary uppercase"
          >
            {getRightSidebarTitle({
              mode: renderedMode,
              task: renderedTask,
              step: renderedStep,
              prDetails,
            })}
          </p>
        </div>
        <Button
          variant={BUTTON_VARIANT.GHOST}
          size={BUTTON_SIZE.ICON}
          onclick={onClose}
          aria-label="Close sidebar"
          title="Close sidebar"
          class="shrink-0"
        >
          <svg
            class="size-4"
            viewBox="0 0 20 20"
            fill="currentColor"
            aria-hidden="true"
          >
            <path
              d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22Z"
            />
          </svg>
        </Button>
      </div>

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
            open={Boolean(open && mode && task)}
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
  </div>
</aside>

<style>
  aside[data-right-sidebar] {
    display: flex;
    width: var(--right-sidebar-width, 24rem);
    opacity: 1;
    transition:
      display 240ms cubic-bezier(0.22, 1, 0.36, 1),
      width 240ms cubic-bezier(0.22, 1, 0.36, 1),
      opacity 200ms ease-out;
    transition-behavior: allow-discrete;
  }

  aside[data-right-sidebar][data-wide="true"] {
    width: var(--right-sidebar-width, 38rem);
  }

  aside[data-right-sidebar][data-resizing="true"] {
    transition: none;
  }

  [data-right-sidebar-inner] {
    width: var(--right-sidebar-width, 24rem);
    translate: 0;
    transition: translate 240ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  aside[data-right-sidebar][data-wide="true"] [data-right-sidebar-inner] {
    width: var(--right-sidebar-width, 38rem);
  }

  :global(body[data-resizing-sidebar]) {
    -webkit-user-select: none;
    user-select: none;
    cursor: ew-resize;
  }

  @starting-style {
    aside[data-right-sidebar],
    aside[data-right-sidebar][data-wide="true"] {
      width: 0;
      opacity: 0;
    }

    [data-right-sidebar-inner] {
      translate: 16px 0;
    }
  }

  aside[data-right-sidebar]:is([data-closed], :global([data-closing])),
  aside[data-right-sidebar][data-wide="true"]:is(
      [data-closed],
      :global([data-closing])
    ) {
    width: 0;
    opacity: 0;
  }

  aside[data-right-sidebar]:is([data-closed], :global([data-closing]))
    [data-right-sidebar-inner] {
    translate: 16px 0;
  }

  aside[data-right-sidebar][data-closed] {
    display: none;
  }

  @media (prefers-reduced-motion: reduce) {
    aside[data-right-sidebar] {
      transition:
        display 0.1s,
        opacity 0.1s ease-out;
      transition-behavior: allow-discrete;
    }

    [data-right-sidebar-inner] {
      translate: none;
      transition: none;
    }

    @starting-style {
      [data-right-sidebar-inner] {
        translate: none;
      }
    }

    aside[data-right-sidebar]:is([data-closed], :global([data-closing]))
      [data-right-sidebar-inner] {
      translate: none;
    }
  }
</style>
