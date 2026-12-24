// @ts-check
import { formatAgentLabel } from "$lib/shared/utils/codingAgents.js";
import { BADGE_VARIANT } from "$lib/ui/components/Badge.svelte";
import AiAgentStepFields from "../components/AiAgentStepFields.svelte";
import { truncateStepText, WORKFLOW_STEP_TYPE } from "./shared.js";

/** @param {Record<string, any>} step */
function isValid(step) {
  return (
    String(step?.agent ?? "").trim().length > 0 &&
    String(step?.prompt ?? "").trim().length > 0
  );
}

export const aiAgentStep = Object.freeze({
  stepType: WORKFLOW_STEP_TYPE.AI_AGENT,
  allowInReviewSubWorkflow: true,
  allowInMergedSubWorkflow: true,
  catalog: Object.freeze({
    label: "AI Agent",
    description: "Run a coding agent prompt against the repository.",
    badgeVariant: BADGE_VARIANT.HIGHLIGHT,
  }),
  FieldsComponent: AiAgentStepFields,
  /**
   * @param {Record<string, any>} [context]
   * @param {Record<string, any> | null} [project]
   */
  getFieldProps: (context = {}, project = null) => ({
    detectedAgents: context.detectedAgents ?? [],
    agentModels: context.agentModels ?? {},
    projectId: project?.id ?? null,
  }),
  isValid,
  /**
   * @param {Record<string, any>} step
   * @param {{ context?: Record<string, any> }} [opts]
   */
  summarize(step, { context = {} } = {}) {
    const detectedAgents = context?.detectedAgents ?? [];
    const label = String(step?.label ?? "").trim();
    const agentId = String(step?.agent ?? "").trim();
    const agentLabel = agentId ? formatAgentLabel(agentId) : "No agent";
    const agentDetected =
      !agentId ||
      detectedAgents.some(
        (/** @type {{ id?: string }} */ a) => a.id === agentId,
      );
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
