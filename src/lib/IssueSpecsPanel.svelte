<script module>
  export const ISSUE_SPECS_PANEL_MODE = Object.freeze({
    RUN: "run",
    CREATE: "create",
    EDIT: "edit",
  });
</script>

<script>
  import { onDestroy, onMount, tick } from "svelte";
  import {
    detectCodingAgents,
    listCodingAgentModels,
  } from "$lib/features/workflows";
  import { APP_VIEW } from "./shared/state/appViews.js";
  import { loadDynamicAgentModels } from "./codingAgents.js";
  import { isConnectorConnected } from "./connectors.js";
  import { beforeNavigate, getRouterContext } from "./shared/state/router.js";
  import { createRouterStore } from "./shared/state/routerStore.svelte.js";
  import ConfirmExitDialog from "./issueSpecs/ConfirmExitDialog.svelte";
  import IssueSpecEditor from "./issueSpecs/IssueSpecEditor.svelte";
  import IssueSpecListSidebar from "./issueSpecs/IssueSpecListSidebar.svelte";
  import IssueSpecRunnerPage from "./issueSpecs/IssueSpecRunnerPage.svelte";
  import { duplicateIssueSpecRequest } from "./issueSpecs/specDuplication.js";
  import { BUTTON_SIZE, BUTTON_VARIANT, Button } from "$lib/ui";

  const PANEL_MODE = ISSUE_SPECS_PANEL_MODE;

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
    checkVscodeAvailable = undefined,
    openFileInVscode = undefined,
    revealFileInFinder = undefined,
  } = $props();

  const router =
    getRouterContext() ??
    createRouterStore({
      view: APP_VIEW.ISSUE_SPECS,
      params: { specId: null, mode: PANEL_MODE.RUN },
    });

  let saving = $state(false);
  let duplicateError = $state("");
  let detectedAgents = $state([]);
  let agentModels = $state({});
  let runnerRef = $state(null);
  let pendingProceed = $state(null);
  let confirmingExit = $state(false);
  let disposed = false;

  onDestroy(() => {
    disposed = true;
  });

  let displayedError = $derived(duplicateError || error);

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
    duplicateError = "";
    if (mode === PANEL_MODE.RUN && selectedSpec?.id === id) return;
    navigateIssueSpecs({ specId: id, mode: PANEL_MODE.RUN });
  }

  function openCreateEditor() {
    duplicateError = "";
    if (mode === PANEL_MODE.CREATE) return;
    navigateIssueSpecs({
      specId: selectedSpec?.id ?? null,
      mode: PANEL_MODE.CREATE,
    });
  }

  async function handleDuplicate(item) {
    if (!item || saving || typeof onCreateSpec !== "function") return;
    duplicateError = "";
    saving = true;
    try {
      const created = await duplicateIssueSpecRequest(onCreateSpec, item);
      if (disposed || !created?.id) return;
      navigateIssueSpecs(
        { specId: created.id, mode: PANEL_MODE.RUN },
        { force: true },
      );
    } catch (err) {
      if (!disposed) {
        duplicateError = String(err);
      }
    } finally {
      if (!disposed) {
        saving = false;
      }
    }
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
    duplicateError = "";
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
    duplicateError = "";
    await onDeleteSpec?.(id);
    const nextSpecId = selectedSpecId === id ? null : selectedSpecId;
    navigateIssueSpecs(
      { specId: nextSpecId, mode: PANEL_MODE.RUN },
      { force: true },
    );
  }
</script>

<div class="flex h-full overflow-hidden">
  <IssueSpecListSidebar
    {specs}
    selectedSpecId={mode !== PANEL_MODE.CREATE
      ? (selectedSpec?.id ?? null)
      : null}
    {loading}
    error={displayedError}
    disabled={saving}
    onSelect={selectSpec}
    onCreateNew={openCreateEditor}
    onDuplicate={handleDuplicate}
  />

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
      <IssueSpecRunnerPage
        bind:this={runnerRef}
        spec={selectedSpec}
        {atlassianConnected}
        {atlassianHasWriteScope}
        {githubConnected}
        {checkVscodeAvailable}
        {openFileInVscode}
        {revealFileInFinder}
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
      <div class="flex h-full items-center justify-center p-ui-8">
        <div
          class="max-w-sm rounded-ui-2xl border border-dashed border-border-subtle bg-surface-subtle px-ui-8 py-ui-10 text-center"
        >
          <h2 class="text-ui-base font-semibold text-text-primary">
            Create your first Issue Spec
          </h2>
          <p class="mt-ui-2 text-ui-xs text-text-muted">
            Pair a KlingKrunk project, Jira or GitHub hosting, title/description
            guidelines, and an AI agent to turn rough notes into structured
            issues.
          </p>
          <Button
            variant={BUTTON_VARIANT.PRIMARY}
            size={BUTTON_SIZE.MD}
            class="mt-ui-5"
            onclick={openCreateEditor}
          >
            <span aria-hidden="true">+</span>
            <span>New Spec</span>
          </Button>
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
