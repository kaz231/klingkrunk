<script lang="ts">
  import { Button, BUTTON_SIZE, RefreshIcon, Tooltip } from "$lib/ui";
  import { resolveProjectSyncButtonState } from "../projectPageHelpers.js";
  import type { PullStatus } from "../types.js";

  interface Props {
    projectId?: number | null;
    pullStatus?: PullStatus | null;
    checkingSync?: boolean;
    switchingBranch?: boolean;
    pullingBranch?: boolean;
    onPullBranch?: () => void;
  }

  let {
    projectId = null,
    pullStatus = null,
    checkingSync = false,
    switchingBranch = false,
    pullingBranch = false,
    onPullBranch = undefined,
  }: Props = $props();

  let syncState = $derived(
    resolveProjectSyncButtonState({
      projectId,
      pullStatus,
      checkingSync,
      switchingBranch,
      pullingBranch,
    }),
  );
</script>

<div
  class="inline-flex flex-wrap items-center gap-ui-2"
  data-testid="project-page-git-controls"
>
  <Tooltip
    text={syncState.tooltipText}
    variant={syncState.tooltipVariant}
    disabled={!syncState.tooltipText}
    tooltipTestId="project-page-sync-tooltip"
    data-testid="project-page-pull-wrapper"
    class={syncState.disabled ? "cursor-not-allowed" : ""}
  >
    {#snippet children({ tooltipId })}
      <Button
        variant={syncState.buttonVariant}
        size={BUTTON_SIZE.ICON}
        data-testid="project-page-pull-branch"
        data-sync-status={syncState.status}
        disabled={syncState.disabled}
        aria-label={syncState.ariaLabel}
        aria-describedby={tooltipId}
        class="disabled:pointer-events-none"
        onclick={() => onPullBranch?.()}
      >
        <RefreshIcon
          data-testid="project-page-sync-icon"
          class={syncState.spinning
            ? "size-ui-3-5 animate-spin"
            : "size-ui-3-5"}
        />
      </Button>
    {/snippet}
  </Tooltip>
</div>
