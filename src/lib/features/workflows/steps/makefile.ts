import { BADGE_VARIANT } from "$lib/ui/components/Badge.svelte";
import MakefileStepFields from "../components/MakefileStepFields.svelte";
import {
  formatMakefileCommandPreview,
  validateScriptRetryLimit,
} from "../stepSchema.js";
import type { WorkflowStepAny, WorkflowStepContext } from "../types.js";
import { WORKFLOW_STEP_TYPE, type StepDefinition } from "./shared.js";

function isValid(step: WorkflowStepAny): boolean {
  return (
    String(step?.makefilePath ?? "").trim().length > 0 &&
    String(step?.target ?? "").trim().length > 0 &&
    validateScriptRetryLimit(step?.retryLimit) === null
  );
}

export const makefileStep: StepDefinition = Object.freeze({
  stepType: WORKFLOW_STEP_TYPE.MAKEFILE,
  allowInReviewSubWorkflow: true,
  isGo: true,
  addDescription: "Run a Makefile target in the worktree.",
  badgeVariant: BADGE_VARIANT.INFO,
  FieldsComponent: MakefileStepFields,
  getFieldProps: (context: WorkflowStepContext = {}) => ({
    goMakefiles: context.goMakefiles ?? [],
  }),
  isValid,
  summarize(step: WorkflowStepAny) {
    const label = String(step?.label ?? "").trim();
    return {
      typeLabel: "Run Makefile target",
      badgeVariant: BADGE_VARIANT.INFO,
      title: label || "Run Makefile target",
      subtitle: formatMakefileCommandPreview(step),
      warning: "",
      isValid: isValid(step),
      isGo: true,
    };
  },
});
