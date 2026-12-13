// @ts-check

/**
 * @typedef {{
 *   label: string,
 *   description: string,
 *   badgeVariant: string,
 * }} StepCatalogEntry
 *
 * @typedef {{
 *   typeLabel: string,
 *   badgeVariant: string,
 *   title: string,
 *   subtitle: string,
 *   warning: string,
 *   isValid: boolean,
 *   isJs?: boolean,
 *   isGo?: boolean,
 * }} WorkflowStepSummary
 *
 * @typedef {{
 *   stepType: string,
 *   allowInMainWorkflow?: boolean,
 *   allowInReviewSubWorkflow: boolean,
 *   allowInMergedSubWorkflow?: boolean,
 *   isSupportedForProject?: (project?: Record<string, any> | null) => boolean,
 *   catalog?: StepCatalogEntry | null,
 *   isJs?: boolean,
 *   isGo?: boolean,
 *   addDescription?: string,
 *   badgeVariant?: string,
 *   FieldsComponent: import("svelte").Component<any>,
 *   getFieldProps: (
 *     context?: Record<string, any>,
 *     project?: Record<string, any> | null,
 *     options?: { subWorkflowPlaceholders?: string[] },
 *   ) => Record<string, any>,
 *   isValid: (step: Record<string, any>) => boolean,
 *   summarize: (
 *     step: Record<string, any>,
 *     opts?: { project?: Record<string, any> | null, context?: Record<string, any> },
 *   ) => WorkflowStepSummary,
 * }} StepDefinition
 */

export const WORKFLOW_STEP_TYPE = Object.freeze({
  SCRIPT: "script",
  AI_AGENT: "ai_agent",
  GITHUB_MCP: "github_mcp",
  COMMIT_PUSH: "commit_push",
  CREATE_PULL_REQUEST: "create_pull_request",
  UPDATE_PR_DESCRIPTION: "update_pr_description",
  ISSUE_UPDATE: "issue_update",
  SLACK_NOTIFICATION: "slack_notification",
  JS_SCRIPT: "js_script",
  JS_INSTALL: "js_install",
  MAKEFILE: "makefile",
});

/** @type {Set<string>} */
export const SCRIPT_STEP_TYPES = new Set([
  WORKFLOW_STEP_TYPE.SCRIPT,
  WORKFLOW_STEP_TYPE.JS_SCRIPT,
  WORKFLOW_STEP_TYPE.MAKEFILE,
]);

/**
 * Checks whether a workflow step type is one of the script step types
 * (`script`, `js_script`, `makefile`) that support failure sub-workflows and retry limits.
 * @param {string | null | undefined} stepType
 * @returns {boolean}
 */
export function isScriptStepType(stepType) {
  return Boolean(stepType && SCRIPT_STEP_TYPES.has(stepType));
}

/**
 * @param {string} value
 * @param {number} [maxLen]
 */
export function truncateStepText(value, maxLen = 58) {
  const clean = String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return "";
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}
