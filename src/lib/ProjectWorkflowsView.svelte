<script>
  import { onDestroy, untrack } from "svelte";
  import { Button, BUTTON_SIZE, BUTTON_VARIANT } from "$lib/ui";
  import javascriptIconUrl from "../assets/javascript.svg";
  import { listLlmModels } from "./api/llm.js";
  import * as projectsApi from "./api/projects.js";
  import * as workflowsApi from "./api/workflows.js";
  import { loadDynamicAgentModels } from "./codingAgents.js";
  import GitIcon from "./GitIcon.svelte";
  import WorkflowListSidebar from "./workflows/WorkflowListSidebar.svelte";
  import WorkflowStepCard from "./workflows/WorkflowStepCard.svelte";
  import { DEFAULT_PROJECTS_BACK_LABEL } from "./appViews.js";
  import * as schema from "./workflows/stepSchema.js";
  import { duplicateWorkflowRequest } from "./workflows/workflowDuplication.js";

  let {
    project,
    gitInfo = null,
    backLabel = DEFAULT_PROJECTS_BACK_LABEL,
    onBack,
  } = $props();

  let workflows = $state([]);
  let detectedAgents = $state([]);
  let llmModels = $state([]);
  let agentModels = $state({});
  let projectCtx = $state({ ...schema.EMPTY_PROJECT_CONTEXT });
  let loading = $state(false);
  let saving = $state(false);
  let deleting = $state(false);
  let duplicating = $state(false);
  let errorMsg = $state("");
  let savedBanner = $state("");
  let selectedId = $state(null);
  let form = $state(schema.createFormState(null, 0));

  const reqSeq = { wf: 0, ctx: 0, mut: 0 };
  let disposed = false;

  onDestroy(() => {
    disposed = true;
  });

  let projectId = $derived(project?.id ?? null);
  let jsTech = $derived(projectCtx.techInfo?.javascript ?? null);
  let mutating = $derived(saving || deleting || duplicating);
  let stepContext = $derived(
    schema.buildStepContext(detectedAgents, llmModels, projectCtx, agentModels),
  );
  let previewBranch = $derived(
    schema.formatSampleBranchPreview(form.branchTemplate),
  );
  let canSave = $derived(
    schema.canSaveWorkflow({ ...form, saving, deleting, duplicating }),
  );
  let jsAddButtons = $derived(schema.getJsAddButtons(jsTech));

  async function fetchWorkflows(preferSelectId = null) {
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
      return true;
    } catch (err) {
      if (!disposed && project?.id === pid && seq === reqSeq.wf) {
        workflows = [];
        selectedId = null;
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
        .then(([prTemplates, remoteBranches, techInfo]) => {
          if (disposed || projectId !== pid || ctxSeq !== reqSeq.ctx) return;
          projectCtx = { prTemplates, remoteBranches, techInfo };
        });
    });
  });

  function selectForm(id, wf) {
    if (mutating) return;
    savedBanner = "";
    errorMsg = "";
    selectedId = id;
    form = schema.createFormState(wf, workflows.length, stepContext);
  }

  function addStep(type) {
    form.steps = [...form.steps, schema.createWorkflowStep(type, stepContext)];
  }

  async function runMutation(setFlag, fn) {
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

  function handleSave(e) {
    e?.preventDefault();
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

  function handleDuplicate(wf) {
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
  <header
    class="flex shrink-0 flex-wrap items-center justify-between gap-ui-4 border-b border-border-subtle px-ui-8 py-ui-5"
  >
    <div class="flex min-w-0 items-center gap-ui-3">
      <Button
        variant={BUTTON_VARIANT.SECONDARY}
        size={BUTTON_SIZE.SM}
        onclick={() => onBack?.()}
      >
        <span aria-hidden="true">←</span>
        <span>{backLabel}</span>
      </Button>
      <div class="min-w-0">
        <div class="flex items-center gap-ui-2-5">
          <h1
            class="truncate text-ui-lg font-bold tracking-tight text-text-strong"
          >
            {project.name} — Workflows
          </h1>
          {#if gitInfo?.is_repo}
            <span
              class="inline-flex items-center gap-ui-1-5 rounded-ui-full border border-border-default bg-surface-base px-ui-2 py-0.5 text-ui-xs font-medium text-text-primary"
            >
              <GitIcon class="size-3 shrink-0 text-status-warning" />
              <span class="font-ui-mono">{gitInfo.branch ?? "HEAD"}</span>
            </span>
          {/if}
        </div>
        <p class="mt-0.5 truncate font-ui-mono text-ui-xs text-text-subtle">
          {project.path}
        </p>
      </div>
    </div>
    <Button
      variant={BUTTON_VARIANT.PRIMARY}
      size={BUTTON_SIZE.MD}
      disabled={mutating}
      onclick={() => selectForm("new", null)}
    >
      <span aria-hidden="true">+</span>
      <span>New Workflow</span>
    </Button>
  </header>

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
    <div class="min-h-0 flex-1 overflow-y-auto px-ui-8 py-ui-6">
      <form onsubmit={handleSave} class="mx-auto max-w-2xl space-y-ui-6">
        {#if errorMsg}
          <div
            data-testid="workflow-error-banner"
            class="rounded-ui-lg border border-status-danger-border bg-status-danger-subtle px-ui-4 py-ui-3 text-ui-xs text-status-danger-text"
          >
            {errorMsg}
          </div>
        {/if}
        {#if savedBanner}
          <div
            class="rounded-ui-lg border border-status-success-border bg-status-success-subtle px-ui-4 py-ui-2-5 text-ui-xs text-status-success-text"
          >
            {savedBanner}
          </div>
        {/if}
        <div
          class="space-y-ui-4 rounded-ui-xl border border-border-subtle bg-surface-subtle p-ui-5"
        >
          <div class="flex flex-wrap items-end justify-between gap-ui-4">
            <div class="min-w-0 flex-1">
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
                class="mt-ui-1-5 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-sm text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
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
        </div>
        <div>
          <div class="mb-ui-3 flex items-center justify-between">
            <div>
              <h2 class="text-ui-sm font-semibold text-text-strong">
                Linear Pipeline
              </h2>
              <p class="mt-0.5 text-ui-xs text-text-muted">
                Steps run sequentially from top to bottom. Execution stops if
                any script fails.
              </p>
            </div>
          </div>
          <ol
            class="relative space-y-ui-4 before:absolute before:inset-y-5 before:left-4 before:w-px before:bg-border-subtle"
          >
            <li class="relative pl-11">
              <span
                class="absolute top-4 left-0 flex size-8 items-center justify-center rounded-ui-full border border-accent-border bg-surface-canvas text-ui-xs font-bold text-accent-hover"
                aria-hidden="true"
              >
                1
              </span>
              <div
                class="space-y-ui-4 rounded-ui-xl border border-border-default bg-surface-base/70 p-ui-5"
              >
                <div class="flex items-center justify-between gap-ui-2">
                  <div class="flex items-center gap-ui-2">
                    <h3 class="text-ui-sm font-semibold text-text-strong">
                      Create Worktree
                    </h3>
                    <span
                      class="rounded-ui-full border border-accent-border bg-accent-subtle px-ui-2 py-0.5 text-2xs font-medium text-accent-hover"
                    >
                      Fixed First Step
                    </span>
                  </div>
                </div>
                <div>
                  <div
                    class="flex flex-wrap items-center justify-between gap-ui-2"
                  >
                    <label
                      for="wf-branch-template"
                      class="block text-ui-xs font-medium text-text-secondary"
                    >
                      Branch Naming Template
                    </label>
                    <div class="flex items-center gap-ui-1-5">
                      <span class="text-caption text-text-subtle">
                        Placeholders:
                      </span>
                      {#each schema.BRANCH_PLACEHOLDERS as token (token)}
                        <button
                          type="button"
                          onclick={() =>
                            (form.branchTemplate =
                              schema.appendBranchPlaceholder(
                                form.branchTemplate,
                                token,
                              ))}
                          title={token === "{ai-title}"
                            ? "Generate a short branch title using the optional local LLM"
                            : undefined}
                          class="cursor-pointer rounded-ui-sm border border-border-default bg-surface-canvas px-ui-1-5 py-0.5 font-ui-mono text-caption text-accent-hover transition hover:border-accent-border hover:bg-surface-base"
                        >
                          {token}
                        </button>
                      {/each}
                    </div>
                  </div>
                  <input
                    id="wf-branch-template"
                    type="text"
                    bind:value={form.branchTemplate}
                    placeholder={"e.g. feat/{key}-{title}"}
                    class="mt-ui-1-5 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-sm text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
                  />
                  <p class="mt-ui-1-5 text-caption text-text-muted">
                    Preview for <span class="font-ui-mono text-text-secondary">
                      PROJ-123
                    </span>
                    ("Add user login flow"):
                    <span
                      data-testid="branch-preview"
                      class="ml-ui-1 rounded-ui-sm bg-surface-canvas px-ui-1-5 py-0.5 font-ui-mono text-accent-hover"
                    >
                      {previewBranch || "—"}
                    </span>
                  </p>
                </div>
                <div>
                  <label
                    for="wf-base-branch"
                    class="block text-ui-xs font-medium text-text-secondary"
                  >
                    Base Branch <span class="text-text-subtle">(optional)</span>
                  </label>
                  <select
                    id="wf-base-branch"
                    bind:value={form.baseBranch}
                    class="mt-ui-1-5 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-sm text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
                  >
                    <option value="">Current HEAD (default)</option>
                    {#if form.baseBranch && !projectCtx.remoteBranches.includes(form.baseBranch)}
                      <option value={form.baseBranch}>
                        {form.baseBranch} (not in remote refs)
                      </option>
                    {/if}
                    {#each projectCtx.remoteBranches as branch (branch)}
                      <option value={branch}>{branch}</option>
                    {/each}
                  </select>
                </div>
              </div>
            </li>
            {#each form.steps as step, idx (step.localKey)}
              <WorkflowStepCard
                {step}
                index={idx}
                totalSteps={form.steps.length}
                {project}
                context={stepContext}
                onUpdate={(patch) =>
                  form.steps[idx] && Object.assign(form.steps[idx], patch)}
                onMove={(delta) =>
                  (form.steps = schema.moveStepInList(form.steps, idx, delta))}
                onRemove={() =>
                  (form.steps = form.steps.filter((_, i) => i !== idx))}
              />
            {/each}
          </ol>
          <div class="mt-ui-4 flex flex-wrap items-center gap-ui-2 pl-11">
            {#each schema.ADD_STEP_BUTTONS as btn (btn.type)}
              <button
                type="button"
                onclick={() => addStep(btn.type)}
                class="inline-flex cursor-pointer items-center gap-ui-1-5 rounded-ui-lg border border-dashed px-ui-3-5 py-ui-2 text-ui-xs font-medium transition {btn.buttonClass}"
              >
                <span aria-hidden="true">+</span>
                <span>{btn.label}</span>
              </button>
            {/each}
            {#each jsAddButtons as btn (btn.type)}
              <button
                type="button"
                onclick={() => addStep(btn.type)}
                class="inline-flex cursor-pointer items-center gap-ui-1-5 rounded-ui-lg border border-dashed border-status-warning-border bg-status-warning-subtle px-ui-3-5 py-ui-2 text-ui-xs font-medium text-status-warning-text transition hover:border-status-warning hover:bg-status-warning/20"
              >
                <img src={javascriptIconUrl} alt="" class="size-3.5 shrink-0" />
                <span>{btn.label}</span>
              </button>
            {/each}
          </div>
        </div>
        <div
          class="flex items-center justify-between border-t border-border-subtle pt-ui-5"
        >
          <div>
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
          </div>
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
      </form>
    </div>
  </div>
</div>
