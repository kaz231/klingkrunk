// @ts-check
import { BADGE_VARIANT } from "$lib/ui/components/Badge.svelte";
import MakefileStepFields from "../components/MakefileStepFields.svelte";
import {
  formatMakefileCommandPreview,
  validateScriptRetryLimit,
} from "../stepSchema.js";
import { WORKFLOW_STEP_TYPE } from "./shared.js";

/** @param {Record<string, any>} step */
function isValid(step) {
  return (
    String(step?.makefilePath ?? "").trim().length > 0 &&
    String(step?.target ?? "").trim().length > 0 &&
    validateScriptRetryLimit(step?.retryLimit) === null
  );
}

export const makefileStep = Object.freeze({
  stepType: WORKFLOW_STEP_TYPE.MAKEFILE,
  allowInReviewSubWorkflow: true,
  isGo: true,
  addDescription: "Run a Makefile target in the worktree.",
  badgeVariant: BADGE_VARIANT.INFO,
  FieldsComponent: MakefileStepFields,
  /** @param {Record<string, any>} [context] */
  getFieldProps: (context = {}) => ({
    goMakefiles: context.goMakefiles ?? [],
  }),
  isValid,
  /** @param {Record<string, any>} step */
  summarize(step) {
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
