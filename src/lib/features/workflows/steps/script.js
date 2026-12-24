// @ts-check
import { BADGE_VARIANT } from "$lib/ui/components/Badge.svelte";
import ScriptStepFields from "../components/ScriptStepFields.svelte";
import { validateScriptRetryLimit } from "../stepSchema.js";
import { truncateStepText, WORKFLOW_STEP_TYPE } from "./shared.js";

/** @param {Record<string, any>} step */
function isValid(step) {
  return (
    String(step?.command ?? "").trim().length > 0 &&
    validateScriptRetryLimit(step?.retryLimit) === null
  );
}

export const scriptStep = Object.freeze({
  stepType: WORKFLOW_STEP_TYPE.SCRIPT,
  allowInReviewSubWorkflow: true,
  allowInMergedSubWorkflow: true,
  catalog: Object.freeze({
    label: "Script",
    description: "Run a shell command in the task worktree.",
    badgeVariant: BADGE_VARIANT.NEUTRAL,
  }),
  FieldsComponent: ScriptStepFields,
  getFieldProps: () => ({}),
  isValid,
  /** @param {Record<string, any>} step */
  summarize(step) {
    const label = String(step?.label ?? "").trim();
    return {
      typeLabel: "Script",
      badgeVariant: BADGE_VARIANT.NEUTRAL,
      title: label || "Script Step",
      subtitle: truncateStepText(step?.command) || "Command required",
      warning: "",
      isValid: isValid(step),
    };
  },
});
