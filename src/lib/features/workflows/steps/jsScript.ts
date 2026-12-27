import { BADGE_VARIANT } from "$lib/ui/components/Badge.svelte";
import JsStepFields from "../components/JsStepFields.svelte";
import {
  formatJsCommandPreview,
  validateScriptRetryLimit,
} from "../stepSchema.js";
import type { WorkflowStepAny, WorkflowStepContext } from "../types.js";
import { WORKFLOW_STEP_TYPE, type StepDefinition } from "./shared.js";

function isValid(step: WorkflowStepAny): boolean {
  return (
    String(step?.packageManager ?? "").trim().length > 0 &&
    String(step?.script ?? "").trim().length > 0 &&
    validateScriptRetryLimit(step?.retryLimit) === null
  );
}

export const jsScriptStep: StepDefinition = Object.freeze({
  stepType: WORKFLOW_STEP_TYPE.JS_SCRIPT,
  allowInReviewSubWorkflow: true,
  isJs: true,
  addDescription: "Run a package.json script in the worktree.",
  badgeVariant: BADGE_VARIANT.WARNING,
  FieldsComponent: JsStepFields,
  getFieldProps: (context: WorkflowStepContext = {}) => ({
    jsPackages: context.jsPackages ?? [],
    jsInstallTargets: context.jsInstallTargets ?? [],
  }),
  isValid,
  summarize(step: WorkflowStepAny) {
    const label = String(step?.label ?? "").trim();
    const pm = step?.packageManager || "npm";
    return {
      typeLabel: `Run ${pm} script`,
      badgeVariant: BADGE_VARIANT.WARNING,
      title: label || `Run ${pm} script`,
      subtitle: formatJsCommandPreview(step),
      warning: "",
      isValid: isValid(step),
      isJs: true,
    };
  },
});
