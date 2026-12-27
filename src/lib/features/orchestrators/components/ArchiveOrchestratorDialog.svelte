<script lang="ts">
  import { tick } from "svelte";
  import {
    Alert,
    ALERT_SIZE,
    ALERT_VARIANT,
    Button,
    BUTTON_VARIANT,
    Dialog,
  } from "$lib/ui";
  import type { Orchestrator } from "../types.js";

  interface Props {
    open?: boolean;
    orchestrator?: Pick<Orchestrator, "id" | "parent_issue_key"> | null;
    onConfirm?:
      | ((
          orchestrator: Pick<Orchestrator, "id" | "parent_issue_key">,
          forceWorktree: boolean,
        ) => Promise<unknown> | void)
      | undefined;
    onClose?: (() => void) | undefined;
  }

  let {
    open = false,
    orchestrator = null,
    onConfirm = undefined,
    onClose = undefined,
  }: Props = $props();

  let forceWorktree = $state(false);
  let archiving = $state(false);
  let archiveError = $state("");

  $effect(() => {
    if (open) {
      forceWorktree = false;
      archiving = false;
      archiveError = "";
    }
  });

  async function handleConfirm(close: () => void): Promise<void> {
    if (!orchestrator || archiving) return;
    archiving = true;
    archiveError = "";
    try {
      await onConfirm?.(orchestrator, forceWorktree);
      archiving = false;
      await tick();
      close();
    } catch (err) {
      archiveError = err instanceof Error ? err.message : String(err);
    } finally {
      archiving = false;
    }
  }
</script>

<Dialog
  {open}
  title="Archive orchestrator"
  preventClose={archiving}
  ariaLabelledby="archive-orchestrator-dialog-title"
  data-testid="archive-orchestrator-dialog"
  onClose={() => {
    if (!archiving) onClose?.();
  }}
  class="max-w-md"
>
  <div class="space-y-ui-4">
    <p class="text-ui-sm text-text-secondary">
      Archive orchestrator
      <span class="font-semibold text-text-strong">
        {orchestrator?.parent_issue_key}
      </span>
      and all of its subtask workflows regardless of their current state? Pending
      subtasks will not be started and linked worktrees will be removed.
    </p>

    <label
      class="flex cursor-pointer items-start gap-ui-2-5 text-ui-xs text-text-secondary select-none"
    >
      <input
        type="checkbox"
        bind:checked={forceWorktree}
        disabled={archiving}
        data-testid="archive-orchestrator-force-checkbox"
        class="mt-0.5 size-3.5 rounded-ui-sm border-border-default bg-surface-canvas text-accent-primary focus:ring-2 focus:ring-focus-ring focus:ring-offset-0"
      />
      <span>
        Force remove dirty worktrees
        <span class="text-text-muted">
          (discard uncommitted changes and untracked files)
        </span>
      </span>
    </label>

    {#if archiveError}
      <Alert
        variant={ALERT_VARIANT.DANGER}
        size={ALERT_SIZE.SM}
        data-testid="archive-orchestrator-error"
        class="font-ui-mono wrap-break-word"
      >
        {archiveError}
      </Alert>
    {/if}
  </div>

  {#snippet footer({ close })}
    <Button
      variant={BUTTON_VARIANT.SECONDARY}
      onclick={close}
      disabled={archiving}
      data-testid="archive-orchestrator-cancel"
    >
      Cancel
    </Button>
    <Button
      variant={BUTTON_VARIANT.DANGER}
      onclick={() => handleConfirm(close)}
      disabled={archiving}
      data-testid="archive-orchestrator-confirm"
    >
      {archiving ? "Archiving..." : "Archive Orchestrator"}
    </Button>
  {/snippet}
</Dialog>
