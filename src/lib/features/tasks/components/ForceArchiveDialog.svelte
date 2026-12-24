<script>
  import Dialog from "../../../Dialog.svelte";
  import { Button, BUTTON_SIZE, BUTTON_VARIANT } from "$lib/ui";

  let {
    open = false,
    task = null,
    error = "",
    archiving = false,
    onConfirm,
    onClose,
  } = $props();
</script>

<Dialog
  {open}
  preventClose={archiving}
  ariaLabelledby="force-archive-dialog-title"
  onClose={() => {
    if (!archiving) onClose?.();
  }}
  class="max-w-md"
>
  {#snippet children({ close })}
    <div class="flex flex-col overflow-hidden">
      <header
        class="flex items-center justify-between border-b border-border-subtle px-ui-6 py-ui-4"
      >
        <h2
          id="force-archive-dialog-title"
          class="text-ui-base font-semibold text-text-strong"
        >
          Worktree has uncommitted changes
        </h2>
        <Button
          variant={BUTTON_VARIANT.GHOST}
          size={BUTTON_SIZE.ICON}
          onclick={close}
          disabled={archiving}
          aria-label="Close dialog"
          title="Close"
        >
          <span aria-hidden="true">&times;</span>
        </Button>
      </header>

      <div class="space-y-ui-3 px-ui-6 py-ui-5">
        <p class="text-ui-sm text-text-secondary">
          Could not remove worktree for
          <span class="font-semibold text-text-strong">
            {task?.issue_key}
          </span>
          cleanly. Force removing will discard any uncommitted changes and untracked
          files in that worktree.
        </p>
        {#if error}
          <div
            class="rounded-ui-lg border border-status-warning-border bg-status-warning-subtle px-ui-3 py-ui-2 font-ui-mono text-ui-xs wrap-break-word text-status-warning-text"
          >
            {error}
          </div>
        {/if}
      </div>

      <footer
        class="flex items-center justify-end gap-ui-2 border-t border-border-subtle bg-surface-subtle px-ui-6 py-ui-3-5"
      >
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
      </footer>
    </div>
  {/snippet}
</Dialog>
