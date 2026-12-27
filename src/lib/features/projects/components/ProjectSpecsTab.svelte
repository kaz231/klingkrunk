<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import {
    ActionMenu,
    Alert,
    ALERT_SIZE,
    ALERT_VARIANT,
    Badge,
    BADGE_SIZE,
    BADGE_VARIANT,
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    Dialog,
  } from "$lib/ui";
  import {
    detectCodingAgents,
    listCodingAgentModels,
  } from "$lib/features/workflows";
  import {
    loadCodingAgentsAndModels,
    type DetectedCodingAgent,
    type DynamicModelsByAgent,
  } from "$lib/shared/utils/codingAgents.js";
  import {
    isConnectorConnected,
    type GithubAccountStatus,
  } from "$lib/features/connectors";
  import {
    isGithubHosting,
    isJiraHosting,
    type IssueHosting,
  } from "$lib/shared/utils/issueHosting.js";
  import {
    IssueSpecEditor,
    type IssueSpecInput,
  } from "$lib/features/issue-specs";
  import {
    buildProjectSpecItemMenuItems,
    filterIssueSpecsForProject,
    formatProjectSpecAgentLabel,
    formatProjectSpecTitle,
    resolveActionErrorMessage,
  } from "../projectPageHelpers.js";
  import type { ProjectIssuesConnectorStatus } from "../state/projectIssuesController.svelte.js";
  import type { Project } from "../types.js";

  const EDITOR_MODE = Object.freeze({
    CREATE: "create",
    EDIT: "edit",
  } as const);

  type EditorMode = (typeof EDITOR_MODE)[keyof typeof EDITOR_MODE];

  export interface ProjectSpecItem {
    id: number;
    title: string;
    project_id: number;
    issue_hosting: IssueHosting;
    jira_project_key?: string | null;
    github_repo?: string | null;
    agent_id?: string;
    agent_model?: string | null;
    [key: string]: unknown;
  }

  interface Props {
    project?: Project | null;
    specs?: readonly ProjectSpecItem[];
    loading?: boolean;
    error?: string;
    connectorStatus?: ProjectIssuesConnectorStatus | null;
    githubAccounts?: readonly GithubAccountStatus[];
    detectedAgents?: DetectedCodingAgent[] | null;
    agentModels?: DynamicModelsByAgent | null;
    onNewTask?: (spec: ProjectSpecItem) => void;
    onCreateSpec?: (input: IssueSpecInput) => Promise<unknown> | unknown;
    onUpdateSpec?: (
      specId: number,
      input: IssueSpecInput,
    ) => Promise<unknown> | unknown;
    onDeleteSpec?: (specId: number) => Promise<unknown> | unknown;
    onOpenSettings?: () => void;
  }

  let {
    project = null,
    specs = [],
    loading = false,
    error = "",
    connectorStatus = null,
    githubAccounts = [],
    detectedAgents: externalDetectedAgents = null,
    agentModels: externalAgentModels = null,
    onNewTask = undefined,
    onCreateSpec = undefined,
    onUpdateSpec = undefined,
    onDeleteSpec = undefined,
    onOpenSettings = undefined,
  }: Props = $props();

  let editorMode = $state<EditorMode | null>(null);
  let editingSpecId = $state<number | null>(null);
  let saving = $state(false);
  let ownDetectedAgents = $state<DetectedCodingAgent[]>([]);
  let ownAgentModels = $state<DynamicModelsByAgent>({});
  let pendingDeleteSpec = $state<ProjectSpecItem | null>(null);
  let deletingSpec = $state(false);
  let actionError = $state("");
  let lastProjectId: number | null = null;
  let disposed = false;

  onDestroy(() => {
    disposed = true;
  });

  onMount(async () => {
    if (externalDetectedAgents !== null) return;
    await loadCodingAgentsAndModels({
      detectCodingAgents,
      listCodingAgentModels,
      onAgentsLoaded: (agents) => {
        ownDetectedAgents = agents;
      },
      onModelsLoaded: (id, list) => {
        ownAgentModels = { ...ownAgentModels, [id]: list };
      },
      isCancelled: () => disposed,
    });
  });

  let detectedAgents = $derived(externalDetectedAgents ?? ownDetectedAgents);
  let agentModels = $derived(externalAgentModels ?? ownAgentModels);

  let editorProjects = $derived(project ? [project] : []);
  let projectSpecs = $derived(
    filterIssueSpecsForProject(specs, project?.id ?? null),
  );
  let editingSpec = $derived(
    editingSpecId != null
      ? (projectSpecs.find((s) => s.id === editingSpecId) ?? null)
      : null,
  );
  let isEditorOpen = $derived(
    editorMode === EDITOR_MODE.CREATE ||
      (editorMode === EDITOR_MODE.EDIT && Boolean(editingSpec)),
  );
  let displayedError = $derived(actionError || error);
  let atlassianConnected = $derived(isConnectorConnected(connectorStatus));
  let atlassianHasWriteScope = $derived(
    Boolean(connectorStatus?.has_jira_write_scope),
  );
  let githubConnected = $derived(githubAccounts.some(isConnectorConnected));

  $effect(() => {
    const projectId = project?.id ?? null;
    if (projectId !== lastProjectId) {
      lastProjectId = projectId;
      editorMode = null;
      editingSpecId = null;
      saving = false;
      pendingDeleteSpec = null;
      deletingSpec = false;
      actionError = "";
    }
  });

  function openCreateEditor(): void {
    actionError = "";
    editingSpecId = null;
    editorMode = EDITOR_MODE.CREATE;
  }

  function openEditEditor(spec: ProjectSpecItem): void {
    if (!spec) return;
    actionError = "";
    editingSpecId = spec.id;
    editorMode = EDITOR_MODE.EDIT;
  }

  function closeEditor(): void {
    editorMode = null;
    editingSpecId = null;
  }

  function handleNewTask(spec: ProjectSpecItem): void {
    if (!spec) return;
    actionError = "";
    onNewTask?.(spec);
  }

  function requestDeleteSpec(spec: ProjectSpecItem): void {
    if (!spec || deletingSpec) return;
    actionError = "";
    pendingDeleteSpec = spec;
  }

  async function handleSaveSpec(input: IssueSpecInput): Promise<void> {
    actionError = "";
    saving = true;
    try {
      if (editorMode === EDITOR_MODE.EDIT && editingSpec) {
        await onUpdateSpec?.(editingSpec.id, input);
      } else {
        await onCreateSpec?.(input);
      }
      closeEditor();
    } finally {
      if (!disposed) {
        saving = false;
      }
    }
  }

  async function handleConfirmDelete(): Promise<void> {
    if (!pendingDeleteSpec || deletingSpec) return;
    const targetSpec = pendingDeleteSpec;
    deletingSpec = true;
    actionError = "";
    try {
      const result = await onDeleteSpec?.(targetSpec.id);
      if (
        result === false ||
        (result &&
          typeof result === "object" &&
          "ok" in result &&
          result.ok === false)
      ) {
        actionError = resolveActionErrorMessage(
          result,
          "Failed to delete spec.",
        );
      }
    } catch (err) {
      actionError = resolveActionErrorMessage(err, "Failed to delete spec.");
    } finally {
      if (!disposed) {
        deletingSpec = false;
        pendingDeleteSpec = null;
      }
    }
  }
