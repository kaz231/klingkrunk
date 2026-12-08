<script>
  import {
    BADGE_SIZE,
    BADGE_VARIANT,
    Badge,
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
  } from "$lib/ui";
  import GitIcon from "./GitIcon.svelte";
  import goIconUrl from "../assets/go.svg";
  import javascriptIconUrl from "../assets/javascript.svg";
  import { formatRelativeTime, formatExactDate } from "./date.js";

  let {
    projects = [],
    gitInfoByProject = {},
    techInfoByProject = {},
    githubAccounts = [],
    slackAccounts = [],
    loading = false,
    errorMsg = "",
    now = Date.now(),
    onAddProject,
    onRemoveProject,
    onOpenFolder,
    onAssignGithubAccount,
    onAssignSlackAccount,
    onOpenSettings,
    onOpenProject,
    onSelectProject,
  } = $props();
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
      <div
        class="max-w-4xl rounded-ui-lg border border-status-danger-border bg-status-danger-subtle px-ui-4 py-ui-3 text-ui-sm text-status-danger-text"
      >
        {errorMsg}
      </div>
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
      <div class="mx-auto max-w-4xl space-y-ui-3">
        {#each projects as project (project.id)}
          {@const gitInfo = gitInfoByProject[project.id]}
          {@const techInfo = techInfoByProject[project.id]}
          <div
            class="flex items-center justify-between gap-ui-4 rounded-ui-xl border border-border-subtle bg-surface-subtle px-ui-5 py-ui-4 transition hover:border-border-default"
          >
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-ui-2-5">
                <h2 class="truncate text-ui-sm font-semibold text-text-strong">
                  <button
                    type="button"
                    onclick={() => onOpenProject?.(project)}
                    class="max-w-full cursor-pointer truncate rounded-ui-sm text-left text-ui-sm font-semibold text-text-strong transition hover:text-accent-hover focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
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
                  <span
                    class="rounded-ui-full border border-status-warning-border bg-status-warning-subtle px-ui-2 py-0.5 text-caption font-medium text-status-warning-text"
                  >
                    Not a git repo
                  </span>
                {/if}
                {#if techInfo?.javascript?.detected}
                  <span
                    class="inline-flex items-center gap-ui-1-5 rounded-ui-full border border-status-warning-border bg-status-warning-subtle px-ui-2 py-0.5 text-caption font-medium text-status-warning-text"
                    title="JavaScript project ({techInfo.javascript
                      .primary_package_manager})"
                  >
                    <img
                      src={javascriptIconUrl}
                      alt="JavaScript"
                      class="size-3 shrink-0"
                    />
                    <span>{techInfo.javascript.primary_package_manager}</span>
                  </span>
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

              <button
                type="button"
                onclick={() => onOpenFolder?.(project.path)}
                title="Open folder in Finder"
                class="mt-ui-1-5 block max-w-full cursor-pointer truncate rounded-ui-sm font-ui-mono text-ui-xs text-accent-hover transition hover:underline focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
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

              <div
                class="mt-ui-2-5 flex flex-wrap items-center gap-ui-2 text-ui-xs"
              >
                <span class="text-caption font-medium text-text-muted">
                  GitHub Account:
                </span>
                {#if githubAccounts.length > 0}
                  <select
                    aria-label="GitHub account for {project.name}"
                    value={project.github_connector_id ?? ""}
                    onchange={(e) =>
                      onAssignGithubAccount?.(
                        project.id,
                        e.currentTarget.value || null,
                      )}
                    class="rounded-ui-md border border-border-default bg-surface-base px-ui-2 py-ui-1 text-caption text-text-primary focus:border-accent-primary focus:outline-none"
                  >
                    <option value="">None (unassigned)</option>
                    {#each githubAccounts as acc (acc.id)}
                      <option value={acc.id}>
                        {acc.account_name ?? acc.id}
                      </option>
                    {/each}
                  </select>
                {:else}
                  <button
                    type="button"
                    onclick={() => onOpenSettings?.()}
                    class="cursor-pointer text-caption text-accent-hover underline"
                  >
                    Connect a GitHub account in Settings
                  </button>
                {/if}
              </div>

              <div
                class="mt-ui-2 flex flex-wrap items-center gap-ui-2 text-ui-xs"
              >
                <span class="text-caption font-medium text-text-muted">
                  Slack Workspace:
                </span>
                {#if slackAccounts.length > 0}
                  <select
                    aria-label="Slack workspace for {project.name}"
                    value={project.slack_connector_id ?? ""}
                    onchange={(e) =>
                      onAssignSlackAccount?.(
                        project.id,
                        e.currentTarget.value || null,
                      )}
                    class="rounded-ui-md border border-border-default bg-surface-base px-ui-2 py-ui-1 text-caption text-text-primary focus:border-accent-primary focus:outline-none"
                  >
                    <option value="">None (unassigned)</option>
                    {#each slackAccounts as acc (acc.id)}
                      <option value={acc.id}>
                        {acc.workspace_name ?? acc.id}{acc.account_name
                          ? ` (@${acc.account_name})`
                          : ""}
                      </option>
                    {/each}
                  </select>
                {:else}
                  <button
                    type="button"
                    onclick={() => onOpenSettings?.()}
                    class="cursor-pointer text-caption text-accent-hover underline"
                  >
                    Connect a Slack workspace in Settings
                  </button>
                {/if}
              </div>
            </div>

            <div class="flex shrink-0 items-center gap-ui-2">
              <Button
                variant={BUTTON_VARIANT.SECONDARY}
                size={BUTTON_SIZE.SM}
                onclick={() => onOpenProject?.(project)}
                aria-label="Open project {project.name}"
              >
                <span>Open</span>
              </Button>

              <Button
                variant={BUTTON_VARIANT.SECONDARY}
                size={BUTTON_SIZE.SM}
                onclick={() => onSelectProject?.(project)}
              >
                <span>Workflows</span>
                <span aria-hidden="true">→</span>
              </Button>

              <Button
                variant={BUTTON_VARIANT.DANGER}
                size={BUTTON_SIZE.ICON}
                onclick={() => onRemoveProject?.(project.id)}
                aria-label="Remove project {project.name}"
                title="Remove project"
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.75"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                  class="size-4"
                >
                  <path d="M3 6h18" />
                  <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
                  <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
                  <line x1="10" x2="10" y1="11" y2="17" />
                  <line x1="14" x2="14" y1="11" y2="17" />
                </svg>
              </Button>
            </div>
          </div>
        {/each}
      </div>
    {/if}
  </div>
</div>
