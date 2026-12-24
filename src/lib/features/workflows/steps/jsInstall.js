// @ts-check
import { BADGE_VARIANT } from "$lib/ui/components/Badge.svelte";
import JsStepFields from "../components/JsStepFields.svelte";
import { formatJsInstallPreview } from "../stepSchema.js";
import { WORKFLOW_STEP_TYPE } from "./shared.js";

/** @param {Record<string, any>} step */
function isValid(step) {
  return String(step?.packageManager ?? "").trim().length > 0;
}

export const jsInstallStep = Object.freeze({
  stepType: WORKFLOW_STEP_TYPE.JS_INSTALL,
  allowInReviewSubWorkflow: true,
  isJs: true,
  addDescription: "Install JavaScript package dependencies.",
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