</script>

{#if isEditorOpen}
  <div
    class="min-h-0 flex-1 overflow-hidden"
    role="tabpanel"
    data-testid="project-specs-panel"
  >
    <IssueSpecEditor
      spec={editorMode === EDITOR_MODE.EDIT ? editingSpec : null}
      projects={editorProjects}
      lockedProject={project}
      showBackButton={true}
      {detectedAgents}
      {agentModels}
      {atlassianConnected}
      {atlassianHasWriteScope}
      {githubConnected}
      {saving}
      onSave={handleSaveSpec}
      onCancel={closeEditor}
      {onOpenSettings}
    />
  </div>
{:else}
  <div
    class="min-h-0 flex-1 overflow-y-auto px-ui-8 py-ui-6"
    role="tabpanel"
    data-testid="project-specs-panel"
  >
    <div class="mx-auto max-w-5xl space-y-ui-4">
      <div class="flex flex-wrap items-center justify-between gap-ui-3">
        <div class="flex items-center gap-ui-2">
          <h2 class="text-ui-sm font-semibold text-text-strong">
            Project Specs
          </h2>
          {#if !loading && !displayedError}
            <Badge variant={BADGE_VARIANT.NEUTRAL} size={BADGE_SIZE.XS}>
              {projectSpecs.length}
            </Badge>
          {/if}
        </div>
        <Button
          variant={BUTTON_VARIANT.PRIMARY}
          size={BUTTON_SIZE.SM}
          data-testid="project-specs-new-button"
          onclick={openCreateEditor}
        >
          <span aria-hidden="true">+</span>
          <span>New spec</span>
        </Button>
      </div>

      {#if displayedError}
        <Alert
          variant={ALERT_VARIANT.DANGER}
          size={ALERT_SIZE.MD}
          data-testid="project-specs-error"
        >
          {displayedError}
        </Alert>
      {/if}

      {#if loading && projectSpecs.length === 0}
        <div
          class="rounded-ui-xl border border-border-subtle bg-surface-subtle p-ui-8 text-center text-ui-xs text-text-muted"
          data-testid="project-specs-loading"
        >
          Loading project specs...
        </div>
      {:else if projectSpecs.length === 0}
        <div
          class="rounded-ui-xl border border-dashed border-border-default bg-surface-subtle p-ui-8 text-center"
          data-testid="project-specs-empty"
        >
          <h3 class="text-ui-sm font-semibold text-text-primary">
            No specs yet
          </h3>
          <p class="mt-ui-1 text-ui-xs text-text-muted">
            Create an issue spec for this project to generate issues with an AI
            agent.
          </p>
          <Button
            variant={BUTTON_VARIANT.SUBTLE}
            size={BUTTON_SIZE.SM}
            class="mt-ui-4"
            data-testid="project-specs-empty-new-button"
            onclick={openCreateEditor}
          >
            <span aria-hidden="true">+</span>
            <span>Add a new spec</span>
          </Button>
        </div>
      {:else}
        <ul class="space-y-ui-2-5" data-testid="project-specs-list">
          {#each projectSpecs as spec (spec.id)}
            {@const specTitle = formatProjectSpecTitle(spec)}
            {@const agentLabel = formatProjectSpecAgentLabel(spec)}
            <li
              data-testid="project-spec-item"
              data-spec-id={spec.id}
              data-spec-title={specTitle}
              class="flex items-center justify-between gap-ui-4 rounded-ui-xl border border-border-subtle bg-surface-subtle px-ui-4 py-ui-3-5 transition hover:border-border-default"
            >
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-ui-2">
                  <span
                    data-testid="project-spec-title"
                    class="truncate text-ui-sm font-medium text-text-strong"
                    title={specTitle}
                  >
                    {specTitle}
                  </span>
                  <Badge
                    variant={isJiraHosting(spec.issue_hosting)
                      ? BADGE_VARIANT.ACCENT
                      : BADGE_VARIANT.NEUTRAL}
                    size={BADGE_SIZE.XS}
                    class="shrink-0 uppercase"
                  >
                    {spec.issue_hosting}
                  </Badge>
                </div>

                <div
                  class="mt-ui-1 flex flex-wrap items-center gap-ui-2 text-ui-xs text-text-muted"
                >
                  <span data-testid="project-spec-agent">{agentLabel}</span>
                  {#if isJiraHosting(spec.issue_hosting) && spec.jira_project_key}
                    <span aria-hidden="true">&middot;</span>
                    <span class="font-ui-mono text-caption text-text-subtle">
                      {spec.jira_project_key}
                    </span>
                  {:else if isGithubHosting(spec.issue_hosting) && spec.github_repo}
                    <span aria-hidden="true">&middot;</span>
                    <span class="font-ui-mono text-caption text-text-subtle">
                      {spec.github_repo}
                    </span>
                  {/if}
                </div>
              </div>

              <div class="shrink-0">
                <ActionMenu
                  label={`Options for ${specTitle}`}
                  menuId={`project-spec-actions-menu-${spec.id}`}
                  triggerTestId="project-spec-actions-trigger"
                  menuTestId="project-spec-actions-menu"
                  floating={true}
                  disabled={deletingSpec}
                  items={buildProjectSpecItemMenuItems({
                    spec,
                    disabled: deletingSpec,
                    onNewTask: handleNewTask,
                    onEdit: openEditEditor,
                    onDelete: requestDeleteSpec,
                  })}
                />
              </div>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  </div>
{/if}

<Dialog
  open={pendingDeleteSpec !== null}
  title="Delete spec?"
  preventClose={deletingSpec}
  onClose={() => {
    if (!deletingSpec) pendingDeleteSpec = null;
  }}
  class="max-w-md"
  data-testid="project-spec-delete-dialog"
>
  <p class="text-ui-sm text-text-secondary">
    Are you sure you want to delete
    <span class="font-semibold text-text-strong">
      {formatProjectSpecTitle(pendingDeleteSpec)}
    </span>? Any open issue tabs for this spec will be closed.
  </p>

  {#snippet footer({ close })}
    <Button
      variant={BUTTON_VARIANT.SECONDARY}
      size={BUTTON_SIZE.MD}
      onclick={close}
      disabled={deletingSpec}
    >
      Cancel
    </Button>
    <Button
      variant={BUTTON_VARIANT.DANGER}
      size={BUTTON_SIZE.MD}
      onclick={handleConfirmDelete}
      disabled={deletingSpec}
      data-testid="project-spec-delete-confirm"
    >
      {deletingSpec ? "Deleting..." : "Delete"}
    </Button>
  {/snippet}
</Dialog>
