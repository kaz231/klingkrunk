export const RIGHT_SIDEBAR_MODE = Object.freeze({
  JIRA: "jira",
  LOGS: "logs",
  REVIEW: "review",
  PR: "pr",
  PR_REVIEW: "pr_review",
});

export const PR_SIDEBAR_TAB = Object.freeze({
  DETAILS: "details",
  LOGS: "logs",
});

export const PR_SIDEBAR_TAB_OPTIONS = Object.freeze([
  Object.freeze({ value: PR_SIDEBAR_TAB.DETAILS, label: "PR details" }),
  Object.freeze({ value: PR_SIDEBAR_TAB.LOGS, label: "Logs" }),
]);

export const AGENT_SIDEBAR_TAB = Object.freeze({
  SUMMARY: "summary",
  LOGS: "logs",
});

export const AGENT_SIDEBAR_TAB_OPTIONS = Object.freeze([
  Object.freeze({ value: AGENT_SIDEBAR_TAB.SUMMARY, label: "Summary" }),
  Object.freeze({ value: AGENT_SIDEBAR_TAB.LOGS, label: "Logs" }),
]);

export const REVIEW_SIDEBAR_TAB = Object.freeze({
  CHANGES: "changes",
  LOGS: "logs",
});

export const REVIEW_SIDEBAR_TAB_OPTIONS = Object.freeze([
  Object.freeze({ value: REVIEW_SIDEBAR_TAB.CHANGES, label: "Changes" }),
  Object.freeze({ value: REVIEW_SIDEBAR_TAB.LOGS, label: "Logs" }),
]);

export const RIGHT_SIDEBAR_NARROW_WIDTH_REM = 24;
export const RIGHT_SIDEBAR_WIDE_WIDTH_REM = 38;

const WIDE_MODES = new Set([
  RIGHT_SIDEBAR_MODE.REVIEW,
  RIGHT_SIDEBAR_MODE.PR,
  RIGHT_SIDEBAR_MODE.PR_REVIEW,
]);

/**
 * Returns whether the given right sidebar mode uses the wide default/minimum width.
 *
 * @param {string | null | undefined} mode
 * @returns {boolean}
 */
export function isWideRightSidebarMode(mode) {
  return WIDE_MODES.has(mode);
}

/**
 * Returns the default/minimum width in rem for the active sidebar mode.
 *
 * @param {string | null | undefined} mode
 * @returns {number}
 */
export function getRightSidebarWidthRem(mode) {
  return isWideRightSidebarMode(mode)
    ? RIGHT_SIDEBAR_WIDE_WIDTH_REM
    : RIGHT_SIDEBAR_NARROW_WIDTH_REM;
}

/**
 * Returns the accessible landmark label for the active right sidebar mode.
 *
 * @param {string | null | undefined} mode
 * @returns {string}
 */
export function getRightSidebarAriaLabel(mode) {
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
 *
 * @param {object} params
 * @param {string | null | undefined} params.mode
 * @param {{ issue_provider?: string, issue_key?: string } | null | undefined} params.task
 * @param {{ title?: string } | null | undefined} params.step
 * @param {{ number?: number } | null | undefined} params.prDetails
 * @returns {string}
 */
export function getRightSidebarTitle({ mode, task, step, prDetails }) {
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
