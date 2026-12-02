<script>
  import GitIcon from "./GitIcon.svelte";
  import {
    PROJECT_GIT_STATUS,
    buildProjectPageInfo,
  } from "./projectPageHelpers.js";

  let {
    project,
    gitInfo = null,
    onBack,
    onOpenWorkflows,
    onOpenFolder,
  } = $props();

  let info = $derived(buildProjectPageInfo(project, gitInfo));
</script>

<div class="flex h-full flex-col overflow-hidden" data-testid="project-page">
  <header
    class="flex shrink-0 flex-wrap items-center justify-between gap-4 border-b border-slate-800 px-8 py-5"
  >
    <div class="flex min-w-0 items-center gap-3">
      <button
        type="button"
        onclick={() => onBack?.()}
        class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-600 hover:bg-slate-800 hover:text-white focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:outline-none"
      >
        <span aria-hidden="true">←</span>
        <span>Projects</span>
      </button>
      <div class="min-w-0">
        <h1 class="truncate text-xl font-bold tracking-tight text-white">
          {info.name}
        </h1>
      </div>
    </div>
  </header>

  <div class="min-h-0 flex-1 overflow-y-auto px-8 py-6">
    <div class="mx-auto max-w-4xl space-y-6">
      <section class="rounded-xl border border-slate-800 bg-slate-900/50 p-6">
        <h2 class="text-sm font-semibold text-white">Basic Information</h2>
        <dl class="mt-4 divide-y divide-slate-800/80">
          <div class="grid gap-1 py-3 first:pt-0 last:pb-0 sm:grid-cols-3">
            <dt class="text-xs font-medium text-slate-400">Project Name</dt>
            <dd
              data-testid="project-page-name"
              class="text-sm font-medium text-slate-100 sm:col-span-2"
            >
              {info.name}
            </dd>
          </div>

          <div class="grid gap-1 py-3 first:pt-0 last:pb-0 sm:grid-cols-3">
            <dt class="text-xs font-medium text-slate-400">Directory Path</dt>
            <dd class="min-w-0 sm:col-span-2">
              {#if onOpenFolder && info.path}
                <button
                  type="button"
                  data-testid="project-page-path"
                  onclick={() => onOpenFolder(info.path)}
                  title="Open folder in Finder"
                  class="block max-w-full cursor-pointer truncate rounded font-mono text-xs text-sky-400 transition hover:text-sky-300 hover:underline focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none"
                >
                  {info.path}
                </button>
              {:else}
                <span
                  data-testid="project-page-path"
                  class="block truncate font-mono text-xs text-slate-200"
                >
                  {info.path || "—"}
                </span>
              {/if}
            </dd>
          </div>

          <div class="grid gap-1 py-3 first:pt-0 last:pb-0 sm:grid-cols-3">
            <dt class="text-xs font-medium text-slate-400">Current Branch</dt>
            <dd class="sm:col-span-2">
              {#if info.git.status === PROJECT_GIT_STATUS.BRANCH}
                <span
                  data-testid="project-page-branch"
                  title={info.git.title}
                  class="inline-flex items-center gap-1.5 rounded-full border border-slate-700/80 bg-slate-900 px-2.5 py-0.5 text-xs font-medium text-slate-200"
                >
                  <GitIcon class="h-3.5 w-3.5 shrink-0 text-orange-400" />
                  <span class="font-mono">{info.git.branch}</span>
                </span>
              {:else if info.git.status === PROJECT_GIT_STATUS.DETACHED}
                <span
                  data-testid="project-page-branch"
                  title={info.git.title}
                  class="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-xs font-medium text-amber-200"
                >
                  <GitIcon class="h-3.5 w-3.5 shrink-0 text-amber-400" />
                  <span class="font-mono">{info.git.branch}</span>
                  <span class="text-[11px] text-amber-400">(detached)</span>
                </span>
              {:else if info.git.status === PROJECT_GIT_STATUS.NON_REPO}
                <span
                  data-testid="project-page-branch"
                  title={info.git.title}
                  class="inline-flex items-center rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-xs font-medium text-amber-300"
                >
                  {info.git.label}
                </span>
              {:else}
                <span
                  data-testid="project-page-branch"
                  title={info.git.title}
                  class="text-xs text-slate-400"
                >
                  {info.git.label}
                </span>
              {/if}
            </dd>
          </div>
        </dl>
      </section>

      <section
        class="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-800 bg-slate-900/50 p-6"
      >
        <div>
          <h2 class="text-sm font-semibold text-white">Workflows</h2>
          <p class="mt-1 text-xs text-slate-400">
            Configure task setup steps, scripts, and AI agent pipelines for this
            project.
          </p>
        </div>

        <button
          type="button"
          onclick={() => onOpenWorkflows?.(project)}
          class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400 focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:outline-none"
        >
          <span>Open Workflows</span>
          <span aria-hidden="true">→</span>
        </button>
      </section>
    </div>
  </div>
</div>
