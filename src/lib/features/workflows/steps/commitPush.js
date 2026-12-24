// @ts-check
import { BADGE_VARIANT } from "$lib/ui/components/Badge.svelte";
import CommitPushStepFields from "../components/CommitPushStepFields.svelte";
import { truncateStepText, WORKFLOW_STEP_TYPE } from "./shared.js";

/** @param {Record<string, any>} step */
function isValid(step) {
  const msg = String(step?.messageTemplate ?? "");
  return (
    msg.trim().length > 0 &&
    (!msg.includes("{ai_summary}") ||
      String(step?.agent ?? "").trim().length > 0)
  );
}

export const commitPushStep = Object.freeze({
  stepType: WORKFLOW_STEP_TYPE.COMMIT_PUSH,
  allowInReviewSubWorkflow: true,
  catalog: Object.freeze({
    label: "Commit & Push",
    description: "Stage changes, generate a commit message, and push.",
    badgeVariant: BADGE_VARIANT.WARNING,
  }),
  FieldsComponent: CommitPushStepFields,
  /**
   * @param {Record<string, any>} [context]
   * @param {Record<string, any> | null} [project]
   */
  getFieldProps: (context = {}, project = null) => ({
    detectedAgents: context.detectedAgents ?? [],
    llmModels: context.llmModels ?? [],
    agentModels: context.agentModels ?? {},
    projectId: project?.id ?? null,
  }),
  isValid,
  /** @param {Record<string, any>} step */
  summarize(step) {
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
