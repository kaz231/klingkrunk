<script>
  let {
    workflows,
    selectedId,
    loading,
    draftName,
    disabled = false,
    onSelect,
  } = $props();
</script>

<aside
  class="w-64 shrink-0 overflow-y-auto border-r border-slate-800 bg-slate-950/40 p-4"
>
  <h2
    class="mb-3 px-2 text-[11px] font-semibold tracking-wider text-slate-500 uppercase"
  >
    Saved Workflows ({workflows.length})
  </h2>

  {#if loading && workflows.length === 0}
    <p class="px-2 py-4 text-xs text-slate-500">Loading workflows...</p>
  {:else if workflows.length === 0 && selectedId !== "new"}
    <p class="px-2 py-4 text-xs text-slate-500">No workflows configured yet.</p>
  {:else}
    <div class="space-y-1.5">
      {#each workflows as wf (wf.id)}
        {@const active = selectedId === wf.id}
        <button
          type="button"
          {disabled}
          onclick={() => onSelect(wf)}
          class="w-full cursor-pointer rounded-lg border px-3 py-2.5 text-left transition focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60 {active
            ? 'border-sky-500/50 bg-sky-500/10 text-white'
            : 'border-slate-800/80 bg-slate-900/40 text-slate-300 hover:border-slate-700 hover:bg-slate-900'}"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="truncate text-xs font-semibold">{wf.name}</span>
            {#if wf.is_default}
              <span
                class="shrink-0 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300"
              >
                Default
              </span>
            {/if}
          </div>
          <p class="mt-1 truncate font-mono text-[11px] text-slate-400">
            {wf.branch_template}
          </p>
          <p class="mt-0.5 text-[11px] text-slate-500">
            Worktree + {wf.steps.length} script{wf.steps.length === 1
              ? ""
              : "s"}
          </p>
        </button>
      {/each}

      {#if selectedId === "new"}
        <div
          class="rounded-lg border border-sky-500/50 bg-sky-500/10 px-3 py-2.5 text-left"
        >
          <span class="block truncate text-xs font-semibold text-white">
            {(draftName ?? "").trim() || "New Workflow"}
          </span>
          <span class="mt-0.5 block text-[11px] text-sky-300">
            Unsaved draft
          </span>
        </div>
      {/if}
    </div>
  {/if}
</aside>
