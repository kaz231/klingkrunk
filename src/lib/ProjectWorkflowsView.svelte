<script>
  import { onDestroy, untrack } from "svelte";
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
    class="flex shrink-0 flex-wrap items-center justify-between gap-4 border-b border-slate-800 px-8 py-5"
  >
    <div class="flex min-w-0 items-center gap-3">
      <button
        type="button"
        onclick={() => onBack?.()}
        class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-600 hover:bg-slate-800 hover:text-white focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:outline-none"
      >
        <span aria-hidden="true">←</span>
        <span>{backLabel}</span>
      </button>
      <div class="min-w-0">
        <div class="flex items-center gap-2.5">
          <h1 class="truncate text-lg font-bold tracking-tight text-white">
            {project.name} — Workflows
          </h1>
          {#if gitInfo?.is_repo}
            <span
              class="inline-flex items-center gap-1.5 rounded-full border border-slate-700/80 bg-slate-900 px-2 py-0.5 text-xs font-medium text-slate-200"
            >
              <GitIcon class="h-3 w-3 shrink-0 text-orange-400" />
              <span class="font-mono">{gitInfo.branch ?? "HEAD"}</span>
            </span>
          {/if}
        </div>
        <p class="mt-0.5 truncate font-mono text-xs text-slate-500">
          {project.path}
        </p>
      </div>
    </div>
    <button
      type="button"
      disabled={mutating}
      onclick={() => selectForm("new", null)}
      class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400 focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
    >
      <span aria-hidden="true">+</span>
      <span>New Workflow</span>
    </button>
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
    <div class="min-h-0 flex-1 overflow-y-auto px-8 py-6">
      <form onsubmit={handleSave} class="mx-auto max-w-2xl space-y-6">
        {#if errorMsg}
          <div
            data-testid="workflow-error-banner"
            class="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-300"
          >
            {errorMsg}
          </div>
        {/if}
        {#if savedBanner}
          <div
            class="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300"
          >
            {savedBanner}
          </div>
        {/if}
        <div
          class="rounded-xl border border-slate-800 bg-slate-900/50 p-5 space-y-4"
        >
          <div class="flex flex-wrap items-end justify-between gap-4">
            <div class="min-w-0 flex-1">
              <label
                for="wf-name"
                class="block text-xs font-medium text-slate-300"
              >
                Workflow Name
              </label>
              <input
                id="wf-name"
                type="text"
                bind:value={form.name}
                placeholder="e.g. Frontend Setup"
                class="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
              />
            </div>
            <label
              class="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs text-slate-300"
            >
              <input
                type="checkbox"
                bind:checked={form.isDefault}
                class="h-3.5 w-3.5 rounded border-slate-600 bg-slate-900 text-sky-500 focus:ring-sky-500"
              />
              <span>Default for this project</span>
            </label>
          </div>
        </div>
        <div>
          <div class="mb-3 flex items-center justify-between">
            <div>
              <h2 class="text-sm font-semibold text-white">Linear Pipeline</h2>
              <p class="mt-0.5 text-xs text-slate-400">
                Steps run sequentially from top to bottom. Execution stops if
                any script fails.
              </p>
            </div>
          </div>
          <ol
            class="relative space-y-4 before:absolute before:top-5 before:bottom-5 before:left-4 before:w-px before:bg-slate-800"
          >
            <li class="relative pl-11">
              <span
                class="absolute top-4 left-0 flex h-8 w-8 items-center justify-center rounded-full border border-sky-500/40 bg-slate-950 text-xs font-bold text-sky-400"
                aria-hidden="true"
              >
                1
              </span>
              <div
                class="rounded-xl border border-slate-700/80 bg-slate-900/70 p-5 space-y-4"
              >
                <div class="flex items-center justify-between gap-2">
                  <div class="flex items-center gap-2">
                    <h3 class="text-sm font-semibold text-white">
                      Create Worktree
                    </h3>
                    <span
                      class="rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[10px] font-medium text-sky-300"
                    >
                      Fixed First Step
                    </span>
                  </div>
                </div>
                <div>
                  <div
                    class="flex flex-wrap items-center justify-between gap-2"
                  >
                    <label
                      for="wf-branch-template"
                      class="block text-xs font-medium text-slate-300"
                    >
                      Branch Naming Template
                    </label>
                    <div class="flex items-center gap-1.5">
                      <span class="text-[11px] text-slate-500">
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
                          class="cursor-pointer rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono text-[11px] text-sky-400 transition hover:border-sky-500/50 hover:bg-slate-900"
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
                    class="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
                  />
                  <p class="mt-1.5 text-[11px] text-slate-400">
                    Preview for <span class="font-mono text-slate-300">
                      PROJ-123
                    </span>
                    ("Add user login flow"):
                    <span
                      data-testid="branch-preview"
                      class="ml-1 rounded bg-slate-950 px-1.5 py-0.5 font-mono text-sky-300"
                    >
                      {previewBranch || "—"}
                    </span>
                  </p>
                </div>
                <div>
                  <label
                    for="wf-base-branch"
                    class="block text-xs font-medium text-slate-300"
                  >
                    Base Branch <span class="text-slate-500">(optional)</span>
                  </label>
                  <select
                    id="wf-base-branch"
                    bind:value={form.baseBranch}
                    class="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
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
          <div class="mt-4 flex flex-wrap items-center gap-2 pl-11">
            {#each schema.ADD_STEP_BUTTONS as btn (btn.type)}
              <button
                type="button"
                onclick={() => addStep(btn.type)}
                class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-dashed px-3.5 py-2 text-xs font-medium transition {btn.buttonClass}"
              >
                <span aria-hidden="true">+</span>
                <span>{btn.label}</span>
              </button>
            {/each}
            {#each jsAddButtons as btn (btn.type)}
              <button
                type="button"
                onclick={() => addStep(btn.type)}
                class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-dashed border-yellow-500/40 bg-yellow-500/5 px-3.5 py-2 text-xs font-medium text-yellow-300 transition hover:border-yellow-400/70 hover:bg-yellow-500/10"
              >
                <img
                  src={javascriptIconUrl}
                  alt=""
                  class="h-3.5 w-3.5 shrink-0"
                />
                <span>{btn.label}</span>
              </button>
            {/each}
          </div>
        </div>
        <div
          class="flex items-center justify-between border-t border-slate-800 pt-5"
        >
          <div>
            {#if selectedId && selectedId !== "new"}
              <button
                type="button"
                onclick={handleDelete}
                disabled={mutating}
                class="cursor-pointer rounded-lg border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {deleting ? "Deleting..." : "Delete Workflow"}
              </button>
            {/if}
          </div>
          <button
            type="submit"
            disabled={!canSave}
            class="cursor-pointer rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400 focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving
              ? "Saving..."
              : selectedId === "new"
                ? "Create Workflow"
                : "Save Changes"}
          </button>
        </div>
      </form>
    </div>
  </div>
</div>
