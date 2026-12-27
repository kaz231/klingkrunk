<script lang="ts">
  import { Button, BUTTON_VARIANT, Dialog } from "$lib/ui";
  import type { Task } from "../types.js";

  interface ForceArchiveDialogProps {
    open?: boolean;
    task?: Task | null;
    error?: string;
    archiving?: boolean;
    onConfirm?: (task: Task) => Promise<void> | void;
    onClose?: () => void;
  }

  let {
    open = false,
    task = null,
    error = "",
    archiving = false,
    onConfirm,
    onClose,
  }: ForceArchiveDialogProps = $props();
</script>

<Dialog
  {open}
  title="Worktree has uncommitted changes"
  preventClose={archiving}
  onClose={() => {
    if (!archiving) onClose?.();
  }}
  class="max-w-md"
>
  <div class="space-y-ui-3">
    <p class="text-ui-sm text-text-secondary">
      Could not remove worktree for
      <span class="font-semibold text-text-strong">
        {task?.issue_key}
      </span>
      cleanly. Force removing will discard any uncommitted changes and untracked files
      in that worktree.
    </p>
    {#if error}
      <div
        class="rounded-ui-lg border border-status-warning-border bg-status-warning-subtle px-ui-3 py-ui-2 font-ui-mono text-ui-xs wrap-break-word text-status-warning-text"
      >
        {error}
      </div>
    {/if}
  </div>

  {#snippet footer({ close })}
    <Button
      variant={BUTTON_VARIANT.SECONDARY}
      onclick={close}
      disabled={archiving}
    >
      Cancel
    </Button>
    <Button
      variant={BUTTON_VARIANT.WARNING}
      onclick={() => task && onConfirm?.(task)}
      disabled={archiving}
    >
      {archiving ? "Archiving..." : "Force Archive & Remove Worktree"}
    </Button>
  {/snippet}
</Dialog>
