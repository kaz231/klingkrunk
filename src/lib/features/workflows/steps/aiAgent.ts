import { formatAgentLabel } from "$lib/shared/utils/codingAgents.js";
import { BADGE_VARIANT } from "$lib/ui/components/Badge.svelte";
import AiAgentStepFields from "../components/AiAgentStepFields.svelte";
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
  return (
    String(step?.agent ?? "").trim().length > 0 &&
    String(step?.prompt ?? "").trim().length > 0
  );
}

export const aiAgentStep: StepDefinition = Object.freeze({
  stepType: WORKFLOW_STEP_TYPE.AI_AGENT,
  allowInReviewSubWorkflow: true,
  allowInMergedSubWorkflow: true,
  catalog: Object.freeze({
    label: "AI Agent",
    description: "Run a coding agent prompt against the repository.",
    badgeVariant: BADGE_VARIANT.HIGHLIGHT,
  }),
  FieldsComponent: AiAgentStepFields,
  getFieldProps: (
    context: WorkflowStepContext = {},
    project: WorkflowProjectLike = null,
  ) => ({
    detectedAgents: context.detectedAgents ?? [],
    agentModels: context.agentModels ?? {},
    projectId: project?.id ?? null,
  }),
  isValid,
  summarize(
    step: WorkflowStepAny,
    {
      context = {},
    }: { project?: WorkflowProjectLike; context?: WorkflowStepContext } = {},
  ) {
    const detectedAgents = context?.detectedAgents ?? [];
    const label = String(step?.label ?? "").trim();
    const agentId = String(step?.agent ?? "").trim();
    const agentLabel = agentId ? formatAgentLabel(agentId) : "No agent";
    const agentDetected =
      !agentId || detectedAgents.some((a) => a.id === agentId);
    const promptSnippet = truncateStepText(step?.prompt);

    return {
      typeLabel: "AI Agent",
      badgeVariant: BADGE_VARIANT.HIGHLIGHT,
      title: label || "AI Agent",
      subtitle: promptSnippet
        ? `${agentLabel} · ${promptSnippet}`
        : `${agentLabel} · Prompt required`,
      warning: !agentDetected ? "Not detected on this machine" : "",
      isValid: isValid(step),
    };
  },
});
