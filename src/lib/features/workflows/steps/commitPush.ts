import { isSupportedCodingAgent } from "$lib/shared/utils/codingAgents.js";
import { BADGE_VARIANT } from "$lib/ui/components/Badge.svelte";
import CommitPushStepFields from "../components/CommitPushStepFields.svelte";
import type {
  WorkflowProjectLike,
  WorkflowStepAny,
  WorkflowStepContext,
} from "../types.js";
import {
  truncateStepText,
  WORKFLOW_STEP_TYPE,
  type StepDefinition,
} from "./shared.js";

function isValid(step: WorkflowStepAny): boolean {
  const msg = String(step?.messageTemplate ?? "");
  const agent = String(step?.agent ?? "").trim();
  if (agent.length > 0 && !isSupportedCodingAgent(agent)) return false;
  return (
    msg.trim().length > 0 &&
    (!msg.includes("{ai_summary}") || isSupportedCodingAgent(agent))
  );
}

export const commitPushStep: StepDefinition = Object.freeze({
  stepType: WORKFLOW_STEP_TYPE.COMMIT_PUSH,
  catalog: Object.freeze({
    label: "Commit & Push",
    description: "Stage changes, generate a commit message, and push.",
    badgeVariant: BADGE_VARIANT.WARNING,
  }),
  FieldsComponent: CommitPushStepFields,
  getFieldProps: (
    context: WorkflowStepContext = {},
    project: WorkflowProjectLike = null,
  ) => ({
    detectedAgents: context.detectedAgents ?? [],
    agentModels: context.agentModels ?? {},
    projectId: project?.id ?? null,
  }),
  isValid,
  summarize(step: WorkflowStepAny) {
    const label = String(step?.label ?? "").trim();
    return {
      typeLabel: "Commit & Push",
      badgeVariant: BADGE_VARIANT.WARNING,
      title: label || "Commit & Push",
      subtitle:
        truncateStepText(step?.messageTemplate) || "Commit message required",
      warning: "",
      isValid: isValid(step),
    };
  },
});
