<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import type { GitInfo, Project } from "$lib/features/projects";
  import {
    Alert,
    ALERT_SIZE,
    ALERT_VARIANT,
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
  } from "$lib/ui";
  import { DEFAULT_PROJECTS_BACK_LABEL } from "../../../shared/state/appViews.js";
  import {
    edgeCanvasId,
    nodeCanvasId,
    parseNodeCanvasId,
    type WorkflowNodeHandlerContext,
  } from "../nodes/index.js";
  import { createProjectWorkflowsStore } from "../state/projectWorkflowsStore.svelte.js";
  import type { WorkflowAddTarget, WorkflowGraphEdgeDraft } from "../types.js";
  import { setWorkflowFlowContext } from "../workflowFlowContext.js";
  import {
    applyWorkflowAddOption,
    applyWorkflowGraphMutation,
    buildWorkflowCanvasGraph,
    canCreateWorkflowLoopGroup,
    createWorkflowGraphActionCallbacks,
    createWorkflowLoopGroupFromCanvas,
    formToGraphInput,
    getWorkflowGraphService,
    getWorkflowSelectionTitle,
    resolveEdgeRemovalPreview,
  } from "../workflowGraphService.js";
  import AddWorkflowNodeDialog, {
    type ConfirmAddWorkflowNodePayload,
  } from "./AddWorkflowNodeDialog.svelte";
  import DeleteWorkflowEdgeDialog from "./DeleteWorkflowEdgeDialog.svelte";
  import WorkflowEditorHeader from "./WorkflowEditorHeader.svelte";
  import WorkflowFlowCanvas from "./WorkflowFlowCanvas.svelte";
  import WorkflowListSidebar from "./WorkflowListSidebar.svelte";
  import WorkflowNodeConfigContent from "./WorkflowNodeConfigContent.svelte";
  import WorkflowNodeConfigDrawer from "./WorkflowNodeConfigDrawer.svelte";

  interface Props {
    project: Project;
    gitInfo?: GitInfo | null;
    backLabel?: string;
    onBack?: () => void;
  }

  let {
    project,
    gitInfo = null,
    backLabel = DEFAULT_PROJECTS_BACK_LABEL,
    onBack,
  }: Props = $props();

  const graphService = getWorkflowGraphService();

  let selectedNodeId = $state<string | null>(null);
  let addDialogTarget = $state<WorkflowAddTarget | null>(null);
  let pendingRemoveEdgeKey = $state<number | null>(null);

  const store = createProjectWorkflowsStore({
    getProject: () => project,
    onResetSelection() {
      selectedNodeId = null;
      addDialogTarget = null;
      pendingRemoveEdgeKey = null;
    },
  });

  onDestroy(() => {
    store.dispose();
  });

  const graphActionCallbacks = createWorkflowGraphActionCallbacks({
    service: graphService,
    getForm: () => store.form,
    getContext: () => handlerContext,
    setSelectedElementId: (elementId) => {
      selectedNodeId = elementId;
    },
    openAddBranch: (sourceNodeKey) => {
      addDialogTarget = { sourceNodeKey };
    },
    requestRemoveEdge: (edgeLocalKey) => {
      pendingRemoveEdgeKey = edgeLocalKey;
    },
  });

  function handleConfirmAddNode(payload: ConfirmAddWorkflowNodePayload) {
    const result = applyWorkflowAddOption({
      service: graphService,
      form: store.form,
      params: payload,
      context: handlerContext,
    });
    if (!result.ok) return;
    applyWorkflowGraphMutation(store.form, result);
    addDialogTarget = null;
    if (result.value.selectedElementId) {
      selectedNodeId = result.value.selectedElementId;
    }
  }

  function handleCreateLoopGroupFromCanvas() {
    const result = createWorkflowLoopGroupFromCanvas({
      service: graphService,
      form: store.form,
      context: handlerContext,
    });
    if (
      result &&
      applyWorkflowGraphMutation(store.form, result) &&
      result.ok &&
      result.value.affectedContainerId
    ) {
      selectedNodeId = result.value.affectedContainerId;
    }
  }

  function handleConfirmRemoveEdge(edgeLocalKey: number) {
    const result = graphService.removeEdge(
      formToGraphInput(store.form),
      edgeCanvasId(edgeLocalKey),
      undefined,
      handlerContext,
    );
    const nextGraph = applyWorkflowGraphMutation(store.form, result);
    if (!nextGraph) return;
    if (selectedNodeId) {
      const stillExists =
        nextGraph.nodes.some((n) => n.id === selectedNodeId) ||
        nextGraph.edges.some((e) => e.id === selectedNodeId);
      if (!stillExists) {
        selectedNodeId = null;
      }
    }
  }

  let projectId = $derived(project?.id ?? null);
  let handlerContext = $derived<WorkflowNodeHandlerContext>({
    form: store.form,
    project,
    stepContext: store.stepContext,
    actions: graphActionCallbacks,
  });
  let graphInput = $derived(formToGraphInput(store.form));
  let canCreateLoopGroup = $derived(canCreateWorkflowLoopGroup(store.form));
  let selectedElement = $derived.by(() => {
    const result = graphService.resolveSelection(
      graphInput,
      selectedNodeId,
      handlerContext,
    );
    return result.ok ? result.value : null;
  });
  let selectedDrawerTitle = $derived(
    getWorkflowSelectionTitle(selectedElement, handlerContext),
  );
  let addDialogOptions = $derived.by(() => {
    if (!addDialogTarget?.sourceNodeKey) return null;
    const result = graphService.resolveAddOptions(
      graphInput,
      nodeCanvasId(addDialogTarget.sourceNodeKey),
      { defaultTriggerId: addDialogTarget.defaultEvent },
      handlerContext,
    );
    return result.ok ? result.value : null;
  });
  let edgeRemovalPlan = $derived.by(() => {
    if (pendingRemoveEdgeKey === null) return null;
    const result = graphService.planEdgeRemoval(
      graphInput,
      edgeCanvasId(pendingRemoveEdgeKey),
      undefined,
      handlerContext,
    );
    return result.ok ? result.value : null;
  });
  let edgeRemovalPreview = $derived(
    resolveEdgeRemovalPreview(edgeRemovalPlan, store.form.nodes),
  );

  let graph = $derived(
    buildWorkflowCanvasGraph({
      service: graphService,
      form: store.form,
      project,
      context: store.stepContext,
    }),
  );

  setWorkflowFlowContext({
    get graphService() {
      return graphService;
    },
    get graphInput() {
      return graphInput;
    },
    get handlerContext() {
      return handlerContext;
    },
    get selectedElementId() {
      return selectedElement?.id ?? null;
    },
    selectElement(elementId) {
      selectedNodeId = elementId;
    },
    openAddOptions(sourceNodeId, defaultTriggerId) {
      addDialogTarget = {
        sourceNodeKey: parseNodeCanvasId(sourceNodeId),
        ...(defaultTriggerId
          ? {
              defaultEvent: defaultTriggerId as WorkflowGraphEdgeDraft["event"],
            }
          : {}),
      };
    },
  });

  $effect(() => store.loadGlobalContext());

  $effect(() => {
    void projectId;
    untrack(() => {
      store.resetForProject(project);
    });
  });
