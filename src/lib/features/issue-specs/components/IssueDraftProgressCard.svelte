<script lang="ts">
  import { Button, BUTTON_SIZE, BUTTON_VARIANT } from "$lib/ui";
  import type { ProgressLogEntry } from "../issueSpecDrafts.js";

  interface Props {
    progressLog?: ProgressLogEntry[];
    fallbackMessage?: string;
    showDetails?: boolean;
    onToggleDetails?: () => void;
    onCancel?: (() => void) | null;
    testId?: string;
  }

  let {
    progressLog = [],
    fallbackMessage = "Working...",
    showDetails = true,
    onToggleDetails,
    onCancel = null,
    testId = undefined,
  }: Props = $props();
</script>

<div
  class="rounded-ui-xl border border-accent-border bg-accent-subtle p-ui-4 text-ui-xs"
  data-testid={testId}
>
  <div class="flex items-center justify-between gap-ui-3">
    <div class="flex min-w-0 items-center gap-ui-2-5">
      <span
        class="size-2.5 shrink-0 animate-pulse rounded-ui-full bg-accent-hover"
      ></span>
      <span class="truncate font-medium text-text-primary">
        {progressLog.at(-1)?.message || fallbackMessage}
      </span>
    </div>
    <div class="flex shrink-0 items-center gap-ui-2">
      {#if progressLog.length > 0 && onToggleDetails}
        <button
          type="button"
          onclick={onToggleDetails}
          class="shrink-0 cursor-pointer text-caption text-text-muted hover:text-text-primary"
        >
          {showDetails ? "Hide activity" : "Show activity"}
        </button>
      {/if}
      {#if onCancel}
        <Button
          variant={BUTTON_VARIANT.DANGER}
          size={BUTTON_SIZE.SM}
          onclick={onCancel}
        >
          Cancel
        </Button>
      {/if}
    </div>
  </div>

  {#if showDetails && progressLog.length > 0}
    <ul
      class="mt-ui-3 max-h-36 space-y-ui-1 overflow-y-auto border-t border-border-subtle pt-ui-2-5 font-ui-mono text-caption text-text-muted"
    >
      {#each progressLog as entry, idx (idx)}
        <li class="truncate">
          <span class="text-text-subtle">›</span>
          {entry.message}
        </li>
      {/each}
    </ul>
  {/if}
</div>
