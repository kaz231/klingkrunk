import {
  formatAgentLabel,
  LOCAL_LLM_AGENT,
} from "$lib/shared/utils/codingAgents.js";
import { BADGE_VARIANT } from "$lib/ui/components/Badge.svelte";
import UpdatePrDescriptionStepFields from "../components/UpdatePrDescriptionStepFields.svelte";
import type {
  WorkflowProjectLike,
  WorkflowStepAny,
  WorkflowStepContext,
} from "../types.js";
import { WORKFLOW_STEP_TYPE, type StepDefinition } from "./shared.js";

function isValid(step: WorkflowStepAny): boolean {
  return String(step?.agent ?? "").trim().length > 0;
}

export const updatePrDescriptionStep: StepDefinition = Object.freeze({
  stepType: WORKFLOW_STEP_TYPE.UPDATE_PR_DESCRIPTION,
  allowInMainWorkflow: false,
  allowInReviewSubWorkflow: true,
  catalog: Object.freeze({
    label: "Update PR Description",
    description:
      "Regenerate and update the linked GitHub PR description from recent commits and diff.",
    badgeVariant: BADGE_VARIANT.INFO,
  }),
  FieldsComponent: UpdatePrDescriptionStepFields,
  getFieldProps: (
    context: WorkflowStepContext = {},
    project: WorkflowProjectLike = null,
  ) => ({
    detectedAgents: context.detectedAgents ?? [],
    llmModels: context.llmModels ?? [],
    agentModels: context.agentModels ?? {},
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
    const agentLabel = formatAgentLabel(step?.agent || LOCAL_LLM_AGENT);
    const target = String(step?.baseBranch ?? "").trim();
    return {
      typeLabel: "Update PR Description",
      badgeVariant: BADGE_VARIANT.INFO,
      title: label || "Update PR Description",
      subtitle: target ? `${agentLabel} → ${target}` : agentLabel,
      warning: !project?.github_connector_id
        ? "No GitHub account assigned to project"
        : "",
      isValid: isValid(step),
    };
  },
});
