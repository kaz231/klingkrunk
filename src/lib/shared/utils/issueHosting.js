// @ts-check
import { TOAST_TYPE } from "$lib/ui";

export const ISSUE_HOSTING = Object.freeze({
  JIRA: "jira",
  GITHUB: "github",
});

export const GH_ASSIGNED_TO_ME = "is:open assignee:@me";

export const GITHUB_ISSUE_STATUS = Object.freeze({
  OPEN: "open",
  CLOSED: "closed",
  COMPLETED: "completed",
  BACKLOG: "Backlog",
  TODO: "Todo",
  IN_PROGRESS: "In progress",
  IN_REVIEW: "In review",
  DONE: "Done",
  UNKNOWN: "unknown",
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
 * Checks if a project supports Jira or GitHub issue updates.
 * @param {Record<string, any> | null | undefined} project
 * @returns {boolean}
 */
export function projectSupportsIssueUpdate(project) {
  const source = project?.issue_source ?? ISSUE_HOSTING.JIRA;
  return isJiraHosting(source) || isGithubHosting(source);
}

/**
 * @param {Record<string, any> | null | undefined} project
 * @returns {boolean}
 */
export function isProjectGithubHosting(project) {
  return isGithubHosting(project?.issue_source ?? ISSUE_HOSTING.JIRA);
}

/**
 * @param {string | null | undefined} hosting
 * @returns {string}
 */
export function formatIssueHostingLabel(hosting) {
  return isJiraHosting(hosting) ? "Jira" : "GitHub";
}

export const RUN_WORKFLOW_ACTION_LABEL = "Run workflow";

const ISSUE_ACTION_VERB = Object.freeze({
  CREATED: "Created",
  UPDATED: "Updated",
});

/**
 * Formats a persistent success toast with issue key link for created or updated Jira/GitHub issues.
 *
 * @param {{
 *   verb: "Created" | "Updated",
 *   hosting: string,
 *   key: string,
 *   url?: string | null,
 *   subtaskSuffix?: string,
 *   onRunWorkflow?: (() => void) | null,
 * }} params
 */
function buildIssueActionToast({
  verb,
  hosting,
  key,
  url = null,
  subtaskSuffix = "",
  onRunWorkflow = null,
}) {
  const provider = formatIssueHostingLabel(hosting);
  const message = `${verb} ${provider} issue ${key}${subtaskSuffix}.`;

  if (isGithubHosting(hosting)) {
    const action =
      typeof onRunWorkflow === "function" ? onRunWorkflow : undefined;
    return {
      message,
      type: TOAST_TYPE.SUCCESS,
      inlineLink: {
        text: key,
        url: url ?? null,
      },
      ...(verb === ISSUE_ACTION_VERB.CREATED
        ? { actionLabel: RUN_WORKFLOW_ACTION_LABEL }
        : {}),
      ...(action ? { onAction: action } : {}),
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
 * Formats the toast payload for a newly created Jira or GitHub issue.
 *
 * @param {{ hosting: string, key: string, url?: string | null, subtaskCount?: number | null }} created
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
  { hosting, key, url = null, subtaskCount = 0 },
  options = {},
) {
  const count = Number(subtaskCount) || 0;
  const subtaskSuffix =
    count > 0 ? ` with ${count} sub-task${count === 1 ? "" : "s"}` : "";
  return buildIssueActionToast({
    verb: ISSUE_ACTION_VERB.CREATED,
    hosting,
    key,
    url,
    subtaskSuffix,
    onRunWorkflow: options?.onRunWorkflow ?? null,
  });
}

/**
 * Formats the toast payload for an existing Jira or GitHub issue updated via Refine.
 *
 * @param {{ hosting: string, key: string, url?: string | null }} updated
 * @returns {{
 *   message: string,
 *   type: "success",
 *   linkUrl?: string | null,
 *   linkLabel?: string,
 *   inlineLink?: { text: string, url: string | null },
 *   persistent: boolean,
 * }}
 */
export function formatIssueUpdatedToast({ hosting, key, url = null }) {
  return buildIssueActionToast({
    verb: ISSUE_ACTION_VERB.UPDATED,
    hosting,
    key,
    url,
  });
}

/**
 * Formats the toast payload when issue refinement finds no changes are needed.
 *
 * @param {string | null | undefined} issueKey
 * @returns {{ message: string, type: "success" }}
 */
export function formatIssueNoChangesToast(issueKey) {
  const normalizedKey = typeof issueKey === "string" ? issueKey.trim() : "";
  return {
    message: normalizedKey
      ? `Issue ${normalizedKey} needs no changes.`
      : "Issue needs no changes.",
    type: TOAST_TYPE.SUCCESS,
  };
}

/**
 * Branded `{ owner, repo }` GitHub repository pair.
 * @typedef {{ owner: string, repo: string } & { readonly __brand: "GithubOwnerRepo" }} GithubOwnerRepo
 */

/**
 * Branded positive integer GitHub issue number (e.g., `42`).
 * @typedef {number & { readonly __brand: "GithubIssueNumber" }} GithubIssueNumber
 */

/**
 * Raw GitHub issue summary shape accepted by `GithubIssue.fromSummary`.
 * @typedef {{
 *   key?: string | null,
 *   number?: number | null,
 *   repo?: string | null,
 *   summary?: string | null,
 *   status?: string | null,
 *   labels?: string[] | null,
 *   url?: string | null,
 * }} GithubIssueInput
 */

/**
 * Raw created-issue payload accepted by `GithubIssue.fromCreated`.
 * @typedef {{
 *   hosting?: string | null,
 *   projectId?: number | null,
 *   key?: string | null,
 *   number?: number | null,
 *   repo?: string | null,
 *   labels?: string[] | null,
 *   url?: string | null,
 *   title?: string | null,
 * }} CreatedGithubIssueInput
 */

/**
 * Validated and normalized GitHub issue model for prefill and workflow handoff.
 * @typedef {{
 *   key: string,
 *   number: GithubIssueNumber | null,
 *   repo: string,
 *   summary: string,
 *   status: string,
 *   labels: string[],
 *   url: string | null,
 * } & { readonly __brand: "GithubIssue" }} GithubIssue
 */

/**
 * Raw Jira issue summary shape accepted by `JiraIssue.fromSummary`.
 * @typedef {{
 *   key?: string | null,
 *   summary?: string | null,
 *   status?: string | null,
 *   priority?: string | null,
 *   issue_type?: string | null,
 *   assignee?: string | null,
 *   updated?: string | null,
 *   url?: string | null,
 * }} JiraIssueInput
 */

/**
 * Validated and normalized Jira issue model for prefill and workflow handoff.
 * @typedef {{
 *   key: string,
 *   summary: string,
 *   status: string | null,
 *   priority: string | null,
 *   issue_type: string | null,
 *   assignee: string | null,
 *   updated: string | null,
 *   url: string | null,
 * } & { readonly __brand: "JiraIssue" }} JiraIssue
 */

/**
 * Step-2 prefill descriptor consumed by `CreateTaskDialog`.
 * @typedef {{
 *   projectId: number,
 *   issueProvider: "jira" | "github",
 *   stepIndex: number,
 *   issue: GithubIssue | JiraIssue,
 * }} CreateTaskPrefill
 */

/**
 * Smart constructor that parses an `"owner/repo"` string into a `GithubOwnerRepo` if valid.
 *
 * @param {string | null | undefined} repoString
 * @returns {GithubOwnerRepo | null}
 */
export function parseGithubOwnerRepo(repoString) {
  const parts = String(repoString ?? "")
    .split("/")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length !== 2) return null;
  return /** @type {GithubOwnerRepo} */ ({
    owner: parts[0],
    repo: parts[1],
  });
}

/**
 * Smart constructor that parses a `[owner, repo]` tuple (as returned by `detectProjectGithubRepo`)
 * into a `GithubOwnerRepo` if valid.
 *
 * @param {unknown} pair
 * @returns {GithubOwnerRepo | null}
 */
export function parseGithubRepoPair(pair) {
  if (!Array.isArray(pair) || pair.length !== 2) return null;
  const owner = typeof pair[0] === "string" ? pair[0].trim() : "";
  const repo = typeof pair[1] === "string" ? pair[1].trim() : "";
  if (!owner || !repo) return null;
  return /** @type {GithubOwnerRepo} */ ({
    owner,
    repo,
  });
}

/**
 * Formats a `GithubOwnerRepo` or `[owner, repo]` tuple into a GitHub repository URL.
 *
 * @param {GithubOwnerRepo | { owner?: string | null, repo?: string | null } | readonly [string, string] | null | undefined} target
 * @returns {string | null}
 */
export function formatGithubRepoUrl(target) {
  const parsed = Array.isArray(target)
    ? parseGithubRepoPair(target)
    : target && typeof target === "object"
      ? parseGithubRepoPair([
          /** @type {{ owner?: string | null }} */ (target).owner ?? "",
          /** @type {{ repo?: string | null }} */ (target).repo ?? "",
        ])
      : null;
  if (!parsed) return null;
  return `https://github.com/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}`;
}

export const GithubIssue = Object.freeze({
  /**
   * Smart constructor for a `GithubIssueNumber` from a numeric value or issue key
   * (e.g., `42`, `"#42"`, `"42"`). Returns `null` when not a positive safe integer.
   *
   * @param {number | string | null | undefined} value
   * @returns {GithubIssueNumber | null}
   */
  parseIssueNumber(value) {
    if (typeof value === "number") {
      return Number.isSafeInteger(value) && value > 0
        ? /** @type {GithubIssueNumber} */ (value)
        : null;
    }
    if (typeof value === "string") {
      const normalized = value.trim().replace(/^#/, "").trim();
      if (!/^\d+$/.test(normalized)) return null;
      const parsed = Number(normalized);
      return Number.isSafeInteger(parsed) && parsed > 0
        ? /** @type {GithubIssueNumber} */ (parsed)
        : null;
    }
    return null;
  },

  /**
   * Smart constructor that validates and normalizes a GitHub issue summary into a `GithubIssue`.
   * Returns `null` when `issue` is missing or lacks a non-empty `key`.
   *
   * @param {GithubIssueInput | null | undefined} issue
   * @returns {GithubIssue | null}
   */
  fromSummary(issue) {
    const key = typeof issue?.key === "string" ? issue.key.trim() : "";
    if (!key) {
      return null;
    }

    const number =
      GithubIssue.parseIssueNumber(issue?.number) ??
      GithubIssue.parseIssueNumber(key);

    return /** @type {GithubIssue} */ ({
      key,
      number,
      repo: issue?.repo ?? "",
      summary: issue?.summary ?? "",
      status: issue?.status ?? GITHUB_ISSUE_STATUS.OPEN,
      labels: Array.isArray(issue?.labels) ? [...issue.labels] : [],
      url: issue?.url ?? null,
    });
  },

  /**
   * Smart constructor that adapts a newly created GitHub issue payload into a `GithubIssue`.
   * Returns `null` when `created` is not a GitHub issue or lacks a valid `key`.
   *
   * @param {CreatedGithubIssueInput | null | undefined} created
   * @returns {GithubIssue | null}
   */
  fromCreated(created) {
    if (!created || !isGithubHosting(created.hosting)) {
      return null;
    }

    return GithubIssue.fromSummary({
      key: created.key,
      number: created.number,
      repo: created.repo,
      summary: created.title,
      status: GITHUB_ISSUE_STATUS.OPEN,
      labels: created.labels,
      url: created.url,
    });
  },
});

/**
 * @param {string | null | undefined} value
 * @returns {string | null}
 */
function trimOptionalString(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export const JiraIssue = Object.freeze({
  /**
   * Smart constructor that validates and normalizes a Jira issue summary into a `JiraIssue`.
   * Returns `null` when `issue` is missing or lacks a non-empty `key`.
   *
   * @param {JiraIssueInput | null | undefined} issue
   * @returns {JiraIssue | null}
   */
  fromSummary(issue) {
    const key = trimOptionalString(issue?.key);
    if (!key) {
      return null;
    }

    return /** @type {JiraIssue} */ ({
      key,
      summary: typeof issue?.summary === "string" ? issue.summary.trim() : "",
      status: trimOptionalString(issue?.status),
      priority: trimOptionalString(issue?.priority),
      issue_type: trimOptionalString(issue?.issue_type),
      assignee: trimOptionalString(issue?.assignee),
      updated: trimOptionalString(issue?.updated),
      url: trimOptionalString(issue?.url),
    });
  },
});

/**
 * @param {number | null | undefined} projectId
 * @param {"jira" | "github"} issueProvider
 * @param {GithubIssue | JiraIssue | null} normalizedIssue
 * @returns {CreateTaskPrefill | null}
 */
function toCreateTaskPrefill(projectId, issueProvider, normalizedIssue) {
  if (projectId == null || !normalizedIssue) {
    return null;
  }

  return {
    projectId,
    issueProvider,
    stepIndex: 1,
    issue: normalizedIssue,
  };
}

/**
 * Builds a `CreateTaskDialog` step-2 prefill descriptor from an existing GitHub issue summary.
 *
 * @param {number | null | undefined} projectId
 * @param {GithubIssueInput | null | undefined} issue
 * @returns {CreateTaskPrefill | null}
 */
export function buildCreateTaskPrefillFromGithubIssue(projectId, issue) {
  return toCreateTaskPrefill(
    projectId,
    ISSUE_HOSTING.GITHUB,
    GithubIssue.fromSummary(issue),
  );
}

/**
 * Builds a `CreateTaskDialog` step-2 prefill descriptor from an existing Jira issue summary.
 *
 * @param {number | null | undefined} projectId
 * @param {JiraIssueInput | null | undefined} issue
 * @returns {CreateTaskPrefill | null}
 */
export function buildCreateTaskPrefillFromJiraIssue(projectId, issue) {
  return toCreateTaskPrefill(
    projectId,
    ISSUE_HOSTING.JIRA,
    JiraIssue.fromSummary(issue),
  );
}

/**
 * Builds a `CreateTaskDialog` step-2 prefill descriptor for either a Jira or GitHub project issue.
 *
 * @param {{ id?: number | null, issue_source?: string | null } | null | undefined} project
 * @param {GithubIssueInput | JiraIssueInput | null | undefined} issue
 * @returns {CreateTaskPrefill | null}
 */
export function buildCreateTaskPrefillFromProjectIssue(project, issue) {
  const source = normalizeIssueSource(project?.issue_source);
  return isGithubHosting(source)
    ? buildCreateTaskPrefillFromGithubIssue(project?.id, issue)
    : buildCreateTaskPrefillFromJiraIssue(project?.id, issue);
}

/**
 * Builds a `CreateTaskDialog` step-2 prefill descriptor from a created GitHub issue payload.
 *
 * @param {CreatedGithubIssueInput | null | undefined} created
 * @returns {CreateTaskPrefill | null}
 */
export function buildCreateTaskPrefillFromCreatedIssue(created) {
  return toCreateTaskPrefill(
    created?.projectId,
    ISSUE_HOSTING.GITHUB,
    GithubIssue.fromCreated(created),
  );
}
