<script>
  import Dialog from "./Dialog.svelte";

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
        class="flex items-center justify-between border-b border-slate-800 px-6 py-4"
      >
        <h2
          id="force-archive-dialog-title"
          class="text-base font-semibold text-white"
        >
          Worktree has uncommitted changes
        </h2>
        <button
          type="button"
          onclick={close}
          disabled={archiving}
          aria-label="Close dialog"
          title="Close"
          class="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-slate-400 transition hover:bg-slate-800 hover:text-white focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
        >
          <span aria-hidden="true">&times;</span>
        </button>
      </header>

      <div class="space-y-3 px-6 py-5">
        <p class="text-sm text-slate-300">
          Could not remove worktree for
          <span class="font-semibold text-white">
            {task?.issue_key}
          </span>
          cleanly. Force removing will discard any uncommitted changes and untracked
          files in that worktree.
        </p>
        {#if error}
          <div
            class="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 font-mono text-xs break-words text-amber-200"
          >
            {error}
          </div>
        {/if}
      </div>

      <footer
        class="flex items-center justify-end gap-2 border-t border-slate-800 bg-slate-900/50 px-6 py-3.5"
      >
        <button
          type="button"
          onclick={close}
          disabled={archiving}
          class="cursor-pointer rounded-md border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Cancel
        </button>
        <button
          type="button"
          onclick={() => task && onConfirm?.(task)}
          disabled={archiving}
          class="cursor-pointer rounded-md bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {archiving ? "Archiving..." : "Force Archive & Remove Worktree"}
        </button>
      </footer>
    </div>
  {/snippet}
</Dialog>
