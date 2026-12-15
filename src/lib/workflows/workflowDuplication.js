// @ts-check

export const DUPLICATE_NAME_SUFFIX = " - Copy";

/**
 * Formats the name for a duplicated workflow by appending the `- Copy` suffix.
 *
 * @param {string | null | undefined} name
 * @returns {string}
 */
export function formatDuplicateWorkflowName(name) {
  const base = String(name ?? "").trim();
  return base
    ? `${base}${DUPLICATE_NAME_SUFFIX}`
    : `Workflow${DUPLICATE_NAME_SUFFIX}`;
}

/**
 * Deep-clones a plain JSON-serializable config object if present.
 * Uses JSON round-trip rather than `structuredClone` so Svelte 5 `$state`
 * proxies are cleanly cloned without throwing `DataCloneError`.
 *
 * @template T
 * @param {T | null | undefined} value
 * @returns {T | null}
 */
function cloneConfig(value) {
  if (value === null || value === undefined) return null;
  return JSON.parse(JSON.stringify(value));
}

/**
 * Converts a saved workflow step into a `WorkflowStepInput` with all
 * configuration objects deep-cloned (including nested `review_sub_workflow`).
 *
 * @param {import("../api/workflows.js").WorkflowStep | import("../api/workflows.js").WorkflowStepInput} step
 * @returns {import("../api/workflows.js").WorkflowStepInput}
 */
export function cloneWorkflowStepForInput(step) {
  const createPrConfig = cloneConfig(step?.create_pr_config);
  if (createPrConfig && Array.isArray(createPrConfig.review_sub_workflow)) {
    createPrConfig.review_sub_workflow = createPrConfig.review_sub_workflow.map(
      cloneWorkflowStepForInput,
    );
  }
  if (createPrConfig && Array.isArray(createPrConfig.manual_sub_workflows)) {
    createPrConfig.manual_sub_workflows =
      createPrConfig.manual_sub_workflows.map((mw) => ({
        ...mw,
        steps: Array.isArray(mw?.steps)
          ? mw.steps.map(cloneWorkflowStepForInput)
          : [],
      }));
  }
  if (createPrConfig && Array.isArray(createPrConfig.conflict_sub_workflow)) {
    createPrConfig.conflict_sub_workflow =
      createPrConfig.conflict_sub_workflow.map(cloneWorkflowStepForInput);
  }
  if (createPrConfig && Array.isArray(createPrConfig.merged_sub_workflow)) {
    createPrConfig.merged_sub_workflow = createPrConfig.merged_sub_workflow.map(
      cloneWorkflowStepForInput,
    );
  }
  if (
    createPrConfig &&
    createPrConfig.action_failure_sub_workflow &&
    typeof createPrConfig.action_failure_sub_workflow === "object"
  ) {
    const af = createPrConfig.action_failure_sub_workflow;
    createPrConfig.action_failure_sub_workflow = {
      watched_workflows: Array.isArray(af.watched_workflows)
        ? [...af.watched_workflows]
        : [],
      auto_retry: Boolean(af.auto_retry),
      steps: Array.isArray(af.steps)
        ? af.steps.map(cloneWorkflowStepForInput)
        : [],
    };
  }

  return {
    step_type: step?.step_type ?? "script",
    label: step?.label ?? null,
    command: step?.command ?? "",
    config: cloneConfig(step?.config),
    github_config: cloneConfig(step?.github_config),
    commit_push_config: cloneConfig(step?.commit_push_config),
    create_pr_config: createPrConfig,
    update_pr_description_config: cloneConfig(
      step?.update_pr_description_config,
    ),
    js_script_config: cloneConfig(step?.js_script_config),
    js_install_config: cloneConfig(step?.js_install_config),
    makefile_config: cloneConfig(step?.makefile_config),
    slack_notification: cloneConfig(step?.slack_notification),
    issue_update: cloneConfig(step?.issue_update),
    retry_limit: step?.retry_limit ?? null,
    failure_sub_workflow: Array.isArray(step?.failure_sub_workflow)
      ? step.failure_sub_workflow.map(cloneWorkflowStepForInput)
      : [],
  };
}

/**
 * Builds the `createProjectWorkflow` payload for duplicating an existing workflow.
 * Preserves `branch_template`, `base_branch`, and all ordered `steps` with full
 * configurations, sets `isDefault: false`, and appends ` - Copy` to the name.
 *
 * @param {number} projectId
 * @param {import("../api/workflows.js").Workflow} workflow
 */
export function buildDuplicateWorkflowPayload(projectId, workflow) {
  const orderedSteps = [...(workflow?.steps ?? [])].sort((a, b) => {
    const orderA = Number.isFinite(a?.step_order) ? a.step_order : 0;
    const orderB = Number.isFinite(b?.step_order) ? b.step_order : 0;
    return orderA - orderB;
  });

  return {
    projectId,
    name: formatDuplicateWorkflowName(workflow?.name),
    isDefault: false,
    branchTemplate: workflow?.branch_template ?? "",
    baseBranch: workflow?.base_branch ?? null,
    steps: orderedSteps.map(cloneWorkflowStepForInput),
  };
}

/**
 * Executes the workflow duplication IPC request via `workflowsApi`.
 *
 * @param {{ createProjectWorkflow: typeof import("../api/workflows.js").createProjectWorkflow }} workflowsApi
 * @param {number} projectId
 * @param {import("../api/workflows.js").Workflow} workflow
 */
export function duplicateWorkflowRequest(workflowsApi, projectId, workflow) {
  return workflowsApi.createProjectWorkflow(
    buildDuplicateWorkflowPayload(projectId, workflow),
  );
}
