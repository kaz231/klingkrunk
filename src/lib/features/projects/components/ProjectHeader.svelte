<script module lang="ts">
  import { PROJECT_GIT_STATUS } from "../projectPageHelpers.js";

  const BRANCH_TRIGGER_BASE_CLASSES =
    "gap-ui-1-5 rounded-ui-full border px-ui-2-5 py-0.5 text-ui-xs font-medium";

  const BRANCH_TRIGGER_VARIANT_CLASSES: Readonly<Record<string, string>> =
    Object.freeze({
      [PROJECT_GIT_STATUS.BRANCH]:
        "border-border-default bg-surface-base text-text-primary enabled:hover:border-border-strong enabled:hover:bg-surface-elevated aria-expanded:border-border-strong aria-expanded:bg-surface-elevated",
      [PROJECT_GIT_STATUS.DETACHED]:
        "border-status-warning-border bg-status-warning-subtle text-status-warning-text enabled:hover:bg-status-warning/20 aria-expanded:bg-status-warning/20",
    });
</script>

<script lang="ts">
  import {
    ACTION_MENU_ALIGN,
    ActionMenu,
    Alert,
    ALERT_SIZE,
    ALERT_VARIANT,
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    ChevronDownIcon,
    GitIcon,
    GithubIcon,
    ListBulletIcon,
    VsCodeIcon,
  } from "$lib/ui";
  import {
    parseGithubRepoPair,
    type GithubOwnerRepo,
  } from "$lib/shared/utils/issueHosting.js";
  import ProjectGitControls from "./ProjectGitControls.svelte";
  import {
    buildLocalBranchMenuItems,
    buildProjectActionMenuItems,
    type ProjectPageInfo,
  } from "../projectPageHelpers.js";
  import type { Project, PullStatus } from "../types.js";

  interface Props {
    project?: Project | null;
    info: ProjectPageInfo;
    localBranches?: string[];
    pullStatus?: PullStatus | null;
    checkingSync?: boolean;
    switchingBranch?: boolean;
    pullingBranch?: boolean;
    gitActionError?: string;
    deletingProject?: boolean;
    deleteError?: string;
    vscodeAvailable?: boolean;
    openingInVscode?: boolean;
    vscodeError?: string;
    githubRepo?: readonly [string, string] | null;
    openingGithubRepo?: boolean;
    githubRepoError?: string;
    onBack?: () => void;
    onOpenWorkflows?: (project: Project | null) => void;
    onOpenFolder?: (path: string) => void;
    onOpenInVscode?: (path: string) => void;
    onOpenGithubRepo?: (repo: GithubOwnerRepo) => void;
    onSwitchBranch?: (branch: string) => void;
    onPullBranch?: () => void;
    onDeleteProject?: () => void;
  }

  let {
    project = null,
    info,
    localBranches = [],
    pullStatus = null,
    checkingSync = false,
    switchingBranch = false,
    pullingBranch = false,
    gitActionError = "",
    deletingProject = false,
    deleteError = "",
    vscodeAvailable = false,
    openingInVscode = false,
    vscodeError = "",
    githubRepo = null,
    openingGithubRepo = false,
    githubRepoError = "",
    onBack = undefined,
    onOpenWorkflows = undefined,
    onOpenFolder = undefined,
    onOpenInVscode = undefined,
    onOpenGithubRepo = undefined,
    onSwitchBranch = undefined,
    onPullBranch = undefined,
    onDeleteProject = undefined,
  }: Props = $props();

  let projectId = $derived(project?.id ?? null);
  let parsedGithubRepo = $derived(
    info.path ? parseGithubRepoPair(githubRepo) : null,
  );
  let isGitActionRunning = $derived(switchingBranch || pullingBranch);

  let branchMenuState = $derived(
    buildLocalBranchMenuItems({
      localBranches,
      formattedGit: info.git,
      onSelectBranch: handleBranchSelect,
    }),
  );

  let isBranchSwitchDisabled = $derived(
    isGitActionRunning || !projectId || branchMenuState.options.length === 0,
  );

  let actionMenuItems = $derived(
    buildProjectActionMenuItems({
      deletingProject,
      onDelete: onDeleteProject,
    }),
  );

  function handleBranchSelect(nextBranch: string): void {
    if (
      !projectId ||
      !nextBranch ||
      nextBranch === branchMenuState.selectedBranch ||
      isGitActionRunning
    ) {
      return;
    }
    onSwitchBranch?.(nextBranch);
  }
</script>

<header
  class="w-full shrink-0 border-b border-border-subtle px-ui-8 py-ui-6 text-left"
