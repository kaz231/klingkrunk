<script>
  import Dialog from "../Dialog.svelte";

  let { open = false, confirming = false, onConfirm, onClose } = $props();
</script>

<Dialog
  {open}
  preventClose={confirming}
  ariaLabelledby="confirm-exit-issue-spec-title"
  onClose={() => {
    if (!confirming) onClose?.();
  }}
  class="max-w-md"
>
  {#snippet children({ close })}
    <div class="flex flex-col overflow-hidden">
      <header
        class="flex items-center justify-between border-b border-slate-800 px-6 py-4"
      >
        <h2
          id="confirm-exit-issue-spec-title"
          class="text-base font-semibold text-white"
        >
          Discard active work?
        </h2>
        <button
          type="button"
          onclick={close}
          disabled={confirming}
          aria-label="Close dialog"
          title="Close"
          class="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-slate-400 transition hover:bg-slate-800 hover:text-white focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
        >
          <span aria-hidden="true">&times;</span>
        </button>
      </header>

      <div class="px-6 py-5">
        <p class="text-sm text-slate-300">
          You have unsaved notes, an active draft, or a request in progress.
          Leaving now will discard your current work and cancel any active draft
          generation.
        </p>
      </div>

      <footer
        class="flex items-center justify-end gap-2.5 border-t border-slate-800 bg-slate-950/40 px-6 py-4"
      >
        <button
          type="button"
          onclick={close}
          disabled={confirming}
          class="cursor-pointer rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-700 hover:text-white focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
        >
          Cancel
        </button>
        <button
          type="button"
          onclick={() => onConfirm?.()}
          disabled={confirming}
          class="cursor-pointer rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-amber-400 focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
        >
          {confirming ? "Leaving..." : "Discard & Leave"}
        </button>
      </footer>
    </div>
  {/snippet}
</Dialog>
