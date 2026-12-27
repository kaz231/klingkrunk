import type { Component } from "svelte";
import type { BadgeVariant } from "$lib/ui/components/Badge.svelte";
import type {
  WorkflowProjectLike,
  WorkflowStepAny,
  WorkflowStepContext,
  WorkflowStepSummary,
} from "../types.js";

export interface StepCatalogEntry {
  readonly label: string;
  readonly description: string;
  readonly badgeVariant: BadgeVariant | (string & {});
}

export interface StepDefinition {
  readonly stepType: string;
  readonly allowInMainWorkflow?: boolean;
  readonly allowInReviewSubWorkflow: boolean;
  readonly allowInMergedSubWorkflow?: boolean;
  readonly isSupportedForProject?: (project?: WorkflowProjectLike) => boolean;
  readonly catalog?: StepCatalogEntry | null;
  readonly isJs?: boolean;
  readonly isGo?: boolean;
  readonly addDescription?: string;
  readonly badgeVariant?: BadgeVariant | (string & {});
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly FieldsComponent: Component<any>;
  readonly getFieldProps: (
    context?: WorkflowStepContext,
    project?: WorkflowProjectLike,
  ) => Record<string, unknown>;
  readonly isValid: (step: WorkflowStepAny) => boolean;
  readonly summarize: (
    step: WorkflowStepAny,
    opts?: { project?: WorkflowProjectLike; context?: WorkflowStepContext },
  ) => WorkflowStepSummary;
}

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
} as const);

export type WorkflowStepType =
  (typeof WORKFLOW_STEP_TYPE)[keyof typeof WORKFLOW_STEP_TYPE];

export const SCRIPT_STEP_TYPES: ReadonlySet<string> = new Set([
  WORKFLOW_STEP_TYPE.SCRIPT,
  WORKFLOW_STEP_TYPE.JS_SCRIPT,
  WORKFLOW_STEP_TYPE.MAKEFILE,
]);

/**
 * Checks whether a workflow step type is one of the script step types
 * (`script`, `js_script`, `makefile`) that support failure sub-workflows and retry limits.
 */
export function isScriptStepType(stepType: string | null | undefined): boolean {
  return Boolean(stepType && SCRIPT_STEP_TYPES.has(stepType));
}

export function truncateStepText(
  value: string | null | undefined,
  maxLen: number = 58,
): string {
  const clean = String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return "";
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}
