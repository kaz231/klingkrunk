<script>
  let {
    tabs = [],
    activeTabId = "overview",
    overviewTabId = "overview",
    canOpenTerminal = false,
    onSelectTab,
    onCloseTab,
    onNewTerminal,
  } = $props();
</script>

<div
  class="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-slate-800 bg-slate-900/50 px-4 pt-2"
  role="tablist"
  aria-label="Task tabs"
>
  <div
    class="flex items-center rounded-t-lg border border-b-0 px-3 py-1.5 text-xs font-medium transition {activeTabId ===
    overviewTabId
      ? 'border-slate-800 bg-slate-950 text-white'
      : 'border-transparent text-slate-400 hover:bg-slate-800/60 hover:text-slate-200'}"
  >
    <button
      type="button"
      role="tab"
      aria-selected={activeTabId === overviewTabId}
      onclick={() => onSelectTab?.(overviewTabId)}
      class="flex cursor-pointer items-center gap-1.5 focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none"
    >
      <span>Overview</span>
    </button>
  </div>

  {#each tabs as tab (tab.id)}
    {@const isActive = tab.id === activeTabId}
    <div
      class="group flex items-center gap-2 rounded-t-lg border border-b-0 px-3 py-1.5 text-xs font-medium transition {isActive
        ? 'border-slate-800 bg-slate-950 text-white'
        : 'border-transparent text-slate-400 hover:bg-slate-800/60 hover:text-slate-200'}"
    >
      <button
        type="button"
        role="tab"
        aria-selected={isActive}
        onclick={() => onSelectTab?.(tab.id)}
        class="flex cursor-pointer items-center gap-1.5 focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none"
      >
        <span class="font-mono text-[11px] text-sky-400" aria-hidden="true">
          &gt;_
        </span>
        <span>{tab.title}</span>
      </button>
      <button
        type="button"
        onclick={() => onCloseTab?.(tab.id)}
        aria-label="Close {tab.title} tab"
        title="Close tab"
        class="flex h-4 w-4 cursor-pointer items-center justify-center rounded text-slate-500 transition hover:bg-slate-800 hover:text-slate-200 focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none"
      >
        <span aria-hidden="true">&times;</span>
      </button>
    </div>
  {/each}

  {#if canOpenTerminal}
    <button
      type="button"
      onclick={() => onNewTerminal?.()}
      aria-label="New terminal tab"
      title="New Terminal (zsh)"
      class="mb-1 ml-1 flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-sm text-slate-400 transition hover:bg-slate-800 hover:text-white focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none"
    >
      <span aria-hidden="true">+</span>
    </button>
  {/if}
</div>
