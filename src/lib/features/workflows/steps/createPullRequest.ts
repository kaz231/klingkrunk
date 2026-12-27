import { BADGE_VARIANT } from "$lib/ui/components/Badge.svelte";
import CreatePrStepFields from "../components/CreatePrStepFields.svelte";
import type {
  WorkflowProjectLike,
  WorkflowStepAny,
  WorkflowStepContext,
} from "../types.js";
import { WORKFLOW_STEP_TYPE, type StepDefinition } from "./shared.js";

function isValid(step: WorkflowStepAny): boolean {
  return (
    String(step?.agent ?? "").trim().length > 0 &&
    (String(step?.templatePath ?? "").trim().length > 0 ||
      String(step?.customTemplate ?? "").trim().length > 0)
  );
}

/**
 * Returns whether a create_pull_request step should show its review sub-workflow branch.
 */
export function hasVisibleReviewSubWorkflow(
  step: WorkflowStepAny | null | undefined,
): boolean {
  if (!step || step.stepType !== WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST) {
    return false;
  }
  return (
    Boolean(step.reviewSubWorkflowEnabled) ||
    (Array.isArray(step.reviewSubWorkflow) && step.reviewSubWorkflow.length > 0)
  );
}

/**
 * Returns whether a create_pull_request step should show its merge conflict sub-workflow branch.
 */
export function hasVisibleConflictSubWorkflow(
  step: WorkflowStepAny | null | undefined,
): boolean {
  if (!step || step.stepType !== WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST) {
    return false;
  }
  return (
    Boolean(step.conflictSubWorkflowEnabled) ||
    (Array.isArray(step.conflictSubWorkflow) &&
      step.conflictSubWorkflow.length > 0)
  );
}

/**
 * Returns whether a create_pull_request step should show its merged sub-workflow branch.
 */
export function hasVisibleMergedSubWorkflow(
  step: WorkflowStepAny | null | undefined,
): boolean {
  if (!step || step.stepType !== WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST) {
    return false;
  }
  return (
    Boolean(step.mergedSubWorkflowEnabled) ||
    (Array.isArray(step.mergedSubWorkflow) && step.mergedSubWorkflow.length > 0)
  );
}

/**
 * Returns whether a create_pull_request step should show its GitHub Action failure sub-workflow branch.
 */
export function hasVisibleActionFailureSubWorkflow(
  step: WorkflowStepAny | null | undefined,
): boolean {
  if (!step || step.stepType !== WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST) {
    return false;
  }
  return Boolean(step.actionFailureSubWorkflow);
}

export const createPullRequestStep: StepDefinition = Object.freeze({
  stepType: WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST,
  allowInReviewSubWorkflow: false,
  catalog: Object.freeze({
    label: "Create Pull Request",
    description:
      "Open a GitHub pull request with optional review sub-workflow.",
    badgeVariant: BADGE_VARIANT.INFO,
  }),
  FieldsComponent: CreatePrStepFields,
  getFieldProps: (
    context: WorkflowStepContext = {},
    project: WorkflowProjectLike = null,
  ) => ({
    detectedAgents: context.detectedAgents ?? [],
    llmModels: context.llmModels ?? [],
    agentModels: context.agentModels ?? {},
    prTemplates: context.prTemplates ?? [],
    remoteBranches: context.remoteBranches ?? [],
    projectId: project?.id ?? null,
  }),
  isValid,
  summarize(
    step: WorkflowStepAny,
    {
      project = null,
    }: { project?: WorkflowProjectLike; context?: WorkflowStepContext } = {},
  ) {
    const label = String(step?.label ?? "").trim();
    const mode = step?.draft ? "Draft PR" : "Pull Request";
    const target = String(step?.baseBranch ?? "").trim() || "main";
    return {
      typeLabel: "Create Pull Request",
      badgeVariant: BADGE_VARIANT.INFO,
      title: label || "Create Pull Request",
      subtitle: `${mode} → ${target}`,
      warning: !project?.github_connector_id
        ? "No GitHub account assigned to project"
        : "",
      isValid: isValid(step),
    };
  },
});
