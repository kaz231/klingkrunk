import { STEP_TYPE_AI_AGENT, STEP_TYPE_CREATE_PR } from "./timeline.js";

export const RIGHT_SIDEBAR_MODE = Object.freeze({
  JIRA: "jira",
  LOGS: "logs",
  REVIEW: "review",
  PR: "pr",
  PR_REVIEW: "pr_review",
} as const);

export type RightSidebarMode =
  (typeof RIGHT_SIDEBAR_MODE)[keyof typeof RIGHT_SIDEBAR_MODE];

export const RIGHT_SIDEBAR_TAB_CONTEXT = "context";

export const JIRA_SIDEBAR_TAB = Object.freeze({
  DETAILS: "details",
  CONTEXT: RIGHT_SIDEBAR_TAB_CONTEXT,
} as const);

export interface SidebarTabOption {
  readonly value: string;
  readonly label: string;
}

export const JIRA_SIDEBAR_TAB_OPTIONS: readonly SidebarTabOption[] =
  Object.freeze([
    Object.freeze({ value: JIRA_SIDEBAR_TAB.DETAILS, label: "Issue details" }),
    Object.freeze({ value: JIRA_SIDEBAR_TAB.CONTEXT, label: "Context" }),
  ]);

export const PR_SIDEBAR_TAB = Object.freeze({
  DETAILS: "details",
  LOGS: "logs",
  CONTEXT: RIGHT_SIDEBAR_TAB_CONTEXT,
} as const);

export const PR_SIDEBAR_TAB_OPTIONS: readonly SidebarTabOption[] =
  Object.freeze([
    Object.freeze({ value: PR_SIDEBAR_TAB.DETAILS, label: "PR details" }),
    Object.freeze({ value: PR_SIDEBAR_TAB.LOGS, label: "Logs" }),
    Object.freeze({ value: PR_SIDEBAR_TAB.CONTEXT, label: "Context" }),
  ]);

export const PR_REVIEW_SIDEBAR_TAB = Object.freeze({
  DETAILS: "details",
  CONTEXT: RIGHT_SIDEBAR_TAB_CONTEXT,
} as const);

export const PR_REVIEW_SIDEBAR_TAB_OPTIONS: readonly SidebarTabOption[] =
  Object.freeze([
    Object.freeze({
      value: PR_REVIEW_SIDEBAR_TAB.DETAILS,
      label: "Review details",
    }),
    Object.freeze({ value: PR_REVIEW_SIDEBAR_TAB.CONTEXT, label: "Context" }),
  ]);

export const AGENT_SIDEBAR_TAB = Object.freeze({
  SUMMARY: "summary",
  LOGS: "logs",
  CONTEXT: RIGHT_SIDEBAR_TAB_CONTEXT,
} as const);

export const AGENT_SIDEBAR_TAB_OPTIONS: readonly SidebarTabOption[] =
  Object.freeze([
    Object.freeze({ value: AGENT_SIDEBAR_TAB.SUMMARY, label: "Summary" }),
    Object.freeze({ value: AGENT_SIDEBAR_TAB.LOGS, label: "Logs" }),
    Object.freeze({ value: AGENT_SIDEBAR_TAB.CONTEXT, label: "Context" }),
  ]);

export const LOGS_SIDEBAR_TAB = Object.freeze({
  LOGS: "logs",
  CONTEXT: RIGHT_SIDEBAR_TAB_CONTEXT,
} as const);

export const LOGS_SIDEBAR_TAB_OPTIONS: readonly SidebarTabOption[] =
  Object.freeze([
    Object.freeze({ value: LOGS_SIDEBAR_TAB.LOGS, label: "Logs" }),
    Object.freeze({ value: LOGS_SIDEBAR_TAB.CONTEXT, label: "Context" }),
  ]);

export const REVIEW_SIDEBAR_TAB = Object.freeze({
  CHANGES: "changes",
  LOGS: "logs",
  CONTEXT: RIGHT_SIDEBAR_TAB_CONTEXT,
} as const);

export const REVIEW_SIDEBAR_TAB_OPTIONS: readonly SidebarTabOption[] =
  Object.freeze([
    Object.freeze({ value: REVIEW_SIDEBAR_TAB.CHANGES, label: "Changes" }),
    Object.freeze({ value: REVIEW_SIDEBAR_TAB.LOGS, label: "Logs" }),
    Object.freeze({ value: REVIEW_SIDEBAR_TAB.CONTEXT, label: "Context" }),
  ]);

export const REVIEW_STEP_SIDEBAR_TAB_OPTIONS: readonly SidebarTabOption[] =
  Object.freeze([
    Object.freeze({ value: REVIEW_SIDEBAR_TAB.CHANGES, label: "Changes" }),
    Object.freeze({ value: REVIEW_SIDEBAR_TAB.CONTEXT, label: "Context" }),
  ]);

export interface SidebarTabsConfig {
  options: readonly SidebarTabOption[];
  defaultTab: string;
  ariaLabel: string;
  testId: string;
}

export interface SidebarTabStepInput {
  step_type?: string | null;
  exit_envelope?: unknown;
}

export interface GetSidebarTabsConfigParams {
  mode: string | null | undefined;
  step?: SidebarTabStepInput | null;
}

export interface GetRightSidebarTitleParams {
  mode: string | null | undefined;
  task?: { issue_provider?: string | null; issue_key?: string | null } | null;
  step?: { title?: string | null } | null;
  prDetails?: { number?: number | null } | null;
}

