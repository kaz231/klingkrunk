<script>
  import { untrack } from "svelte";
  import {
    Alert,
    ALERT_SIZE,
    ALERT_VARIANT,
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
  } from "$lib/ui";
  import { listProjectArchivedTasks } from "./api/tasks.js";
  import GitIcon from "./GitIcon.svelte";
  import ProjectArchivedTab from "./ProjectArchivedTab.svelte";
  import ProjectGitControls from "./ProjectGitControls.svelte";
  import TaskTabBar from "./TaskTabBar.svelte";
  import {
    ISSUE_SOURCE_OPTIONS,
    normalizeIssueSource,
  } from "./issueHosting.js";
  import {
    createTerminalsStore,
    DEFAULT_TAB_ID,
  } from "./stores/terminalsStore.svelte.js";
  import { getTerminalsContext } from "./terminals.js";
  import {
    PROJECT_ARCHIVED_TAB_ID,
    PROJECT_GIT_STATUS,
    buildProjectPageInfo,
    prepareArchivedTasks,
  } from "./projectPageHelpers.js";

  const PROJECT_EXTRA_TABS = [
    { id: PROJECT_ARCHIVED_TAB_ID, label: "Archived" },
  ];
  const issueSourceSelectId = $props.id();

  let {
    project,
    gitInfo = null,
    localBranches = [],
    pullStatus = null,
    now = Date.now(),
    onBack,
    onOpenWorkflows,
    onOpenFolder,
    onUpdateIssueSource,
    onRefreshGitState,
    onSwitchBranch,
    onPullBranch,
    onOpenTask,
    loadArchivedTasks = listProjectArchivedTasks,
  } = $props();

  const terminalsStore = getTerminalsContext() ?? createTerminalsStore();

  let issueSourceSelectEl = $state(null);
  let gitControlsRef = $state(null);
  let savingIssueSource = $state(false);
  let issueSourceError = $state("");
  let switchingBranch = $state(false);
  let pullingBranch = $state(false);
  let gitActionError = $state("");
  let archivedTasks = $state([]);
  let archivedLoading = $state(false);
  let archivedError = $state("");
  let loadedArchivedProjectId = $state(null);
  let lastProjectId = null;
  let lastGitRefreshProjectId = null;
  let issueSourceSaveSeq = 0;
  let gitActionSeq = 0;
  let archivedReqSeq = 0;

  let info = $derived(buildProjectPageInfo(project, gitInfo));
  let isGitActionRunning = $derived(switchingBranch || pullingBranch);
  let canOpenTerminal = $derived(Boolean(info.path));
  let tabs = $derived(terminalsStore.getProjectTabs(project?.id ?? null));
  let activeTabId = $derived(
    terminalsStore.getProjectActiveTabId(project?.id ?? null) ?? DEFAULT_TAB_ID,
  );
  let isArchivedActive = $derived(activeTabId === PROJECT_ARCHIVED_TAB_ID);
  let isTerminalTabActive = $derived(tabs.some((t) => t.id === activeTabId));
  let isOverviewActive = $derived(!isArchivedActive && !isTerminalTabActive);
  let effectiveActiveTabId = $derived(
    isArchivedActive
      ? PROJECT_ARCHIVED_TAB_ID
      : isTerminalTabActive
        ? activeTabId
        : DEFAULT_TAB_ID,
  );

  async function fetchArchivedTasks(targetProjectId) {
    if (!targetProjectId) return;
    const reqSeq = ++archivedReqSeq;
    archivedLoading = true;
    archivedError = "";
    try {
      const items = await loadArchivedTasks(targetProjectId);
      if (reqSeq !== archivedReqSeq || project?.id !== targetProjectId) {
        return;
      }
      archivedTasks = prepareArchivedTasks(items, targetProjectId);
      loadedArchivedProjectId = targetProjectId;
    } catch (err) {
      if (reqSeq !== archivedReqSeq || project?.id !== targetProjectId) {
        return;
      }
      archivedTasks = [];
      archivedError = err instanceof Error ? err.message : String(err);
    } finally {
      if (reqSeq === archivedReqSeq && project?.id === targetProjectId) {
        archivedLoading = false;
      }
    }
  }

  $effect(() => {
    const projectId = project?.id ?? null;
    if (projectId !== lastProjectId) {
      lastProjectId = projectId;
      lastGitRefreshProjectId = null;
      issueSourceSaveSeq += 1;
      savingIssueSource = false;
      issueSourceError = "";
      gitActionSeq += 1;
      switchingBranch = false;
      pullingBranch = false;
      gitActionError = "";
      archivedReqSeq += 1;
      archivedTasks = [];
      archivedLoading = false;
      archivedError = "";
      loadedArchivedProjectId = null;
    }
    if (issueSourceSelectEl) {
      issueSourceSelectEl.value = info.issueSource;
    }
    if (!info.git.isRepo) {
      lastGitRefreshProjectId = null;
    } else if (projectId !== null && lastGitRefreshProjectId !== projectId) {
      lastGitRefreshProjectId = projectId;
      untrack(() => {
        onRefreshGitState?.(project);
      });
    }
    if (
      isArchivedActive &&
      projectId !== null &&
      loadedArchivedProjectId !== projectId &&
      !untrack(() => archivedLoading) &&
      !untrack(() => archivedError)
    ) {
      untrack(() => {
        fetchArchivedTasks(projectId);
      });
    }
  });

  async function handleIssueSourceChange(event) {
    const selectEl = event.currentTarget;
    const targetProjectId = project?.id;
    const nextSource = normalizeIssueSource(selectEl.value);
    const prevSource = info.issueSource;
    if (!targetProjectId || nextSource === prevSource) return;

    const reqSeq = ++issueSourceSaveSeq;
    issueSourceError = "";
    savingIssueSource = true;
    try {
      await onUpdateIssueSource?.(targetProjectId, nextSource);
    } catch (err) {
      if (reqSeq === issueSourceSaveSeq && project?.id === targetProjectId) {
        issueSourceError = err instanceof Error ? err.message : String(err);
        if (issueSourceSelectEl) {
          issueSourceSelectEl.value = info.issueSource;
        }
      }
    } finally {
      if (reqSeq === issueSourceSaveSeq) {
        savingIssueSource = false;
      }
    }
  }

  async function handleBranchSwitch(nextBranch) {
    const targetProject = project;
    const targetProjectId = targetProject?.id;
    if (!targetProjectId || !nextBranch || isGitActionRunning) {
      return;
    }

    const reqSeq = ++gitActionSeq;
    gitActionError = "";
    switchingBranch = true;
    try {
      await onSwitchBranch?.(targetProject, nextBranch);
    } catch (err) {
      if (reqSeq === gitActionSeq && project?.id === targetProjectId) {
        gitActionError = err instanceof Error ? err.message : String(err);
        gitControlsRef?.resetBranchSelect();
      }
    } finally {
      if (reqSeq === gitActionSeq) {
        switchingBranch = false;
      }
    }
  }

  async function handlePullClick() {
    const targetProject = project;
    const targetProjectId = targetProject?.id;
    if (
      !targetProjectId ||
      isGitActionRunning ||
      pullStatus?.has_uncommitted_changes
    ) {
      return;
    }

    const reqSeq = ++gitActionSeq;
    gitActionError = "";
    pullingBranch = true;
    try {
      await onPullBranch?.(targetProject);
    } catch (err) {
      if (reqSeq === gitActionSeq && project?.id === targetProjectId) {
        gitActionError = err instanceof Error ? err.message : String(err);
      }
    } finally {
      if (reqSeq === gitActionSeq) {
        pullingBranch = false;
      }
    }
  }
