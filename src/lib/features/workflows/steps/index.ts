import type { BadgeVariant } from "$lib/ui/components/Badge.svelte";
import { getGoAddButtons, getJsAddButtons } from "../stepSchema.js";
import type {
  WorkflowProjectLike,
  WorkflowStepAny,
  WorkflowStepContext,
  WorkflowStepSummary,
} from "../types.js";
import { aiAgentStep } from "./aiAgent.js";
import { commitPushStep } from "./commitPush.js";
import { createPullRequestStep } from "./createPullRequest.js";
import { githubMcpStep } from "./githubMcp.js";
import { issueUpdateStep } from "./issueUpdate.js";
import { jsInstallStep } from "./jsInstall.js";
import { jsScriptStep } from "./jsScript.js";
import { makefileStep } from "./makefile.js";
import { scriptStep } from "./script.js";
import {
  isScriptStepType,
  SCRIPT_STEP_TYPES,
  WORKFLOW_STEP_TYPE,
  type StepCatalogEntry,
  type StepDefinition,
  type WorkflowStepType,
} from "./shared.js";
import { slackNotificationStep } from "./slackNotification.js";
import { updatePrDescriptionStep } from "./updatePrDescription.js";

export { isScriptStepType, SCRIPT_STEP_TYPES, WORKFLOW_STEP_TYPE };
export type { StepCatalogEntry, StepDefinition, WorkflowStepType };

export interface StepAddOption {
  id: string;
  kind: string;
  stepType: string;
  label: string;
  description: string;
  badgeVariant: BadgeVariant | (string & {});
  isJs: boolean;
  isGo?: boolean;
}

export interface BuildStepAddOptionsParams {
  project?: WorkflowProjectLike;
  context?: WorkflowStepContext;
  kind?: string;
}

const STEP_DEFINITIONS: readonly StepDefinition[] = Object.freeze([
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

const STEP_BY_TYPE = new Map<string, StepDefinition>(
  STEP_DEFINITIONS.map((def) => [def.stepType, def]),
);

const CATALOG_STEPS: readonly StepDefinition[] = Object.freeze(
  STEP_DEFINITIONS.filter((def) => Boolean(def.catalog)),
);

/**
 * Returns the step definition for a given step type, defaulting to `scriptStep`.
 */
export function getStepDefinition(
  stepType: string | undefined | null,
): StepDefinition {
  return (stepType && STEP_BY_TYPE.get(stepType)) || scriptStep;
}

/**
 * Checks whether a single step's own fields are valid (matching stepSchema).
 */
export function isStepConfigValid(
  step: WorkflowStepAny | null | undefined,
): boolean {
  if (!step) return false;
  return getStepDefinition(step.stepType).isValid(step);
}

/**
 * Returns compact display metadata for a workflow step node.
 */
export function summarizeWorkflowStep(
  step: WorkflowStepAny,
  opts: { project?: WorkflowProjectLike; context?: WorkflowStepContext } = {},
): WorkflowStepSummary {
  return getStepDefinition(step?.stepType).summarize(step, opts);
}

/**
 * Builds the list of valid workflow step options (including detected JS/Go steps)
 * for adding a node to the unified workflow graph.
 */
export function buildStepAddOptions({
  project = null,
  context = {},
  kind = "step",
}: BuildStepAddOptionsParams = {}): StepAddOption[] {
  const base: StepAddOption[] = CATALOG_STEPS.filter((def) =>
    def.isSupportedForProject ? def.isSupportedForProject(project) : true,
  ).map((def) => {
    const catalog = def.catalog as StepCatalogEntry;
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

  const jsTech = context?.techInfo?.javascript ?? {
    detected: (context?.jsInstallTargets?.length ?? 0) > 0,
    primary_package_manager: context?.primaryJsPm ?? "npm",
    packages: context?.jsPackages ?? [],
  };
  const jsButtons = getJsAddButtons(jsTech);
  const jsOptions: StepAddOption[] = jsButtons.map((btn) => {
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
  const goOptions: StepAddOption[] = goButtons.map((btn) => {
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
