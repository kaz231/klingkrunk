<script lang="ts">
  import {
    Alert,
    ALERT_SIZE,
    ALERT_VARIANT,
    BADGE_SIZE,
    BADGE_VARIANT,
    Badge,
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    GitIcon,
  } from "$lib/ui";
  import goIconUrl from "../../../../assets/go.svg";
  import javascriptIconUrl from "../../../../assets/javascript.svg";
  import {
    formatRelativeTime,
    formatExactDate,
  } from "$lib/shared/utils/date.js";
  import type { GitInfo, Project, ProjectTechnologies } from "../types.js";

  interface Props {
    projects?: readonly Project[];
    gitInfoByProject?: Record<number, GitInfo>;
    techInfoByProject?: Record<number, ProjectTechnologies>;
    loading?: boolean;
    errorMsg?: string;
    now?: number;
    onAddProject?: () => void;
    onOpenFolder?: (path: string) => void;
    onOpenProject?: (project: Project) => void;
  }

  let {
    projects = [],
    gitInfoByProject = {},
    techInfoByProject = {},
    loading = false,
    errorMsg = "",
    now = Date.now(),
    onAddProject = undefined,
    onOpenFolder = undefined,
    onOpenProject = undefined,
  }: Props = $props();
</script>

<div class="flex h-full flex-col overflow-hidden">
  <header
    class="flex shrink-0 flex-wrap items-center justify-between gap-ui-4 border-b border-border-subtle px-ui-8 py-ui-5"
  >
    <div>
      <h1 class="text-ui-xl font-bold tracking-tight text-text-strong">
        Projects
      </h1>
      <p class="mt-ui-1 text-ui-xs text-text-muted">
        Manage local repositories used as bases for task worktrees.
      </p>
    </div>

    <Button
      variant={BUTTON_VARIANT.PRIMARY}
      size={BUTTON_SIZE.MD}
      onclick={() => onAddProject?.()}
    >
      <span aria-hidden="true">+</span>
      <span>Add Project</span>
    </Button>
  </header>

  {#if errorMsg}
    <div class="shrink-0 px-ui-8 pt-ui-6">
      <Alert
        variant={ALERT_VARIANT.DANGER}
        size={ALERT_SIZE.MD}
        class="mx-auto max-w-6xl"
      >
        {errorMsg}
      </Alert>
    </div>
  {/if}

  <div class="min-h-0 flex-1 overflow-y-auto px-ui-8 py-ui-6">
    {#if loading}
      <div
        class="flex h-full items-center justify-center text-ui-sm text-text-subtle"
      >
        Loading projects...
      </div>
    {:else if projects.length === 0}
      <div class="flex h-full items-center justify-center">
        <div
          class="max-w-sm rounded-ui-2xl border border-dashed border-border-subtle bg-surface-subtle p-ui-8 text-center"
        >
          <h2 class="text-ui-base font-semibold text-text-primary">
            No projects added yet
          </h2>
          <p class="mt-ui-2 text-ui-sm text-text-muted">
            Add a local git repository so you can create tasks and worktrees
            against it.
          </p>
          <Button
            variant={BUTTON_VARIANT.PRIMARY}
            size={BUTTON_SIZE.MD}
            class="mt-ui-5"
            onclick={() => onAddProject?.()}
          >
            <span aria-hidden="true">+</span>
            <span>Add Project</span>
          </Button>
        </div>
      </div>
    {:else}
      <div
        class="mx-auto grid max-w-6xl grid-cols-1 gap-ui-4 md:grid-cols-2 xl:grid-cols-3"
        data-testid="projects-grid"
      >
        {#each projects as project (project.id)}
          {@const gitInfo = gitInfoByProject[project.id]}
          {@const techInfo = techInfoByProject[project.id]}
          <article
            data-testid="project-card"
            data-project-id={project.id}
            class="group relative flex flex-col justify-between gap-ui-4 rounded-ui-xl border border-border-subtle bg-surface-subtle p-ui-5 transition hover:border-border-default has-[[data-project-card-trigger]:focus-visible]:border-accent-border has-[[data-project-card-trigger]:focus-visible]:ring-2 has-[[data-project-card-trigger]:focus-visible]:ring-focus-ring"
          >
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-ui-2">
                <h2
                  class="min-w-0 truncate text-ui-sm font-semibold text-text-strong"
                >
                  <button
                    type="button"
                    data-project-card-trigger
                    onclick={() => onOpenProject?.(project)}
                    class="max-w-full cursor-pointer truncate rounded-ui-sm text-left text-ui-sm font-semibold text-text-strong transition group-hover:text-accent-hover after:absolute after:inset-0 after:content-[''] focus-visible:outline-none"
                  >
                    {project.name}
                  </button>
                </h2>
                {#if gitInfo?.is_repo}
                  <span
                    class="inline-flex items-center gap-ui-1-5 rounded-ui-full border border-border-default bg-surface-base px-ui-2 py-0.5 text-ui-xs font-medium text-text-primary"
                    title={gitInfo.is_detached
                      ? `Detached HEAD at ${gitInfo.branch ?? "HEAD"}`
                      : `Git branch: ${gitInfo.branch ?? "unknown"}`}
                  >
                    <GitIcon class="size-3 shrink-0 text-status-warning" />
                    <span class="font-ui-mono">{gitInfo.branch ?? "HEAD"}</span>
                    {#if gitInfo.is_detached}
                      <span class="text-2xs text-status-warning-hover">
                        (detached)
                      </span>
                    {/if}
                  </span>
                {:else if gitInfo && !gitInfo.is_repo}
                  <Badge variant={BADGE_VARIANT.WARNING} size={BADGE_SIZE.SM}>
                    Not a git repo
                  </Badge>
                {/if}
              </div>

              {#if techInfo?.javascript?.detected || techInfo?.go?.detected}
                <div class="mt-ui-2-5 flex flex-wrap items-center gap-ui-2">
                  {#if techInfo?.javascript?.detected}
                    <Badge
                      variant={BADGE_VARIANT.WARNING}
                      size={BADGE_SIZE.SM}
                      class="gap-ui-1-5"
                      title="JavaScript project ({techInfo.javascript
                        .primary_package_manager})"
                    >
                      <img
                        src={javascriptIconUrl}
                        alt="JavaScript"
                        class="size-3 shrink-0"
                      />
                      <span>{techInfo.javascript.primary_package_manager}</span>
                    </Badge>
                  {/if}
                  {#if techInfo?.go?.detected}
                    <Badge
                      variant={BADGE_VARIANT.INFO}
                      size={BADGE_SIZE.SM}
                      class="gap-ui-1-5"
                      title="Go project"
                    >
                      <img src={goIconUrl} alt="Go" class="size-3 shrink-0" />
                      <span>go</span>
                    </Badge>
                  {/if}
                </div>
              {/if}
            </div>

            <div class="min-w-0">
              <button
                type="button"
                onclick={() => onOpenFolder?.(project.path)}
                title="Open folder in Finder"
                class="relative z-10 inline-block max-w-full cursor-pointer truncate rounded-ui-sm font-ui-mono text-ui-xs text-accent-hover transition hover:underline focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
              >
                {project.path}
              </button>

              <p class="mt-ui-1-5 text-caption text-text-subtle">
                Added
                <time
                  datetime={project.created_at}
                  title={formatExactDate(project.created_at)}
                  class="text-text-muted"
                >
                  {formatRelativeTime(project.created_at, now)}
                </time>
              </p>
            </div>
          </article>
        {/each}
      </div>
    {/if}
  </div>
</div>