</script>

<div
  class={!isTerminalTabActive
    ? "flex min-h-0 flex-1 flex-col overflow-hidden"
    : "flex shrink-0 flex-col"}
  data-testid="project-page"
>
  <header
    class="w-full shrink-0 border-b border-border-subtle px-ui-8 py-ui-6 text-left"
  >
    <div class="flex flex-wrap items-start justify-between gap-ui-4">
      <div class="min-w-0 flex-1">
        <div class="flex flex-wrap items-center gap-ui-2-5">
          <Button
            variant={BUTTON_VARIANT.SECONDARY}
            size={BUTTON_SIZE.SM}
            onclick={() => onBack?.()}
          >
            <span aria-hidden="true">←</span>
            <span>Projects</span>
          </Button>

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
              <GitIcon class="size-3.5 shrink-0 text-status-warning-hover" />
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

          {#if info.git.isRepo}
            <ProjectGitControls
              bind:this={gitControlsRef}
              projectId={project?.id ?? null}
              formattedGit={info.git}
              {localBranches}
              {pullStatus}
              {switchingBranch}
              {pullingBranch}
              onSwitchBranch={handleBranchSwitch}
              onPullBranch={handlePullClick}
            />
          {/if}
        </div>

        <div class="mt-ui-2-5 flex flex-wrap items-center gap-ui-2-5">
          <h1
            data-testid="project-page-name"
            class="truncate text-ui-xl font-bold tracking-tight text-text-strong"
          >
            {info.name}
          </h1>

          {#if canOpenTerminal}
            <Button
              variant={BUTTON_VARIANT.SECONDARY}
              size={BUTTON_SIZE.SM}
              onclick={() => terminalsStore.openProjectTerminalTab(project)}
              aria-label="Open Terminal in Project Directory"
              title="Open Terminal in Project Directory"
            >
              <span
                class="font-ui-mono text-caption text-accent-hover"
                aria-hidden="true"
              >
                &gt;_
              </span>
              <span>Terminal</span>
            </Button>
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
          </span>

          <div class="inline-flex items-center gap-ui-2">
            <label for={issueSourceSelectId} class="shrink-0">
              Issue source:
            </label>
            <select
              bind:this={issueSourceSelectEl}
              id={issueSourceSelectId}
              data-testid="project-page-issue-source"
              value={info.issueSource}
              disabled={savingIssueSource || !project?.id}
              onchange={handleIssueSourceChange}
              class="cursor-pointer rounded-ui-md border border-border-default bg-surface-base px-ui-2 py-ui-1 text-ui-xs text-text-primary transition focus:border-accent-primary focus:ring-2 focus:ring-focus-ring focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
            >
              {#each ISSUE_SOURCE_OPTIONS as option (option.value)}
                <option value={option.value}>{option.label}</option>
              {/each}
            </select>
          </div>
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

    {#if issueSourceError}
      <Alert
        variant={ALERT_VARIANT.DANGER}
        size={ALERT_SIZE.SM}
        class="mt-ui-3"
        data-testid="project-issue-source-error"
      >
        {issueSourceError}
      </Alert>
    {/if}
  </header>

  <TaskTabBar
    {tabs}
    extraTabs={PROJECT_EXTRA_TABS}
    activeTabId={effectiveActiveTabId}
    overviewTabId={DEFAULT_TAB_ID}
    {canOpenTerminal}
    ariaLabel="Project tabs"
    onSelectTab={(tabId) => {
      terminalsStore.selectProjectTab(project.id, tabId);
      if (tabId === PROJECT_ARCHIVED_TAB_ID && archivedError && project?.id) {
        fetchArchivedTasks(project.id);
      }
    }}
    onCloseTab={(tabId) => terminalsStore.closeTab(tabId)}
    onNewTerminal={() => terminalsStore.openProjectTerminalTab(project)}
  />

  {#if isArchivedActive}
    <ProjectArchivedTab
      items={archivedTasks}
      loading={archivedLoading}
      error={archivedError}
      {now}
      {onOpenTask}
      onRetry={() => project?.id && fetchArchivedTasks(project.id)}
    />
  {:else if isOverviewActive}
    <div
      class="min-h-0 flex-1 overflow-y-auto px-ui-8 py-ui-6"
      role="tabpanel"
      data-testid="project-overview-panel"
    >
      <div class="mx-auto max-w-4xl">
        <section
          class="rounded-ui-xl border border-border-subtle bg-surface-subtle p-ui-6"
        >
          <h2 class="text-ui-sm font-semibold text-text-strong">
            Project Overview
          </h2>
          <p class="mt-ui-1 text-ui-xs text-text-muted">
            Open workflows to configure task automation, or launch terminal
            sessions in this project directory from the header or tab bar.
          </p>
        </section>
      </div>
    </div>
  {/if}
</div>
