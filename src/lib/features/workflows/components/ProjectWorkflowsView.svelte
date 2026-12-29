<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import { listLlmModels, type LlmModelInfo } from "$lib/features/connectors";
  import * as projectsApi from "$lib/features/projects";
  import type { GitInfo, Project } from "$lib/features/projects";
  import {
    loadDynamicAgentModels,
    type DynamicModelsByAgent,
  } from "$lib/shared/utils/codingAgents.js";
  import {
    Alert,
    ALERT_SIZE,
    ALERT_VARIANT,
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
  } from "$lib/ui";
  import { DEFAULT_PROJECTS_BACK_LABEL } from "../../../shared/state/appViews.js";
  import * as workflowsApi from "../api.js";
  import * as schema from "../stepSchema.js";
  import {
    WORKFLOW_GRAPH_NODE_TYPE,
    type DetectedCodingAgent,
    type Workflow,
    type WorkflowAddTarget,
    type WorkflowFormState,
    type WorkflowProjectContext,
  } from "../types.js";
  import { duplicateWorkflowRequest } from "../workflowDuplication.js";
  import { setWorkflowFlowContext } from "../workflowFlowContext.js";
  import {
    buildWorkflowGraph,
    getAddableOptionsForTarget,
    getSelectedNodeTitle,
    loopGroupCanvasId,
    planEdgeRemoval,
    resolveSelectedNode,
  } from "../workflowGraph.js";
  import AddWorkflowNodeDialog from "./AddWorkflowNodeDialog.svelte";
  import DeleteWorkflowEdgeDialog from "./DeleteWorkflowEdgeDialog.svelte";
  import WorkflowEditorHeader from "./WorkflowEditorHeader.svelte";
  import WorkflowFlowCanvas from "./WorkflowFlowCanvas.svelte";
  import { createWorkflowGraphActions } from "./workflowGraphActions.js";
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

  let workflows = $state<Workflow[]>([]);
  let detectedAgents = $state<DetectedCodingAgent[]>([]);
  let llmModels = $state<LlmModelInfo[]>([]);
  let agentModels = $state<DynamicModelsByAgent>({});
  let projectCtx = $state<WorkflowProjectContext>({
    ...schema.EMPTY_PROJECT_CONTEXT,
  });
  let loading = $state(false);
  let saving = $state(false);
  let deleting = $state(false);
  let duplicating = $state(false);
  let errorMsg = $state("");
  let savedBanner = $state("");
  let selectedId = $state<number | "new" | null>(null);
  let form = $state<WorkflowFormState>(schema.createFormState(null, 0));
  let selectedNodeId = $state<string | null>(null);
  let addDialogTarget = $state<WorkflowAddTarget | null>(null);
  let pendingRemoveEdgeKey = $state<number | null>(null);

  const reqSeq = { wf: 0, ctx: 0, mut: 0 };
  let disposed = false;

  onDestroy(() => {
    disposed = true;
  });

  let projectId = $derived(project?.id ?? null);
  let mutating = $derived(saving || deleting || duplicating);
  let stepContext = $derived({
    ...schema.buildStepContext(
      detectedAgents,
      llmModels,
      projectCtx,
      agentModels,
    ),
    techInfo: projectCtx.techInfo,
  });
  let validationError = $derived(schema.getWorkflowValidationError(form));
  let canSave = $derived(
    schema.canSaveWorkflow({ ...form, saving, deleting, duplicating }),
  );
  let canCreateLoopGroup = $derived(
    form.nodes.some(
      (n) =>
        n.nodeType !== WORKFLOW_GRAPH_NODE_TYPE.START &&
        n.nodeType !== WORKFLOW_GRAPH_NODE_TYPE.END &&
        !n.loopGroupKey,
    ),
  );
  let selectedNode = $derived(resolveSelectedNode(form, selectedNodeId));
  let selectedDrawerTitle = $derived(
    getSelectedNodeTitle(selectedNode, { project, context: stepContext }),
  );
  let addDialogOptions = $derived(
    getAddableOptionsForTarget({
      target: addDialogTarget,
      form,
      project,
      context: stepContext,
    }),
  );
  let edgeRemovalPlan = $derived(
    pendingRemoveEdgeKey !== null
      ? planEdgeRemoval(form, pendingRemoveEdgeKey)
      : null,
  );
  let pendingEdgeSourceNode = $derived(
    edgeRemovalPlan?.edge
      ? (form.nodes.find(
          (n) => n.nodeKey === edgeRemovalPlan.edge?.sourceNodeKey,
        ) ?? null)
      : null,
  );
  let pendingEdgeTargetNode = $derived(
    edgeRemovalPlan?.edge
      ? (form.nodes.find(
          (n) => n.nodeKey === edgeRemovalPlan.edge?.targetNodeKey,
        ) ?? null)
      : null,
  );

  let graph = $derived(
    buildWorkflowGraph({
      form,
      project,
      context: stepContext,
    }),
  );

  setWorkflowFlowContext({
    get selectedNodeId() {
      return selectedNode?.nodeId ?? null;
    },
    onSelectNode(nodeId) {
      selectedNodeId = nodeId;
    },
    onOpenAddDialog(target) {
      addDialogTarget = target;
    },
    onRequestRemoveEdge(edgeLocalKey) {
      pendingRemoveEdgeKey = edgeLocalKey;
    },
  });

  async function fetchWorkflows(preferSelectId: number | null = null) {
    if (!project?.id) return false;
    const pid = project.id;
    const seq = ++reqSeq.wf;
    loading = true;
    errorMsg = "";
    try {
      const list = await workflowsApi.listProjectWorkflows(pid);
      if (disposed || project?.id !== pid || seq !== reqSeq.wf) return false;
      workflows = list;
      const next = schema.resolveSelectedWorkflow(
        list,
        preferSelectId,
        stepContext,
      );
      selectedId = next.selectedId;
      form = next.form;
      selectedNodeId = null;
      addDialogTarget = null;
      pendingRemoveEdgeKey = null;
      return true;
    } catch (err) {
      if (!disposed && project?.id === pid && seq === reqSeq.wf) {
        workflows = [];
        selectedId = null;
        selectedNodeId = null;
        addDialogTarget = null;
        pendingRemoveEdgeKey = null;
        errorMsg = String(err);
      }
      return false;
    } finally {
      if (!disposed && project?.id === pid && seq === reqSeq.wf)
        loading = false;
    }
  }

  $effect(() => {
    let cancelled = false;
    schema
      .loadGlobalWorkflowContext({
        detectCodingAgents: workflowsApi.detectCodingAgents,
        listLlmModels,
      })
      .then(([agents, models]) => {
        if (disposed || cancelled) return;
        detectedAgents = agents;
        llmModels = models;
        loadDynamicAgentModels(
          agents,
          workflowsApi.listCodingAgentModels,
          (id, list) => {
            agentModels = { ...agentModels, [id]: list };
          },
          () => disposed || cancelled,
        );
      });
    return () => {
      cancelled = true;
    };
  });

  $effect(() => {
    const pid = projectId;
    untrack(() => {
      const activeProject = project;
      ++reqSeq.mut;
      workflows = [];
      selectedId = null;
      selectedNodeId = null;
      addDialogTarget = null;
      pendingRemoveEdgeKey = null;
      form = schema.createFormState(null, 0);
      savedBanner = "";
      errorMsg = "";
      projectCtx = { ...schema.EMPTY_PROJECT_CONTEXT };
      saving = false;
      deleting = false;
      duplicating = false;
      if (!pid) {
        ++reqSeq.wf;
        ++reqSeq.ctx;
        loading = false;
        return;
      }
      fetchWorkflows();
      const ctxSeq = ++reqSeq.ctx;
      schema
        .loadProjectWorkflowContext(activeProject, projectsApi)
        .then(([prTemplates, remoteBranches, techInfo, githubWorkflows]) => {
          if (disposed || projectId !== pid || ctxSeq !== reqSeq.ctx) return;
          projectCtx = {
            prTemplates,
            remoteBranches,
            techInfo,
            githubWorkflows,
          };
        });
    });
  });

  function selectForm(id: number | "new", wf: Workflow | null) {
    if (mutating) return;
    savedBanner = "";
    errorMsg = "";
    selectedId = id;
    selectedNodeId = null;
    addDialogTarget = null;
    pendingRemoveEdgeKey = null;
    form = schema.createFormState(wf, workflows.length, stepContext);
  }

  const graphActions = createWorkflowGraphActions({
    getForm: () => form,
    getStepContext: () => stepContext,
    getSelectedNode: () => selectedNode,
    setSelectedNodeId: (nodeId) => {
      selectedNodeId = nodeId;
    },
    clearAddDialog: () => {
      addDialogTarget = null;
    },
  });

  async function runMutation(
    setFlag: (val: boolean) => void,
    fn: (pid: number, isCurrent: () => boolean) => Promise<void>,
  ) {
    const pid = project.id;
    const seq = ++reqSeq.mut;
    const isCurrent = () =>
      !disposed && project?.id === pid && seq === reqSeq.mut;
    setFlag(true);
    errorMsg = "";
    savedBanner = "";
    try {
      await fn(pid, isCurrent);
    } catch (err) {
      if (isCurrent()) errorMsg = String(err);
    } finally {
      if (isCurrent()) setFlag(false);
    }
  }

  function handleSave(e?: Event) {
    e?.preventDefault();
    if (validationError) {
      errorMsg = validationError;
      return;
    }
    if (!canSave || !project?.id) return;
    const targetWorkflowId = selectedId;
    return runMutation(
      (v) => (saving = v),
      async (pid, isCurrent) => {
        const saved = await schema.saveWorkflowRequest(
          workflowsApi,
          pid,
          targetWorkflowId,
          form,
        );
        if (!isCurrent()) return;
        if ((await fetchWorkflows(saved.id)) && isCurrent()) {
          savedBanner = "Workflow saved.";
        }
      },
    );
  }

  function handleDelete() {
    if (!selectedId || selectedId === "new" || mutating || !project?.id) return;
    const targetWorkflowId = selectedId;
    return runMutation(
      (v) => (deleting = v),
      async (_pid, isCurrent) => {
        await workflowsApi.deleteProjectWorkflow(targetWorkflowId);
        if (isCurrent()) await fetchWorkflows();
      },
    );
  }

  function handleDuplicate(wf: Workflow) {
    if (!wf || mutating || !project?.id) return;
    return runMutation(
      (v) => (duplicating = v),
      async (pid, isCurrent) => {
        const duplicated = await duplicateWorkflowRequest(
          workflowsApi,
          pid,
          wf,
        );
        if (isCurrent()) await fetchWorkflows(duplicated.id);
      },
    );
  }
