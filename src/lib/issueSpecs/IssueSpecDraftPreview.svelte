<script>
  let {
    draftTitle = $bindable(""),
    draftDescription = $bindable(""),
    regenFeedback = $bindable(""),
    creating = false,
    mcpBlocked = false,
    onRegenerate,
    onDiscard,
    onApprove,
  } = $props();
</script>

<section
  aria-label="Issue Draft Preview"
  class="space-y-4 rounded-xl border border-slate-700/80 bg-slate-900/60 p-5"
>
  <div class="flex items-center justify-between gap-2">
    <h3 class="text-sm font-semibold text-white">Draft Preview</h3>
    <span class="text-[11px] text-slate-400">
      Review and edit before creating
    </span>
  </div>

  <div>
    <label
      for="draft-issue-title"
      class="block text-xs font-medium text-slate-300"
    >
      Issue Title
    </label>
    <input
      id="draft-issue-title"
      type="text"
      bind:value={draftTitle}
      disabled={creating}
      class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
    />
  </div>

  <div>
    <label
      for="draft-issue-description"
      class="block text-xs font-medium text-slate-300"
    >
      Issue Description (Markdown)
    </label>
    <textarea
      id="draft-issue-description"
      rows="10"
      bind:value={draftDescription}
      disabled={creating}
      class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs leading-relaxed text-slate-100 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
    ></textarea>
  </div>

  <div class="flex flex-wrap items-center gap-2 border-t border-slate-800 pt-3">
    <input
      type="text"
      bind:value={regenFeedback}
      disabled={creating}
      placeholder="Optional feedback to regenerate (e.g. 'add edge cases', 'make shorter')..."
      class="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
    />
    <button
      type="button"
      onclick={() => onRegenerate?.()}
      disabled={creating}
      class="cursor-pointer rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:opacity-50"
    >
      Regenerate
    </button>
  </div>

  <div class="flex items-center justify-end gap-2 pt-1">
    <button
      type="button"
      onclick={() => onDiscard?.()}
      disabled={creating}
      class="cursor-pointer rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:opacity-50"
    >
      Discard
    </button>
    <button
      type="button"
      onclick={() => onApprove?.()}
      disabled={creating || mcpBlocked || !draftTitle.trim()}
      class="cursor-pointer rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
    >
      {creating ? "Creating Issue..." : "Approve & Create Issue"}
    </button>
  </div>
</section>