/**
 * Resolves the SegmentedControl options, default tab, ariaLabel, and testId for the
 * given right sidebar mode and step. Returns `null` when no segmented control applies.
 */
export function getSidebarTabsConfig({
  mode,
  step = null,
}: GetSidebarTabsConfigParams): SidebarTabsConfig | null {
  switch (mode) {
    case RIGHT_SIDEBAR_MODE.JIRA:
      return {
        options: JIRA_SIDEBAR_TAB_OPTIONS,
        defaultTab: JIRA_SIDEBAR_TAB.DETAILS,
        ariaLabel: "Issue sidebar view",
        testId: "jira-sidebar-segmented-control",
      };
    case RIGHT_SIDEBAR_MODE.PR:
      if (step?.step_type !== STEP_TYPE_CREATE_PR) return null;
      return {
        options: PR_SIDEBAR_TAB_OPTIONS,
        defaultTab: PR_SIDEBAR_TAB.DETAILS,
        ariaLabel: "Pull request sidebar view",
        testId: "pr-sidebar-segmented-control",
      };
    case RIGHT_SIDEBAR_MODE.PR_REVIEW:
      if (!step) return null;
      return {
        options: PR_REVIEW_SIDEBAR_TAB_OPTIONS,
        defaultTab: PR_REVIEW_SIDEBAR_TAB.DETAILS,
        ariaLabel: "Pull request review sidebar view",
        testId: "pr-review-sidebar-segmented-control",
      };
    case RIGHT_SIDEBAR_MODE.LOGS:
      if (!step) return null;
      if (step.step_type === STEP_TYPE_AI_AGENT) {
        return {
          options: AGENT_SIDEBAR_TAB_OPTIONS,
          defaultTab: step.exit_envelope
            ? AGENT_SIDEBAR_TAB.SUMMARY
            : AGENT_SIDEBAR_TAB.LOGS,
          ariaLabel: "Agent step sidebar view",
          testId: "agent-sidebar-segmented-control",
        };
      }
      return {
        options: LOGS_SIDEBAR_TAB_OPTIONS,
        defaultTab: LOGS_SIDEBAR_TAB.LOGS,
        ariaLabel: "Step sidebar view",
        testId: "logs-sidebar-segmented-control",
      };
    case RIGHT_SIDEBAR_MODE.REVIEW:
      if (!step) return null;
      if (step.step_type === STEP_TYPE_AI_AGENT) {
        return {
          options: REVIEW_SIDEBAR_TAB_OPTIONS,
          defaultTab: REVIEW_SIDEBAR_TAB.CHANGES,
          ariaLabel: "Agent review sidebar view",
          testId: "review-sidebar-segmented-control",
        };
      }
      return {
        options: REVIEW_STEP_SIDEBAR_TAB_OPTIONS,
        defaultTab: REVIEW_SIDEBAR_TAB.CHANGES,
        ariaLabel: "Step review sidebar view",
        testId: "review-sidebar-segmented-control",
      };
    default:
      return null;
  }
}

export const RIGHT_SIDEBAR_NARROW_WIDTH_REM = 24;
export const RIGHT_SIDEBAR_WIDE_WIDTH_REM = 38;

const WIDE_MODES = new Set<string>([
  RIGHT_SIDEBAR_MODE.REVIEW,
  RIGHT_SIDEBAR_MODE.PR,
  RIGHT_SIDEBAR_MODE.PR_REVIEW,
]);

/**
 * Returns whether the given right sidebar mode uses the wide default/minimum width.
 */
export function isWideRightSidebarMode(
  mode: string | null | undefined,
): boolean {
  return typeof mode === "string" && WIDE_MODES.has(mode);
}

/**
 * Returns the default/minimum width in rem for the active sidebar mode.
 */
export function getRightSidebarWidthRem(
  mode: string | null | undefined,
): number {
  return isWideRightSidebarMode(mode)
    ? RIGHT_SIDEBAR_WIDE_WIDTH_REM
    : RIGHT_SIDEBAR_NARROW_WIDTH_REM;
}

/**
 * Returns the accessible landmark label for the active right sidebar mode.
 */
export function getRightSidebarAriaLabel(
  mode: string | null | undefined,
): string {
  switch (mode) {
    case RIGHT_SIDEBAR_MODE.JIRA:
      return "Jira description";
    case RIGHT_SIDEBAR_MODE.REVIEW:
      return "Code changes review";
    case RIGHT_SIDEBAR_MODE.PR:
      return "Pull request details";
    case RIGHT_SIDEBAR_MODE.PR_REVIEW:
      return "Pull request review details";
    default:
      return "Execution log stream";
  }
}

/**
 * Formats the header title for the active right sidebar mode.
 */
export function getRightSidebarTitle({
  mode,
  task,
  step,
  prDetails,
}: GetRightSidebarTitleParams): string {
  switch (mode) {
    case RIGHT_SIDEBAR_MODE.JIRA: {
      const providerLabel =
        task?.issue_provider === "github" ? "GitHub Issue" : "Jira Issue";
      return `${providerLabel} · ${task?.issue_key ?? ""}`;
    }
    case RIGHT_SIDEBAR_MODE.REVIEW:
      return `Review Changes · ${step?.title ?? "Step"}`;
    case RIGHT_SIDEBAR_MODE.PR:
      return `Pull Request${prDetails?.number ? ` · #${prDetails.number}` : ""}`;
    case RIGHT_SIDEBAR_MODE.PR_REVIEW:
      return step?.title ?? "PR Review";
    default:
      return step?.title ?? "Step Logs";
  }
}