>
  <div class="flex flex-wrap items-start justify-between gap-ui-4">
    <div class="min-w-0 flex-1">
      <div class="flex flex-wrap items-center gap-ui-2-5">
        <div class="flex min-w-0 items-center gap-ui-2">
          <Button
            variant={BUTTON_VARIANT.GHOST}
            size={BUTTON_SIZE.ICON}
            data-testid="project-page-back"
            aria-label="Back to projects"
            title="Back to projects"
            class="shrink-0"
            onclick={() => onBack?.()}
          >
            <ListBulletIcon class="size-4" />
          </Button>
          <span aria-hidden="true" class="shrink-0 text-ui-lg text-text-subtle">
            /
          </span>
          <h1
            data-testid="project-page-name"
            class="truncate text-ui-xl font-bold tracking-tight text-text-strong"
          >
            {info.name}
          </h1>
          {#if parsedGithubRepo}
            <Button
              variant={BUTTON_VARIANT.GHOST}
              size={BUTTON_SIZE.ICON_SM}
              data-testid="project-page-open-github"
              aria-label="Open GitHub repository"
              title={`Open ${parsedGithubRepo.owner}/${parsedGithubRepo.repo} on GitHub`}
              disabled={openingGithubRepo}
              class="shrink-0"
              onclick={() => onOpenGithubRepo?.(parsedGithubRepo)}
            >
              <GithubIcon class="size-3.5" />
            </Button>
          {/if}
        </div>

        {#if info.git.isRepo}
          {@const isDetached = info.git.status === PROJECT_GIT_STATUS.DETACHED}
          {@const branchVariantClass =
            BRANCH_TRIGGER_VARIANT_CLASSES[info.git.status] ??
            BRANCH_TRIGGER_VARIANT_CLASSES[PROJECT_GIT_STATUS.BRANCH]}
          <ActionMenu
            label="Local branch"
            menuId={projectId ? `project-branch-menu-${projectId}` : undefined}
            align={ACTION_MENU_ALIGN.LEFT}
            triggerBare={true}
            disabled={isBranchSwitchDisabled}
            triggerTestId="project-page-branch"
            menuTestId="project-page-branch-menu"
            triggerTitle={info.git.title}
            triggerClass="{BRANCH_TRIGGER_BASE_CLASSES} {branchVariantClass}"
            menuClass="max-h-64 min-w-44 overflow-y-auto"
            items={branchMenuState.items}
          >
            {#snippet triggerContent({ open })}
              <GitIcon
                class="size-3.5 shrink-0 {isDetached
                  ? 'text-status-warning-hover'
                  : 'text-status-warning'}"
              />
              <span class="font-ui-mono">{info.git.branch}</span>
              {#if isDetached}
                <span class="text-caption text-status-warning-hover">
                  (detached)
                </span>
              {/if}
              <ChevronDownIcon
                class="size-3 shrink-0 transition-transform {isDetached
                  ? 'text-status-warning-hover'
                  : 'text-text-muted'} {open ? 'rotate-180' : ''}"
              />
            {/snippet}
          </ActionMenu>

          <ProjectGitControls
            {projectId}
            {pullStatus}
            {checkingSync}
            {switchingBranch}
            {pullingBranch}
            {onPullBranch}
          />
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
      </div>

      <div
        class="mt-ui-3 flex flex-wrap items-center gap-x-ui-6 gap-y-ui-2 text-ui-xs text-text-subtle"
      >
        <span class="inline-flex max-w-full min-w-0 items-center gap-ui-1-5">
          <span class="shrink-0">Directory:</span>
          {#if onOpenFolder && info.path}
            <button
              type="button"
              data-testid="project-page-path"
              onclick={() => onOpenFolder(info.path)}
              title="Open folder in Finder"
              class="max-w-full cursor-pointer truncate rounded-ui-sm font-ui-mono text-ui-xs text-accent-hover transition hover:underline focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
            >
              {info.path}
            </button>
          {:else}
            <span
              data-testid="project-page-path"
              class="truncate font-ui-mono text-ui-xs text-text-primary"
            >
              {info.path || "—"}
            </span>
          {/if}
          {#if vscodeAvailable && info.path}
            <Button
              variant={BUTTON_VARIANT.GHOST}
              size={BUTTON_SIZE.ICON_SM}
              data-testid="project-page-open-vscode"
              aria-label="Open in VS Code"
              title="Open in VS Code"
              disabled={openingInVscode}
              class="shrink-0"
              onclick={() => onOpenInVscode?.(info.path)}
            >
              <VsCodeIcon class="size-3.5" />
            </Button>
          {/if}
        </span>
      </div>
    </div>

    <div class="flex shrink-0 items-center gap-ui-2">
      <Button
        variant={BUTTON_VARIANT.PRIMARY}
        size={BUTTON_SIZE.SM}
        onclick={() => onOpenWorkflows?.(project)}
      >
        <span>Open Workflows</span>
        <span aria-hidden="true">→</span>
      </Button>
      <ActionMenu
        label="Project actions"
        menuId={project?.id ? `project-actions-menu-${project.id}` : undefined}
        triggerTestId="project-actions-trigger"
        menuTestId="project-actions-menu"
        disabled={deletingProject || !project?.id}
        items={actionMenuItems}
      />
    </div>
  </div>

  {#if gitActionError}
    <Alert
      variant={ALERT_VARIANT.DANGER}
      size={ALERT_SIZE.SM}
      class="mt-ui-3"
      data-testid="project-git-error"
    >
      {gitActionError}
    </Alert>
  {/if}

  {#if deleteError}
    <Alert
      variant={ALERT_VARIANT.DANGER}
      size={ALERT_SIZE.SM}
      class="mt-ui-3"
      data-testid="project-delete-error"
    >
      {deleteError}
    </Alert>
  {/if}

  {#if vscodeError}
    <Alert
      variant={ALERT_VARIANT.DANGER}
      size={ALERT_SIZE.SM}
      class="mt-ui-3"
      data-testid="project-vscode-error"
    >
      {vscodeError}
    </Alert>
  {/if}

  {#if githubRepoError}
    <Alert
      variant={ALERT_VARIANT.DANGER}
      size={ALERT_SIZE.SM}
      class="mt-ui-3"
      data-testid="project-github-error"
    >
      {githubRepoError}
    </Alert>
  {/if}
</header>
