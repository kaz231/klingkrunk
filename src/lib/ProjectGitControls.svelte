<script>
  import {
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    TOOLTIP_VARIANT,
    Tooltip,
  } from "$lib/ui";
  import { formatPullWarningTooltip } from "./projectPageHelpers.js";

  let {
    projectId = null,
    pullStatus = null,
    switchingBranch = false,
    pullingBranch = false,
    onPullBranch,
  } = $props();

  let pullWarningTooltip = $derived(formatPullWarningTooltip(pullStatus));
  let isPullBlocked = $derived(Boolean(pullStatus?.has_uncommitted_changes));
  let isGitActionRunning = $derived(switchingBranch || pullingBranch);
  let isPullButtonDisabled = $derived(
    isGitActionRunning || isPullBlocked || !projectId,
  );
</script>

<div
  class="inline-flex flex-wrap items-center gap-ui-2"
  data-testid="project-page-git-controls"
>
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
