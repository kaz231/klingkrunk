// @ts-check
import { BADGE_VARIANT } from "$lib/ui/components/Badge.svelte";
import JsStepFields from "../components/JsStepFields.svelte";
import {
  formatJsCommandPreview,
  validateScriptRetryLimit,
} from "../stepSchema.js";
import { WORKFLOW_STEP_TYPE } from "./shared.js";

/** @param {Record<string, any>} step */
function isValid(step) {
  return (
    String(step?.packageManager ?? "").trim().length > 0 &&
    String(step?.script ?? "").trim().length > 0 &&
    validateScriptRetryLimit(step?.retryLimit) === null
  );
}

export const jsScriptStep = Object.freeze({
  stepType: WORKFLOW_STEP_TYPE.JS_SCRIPT,
  allowInReviewSubWorkflow: true,
  isJs: true,
  addDescription: "Run a package.json script in the worktree.",
  badgeVariant: BADGE_VARIANT.WARNING,
  FieldsComponent: JsStepFields,
  /** @param {Record<string, any>} [context] */
  getFieldProps: (context = {}) => ({
    jsPackages: context.jsPackages ?? [],
    jsInstallTargets: context.jsInstallTargets ?? [],
  }),
  isValid,
  /** @param {Record<string, any>} step */
  summarize(step) {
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
