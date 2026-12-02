<script>
  import { onDestroy, onMount, tick } from "svelte";
  import {
    detectCodingAgents,
    listCodingAgentModels,
  } from "./api/workflows.js";
  import { APP_VIEW } from "./appViews.js";
  import { loadDynamicAgentModels } from "./codingAgents.js";
  import { isConnectorConnected } from "./connectors.js";
  import { isGithubHosting, isJiraHosting } from "./issueHosting.js";
  import { beforeNavigate, getRouterContext } from "./router.js";
  import { createRouterStore } from "./stores/index.js";
  import ConfirmExitDialog from "./issueSpecs/ConfirmExitDialog.svelte";
  import IssueSpecEditor from "./issueSpecs/IssueSpecEditor.svelte";
  import IssueSpecRunner from "./issueSpecs/IssueSpecRunner.svelte";

  const PANEL_MODE = Object.freeze({
    RUN: "run",
    CREATE: "create",
    EDIT: "edit",
  });

  let {
    specs = [],
    loading = false,
    error = "",
    projects = [],
    connectorStatus = null,
    githubAccounts = [],
    onCreateSpec,
    onUpdateSpec,
    onDeleteSpec,
    onOpenSettings,
    onIssueCreated,
  } = $props();

  const router =
    getRouterContext() ??
    createRouterStore({
      view: APP_VIEW.ISSUE_SPECS,
      params: { specId: null, mode: PANEL_MODE.RUN },
    });

  let saving = $state(false);
  let detectedAgents = $state([]);
  let agentModels = $state({});
  let runnerRef = $state(null);
  let pendingProceed = $state(null);
  let confirmingExit = $state(false);
  let disposed = false;

  onDestroy(() => {
    disposed = true;
  });

  let routeParams = $derived(
    router.view === APP_VIEW.ISSUE_SPECS ? router.params : {},
  );
  let selectedSpecId = $derived(routeParams.specId ?? null);
  let mode = $derived(routeParams.mode ?? PANEL_MODE.RUN);

  let atlassianConnected = $derived(isConnectorConnected(connectorStatus));
  let atlassianHasWriteScope = $derived(
    Boolean(connectorStatus?.has_jira_write_scope),
  );
  let githubConnected = $derived(githubAccounts.some(isConnectorConnected));

  let selectedSpec = $derived(
    specs.find((s) => s.id === selectedSpecId) ?? specs[0] ?? null,
  );

  onMount(async () => {
    try {
      const agents = await detectCodingAgents();
      if (disposed) return;
      detectedAgents = agents;
      loadDynamicAgentModels(
        agents,
        listCodingAgentModels,
        (id, list) => {
          agentModels = { ...agentModels, [id]: list };
        },
        () => disposed,
      );
    } catch {
      if (!disposed) detectedAgents = [];
    }
  });

  function isRunnerGuarded() {
    return (
      mode === PANEL_MODE.RUN &&
      Boolean(selectedSpec) &&
      Boolean(runnerRef?.hasActiveWork?.())
    );
  }

  function navigateIssueSpecs(params, options) {
    router.navigate({ view: APP_VIEW.ISSUE_SPECS, params }, options);
  }

  beforeNavigate(({ to, cancel, proceed }) => {
    if (confirmingExit) {
      cancel();
      return;
    }
    if (!isRunnerGuarded()) return;

    const targetMode = to.params.mode ?? PANEL_MODE.RUN;
    const targetSpecId = to.params.specId ?? selectedSpec?.id ?? null;
    if (
      to.view === APP_VIEW.ISSUE_SPECS &&
      targetMode === PANEL_MODE.RUN &&
      targetSpecId === (selectedSpec?.id ?? null)
    ) {
      return;
    }

    cancel();
    pendingProceed = proceed;
  }, router);

  function selectSpec(id) {
    if (mode === PANEL_MODE.RUN && selectedSpec?.id === id) return;
    navigateIssueSpecs({ specId: id, mode: PANEL_MODE.RUN });
  }

  function openCreateEditor() {
    if (mode === PANEL_MODE.CREATE) return;
    navigateIssueSpecs({
      specId: selectedSpec?.id ?? null,
      mode: PANEL_MODE.CREATE,
    });
  }

  async function handleConfirmExit() {
    if (confirmingExit) return;
    const proceed = pendingProceed;
    confirmingExit = true;
    try {
      await runnerRef?.cancelActiveGeneration?.();
    } finally {
      pendingProceed = null;
      confirmingExit = false;
    }
    if (disposed) return;
    await tick();
    proceed?.();
  }

  async function handleSave(input) {
    saving = true;
    try {
      let savedSpecId = null;
      if (mode === PANEL_MODE.EDIT && selectedSpec) {
        const updated = await onUpdateSpec?.(selectedSpec.id, input);
        savedSpecId = updated?.id ?? selectedSpec.id;
      } else {
        const created = await onCreateSpec?.(input);
        savedSpecId = created?.id ?? null;
      }
      navigateIssueSpecs(
        { specId: savedSpecId, mode: PANEL_MODE.RUN },
        { force: true },
      );
    } finally {
      saving = false;
    }
  }

  async function handleDelete(id) {
    await onDeleteSpec?.(id);
    const nextSpecId = selectedSpecId === id ? null : selectedSpecId;
    navigateIssueSpecs(
      { specId: nextSpecId, mode: PANEL_MODE.RUN },
      { force: true },
    );
  }