</script>

<div class="flex h-full flex-col overflow-hidden">
  <WorkflowEditorHeader
    {project}
    {gitInfo}
    {backLabel}
    mutating={store.mutating}
    {onBack}
    onNewWorkflow={() => store.selectForm("new", null)}
  />

  <div class="flex min-h-0 flex-1 overflow-hidden">
    <WorkflowListSidebar
      workflows={store.workflows}
      selectedId={store.selectedId}
      loading={store.loading}
      draftName={store.form.name}
      disabled={store.mutating}
      onSelect={(wf) => store.selectForm(wf.id, wf)}
      onDuplicate={store.handleDuplicate}
    />

    <div class="flex min-h-0 min-w-0 flex-1 overflow-hidden">
      <form
        onsubmit={store.handleSave}
        class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      >
        <div
          class="shrink-0 space-y-ui-3 border-b border-border-subtle bg-surface-subtle px-ui-6 py-ui-4"
        >
          {#if store.errorMsg}
            <Alert
              variant={ALERT_VARIANT.DANGER}
              size={ALERT_SIZE.SM}
              data-testid="workflow-error-banner"
            >
              {store.errorMsg}
            </Alert>
          {:else if store.validationError}
            <Alert
              variant={ALERT_VARIANT.DANGER}
              size={ALERT_SIZE.SM}
              data-testid="workflow-validation-error"
            >
              {store.validationError}
            </Alert>
          {/if}
          {#if store.savedBanner}
            <Alert variant={ALERT_VARIANT.SUCCESS} size={ALERT_SIZE.SM}>
              {store.savedBanner}
            </Alert>
          {/if}

          <div class="flex flex-wrap items-end justify-between gap-ui-3">
            <div class="flex min-w-0 flex-1 flex-wrap items-end gap-ui-3">
              <div class="min-w-48 flex-1">
                <label
                  for="wf-name"
                  class="block text-ui-xs font-medium text-text-secondary"
                >
                  Workflow Name
                </label>
                <input
                  id="wf-name"
                  type="text"
                  bind:value={store.form.name}
                  placeholder="e.g. Frontend Setup"
                  class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-1-5 text-ui-sm text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
                />
              </div>

              <label
                class="flex cursor-pointer items-center gap-ui-2 rounded-ui-lg border border-border-subtle bg-surface-canvas/60 px-ui-3 py-ui-2 text-ui-xs text-text-secondary"
              >
                <input
                  type="checkbox"
                  bind:checked={store.form.isDefault}
                  class="size-3.5 rounded-ui-sm border-border-strong bg-surface-base text-accent-primary focus:ring-focus-ring"
                />
                <span>Default for this project</span>
              </label>
            </div>

            <div class="flex items-center gap-ui-2">
              {#if store.selectedId && store.selectedId !== "new"}
                <Button
                  variant={BUTTON_VARIANT.DANGER}
                  size={BUTTON_SIZE.MD}
                  onclick={store.handleDelete}
                  disabled={store.mutating}
                >
                  {store.deleting ? "Deleting..." : "Delete Workflow"}
                </Button>
              {/if}
              <Button
                type="submit"
                variant={BUTTON_VARIANT.PRIMARY}
                size={BUTTON_SIZE.MD}
                disabled={!store.canSave}
              >
                {store.saving
                  ? "Saving..."
                  : store.selectedId === "new"
                    ? "Create Workflow"
                    : "Save Changes"}
              </Button>
            </div>
          </div>
        </div>

        <WorkflowFlowCanvas
          {graph}
          {graphService}
          flowKey={`${projectId ?? "none"}:${store.selectedId ?? "none"}`}
          loading={store.loading}
          hasLoadError={store.selectedId === null && Boolean(store.errorMsg)}
          {canCreateLoopGroup}
          onRetry={() => store.fetchWorkflows()}
          onCreateLoopGroup={handleCreateLoopGroupFromCanvas}
        />
      </form>

      <WorkflowNodeConfigDrawer
        open={Boolean(selectedElement)}
        onClose={() => (selectedNodeId = null)}
      >
        {#snippet title()}
          <p
            class="truncate text-ui-xs font-semibold tracking-wide text-text-primary uppercase"
          >
            {selectedDrawerTitle}
          </p>
        {/snippet}
        <WorkflowNodeConfigContent
          selected={selectedElement}
          form={store.form}
          {project}
          context={store.stepContext}
          actions={graphActionCallbacks}
        />
      </WorkflowNodeConfigDrawer>
    </div>
  </div>
</div>

<AddWorkflowNodeDialog
  open={Boolean(addDialogTarget)}
  optionsData={addDialogOptions}
  onClose={() => (addDialogTarget = null)}
  onConfirm={handleConfirmAddNode}
/>

<DeleteWorkflowEdgeDialog
  open={Boolean(edgeRemovalPreview.edge)}
  edge={edgeRemovalPreview.edge}
  sourceNode={edgeRemovalPreview.sourceNode}
  targetNode={edgeRemovalPreview.targetNode}
  removedNodes={edgeRemovalPreview.removedNodes}
  {project}
  context={store.stepContext}
  onClose={() => (pendingRemoveEdgeKey = null)}
  onConfirm={() => {
    if (pendingRemoveEdgeKey !== null) {
      handleConfirmRemoveEdge(pendingRemoveEdgeKey);
      pendingRemoveEdgeKey = null;
    }
  }}
/>
