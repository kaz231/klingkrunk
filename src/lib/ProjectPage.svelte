<script>
  import { Button, BUTTON_SIZE, BUTTON_VARIANT } from "$lib/ui";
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
    class="flex shrink-0 flex-wrap items-center justify-between gap-ui-4 border-b border-border-subtle px-ui-8 py-ui-5"
  >
    <div class="flex min-w-0 items-center gap-ui-3">
      <Button
        variant={BUTTON_VARIANT.SECONDARY}
        size={BUTTON_SIZE.SM}
        onclick={() => onBack?.()}
      >
        <span aria-hidden="true">←</span>
        <span>Projects</span>
      </Button>
      <div class="min-w-0">
        <h1
          class="truncate text-ui-xl font-bold tracking-tight text-text-strong"
        >
          {info.name}
        </h1>
      </div>
    </div>
  </header>

  <div class="min-h-0 flex-1 overflow-y-auto px-ui-8 py-ui-6">
    <div class="mx-auto max-w-4xl space-y-ui-6">
      <section
        class="rounded-ui-xl border border-border-subtle bg-surface-subtle p-ui-6"
      >
        <h2 class="text-ui-sm font-semibold text-text-strong">
          Basic Information
        </h2>
        <dl class="mt-ui-4 divide-y divide-border-subtle">
          <div
            class="grid gap-ui-1 py-ui-3 first:pt-ui-0 last:pb-ui-0 sm:grid-cols-3"
          >
            <dt class="text-ui-xs font-medium text-text-muted">Project Name</dt>
            <dd
              data-testid="project-page-name"
              class="text-ui-sm font-medium text-text-primary sm:col-span-2"
            >
              {info.name}
            </dd>
          </div>

          <div
            class="grid gap-ui-1 py-ui-3 first:pt-ui-0 last:pb-ui-0 sm:grid-cols-3"
          >
            <dt class="text-ui-xs font-medium text-text-muted">
              Directory Path
            </dt>
            <dd class="min-w-0 sm:col-span-2">
              {#if onOpenFolder && info.path}
                <button
                  type="button"
                  data-testid="project-page-path"
                  onclick={() => onOpenFolder(info.path)}
                  title="Open folder in Finder"
                  class="block max-w-full cursor-pointer truncate rounded-ui-sm font-ui-mono text-ui-xs text-accent-hover transition hover:underline focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
                >
                  {info.path}
                </button>
              {:else}
                <span
                  data-testid="project-page-path"
                  class="block truncate font-ui-mono text-ui-xs text-text-primary"
                >
                  {info.path || "—"}
                </span>
              {/if}
            </dd>
          </div>

          <div
            class="grid gap-ui-1 py-ui-3 first:pt-ui-0 last:pb-ui-0 sm:grid-cols-3"
          >
            <dt class="text-ui-xs font-medium text-text-muted">
              Current Branch
            </dt>
            <dd class="sm:col-span-2">
              {#if info.git.status === PROJECT_GIT_STATUS.BRANCH}
                <span
                  data-testid="project-page-branch"
                  title={info.git.title}
                  class="inline-flex items-center gap-ui-1-5 rounded-ui-full border border-border-default bg-surface-base px-ui-2-5 py-0.5 text-ui-xs font-medium text-text-primary"
                >
                  <GitIcon class="size-3.5 shrink-0 text-status-warning" />
                  <span class="font-ui-mono">{info.git.branch}</span>
                </span>
              {:else if info.git.status === PROJECT_GIT_STATUS.DETACHED}
                <span
                  data-testid="project-page-branch"
                  title={info.git.title}
                  class="inline-flex items-center gap-ui-1-5 rounded-ui-full border border-status-warning-border bg-status-warning-subtle px-ui-2-5 py-0.5 text-ui-xs font-medium text-status-warning-text"
                >
                  <GitIcon
                    class="size-3.5 shrink-0 text-status-warning-hover"
                  />
                  <span class="font-ui-mono">{info.git.branch}</span>
                  <span class="text-caption text-status-warning-hover">
                    (detached)
                  </span>
                </span>
              {:else if info.git.status === PROJECT_GIT_STATUS.NON_REPO}
                <span
                  data-testid="project-page-branch"
                  title={info.git.title}
                  class="inline-flex items-center rounded-ui-full border border-status-warning-border bg-status-warning-subtle px-ui-2-5 py-0.5 text-ui-xs font-medium text-status-warning-text"
                >
                  {info.git.label}
                </span>
              {:else}
                <span
                  data-testid="project-page-branch"
                  title={info.git.title}
                  class="text-ui-xs text-text-muted"
                >
                  {info.git.label}
                </span>
              {/if}
            </dd>
          </div>
        </dl>
      </section>

      <section
        class="flex flex-wrap items-center justify-between gap-ui-4 rounded-ui-xl border border-border-subtle bg-surface-subtle p-ui-6"
      >
        <div>
          <h2 class="text-ui-sm font-semibold text-text-strong">Workflows</h2>
          <p class="mt-ui-1 text-ui-xs text-text-muted">
            Configure task setup steps, scripts, and AI agent pipelines for this
            project.
          </p>
        </div>

        <Button
          variant={BUTTON_VARIANT.PRIMARY}
          size={BUTTON_SIZE.MD}
          onclick={() => onOpenWorkflows?.(project)}
        >
          <span>Open Workflows</span>
          <span aria-hidden="true">→</span>
        </Button>
      </section>
    </div>
  </div>
</div>
