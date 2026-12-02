<script>
  import GitIcon from "./GitIcon.svelte";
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
    class="flex shrink-0 flex-wrap items-center justify-between gap-4 border-b border-slate-800 px-8 py-5"
  >
    <div>
      <h1 class="text-xl font-bold tracking-tight text-white">Projects</h1>
      <p class="mt-1 text-xs text-slate-400">
        Manage local repositories used as bases for task worktrees.
      </p>
    </div>

    <button
      type="button"
      onclick={() => onAddProject?.()}
      class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400 focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:outline-none"
    >
      <span aria-hidden="true">+</span>
      <span>Add Project</span>
    </button>
  </header>

  {#if errorMsg}
    <div class="shrink-0 px-8 pt-6">
      <div
        class="max-w-4xl rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-300"
      >
        {errorMsg}
      </div>
    </div>
  {/if}

  <div class="min-h-0 flex-1 overflow-y-auto px-8 py-6">
    {#if loading}
      <div
        class="flex h-full items-center justify-center text-sm text-slate-500"
      >
        Loading projects...
      </div>
    {:else if projects.length === 0}
      <div class="flex h-full items-center justify-center">
        <div
          class="max-w-sm rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 p-8 text-center"
        >
          <h2 class="text-base font-semibold text-slate-200">
            No projects added yet
          </h2>
          <p class="mt-2 text-sm text-slate-400">
            Add a local git repository so you can create tasks and worktrees
            against it.
          </p>
          <button
            type="button"
            onclick={() => onAddProject?.()}
            class="mt-5 inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400 focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:outline-none"
          >
            <span aria-hidden="true">+</span>
            <span>Add Project</span>
          </button>
        </div>
      </div>
    {:else}
      <div class="mx-auto max-w-4xl space-y-3">
        {#each projects as project (project.id)}
          {@const gitInfo = gitInfoByProject[project.id]}
          {@const techInfo = techInfoByProject[project.id]}
          <div
            class="flex items-center justify-between gap-4 rounded-xl border border-slate-800 bg-slate-900/50 px-5 py-4 transition hover:border-slate-700"
          >
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-2.5">
                <h2 class="truncate text-sm font-semibold text-white">
                  <button
                    type="button"
                    onclick={() => onOpenProject?.(project)}
                    class="max-w-full cursor-pointer truncate rounded text-left text-sm font-semibold text-white transition hover:text-sky-300 focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none"
                  >
                    {project.name}
                  </button>
                </h2>
                {#if gitInfo?.is_repo}
                  <span
                    class="inline-flex items-center gap-1.5 rounded-full border border-slate-700/80 bg-slate-900 px-2 py-0.5 text-xs font-medium text-slate-200"
                    title={gitInfo.is_detached
                      ? `Detached HEAD at ${gitInfo.branch ?? "HEAD"}`
                      : `Git branch: ${gitInfo.branch ?? "unknown"}`}
                  >
                    <GitIcon class="h-3 w-3 shrink-0 text-orange-400" />
                    <span class="font-mono">{gitInfo.branch ?? "HEAD"}</span>
                    {#if gitInfo.is_detached}
                      <span class="text-[10px] text-amber-400">(detached)</span>
                    {/if}
                  </span>
                {:else if gitInfo && !gitInfo.is_repo}
                  <span
                    class="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-300"
                  >
                    Not a git repo
                  </span>
                {/if}
                {#if techInfo?.javascript?.detected}
                  <span
                    class="inline-flex items-center gap-1.5 rounded-full border border-yellow-500/30 bg-yellow-500/10 px-2 py-0.5 text-[11px] font-medium text-yellow-200"
                    title="JavaScript project ({techInfo.javascript
                      .primary_package_manager})"
                  >
                    <img
                      src={javascriptIconUrl}
                      alt="JavaScript"
                      class="h-3 w-3 shrink-0"
                    />
                    <span>{techInfo.javascript.primary_package_manager}</span>
                  </span>
                {/if}
              </div>

              <button
                type="button"
                onclick={() => onOpenFolder?.(project.path)}
                title="Open folder in Finder"
                class="mt-1.5 block max-w-full cursor-pointer truncate rounded font-mono text-xs text-sky-400 transition hover:text-sky-300 hover:underline focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none"
              >
                {project.path}
              </button>

              <p class="mt-1.5 text-[11px] text-slate-500">
                Added
                <time
                  datetime={project.created_at}
                  title={formatExactDate(project.created_at)}
                  class="text-slate-400"
                >
                  {formatRelativeTime(project.created_at, now)}
                </time>
              </p>

              <div class="mt-2.5 flex flex-wrap items-center gap-2 text-xs">
                <span class="text-[11px] font-medium text-slate-400">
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
                    class="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200 focus:border-sky-500 focus:outline-none"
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
                    class="cursor-pointer text-[11px] text-sky-400 underline hover:text-sky-300"
                  >
                    Connect a GitHub account in Settings
                  </button>
                {/if}
              </div>

              <div class="mt-2 flex flex-wrap items-center gap-2 text-xs">
                <span class="text-[11px] font-medium text-slate-400">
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
                    class="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200 focus:border-sky-500 focus:outline-none"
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
                    class="cursor-pointer text-[11px] text-sky-400 underline hover:text-sky-300"
                  >
                    Connect a Slack workspace in Settings
                  </button>
                {/if}
              </div>
            </div>

            <div class="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onclick={() => onOpenProject?.(project)}
                aria-label="Open project {project.name}"
                class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-sky-500/50 hover:bg-slate-800 hover:text-white focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none"
              >
                <span>Open</span>
              </button>

              <button
                type="button"
                onclick={() => onSelectProject?.(project)}
                class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-sky-500/50 hover:bg-slate-800 hover:text-white focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none"
              >
                <span>Workflows</span>
                <span aria-hidden="true">→</span>
              </button>

              <button
                type="button"
                onclick={() => onRemoveProject?.(project.id)}
                aria-label="Remove project {project.name}"
                title="Remove project"
                class="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-slate-800 bg-slate-900/80 text-slate-400 transition hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300 focus-visible:ring-2 focus-visible:ring-rose-500 focus-visible:outline-none"
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.75"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                  class="h-4 w-4"
                >
                  <path d="M3 6h18" />
                  <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" />
                  <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
                  <line x1="10" x2="10" y1="11" y2="17" />
                  <line x1="14" x2="14" y1="11" y2="17" />
                </svg>
              </button>
            </div>
          </div>
        {/each}
      </div>
    {/if}
  </div>
</div>
