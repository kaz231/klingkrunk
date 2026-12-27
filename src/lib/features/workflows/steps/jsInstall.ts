import { BADGE_VARIANT } from "$lib/ui/components/Badge.svelte";
import JsStepFields from "../components/JsStepFields.svelte";
import { formatJsInstallPreview } from "../stepSchema.js";
import type { WorkflowStepAny, WorkflowStepContext } from "../types.js";
import { WORKFLOW_STEP_TYPE, type StepDefinition } from "./shared.js";

function isValid(step: WorkflowStepAny): boolean {
  return String(step?.packageManager ?? "").trim().length > 0;
}

export const jsInstallStep: StepDefinition = Object.freeze({
  stepType: WORKFLOW_STEP_TYPE.JS_INSTALL,
  allowInReviewSubWorkflow: true,
  isJs: true,
  addDescription: "Install JavaScript package dependencies.",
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
      typeLabel: `Install ${pm} dependencies`,
      badgeVariant: BADGE_VARIANT.WARNING,
      title: label || `Install ${pm} dependencies`,
      subtitle: formatJsInstallPreview(step),
      warning: "",
      isValid: isValid(step),
      isJs: true,
    };
  },
});
