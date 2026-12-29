import { listLlmModels, type LlmModelInfo } from "$lib/features/connectors";
import * as projectsApi from "$lib/features/projects";
import type { Project } from "$lib/features/projects";
import {
  loadDynamicAgentModels,
  type DynamicModelsByAgent,
} from "$lib/shared/utils/codingAgents.js";
import * as workflowsApi from "../api.js";
import * as schema from "../stepSchema.js";
import type {
  DetectedCodingAgent,
  Workflow,
  WorkflowFormState,
  WorkflowProjectContext,
} from "../types.js";
import { duplicateWorkflowRequest } from "../workflowDuplication.js";

export interface ProjectWorkflowsStoreOptions {
  getProject: () => Project;
  onResetSelection: () => void;
}

/**
 * Svelte 5 store managing project workflow CRUD, draft form state, and
 * async global/project workflow context loading for `ProjectWorkflowsView`.
 */
export function createProjectWorkflowsStore({
  getProject,
  onResetSelection,
}: ProjectWorkflowsStoreOptions) {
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

  const reqSeq = { wf: 0, ctx: 0, mut: 0 };
  let disposed = false;

  const mutating = $derived(saving || deleting || duplicating);
  const stepContext = $derived({
    ...schema.buildStepContext(
      detectedAgents,
      llmModels,
      projectCtx,
      agentModels,
    ),
    techInfo: projectCtx.techInfo,
  });
  const validationError = $derived(schema.getWorkflowValidationError(form));
  const canSave = $derived(
    schema.canSaveWorkflow({ ...form, saving, deleting, duplicating }),
  );

  function loadGlobalContext(): () => void {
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
  }

  async function fetchWorkflows(preferSelectId: number | null = null) {
    const project = getProject();
    if (!project?.id) return false;
    const pid = project.id;
    const seq = ++reqSeq.wf;
    loading = true;
    errorMsg = "";
    try {
      const list = await workflowsApi.listProjectWorkflows(pid);
      if (disposed || getProject()?.id !== pid || seq !== reqSeq.wf) {
        return false;
      }
      workflows = list;
      const next = schema.resolveSelectedWorkflow(
        list,
        preferSelectId,
        stepContext,
      );
      selectedId = next.selectedId;
      form = next.form;
      onResetSelection();
      return true;
    } catch (err) {
      if (!disposed && getProject()?.id === pid && seq === reqSeq.wf) {
        workflows = [];
        selectedId = null;
        onResetSelection();
        errorMsg = String(err);
      }
      return false;
    } finally {
      if (!disposed && getProject()?.id === pid && seq === reqSeq.wf) {
        loading = false;
      }
    }
  }

  function resetForProject(activeProject: Project) {
    const pid = activeProject?.id ?? null;
    ++reqSeq.mut;
    workflows = [];
    selectedId = null;
    onResetSelection();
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
    void fetchWorkflows();
    const ctxSeq = ++reqSeq.ctx;
    schema
      .loadProjectWorkflowContext(activeProject, projectsApi)
      .then(([prTemplates, remoteBranches, techInfo, githubWorkflows]) => {
        if (disposed || getProject()?.id !== pid || ctxSeq !== reqSeq.ctx) {
          return;
        }
        projectCtx = {
          prTemplates,
          remoteBranches,
          techInfo,
          githubWorkflows,
        };
      });
  }

  function selectForm(id: number | "new", wf: Workflow | null) {
    if (mutating) return;
    savedBanner = "";
    errorMsg = "";
    selectedId = id;
    onResetSelection();
    form = schema.createFormState(wf, workflows.length, stepContext);
  }

  async function runMutation(
    setFlag: (val: boolean) => void,
    fn: (pid: number, isCurrent: () => boolean) => Promise<void>,
  ) {
    const project = getProject();
    const pid = project.id;
    const seq = ++reqSeq.mut;
    const isCurrent = () =>
      !disposed && getProject()?.id === pid && seq === reqSeq.mut;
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
    const project = getProject();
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
    const project = getProject();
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
    const project = getProject();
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

  function dispose() {
    disposed = true;
  }

  return {
    get workflows() {
      return workflows;
    },
    get loading() {
      return loading;
    },
    get saving() {
      return saving;
    },
    get deleting() {
      return deleting;
    },
    get duplicating() {
      return duplicating;
    },
    get mutating() {
      return mutating;
    },
    get errorMsg() {
      return errorMsg;
    },
    get savedBanner() {
      return savedBanner;
    },
    get selectedId() {
      return selectedId;
    },
    get form() {
      return form;
    },
    get stepContext() {
      return stepContext;
    },
    get validationError() {
      return validationError;
    },
    get canSave() {
      return canSave;
    },
    loadGlobalContext,
    fetchWorkflows,
    resetForProject,
    selectForm,
    handleSave,
    handleDelete,
    handleDuplicate,
    dispose,
  };
}
