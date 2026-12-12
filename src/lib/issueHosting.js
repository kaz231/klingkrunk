// @ts-check
import { TOAST_TYPE } from "$lib/ui";

export const ISSUE_HOSTING = Object.freeze({
  JIRA: "jira",
  GITHUB: "github",
});

export const GITHUB_ISSUE_STATUS = Object.freeze({
  OPEN: "open",
});

export const ISSUE_SOURCE_OPTIONS = Object.freeze([
  Object.freeze({ value: ISSUE_HOSTING.JIRA, label: "Jira" }),
  Object.freeze({ value: ISSUE_HOSTING.GITHUB, label: "GitHub" }),
]);

/**
 * Normalizes a project's configured issue source to `"jira"` or `"github"`,
 * defaulting to `"jira"` when missing or unrecognized.
 *
 * @param {string | null | undefined} source
 * @returns {"jira" | "github"}
 */
export function normalizeIssueSource(source) {
  return source === ISSUE_HOSTING.GITHUB
    ? ISSUE_HOSTING.GITHUB
    : ISSUE_HOSTING.JIRA;
}

/**
 * @param {string | null | undefined} hosting
 * @returns {boolean}
 */
export function isJiraHosting(hosting) {
  return hosting === ISSUE_HOSTING.JIRA;
}

/**
 * @param {string | null | undefined} hosting
 * @returns {boolean}
 */
export function isGithubHosting(hosting) {
  return hosting === ISSUE_HOSTING.GITHUB;
}

/**
 * @param {string | null | undefined} hosting
 * @returns {string}
 */
export function formatIssueHostingLabel(hosting) {
  return isJiraHosting(hosting) ? "Jira" : "GitHub";
}

export const RUN_WORKFLOW_ACTION_LABEL = "Run workflow";

/**
 * Formats the toast payload for a newly created Jira or GitHub issue.
 *
 * @param {{ hosting: string, key: string, url?: string | null }} created
 * @param {{ onRunWorkflow?: (() => void) | null }} [options]
 * @returns {{
 *   message: string,
 *   type: "success",
 *   linkUrl?: string | null,
 *   linkLabel?: string,
 *   inlineLink?: { text: string, url: string | null },
 *   actionLabel?: string,
 *   onAction?: () => void,
 *   persistent: boolean,
 * }}
 */
export function formatIssueCreatedToast(
  { hosting, key, url = null },
  options = {},
) {
  const provider = formatIssueHostingLabel(hosting);
  const message = `Created ${provider} issue ${key}.`;

  if (isGithubHosting(hosting)) {
    const onRunWorkflow =
      typeof options?.onRunWorkflow === "function"
        ? options.onRunWorkflow
        : undefined;
    return {
      message,
      type: TOAST_TYPE.SUCCESS,
      inlineLink: {
        text: key,
        url: url ?? null,
      },
      actionLabel: RUN_WORKFLOW_ACTION_LABEL,
      ...(onRunWorkflow ? { onAction: onRunWorkflow } : {}),
      persistent: true,
    };
  }

  return {
    message,
    type: TOAST_TYPE.SUCCESS,
    linkUrl: url ?? null,
    linkLabel: `Open ${key}`,
    persistent: true,
  };
}

/**
 * Parses an `"owner/repo"` string into `{ owner, repo }` if valid.
 *
 * @param {string | null | undefined} repoString
 * @returns {{ owner: string, repo: string } | null}
 */
export function parseGithubOwnerRepo(repoString) {
  const parts = String(repoString ?? "")
    .split("/")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length !== 2) return null;
  return { owner: parts[0], repo: parts[1] };
}

/**
 * Builds a `CreateTaskDialog` step-2 prefill descriptor from an existing GitHub issue summary.
 *
 * @param {number | null | undefined} projectId
 * @param {{
 *   key?: string | null,
 *   number?: number | null,
 *   repo?: string | null,
 *   summary?: string | null,
 *   status?: string | null,
 *   labels?: string[] | null,
 *   url?: string | null,
 * } | null | undefined} issue
 * @returns {{
 *   projectId: number,
 *   issueProvider: "github",
 *   stepIndex: number,
 *   issue: {
 *     key: string,
 *     number: number | null,
 *     repo: string,
 *     summary: string,
 *     status: string,
 *     labels: string[],
 *     url: string | null,
 *   },
 * } | null}
 */
export function buildCreateTaskPrefillFromGithubIssue(projectId, issue) {
  if (projectId == null || !issue?.key) {
    return null;
  }

  return {
    projectId,
    issueProvider: ISSUE_HOSTING.GITHUB,
    stepIndex: 1,
    issue: {
      key: issue.key,
      number:
        typeof issue.number === "number"
          ? issue.number
          : Number(String(issue.key).replace(/^#/, "")) || null,
      repo: issue.repo ?? "",
      summary: issue.summary ?? "",
      status: issue.status ?? GITHUB_ISSUE_STATUS.OPEN,
      labels: Array.isArray(issue.labels) ? [...issue.labels] : [],
      url: issue.url ?? null,
    },
  };
}

/**
 * Builds a `CreateTaskDialog` step-2 prefill descriptor from a created GitHub issue payload.
 *
 * @param {{
 *   hosting?: string | null,
 *   projectId?: number | null,
 *   key?: string | null,
 *   number?: number | null,
 *   repo?: string | null,
 *   labels?: string[] | null,
 *   url?: string | null,
 *   title?: string | null,
 * } | null | undefined} created
 * @returns {ReturnType<typeof buildCreateTaskPrefillFromGithubIssue>}
 */
export function buildCreateTaskPrefillFromCreatedIssue(created) {
  if (!created || !isGithubHosting(created.hosting)) {
    return null;
  }

  return buildCreateTaskPrefillFromGithubIssue(created.projectId, {
    key: created.key,
    number: created.number,
    repo: created.repo,
    summary: created.title,
    status: GITHUB_ISSUE_STATUS.OPEN,
    labels: created.labels,
    url: created.url,
  });
}