</script>

<div class="flex h-full overflow-hidden">
  <aside
    class="flex w-72 shrink-0 flex-col border-r border-slate-800 bg-slate-950/50"
    aria-label="Issue spec templates"
  >
    <div
      class="flex items-center justify-between border-b border-slate-800 px-4 py-4"
    >
      <div>
        <h1 class="text-sm font-semibold text-white">Issue Specs</h1>
        <p class="text-[11px] text-slate-400">
          {specs.length}
          {specs.length === 1 ? "template" : "templates"}
        </p>
      </div>
      <button
        type="button"
        onclick={openCreateEditor}
        class="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-sky-500/15 px-2.5 py-1.5 text-xs font-medium text-sky-300 ring-1 ring-sky-500/30 transition hover:bg-sky-500/25"
      >
        <span aria-hidden="true">+</span>
        <span>New Spec</span>
      </button>
    </div>

    <div class="flex-1 space-y-1 overflow-y-auto p-2">
      {#if error}
        <p
          class="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
        >
          {error}
        </p>
      {/if}

      {#if loading && specs.length === 0}
        <p class="px-3 py-6 text-center text-xs text-slate-500">
          Loading issue specs...
        </p>
      {:else if specs.length === 0}
        <div
          class="mt-2 rounded-lg border border-dashed border-slate-800 px-3 py-6 text-center"
        >
          <p class="text-xs font-medium text-slate-300">No specs yet</p>
          <p class="mt-1 text-[11px] text-slate-500">
            Create a template pairing a project, Jira or GitHub, and an AI
            agent.
          </p>
        </div>
      {:else}
        {#each specs as item (item.id)}
          {@const isSelected =
            mode !== PANEL_MODE.CREATE && selectedSpec?.id === item.id}
          <button
            type="button"
            onclick={() => selectSpec(item.id)}
            aria-current={isSelected ? "true" : undefined}
            class="flex w-full cursor-pointer flex-col gap-1 rounded-lg px-3 py-2.5 text-left transition {isSelected
              ? 'bg-sky-500/15 text-white ring-1 ring-sky-500/30'
              : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'}"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="truncate text-sm font-medium">{item.title}</span>
              <span
                class="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase {isJiraHosting(
                  item.issue_hosting,
                )
                  ? 'bg-blue-500/15 text-blue-300'
                  : 'bg-purple-500/15 text-purple-300'}"
              >
                {item.issue_hosting}
              </span>
            </div>
            <div
              class="flex items-center gap-1.5 truncate text-[11px] text-slate-400"
            >
              <span class="truncate">{item.project_name}</span>
              {#if isJiraHosting(item.issue_hosting) && item.jira_project_key}
                <span aria-hidden="true">·</span>
                <span class="font-mono">{item.jira_project_key}</span>
              {:else if isGithubHosting(item.issue_hosting) && item.github_repo}
                <span aria-hidden="true">·</span>
                <span class="truncate font-mono">{item.github_repo}</span>
              {/if}
            </div>
          </button>
        {/each}
      {/if}
    </div>
  </aside>

  <section class="min-w-0 flex-1 overflow-hidden">
    {#if mode === PANEL_MODE.CREATE || (mode === PANEL_MODE.EDIT && selectedSpec)}
      <IssueSpecEditor
        spec={mode === PANEL_MODE.EDIT ? selectedSpec : null}
        {projects}
        {detectedAgents}
        {agentModels}
        {atlassianConnected}
        {atlassianHasWriteScope}
        {githubConnected}
        {saving}
        onSave={handleSave}
        onCancel={() =>
          navigateIssueSpecs({
            specId: selectedSpec?.id ?? null,
            mode: PANEL_MODE.RUN,
          })}
        {onOpenSettings}
      />
    {:else if selectedSpec}
      <IssueSpecRunner
        bind:this={runnerRef}
        spec={selectedSpec}
        {atlassianConnected}
        {atlassianHasWriteScope}
        {githubConnected}
        onEdit={() =>
          navigateIssueSpecs({
            specId: selectedSpec.id,
            mode: PANEL_MODE.EDIT,
          })}
        onDelete={handleDelete}
        {onOpenSettings}
        {onIssueCreated}
      />
    {:else}
      <div class="flex h-full items-center justify-center p-8">
        <div
          class="max-w-sm rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 px-8 py-10 text-center"
        >
          <h2 class="text-base font-semibold text-slate-200">
            Create your first Issue Spec
          </h2>
          <p class="mt-2 text-xs text-slate-400">
            Pair a KlingKrunk project, Jira or GitHub hosting, title/description
            guidelines, and an AI agent to turn rough notes into structured
            issues.
          </p>
          <button
            type="button"
            onclick={openCreateEditor}
            class="mt-5 inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400"
          >
            <span aria-hidden="true">+</span>
            <span>New Spec</span>
          </button>
        </div>
      </div>
    {/if}
  </section>
</div>

<ConfirmExitDialog
  open={pendingProceed !== null}
  confirming={confirmingExit}
  onConfirm={handleConfirmExit}
  onClose={() => {
    if (!confirmingExit) pendingProceed = null;
  }}
/>
