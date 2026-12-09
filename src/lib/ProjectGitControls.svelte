<script>
  import { untrack } from "svelte";
  import {
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    TOOLTIP_VARIANT,
    Tooltip,
  } from "$lib/ui";
  import {
    buildLocalBranchOptions,
    formatPullWarningTooltip,
  } from "./projectPageHelpers.js";

  const branchSelectId = $props.id();

  let {
    projectId = null,
    formattedGit,
    localBranches = [],
    pullStatus = null,
    switchingBranch = false,
    pullingBranch = false,
    onSwitchBranch,
    onPullBranch,
  } = $props();

  let branchSelectEl = $state(null);

  let branchSelectState = $derived(
    buildLocalBranchOptions(localBranches, formattedGit),
  );
  let pullWarningTooltip = $derived(formatPullWarningTooltip(pullStatus));
  let isPullBlocked = $derived(Boolean(pullStatus?.has_uncommitted_changes));
  let isGitActionRunning = $derived(switchingBranch || pullingBranch);
  let isBranchSelectDisabled = $derived(
    isGitActionRunning || !projectId || branchSelectState.options.length === 0,
  );
  let isPullButtonDisabled = $derived(
    isGitActionRunning || isPullBlocked || !projectId,
  );

  $effect(() => {
    const selected = branchSelectState.selectedBranch;
    if (branchSelectEl && !untrack(() => switchingBranch)) {
      branchSelectEl.value = selected;
    }
  });

  export function resetBranchSelect() {
    if (branchSelectEl) {
      branchSelectEl.value = branchSelectState.selectedBranch;
    }
  }

  function handleBranchChange(event) {
    const nextBranch = event.currentTarget.value;
    if (
      !projectId ||
      !nextBranch ||
      nextBranch === branchSelectState.selectedBranch ||
      isGitActionRunning
    ) {
      return;
    }
    onSwitchBranch?.(nextBranch);
  }
</script>

<div
  class="inline-flex flex-wrap items-center gap-ui-2"
  data-testid="project-page-git-controls"
>
  <select
    bind:this={branchSelectEl}
    id={branchSelectId}
    aria-label="Local branch"
    data-testid="project-page-branch-select"
    value={branchSelectState.selectedBranch}
    disabled={isBranchSelectDisabled}
    onchange={handleBranchChange}
    class="cursor-pointer rounded-ui-md border border-border-default bg-surface-base px-ui-2 py-ui-1 font-ui-mono text-ui-xs text-text-primary transition focus:border-accent-primary focus:ring-2 focus:ring-focus-ring focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
  >
    {#if formattedGit?.isDetached}
      <option value="" disabled>Detached HEAD</option>
    {/if}
    {#each branchSelectState.options as branch (branch)}
      <option value={branch}>{branch}</option>
    {/each}
  </select>

  <Tooltip
    text={pullWarningTooltip}
    variant={TOOLTIP_VARIANT.WARNING}
    disabled={!isPullBlocked}
    tooltipTestId="project-page-pull-warning"
    data-testid="project-page-pull-wrapper"
  >
    {#snippet children({ tooltipId, toggle })}
      <div class="inline-flex items-center gap-ui-1">
        <Button
          variant={BUTTON_VARIANT.SECONDARY}
          size={BUTTON_SIZE.SM}
          data-testid="project-page-pull-branch"
          disabled={isPullButtonDisabled}
          aria-describedby={tooltipId}
          title={isPullBlocked ? undefined : "Pull updates from remote"}
          onclick={() => onPullBranch?.()}
        >
          <span>{pullingBranch ? "Pulling..." : "Pull"}</span>
        </Button>
        {#if isPullBlocked}
          <button
            type="button"
            data-testid="project-page-pull-warning-trigger"
            aria-label="Why pull is disabled"
            aria-describedby={tooltipId}
            onclick={toggle}
            class="inline-flex size-ui-5 cursor-pointer items-center justify-center rounded-ui-full border border-status-warning-border bg-status-warning-subtle text-caption font-bold text-status-warning-text transition hover:bg-status-warning/20 focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
          >
            !
          </button>
        {/if}
      </div>
    {/snippet}
  </Tooltip>
</div>
