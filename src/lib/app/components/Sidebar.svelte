<script lang="ts">
  import {
    Badge,
    BADGE_SIZE,
    BADGE_VARIANT,
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    ChevronRightIcon,
    GitIcon,
    MergeIcon,
    Tooltip,
  } from "$lib/ui";
  import {
    ORCHESTRATOR_STATUS,
    isOrchestratorArchived,
  } from "$lib/features/orchestrators";
  import { APP_VIEW } from "$lib/shared/state/appViews.js";
  import {
    getRecentSidebarProjects,
    type SidebarProjectCandidate,
    type SidebarProjectTaskLike,
    type SidebarProjectTaskStepLike,
  } from "../sidebarProjects.js";

  export interface SidebarTaskItem extends SidebarProjectTaskLike {
    id: number;
    project_name?: string;
    issue_key: string;
    issue_summary: string;
    worktree_name?: string | null;
    archived_at?: string | null;
  }

  export interface SidebarOrchestratorItem {
    id: number;
    parent_issue_key: string;
    parent_issue_summary: string;
    status: string;
    archived_at: string | null;
  }

  export interface SidebarProjectItem extends SidebarProjectCandidate {
    name: string;
    path?: string;
  }

  interface Props {
    tasks?: readonly SidebarTaskItem[];
    stepsByTask?: Record<number, readonly SidebarProjectTaskStepLike[]>;
    projects?: readonly SidebarProjectItem[];
    orchestrators?: readonly SidebarOrchestratorItem[];
    inProgressTaskIds?: ReadonlySet<number>;
    mergeReadyTaskIds?: ReadonlySet<number>;
    issueSpecsCount?: number;
    personasCount?: number;
    selectedTaskId?: number | null;
    selectedProjectId?: number | null;
    selectedOrchestratorId?: number | null;
    activeView?: string;
    loading?: boolean;
    onSelectTask?: (taskId: number) => void;
    onSelectOrchestrator?: (orchestratorId: number) => void;
    onSelectProject?: (projectId: number) => void;
    onSelectProjects?: () => void;
    onAddProject?: () => void;
    onSelectIssueSpecs?: () => void;
    onSelectPersonas?: () => void;
    onAddTask?: () => void;
    onOpenSettings?: () => void;
  }

  const NAV_BUTTON_BASE_CLASSES =
    "flex w-full cursor-pointer items-center justify-between gap-ui-2-5 rounded-ui-lg px-ui-2-5 py-ui-2 text-left text-ui-sm font-medium transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none";
  const PROJECT_ITEM_BASE_CLASSES =
    "flex w-full cursor-pointer items-center justify-between gap-ui-2 rounded-ui-lg px-ui-2-5 py-ui-1-5 text-left text-ui-sm font-medium transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none";
  const NAV_BUTTON_ACTIVE_CLASSES =
    "bg-accent-subtle text-text-strong ring-1 ring-accent-border";
  const NAV_BUTTON_INACTIVE_CLASSES =
    "text-text-secondary hover:bg-surface-elevated/70 hover:text-text-strong";
  const SECTION_HEADING_CLASSES =
    "text-ui-xs font-semibold tracking-wider text-text-muted uppercase";

  let {
    tasks = [],
    stepsByTask = {},
    projects = [],
    orchestrators = [],
    inProgressTaskIds = new Set<number>(),
    mergeReadyTaskIds = new Set<number>(),
    issueSpecsCount = 0,
    personasCount = 0,
    selectedTaskId = null,
    selectedProjectId = null,
    selectedOrchestratorId = null,
    activeView = APP_VIEW.TASK,
    loading = false,
    onSelectTask,
    onSelectOrchestrator,
    onSelectProject,
    onSelectProjects,
    onAddProject,
    onSelectIssueSpecs,
    onSelectPersonas,
    onAddTask,
    onOpenSettings,
  }: Props = $props();

  const activeTasks = $derived(tasks.filter((t) => !t.archived_at));
  const activeOrchestrators = $derived(
    orchestrators.filter((o) => !isOrchestratorArchived(o)),
  );
  const recentProjects = $derived(
    getRecentSidebarProjects(projects, tasks, stepsByTask),
  );
  const isProjectsListActive = $derived(
    activeView === APP_VIEW.PROJECTS && selectedProjectId == null,
  );