</script>

<div class="flex h-full flex-col overflow-hidden">
  <WorkflowEditorHeader
    {project}
    {gitInfo}
    {backLabel}
    {mutating}
    {onBack}
    onNewWorkflow={() => selectForm("new", null)}
  />

  <div class="flex min-h-0 flex-1 overflow-hidden">
    <WorkflowListSidebar
      {workflows}
      {selectedId}
      {loading}
      draftName={form.name}
      disabled={mutating}
      onSelect={(wf) => selectForm(wf.id, wf)}
      onDuplicate={handleDuplicate}
    />

    <div class="flex min-h-0 min-w-0 flex-1 overflow-hidden">
      <form
        onsubmit={handleSave}
        class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      >
        <div
          class="shrink-0 space-y-ui-3 border-b border-border-subtle bg-surface-subtle px-ui-6 py-ui-4"
        >
          {#if errorMsg}
            <Alert
              variant={ALERT_VARIANT.DANGER}
              size={ALERT_SIZE.SM}
              data-testid="workflow-error-banner"
            >
              {errorMsg}
            </Alert>
          {:else if validationError}
            <Alert
              variant={ALERT_VARIANT.DANGER}
              size={ALERT_SIZE.SM}
              data-testid="workflow-validation-error"
            >
              {validationError}
            </Alert>
          {/if}
          {#if savedBanner}
            <Alert variant={ALERT_VARIANT.SUCCESS} size={ALERT_SIZE.SM}>
              {savedBanner}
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
                  bind:value={form.name}
                  placeholder="e.g. Frontend Setup"
                  class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-1-5 text-ui-sm text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
                />
              </div>

              <label
                class="flex cursor-pointer items-center gap-ui-2 rounded-ui-lg border border-border-subtle bg-surface-canvas/60 px-ui-3 py-ui-2 text-ui-xs text-text-secondary"
              >
                <input
                  type="checkbox"
                  bind:checked={form.isDefault}
                  class="size-3.5 rounded-ui-sm border-border-strong bg-surface-base text-accent-primary focus:ring-focus-ring"
                />
                <span>Default for this project</span>
              </label>
            </div>

            <div class="flex items-center gap-ui-2">
              {#if selectedId && selectedId !== "new"}
                <Button
                  variant={BUTTON_VARIANT.DANGER}
                  size={BUTTON_SIZE.MD}
                  onclick={handleDelete}
                  disabled={mutating}
                >
                  {deleting ? "Deleting..." : "Delete Workflow"}
                </Button>
              {/if}
              <Button
                type="submit"
                variant={BUTTON_VARIANT.PRIMARY}
                size={BUTTON_SIZE.MD}
                disabled={!canSave}
              >
                {saving
                  ? "Saving..."
                  : selectedId === "new"
                    ? "Create Workflow"
                    : "Save Changes"}
              </Button>
            </div>
          </div>
        </div>

        <WorkflowFlowCanvas
          {graph}
          flowKey={`${projectId ?? "none"}:${selectedId ?? "none"}`}
          {loading}
          hasLoadError={selectedId === null && Boolean(errorMsg)}
          {canCreateLoopGroup}
          onRetry={() => fetchWorkflows()}
          onCreateLoopGroup={graphActions.createLoopGroupFromCanvas}
        />
      </form>

      <WorkflowNodeConfigDrawer
        open={Boolean(selectedNode)}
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
          selected={selectedNode}
          {form}
          {project}
          context={stepContext}
          onUpdateStart={graphActions.updateStart}
          onUpdateStep={graphActions.updateStep}
          onUpdateEndLabel={graphActions.updateEndLabel}
          onRemoveNode={graphActions.removeNode}
          onOpenAddBranch={(sourceNodeKey) =>
            (addDialogTarget = { sourceNodeKey })}
          onAssignLoopGroup={graphActions.assignLoopGroup}
          onCreateLoopGroupFromNode={graphActions.createLoopGroupFromNode}
          onSelectLoopGroup={(groupKey) =>
            (selectedNodeId = loopGroupCanvasId(groupKey))}
          onUpdateLoopGroup={graphActions.updateLoopGroup}
          onToggleLoopMember={graphActions.toggleLoopMember}
          onRemoveLoopGroup={graphActions.removeLoopGroup}
          onAddEdge={graphActions.addEdge}
          onUpdateEdge={graphActions.updateEdge}
          onRemoveEdge={(edgeKey) => (pendingRemoveEdgeKey = edgeKey)}
        />
      </WorkflowNodeConfigDrawer>
    </div>
  </div>
</div>

<AddWorkflowNodeDialog
  open={Boolean(addDialogTarget)}
  optionsData={addDialogOptions}
  onClose={() => (addDialogTarget = null)}
  onConfirm={graphActions.confirmAddNode}
/>

<DeleteWorkflowEdgeDialog
  open={Boolean(edgeRemovalPlan?.edge)}
  edge={edgeRemovalPlan?.edge ?? null}
  sourceNode={pendingEdgeSourceNode}
  targetNode={pendingEdgeTargetNode}
  removedNodes={edgeRemovalPlan?.removedNodes ?? []}
  {project}
  context={stepContext}
  onClose={() => (pendingRemoveEdgeKey = null)}
  onConfirm={() => {
    if (pendingRemoveEdgeKey !== null) {
      graphActions.removeEdge(pendingRemoveEdgeKey);
      pendingRemoveEdgeKey = null;
    }
  }}
/>
