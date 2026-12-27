<script module lang="ts">
  export const ISSUE_SPECS_PANEL_MODE = Object.freeze({
    RUN: "run",
    CREATE: "create",
    EDIT: "edit",
  } as const);
</script>

<script lang="ts">
  import { onDestroy, onMount, tick } from "svelte";
  import type {
    ConnectorStatus,
    GithubAccountStatus,
  } from "$lib/features/connectors";
  import { isConnectorConnected } from "$lib/features/connectors";
  import type { Project } from "$lib/features/projects";
  import {
    detectCodingAgents,
    listCodingAgentModels,
  } from "$lib/features/workflows";
  import { APP_VIEW } from "$lib/shared/state/appViews.js";
  import {
    beforeNavigate,
    getRouterContext,
  } from "$lib/shared/state/router.js";
  import {
    createRouterStore,
    type NavigateOptions,
  } from "$lib/shared/state/routerStore.svelte.js";
  import {
    type DetectedCodingAgent,
    type DynamicModelsByAgent,
    loadDynamicAgentModels,
  } from "$lib/shared/utils/codingAgents.js";
  import { BUTTON_SIZE, BUTTON_VARIANT, Button } from "$lib/ui";
  import { duplicateIssueSpecRequest } from "../specDuplication.js";
  import type { CreatedIssueForSpecResult } from "../specRunner.js";
  import type {
    IssueSpec,
    IssueSpecInput,
    IssueSpecsPanelMode,
  } from "../types.js";
  import ConfirmExitDialog from "./ConfirmExitDialog.svelte";
  import IssueSpecEditor from "./IssueSpecEditor.svelte";
  import IssueSpecListSidebar from "./IssueSpecListSidebar.svelte";
  import IssueSpecRunnerPage from "./IssueSpecRunnerPage.svelte";

  const PANEL_MODE = ISSUE_SPECS_PANEL_MODE;

  interface Props {
    specs?: IssueSpec[];
    loading?: boolean;
    error?: string;
    projects?: Project[];
    connectorStatus?:
      (ConnectorStatus & { has_jira_write_scope?: boolean }) | null;
    githubAccounts?: GithubAccountStatus[];
    onCreateSpec?: (input: IssueSpecInput) => Promise<IssueSpec>;
    onUpdateSpec?: (id: number, input: IssueSpecInput) => Promise<IssueSpec>;
    onDeleteSpec?: (id: number) => Promise<unknown>;
    onOpenSettings?: () => void;
    onIssueCreated?: (issue: CreatedIssueForSpecResult) => void;
    checkVscodeAvailable?: () => Promise<boolean>;
    openFileInVscode?: (
      projectPath: string,
      filePath: string,
    ) => Promise<unknown>;
    revealFileInFinder?: (
      projectPath: string,
      filePath: string,
    ) => Promise<unknown>;
  }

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
  }: Props = $props();

  const router =
    getRouterContext() ??
    createRouterStore({
      view: APP_VIEW.ISSUE_SPECS,
      params: { specId: null, mode: PANEL_MODE.RUN },
    });

  interface RunnerPageHandle {
    hasActiveWork?: () => boolean;
    cancelActiveGeneration?: () => Promise<void>;
  }

  let saving = $state(false);
  let duplicateError = $state("");
  let detectedAgents = $state<DetectedCodingAgent[]>([]);
  let agentModels = $state<DynamicModelsByAgent>({});
  let runnerRef = $state<RunnerPageHandle | null>(null);
  let pendingProceed = $state<(() => void) | null>(null);
  let confirmingExit = $state(false);
  let disposed = false;

  onDestroy(() => {
    disposed = true;
  });

  let displayedError = $derived(duplicateError || error);

  let routeParams = $derived(
    router.view === APP_VIEW.ISSUE_SPECS ? router.params : {},
  );
  let selectedSpecId = $derived(
    (routeParams.specId as number | null | undefined) ?? null,
  );
  let mode = $derived(
    (routeParams.mode as IssueSpecsPanelMode | undefined) ?? PANEL_MODE.RUN,
  );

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

  function isRunnerGuarded(): boolean {
    return (
      mode === PANEL_MODE.RUN &&
      Boolean(selectedSpec) &&
      Boolean(runnerRef?.hasActiveWork?.())
    );
  }

  function navigateIssueSpecs(
    params: { specId?: number | null; mode?: IssueSpecsPanelMode },
    options?: NavigateOptions,
  ): void {
    router.navigate({ view: APP_VIEW.ISSUE_SPECS, params }, options);
  }

  beforeNavigate(({ to, cancel, proceed }) => {
    if (confirmingExit) {
      cancel();
      return;
    }
    if (!isRunnerGuarded()) return;

    const targetMode =
      (to.params.mode as IssueSpecsPanelMode | undefined) ?? PANEL_MODE.RUN;
    const targetSpecId =
      (to.params.specId as number | null | undefined) ??
      selectedSpec?.id ??
      null;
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

  function selectSpec(id: number): void {
    duplicateError = "";
    if (mode === PANEL_MODE.RUN && selectedSpec?.id === id) return;
    navigateIssueSpecs({ specId: id, mode: PANEL_MODE.RUN });
  }

  function openCreateEditor(): void {
    duplicateError = "";
    if (mode === PANEL_MODE.CREATE) return;
    navigateIssueSpecs({
      specId: selectedSpec?.id ?? null,
      mode: PANEL_MODE.CREATE,
    });
  }

  async function handleDuplicate(item: IssueSpec): Promise<void> {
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

  async function handleConfirmExit(): Promise<void> {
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

  async function handleSave(input: IssueSpecInput): Promise<void> {
    duplicateError = "";
    saving = true;
    try {
      let savedSpecId: number | null = null;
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

  async function handleDelete(id: number): Promise<void> {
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
