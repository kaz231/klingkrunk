// @ts-check
import { getGoAddButtons, getJsAddButtons } from "../stepSchema.js";
import { aiAgentStep } from "./aiAgent.js";
import { commitPushStep } from "./commitPush.js";
import {
  createPullRequestStep,
  hasVisibleActionFailureSubWorkflow,
  hasVisibleConflictSubWorkflow,
  hasVisibleMergedSubWorkflow,
  hasVisibleReviewSubWorkflow,
} from "./createPullRequest.js";
import { githubMcpStep } from "./githubMcp.js";
import { issueUpdateStep } from "./issueUpdate.js";
import { jsInstallStep } from "./jsInstall.js";
import { jsScriptStep } from "./jsScript.js";
import { makefileStep } from "./makefile.js";
import { scriptStep } from "./script.js";
import { slackNotificationStep } from "./slackNotification.js";
import {
  isScriptStepType,
  SCRIPT_STEP_TYPES,
  WORKFLOW_STEP_TYPE,
} from "./shared.js";
import { updatePrDescriptionStep } from "./updatePrDescription.js";

export {
  hasVisibleActionFailureSubWorkflow,
  hasVisibleConflictSubWorkflow,
  hasVisibleMergedSubWorkflow,
  hasVisibleReviewSubWorkflow,
  isScriptStepType,
  SCRIPT_STEP_TYPES,
  WORKFLOW_STEP_TYPE,
};

/**
 * Returns whether a script step (`script`, `js_script`, `makefile`) should show its failure sub-workflow branch.
 * @param {Record<string, any> | null | undefined} step
 * @returns {boolean}
 */
export function hasVisibleFailureSubWorkflow(step) {
  if (!step || !isScriptStepType(step.stepType)) {
    return false;
  }
  return (
    Boolean(step.failureSubWorkflowEnabled) ||
    (Array.isArray(step.failureSubWorkflow) &&
      step.failureSubWorkflow.length > 0)
  );
}

/** @typedef {import("./shared.js").StepDefinition} StepDefinition */

/** @type {readonly StepDefinition[]} */
const STEP_DEFINITIONS = Object.freeze([
  scriptStep,
  aiAgentStep,
  githubMcpStep,
  commitPushStep,
  createPullRequestStep,
  updatePrDescriptionStep,
  issueUpdateStep,
  slackNotificationStep,
  jsInstallStep,
  jsScriptStep,
  makefileStep,
]);

/** @type {Map<string, StepDefinition>} */
const STEP_BY_TYPE = new Map(
  STEP_DEFINITIONS.map((def) => [def.stepType, def]),
);

/** @type {readonly StepDefinition[]} */
const CATALOG_STEPS = Object.freeze(
  STEP_DEFINITIONS.filter((def) => Boolean(def.catalog)),
);

/**
 * Returns the step definition for a given step type, defaulting to `scriptStep`.
 * @param {string | undefined | null} stepType
 * @returns {StepDefinition}
 */
export function getStepDefinition(stepType) {
  return (stepType && STEP_BY_TYPE.get(stepType)) || scriptStep;
}

/**
 * Checks whether a single step's own fields are valid (matching stepSchema).
 * @param {Record<string, any> | null | undefined} step
 */
export function isStepConfigValid(step) {
  if (!step) return false;
  return getStepDefinition(step.stepType).isValid(step);
}

/**
 * Returns compact display metadata for a workflow step node.
 * @param {Record<string, any>} step
 * @param {{ project?: Record<string, any> | null, context?: Record<string, any> }} [opts]
 */
export function summarizeWorkflowStep(step, opts = {}) {
  return getStepDefinition(step?.stepType).summarize(step, opts);
}

/**
 * Builds the list of valid workflow step options (including detected JS steps).
 * @param {{
 *   includeCreatePr: boolean,
 *   includePrSubWorkflowSteps?: boolean,
 *   mergedOnly?: boolean,
 *   project?: Record<string, any> | null,
 *   context?: Record<string, any>,
 *   kind: string,
 * }} params
 */
export function buildStepAddOptions({
  includeCreatePr,
  includePrSubWorkflowSteps = !includeCreatePr,
  mergedOnly = false,
  project = null,
  context = {},
  kind,
}) {
  const base = CATALOG_STEPS.filter((def) => {
    const allowedInScope = mergedOnly
      ? Boolean(def.allowInMergedSubWorkflow)
      : includeCreatePr
        ? def.allowInMainWorkflow !== false
        : def.allowInReviewSubWorkflow;
    if (!allowedInScope) return false;
    if (
      !mergedOnly &&
      !includeCreatePr &&
      !includePrSubWorkflowSteps &&
      def.stepType === WORKFLOW_STEP_TYPE.UPDATE_PR_DESCRIPTION
    ) {
      return false;
    }
    return def.isSupportedForProject
      ? def.isSupportedForProject(project)
      : true;
  }).map((def) => {
    const catalog = /** @type {NonNullable<StepDefinition["catalog"]>} */ (
      def.catalog
    );
    return {
      id: `step:${def.stepType}`,
      kind,
      stepType: def.stepType,
      label: catalog.label,
      description: catalog.description,
      badgeVariant: catalog.badgeVariant,
      isJs: false,
    };
  });

  if (mergedOnly) {
    return base;
  }

  const jsTech = context?.techInfo?.javascript ?? {
    detected: (context?.jsInstallTargets?.length ?? 0) > 0,
    primary_package_manager: context?.primaryJsPm ?? "npm",
    packages: context?.jsPackages ?? [],
  };
  const jsButtons = getJsAddButtons(jsTech);
  const jsOptions = jsButtons.map((btn) => {
    const def = getStepDefinition(btn.type);
    return {
      id: `step:${btn.type}`,
      kind,
      stepType: btn.type,
      label: btn.label,
      description: def.addDescription ?? "",
      badgeVariant: def.badgeVariant ?? "",
      isJs: true,
      isGo: false,
    };
  });

  const goTech = context?.techInfo?.go ?? {
    detected: (context?.goMakefiles?.length ?? 0) > 0,
    makefiles: context?.goMakefiles ?? [],
  };
  const goButtons = getGoAddButtons(goTech);
  const goOptions = goButtons.map((btn) => {
    const def = getStepDefinition(btn.type);
    return {
      id: `step:${btn.type}`,
      kind,
      stepType: btn.type,
      label: btn.label,
      description: def.addDescription ?? "",
      badgeVariant: def.badgeVariant ?? "",
      isJs: false,
      isGo: true,
    };
  });

  return [...base, ...jsOptions, ...goOptions];
}