</script>

<aside
  class="flex h-full w-64 shrink-0 flex-col border-r border-border-subtle bg-surface-base/60"
  aria-label="Task sidebar"
>
  <div class="flex items-center justify-between px-ui-4 pt-ui-4 pb-ui-2">
    <div class="flex items-center gap-ui-2">
      <h2 class={SECTION_HEADING_CLASSES}>Tasks</h2>
      <Badge
        variant={BADGE_VARIANT.NEUTRAL}
        size={BADGE_SIZE.SM}
        data-testid="active-tasks-count"
      >
        {activeTasks.length}
      </Badge>
    </div>

    <Button
      variant={BUTTON_VARIANT.SECONDARY}
      size={BUTTON_SIZE.ICON}
      onclick={() => onAddTask?.()}
      aria-label="New task"
      title="New task"
      class="text-ui-sm"
    >
      <span aria-hidden="true">+</span>
      <span class="sr-only">New task</span>
    </Button>
  </div>

  <nav
    class="flex-1 space-y-ui-1 overflow-y-auto px-ui-2 pb-ui-4"
    aria-label="Tasks"
  >
    {#if loading}
      <p class="px-ui-2-5 py-ui-6 text-center text-ui-xs text-text-subtle">
        Loading tasks...
      </p>
    {:else if activeTasks.length === 0}
      <p class="px-ui-2-5 py-ui-6 text-center text-ui-xs text-text-subtle">
        No tasks are executed right now
      </p>
    {:else}
      {#each activeTasks as task (task.id)}
        {@const isSelected =
          activeView === APP_VIEW.TASK && task.id === selectedTaskId}
        {@const isInProgress = inProgressTaskIds.has(task.id)}
        {@const isMergeReady = mergeReadyTaskIds.has(task.id)}
        <button
          type="button"
          onclick={() => onSelectTask?.(task.id)}
          aria-current={isSelected ? "page" : undefined}
          data-testid="task-item"
          data-issue-key={task.issue_key}
          data-in-progress={isInProgress ? "true" : "false"}
          title={`${task.issue_key}: ${task.issue_summary}`}
          class="group flex w-full cursor-pointer items-start gap-ui-2-5 rounded-ui-lg px-ui-2-5 py-ui-2 text-left transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none {isSelected
            ? NAV_BUTTON_ACTIVE_CLASSES
            : NAV_BUTTON_INACTIVE_CLASSES}"
        >
          <span
            class="mt-ui-1-5 size-ui-2 shrink-0 rounded-ui-full {isInProgress
              ? 'animate-pulse bg-accent-hover'
              : isSelected
                ? 'bg-accent-hover'
                : 'bg-text-subtle group-hover:bg-text-muted'}"
          ></span>
          <span class="min-w-0 flex-1">
            <span class="flex min-w-0 items-center gap-ui-1-5">
              <span
                class="min-w-0 truncate font-ui-mono text-ui-xs font-semibold text-accent-hover"
              >
                {task.issue_key}
              </span>
              {#if isMergeReady}
                <Tooltip
                  text="Pull request ready for the merge"
                  floating
                  tooltipTestId="task-merge-ready-tooltip"
                  class="shrink-0"
                >
                  {#snippet children({ tooltipId })}
                    <span
                      role="img"
                      aria-label="Pull request ready for the merge"
                      aria-describedby={tooltipId}
                      data-testid="task-merge-ready-icon"
                      class="inline-flex shrink-0 items-center"
                    >
                      <MergeIcon class="size-3.5 text-status-success" />
                    </span>
                  {/snippet}
                </Tooltip>
              {/if}
            </span>
            <span class="mt-0.5 block truncate text-ui-sm font-medium">
              {task.issue_summary}
            </span>
            <span
              class="mt-0.5 flex items-center gap-ui-1-5 truncate text-caption text-text-muted"
            >
              <span class="truncate">{task.project_name}</span>
              <span aria-hidden="true">·</span>
              <GitIcon class="size-3 shrink-0 text-status-warning" />
              <span class="truncate font-ui-mono">{task.worktree_name}</span>
            </span>
          </span>
        </button>
      {/each}
    {/if}
  </nav>

  <section
    class="shrink-0 border-t border-border-subtle"
    aria-label="Orchestrators"
    data-testid="sidebar-orchestrators-section"
  >
    <div class="flex items-center justify-between px-ui-4 pt-ui-3 pb-ui-2">
      <div class="flex items-center gap-ui-2">
        <h2 class={SECTION_HEADING_CLASSES}>Orchestrators</h2>
        <Badge
          variant={BADGE_VARIANT.NEUTRAL}
          size={BADGE_SIZE.SM}
          data-testid="active-orchestrators-count"
        >
          {activeOrchestrators.length}
        </Badge>
      </div>
    </div>

    <nav
      class="max-h-40 space-y-ui-1 overflow-y-auto px-ui-2 pb-ui-2"
      aria-label="Orchestrators"
    >
      {#if activeOrchestrators.length === 0}
        <p class="px-ui-2-5 py-ui-1-5 text-ui-xs text-text-subtle">
          No active orchestrators
        </p>
      {:else}
        {#each activeOrchestrators as orch (orch.id)}
          {@const isSelected =
            activeView === APP_VIEW.ORCHESTRATOR &&
            selectedOrchestratorId === orch.id}
          {@const isRunning =
            orch.status === ORCHESTRATOR_STATUS.RUNNING ||
            orch.status === ORCHESTRATOR_STATUS.ORDERING}
          {@const isPausedOrFailed =
            orch.status === ORCHESTRATOR_STATUS.PAUSED ||
            orch.status === ORCHESTRATOR_STATUS.FAILED}
          <button
            type="button"
            onclick={() => onSelectOrchestrator?.(orch.id)}
            aria-current={isSelected ? "page" : undefined}
            data-testid="sidebar-orchestrator-item"
            data-orchestrator-id={orch.id}
            data-status={orch.status}
            title={`${orch.parent_issue_key}: ${orch.parent_issue_summary}`}
            class="{PROJECT_ITEM_BASE_CLASSES} {isSelected
              ? NAV_BUTTON_ACTIVE_CLASSES
              : NAV_BUTTON_INACTIVE_CLASSES}"
          >
            <span class="flex min-w-0 flex-1 items-center gap-ui-2">
              <span
                class="size-ui-2 shrink-0 rounded-ui-full {isRunning
                  ? 'animate-pulse bg-accent-hover'
                  : isPausedOrFailed
                    ? 'bg-status-danger-text'
                    : 'bg-status-success-text'}"
              ></span>
              <span class="min-w-0 flex-1">
                <span
                  class="block truncate font-ui-mono text-caption font-semibold text-accent-hover"
                >
                  {orch.parent_issue_key}
                </span>
                <span class="block truncate text-ui-xs">
                  {orch.parent_issue_summary}
                </span>
              </span>
            </span>
          </button>
        {/each}
      {/if}
    </nav>
  </section>

  <section
    class="shrink-0 border-t border-border-subtle"
    aria-label="Recent projects"
  >
    <div class="flex items-center justify-between px-ui-4 pt-ui-3 pb-ui-2">
      <div class="flex items-center gap-ui-2">
        <h2 class={SECTION_HEADING_CLASSES}>Projects</h2>
        <Badge
          variant={BADGE_VARIANT.NEUTRAL}
          size={BADGE_SIZE.SM}
          data-testid="projects-count"
        >
          {projects.length}
        </Badge>
      </div>

      <Button
        variant={BUTTON_VARIANT.SECONDARY}
        size={BUTTON_SIZE.ICON}
        onclick={() => onAddProject?.()}
        aria-label="Add project"
        title="Add project"
        class="text-ui-sm"
      >
        <span aria-hidden="true">+</span>
        <span class="sr-only">Add project</span>
      </Button>
    </div>

    <nav class="space-y-ui-1 px-ui-2 pb-ui-2" aria-label="Projects">
      {#if recentProjects.length === 0}
        <p class="px-ui-2-5 py-ui-1-5 text-ui-xs text-text-subtle">
          No projects yet
        </p>
      {:else}
        {#each recentProjects as project (project.id)}
          {@const isSelected =
            activeView === APP_VIEW.PROJECTS &&
            selectedProjectId === project.id}
          <button
            type="button"
            onclick={() => onSelectProject?.(project.id)}
            aria-current={isSelected ? "page" : undefined}
            data-testid="sidebar-project-item"
            data-project-id={project.id}
            title={project.path || project.name}
            class="{PROJECT_ITEM_BASE_CLASSES} {isSelected
              ? NAV_BUTTON_ACTIVE_CLASSES
              : NAV_BUTTON_INACTIVE_CLASSES}"
          >
            <span class="flex min-w-0 items-center gap-ui-2-5">
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.75"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
                class="size-4 shrink-0 {isSelected
                  ? 'text-accent-hover'
                  : 'text-text-muted'}"
              >
                <path
                  d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"
                />
              </svg>
              <span class="truncate">{project.name}</span>
            </span>
          </button>
        {/each}
      {/if}

      <button
        type="button"
        onclick={() => onSelectProjects?.()}
        aria-current={isProjectsListActive ? "page" : undefined}
        data-testid="projects-see-all"
        class="flex w-full cursor-pointer items-center justify-between gap-ui-2 rounded-ui-lg px-ui-2-5 py-ui-1-5 text-left text-ui-xs font-medium transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none {isProjectsListActive
          ? NAV_BUTTON_ACTIVE_CLASSES
          : 'text-text-muted hover:bg-surface-elevated/70 hover:text-text-strong'}"
      >
        <span>See all</span>
        <ChevronRightIcon class="size-3.5 shrink-0" />
      </button>
    </nav>
  </section>

  <div class="shrink-0 space-y-ui-1 border-t border-border-subtle p-ui-2">
    <button
      type="button"
      onclick={() => onSelectIssueSpecs?.()}
      aria-current={activeView === APP_VIEW.ISSUE_SPECS ? "page" : undefined}
      class="{NAV_BUTTON_BASE_CLASSES} {activeView === APP_VIEW.ISSUE_SPECS
        ? NAV_BUTTON_ACTIVE_CLASSES
        : NAV_BUTTON_INACTIVE_CLASSES}"
    >
      <span class="flex items-center gap-ui-2-5">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.75"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
          class="size-4 shrink-0 {activeView === APP_VIEW.ISSUE_SPECS
            ? 'text-accent-hover'
            : 'text-text-muted'}"
        >
          <path
            d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"
          />
          <path d="M14 2v6h6" />
          <path d="m9 15 2 2 4-4" />
        </svg>
        <span>Issue Specs</span>
      </span>
      <Badge variant={BADGE_VARIANT.NEUTRAL} size={BADGE_SIZE.SM}>
        {issueSpecsCount}
      </Badge>
    </button>

    <button
      type="button"
      onclick={() => onSelectPersonas?.()}
      aria-current={activeView === APP_VIEW.PERSONAS ? "page" : undefined}
      class="{NAV_BUTTON_BASE_CLASSES} {activeView === APP_VIEW.PERSONAS
        ? NAV_BUTTON_ACTIVE_CLASSES
        : NAV_BUTTON_INACTIVE_CLASSES}"
    >
      <span class="flex items-center gap-ui-2-5">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.75"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
          class="size-4 shrink-0 {activeView === APP_VIEW.PERSONAS
            ? 'text-accent-hover'
            : 'text-text-muted'}"
        >
          <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
          <circle cx="12" cy="7" r="4" />
        </svg>
        <span>Personas</span>
      </span>
      <Badge variant={BADGE_VARIANT.NEUTRAL} size={BADGE_SIZE.SM}>
        {personasCount}
      </Badge>
    </button>

    <button
      type="button"
      onclick={() => onOpenSettings?.()}
      class="{NAV_BUTTON_BASE_CLASSES} {NAV_BUTTON_INACTIVE_CLASSES}"
    >
      <span class="flex items-center gap-ui-2-5">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.75"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
          class="size-4 shrink-0 text-text-muted"
        >
          <path
            d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"
          />
          <circle cx="12" cy="12" r="3" />
        </svg>
        <span>Settings</span>
      </span>
    </button>
  </div>
</aside>
