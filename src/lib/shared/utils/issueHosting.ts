import { TOAST_TYPE } from "$lib/ui";

export const ISSUE_HOSTING = Object.freeze({
  JIRA: "jira",
  GITHUB: "github",
} as const);

export type IssueHosting = (typeof ISSUE_HOSTING)[keyof typeof ISSUE_HOSTING];

export const GH_ASSIGNED_TO_ME = "is:open assignee:@me" as const;
export const DEFAULT_ADDITIONAL_CONTEXT = "None";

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
} as const);

export type GithubIssueStatus =
  (typeof GITHUB_ISSUE_STATUS)[keyof typeof GITHUB_ISSUE_STATUS];

export const ISSUE_SOURCE_OPTIONS = Object.freeze([
  Object.freeze({ value: ISSUE_HOSTING.JIRA, label: "Jira" }),
  Object.freeze({ value: ISSUE_HOSTING.GITHUB, label: "GitHub" }),
] as const);

/**
 * Normalizes a project's configured issue source to `"jira"` or `"github"`,
 * defaulting to `"jira"` when missing or unrecognized.
 */
export function normalizeIssueSource(
  source: string | null | undefined,
): IssueHosting {
  return source === ISSUE_HOSTING.GITHUB
    ? ISSUE_HOSTING.GITHUB
    : ISSUE_HOSTING.JIRA;
}

export function isJiraHosting(hosting: string | null | undefined): boolean {
  return hosting === ISSUE_HOSTING.JIRA;
}

export function isGithubHosting(hosting: string | null | undefined): boolean {
  return hosting === ISSUE_HOSTING.GITHUB;
}

/**
 * Checks if a project supports Jira or GitHub issue updates.
 */
export function projectSupportsIssueUpdate(
  project: { issue_source?: string | null } | null | undefined,
): boolean {
  const source = project?.issue_source ?? ISSUE_HOSTING.JIRA;
  return isJiraHosting(source) || isGithubHosting(source);
}

export function isProjectGithubHosting(
  project: { issue_source?: string | null } | null | undefined,
): boolean {
  return isGithubHosting(project?.issue_source ?? ISSUE_HOSTING.JIRA);
}

export function formatIssueHostingLabel(
  hosting: string | null | undefined,
): string {
  return isJiraHosting(hosting) ? "Jira" : "GitHub";
}

export const RUN_WORKFLOW_ACTION_LABEL = "Run workflow" as const;

const ISSUE_ACTION_VERB = Object.freeze({
  CREATED: "Created",
  UPDATED: "Updated",
} as const);

type IssueActionVerb =
  (typeof ISSUE_ACTION_VERB)[keyof typeof ISSUE_ACTION_VERB];

export interface IssueToastInlineLink {
  text: string;
  url: string | null;
}

export interface IssueActionToastPayload {
  message: string;
  type: "success";
  linkUrl?: string | null;
  linkLabel?: string;
  inlineLink?: IssueToastInlineLink;
  actionLabel?: string;
  onAction?: () => void;
  persistent: boolean;
}

interface BuildIssueActionToastParams {
  verb: IssueActionVerb;
  hosting: string;
  key: string;
  url?: string | null;
  subtaskSuffix?: string;
  onRunWorkflow?: (() => void) | null;
}

/**
 * Formats a persistent success toast with issue key link for created or updated Jira/GitHub issues.
 */
function buildIssueActionToast({
  verb,
  hosting,
  key,
  url = null,
  subtaskSuffix = "",
  onRunWorkflow = null,
}: BuildIssueActionToastParams): IssueActionToastPayload {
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
 */
export function formatIssueCreatedToast(
  {
    hosting,
    key,
    url = null,
    subtaskCount = 0,
  }: {
    hosting: string;
    key: string;
    url?: string | null;
    subtaskCount?: number | null;
  },
  options: { onRunWorkflow?: (() => void) | null } = {},
): IssueActionToastPayload {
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
 */
export function formatIssueUpdatedToast({
  hosting,
  key,
  url = null,
}: {
  hosting: string;
  key: string;
  url?: string | null;
}): IssueActionToastPayload {
  return buildIssueActionToast({
    verb: ISSUE_ACTION_VERB.UPDATED,
    hosting,
    key,
    url,
  });
}

/**
 * Formats the toast payload when issue refinement finds no changes are needed.
 */
export function formatIssueNoChangesToast(
  issueKey: string | null | undefined,
): {
  message: string;
  type: "success";
} {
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
 */
export type GithubOwnerRepo = {
  owner: string;
  repo: string;
} & { readonly __brand: "GithubOwnerRepo" };

/**
 * Branded positive integer GitHub issue number (e.g., `42`).
 */
export type GithubIssueNumber = number & {
  readonly __brand: "GithubIssueNumber";
};

/**
 * Raw GitHub issue summary shape accepted by `GithubIssue.fromSummary`.
 */
export interface GithubIssueInput {
  key?: string | null;
  number?: number | null;
  repo?: string | null;
  summary?: string | null;
  status?: string | null;
  labels?: string[] | null;
  url?: string | null;
}

/**
 * Raw created-issue payload accepted by `GithubIssue.fromCreated`.
 */
export interface CreatedGithubIssueInput {
  hosting?: string | null;
  projectId?: number | null;
  key?: string | null;
  number?: number | null;
  repo?: string | null;
  labels?: string[] | null;
  url?: string | null;
  title?: string | null;
}

/**
 * Validated and normalized GitHub issue model for prefill and workflow handoff.
 */
export type GithubIssue = {
  key: string;
  number: GithubIssueNumber | null;
  repo: string;
  summary: string;
  status: string;
  labels: string[];
  url: string | null;
} & { readonly __brand: "GithubIssue" };

/**
 * Raw Jira issue summary shape accepted by `JiraIssue.fromSummary`.
 */
export interface JiraIssueInput {
  key?: string | null;
  summary?: string | null;
  status?: string | null;
  priority?: string | null;
  issue_type?: string | null;
  assignee?: string | null;
  updated?: string | null;
  url?: string | null;
}

/**
 * Validated and normalized Jira issue model for prefill and workflow handoff.
 */
export type JiraIssue = {
  key: string;
  summary: string;
  status: string | null;
  priority: string | null;
  issue_type: string | null;
  assignee: string | null;
  updated: string | null;
  url: string | null;
} & { readonly __brand: "JiraIssue" };

/**
 * Step-2 prefill descriptor consumed by `CreateTaskDialog`.
 */
export interface CreateTaskPrefill {
  projectId: number;
  issueProvider: IssueHosting;
  stepIndex: number;
  issue: GithubIssue | JiraIssue;
}

/**
 * Smart constructor that parses an `"owner/repo"` string into a `GithubOwnerRepo` if valid.
 */
export function parseGithubOwnerRepo(
  repoString: string | null | undefined,
): GithubOwnerRepo | null {
  const parts = String(repoString ?? "")
    .split("/")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length !== 2) return null;
  return {
    owner: parts[0],
    repo: parts[1],
  } as GithubOwnerRepo;
}

/**
 * Smart constructor that parses a `[owner, repo]` tuple (as returned by `detectProjectGithubRepo`)
 * into a `GithubOwnerRepo` if valid.
 */
export function parseGithubRepoPair(pair: unknown): GithubOwnerRepo | null {
  if (!Array.isArray(pair) || pair.length !== 2) return null;
  const owner = typeof pair[0] === "string" ? pair[0].trim() : "";
  const repo = typeof pair[1] === "string" ? pair[1].trim() : "";
  if (!owner || !repo) return null;
  return {
    owner,
    repo,
  } as GithubOwnerRepo;
}

/**
 * Formats a `GithubOwnerRepo` or `[owner, repo]` tuple into a GitHub repository URL.
 */
export function formatGithubRepoUrl(
  target:
    | GithubOwnerRepo
    | { owner?: string | null; repo?: string | null }
    | readonly [string, string]
    | null
    | undefined,
): string | null {
  const parsed = Array.isArray(target)
    ? parseGithubRepoPair(target)
    : target && typeof target === "object"
      ? parseGithubRepoPair([
          (target as { owner?: string | null }).owner ?? "",
          (target as { repo?: string | null }).repo ?? "",
        ])
      : null;
  if (!parsed) return null;
  return `https://github.com/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}`;
}

export const GithubIssue = Object.freeze({
  /**
   * Smart constructor for a `GithubIssueNumber` from a numeric value or issue key
   * (e.g., `42`, `"#42"`, `"42"`). Returns `null` when not a positive safe integer.
   */
  parseIssueNumber(
    value: number | string | null | undefined,
  ): GithubIssueNumber | null {
    if (typeof value === "number") {
      return Number.isSafeInteger(value) && value > 0
        ? (value as GithubIssueNumber)
        : null;
    }
    if (typeof value === "string") {
      const normalized = value.trim().replace(/^#/, "").trim();
      if (!/^\d+$/.test(normalized)) return null;
      const parsed = Number(normalized);
      return Number.isSafeInteger(parsed) && parsed > 0
        ? (parsed as GithubIssueNumber)
        : null;
    }
    return null;
  },

  /**
   * Smart constructor that validates and normalizes a GitHub issue summary into a `GithubIssue`.
   * Returns `null` when `issue` is missing or lacks a non-empty `key`.
   */
  fromSummary(issue: GithubIssueInput | null | undefined): GithubIssue | null {
    const key = typeof issue?.key === "string" ? issue.key.trim() : "";
    if (!key) {
      return null;
    }

    const number =
      GithubIssue.parseIssueNumber(issue?.number) ??
      GithubIssue.parseIssueNumber(key);

    return {
      key,
      number,
      repo: issue?.repo ?? "",
      summary: issue?.summary ?? "",
      status: issue?.status ?? GITHUB_ISSUE_STATUS.OPEN,
      labels: Array.isArray(issue?.labels) ? [...issue.labels] : [],
      url: issue?.url ?? null,
    } as GithubIssue;
  },

  /**
   * Smart constructor that adapts a newly created GitHub issue payload into a `GithubIssue`.
   * Returns `null` when `created` is not a GitHub issue or lacks a valid `key`.
   */
  fromCreated(
    created: CreatedGithubIssueInput | null | undefined,
  ): GithubIssue | null {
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

function trimOptionalString(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export const JiraIssue = Object.freeze({
  /**
   * Smart constructor that validates and normalizes a Jira issue summary into a `JiraIssue`.
   * Returns `null` when `issue` is missing or lacks a non-empty `key`.
   */
  fromSummary(issue: JiraIssueInput | null | undefined): JiraIssue | null {
    const key = trimOptionalString(issue?.key);
    if (!key) {
      return null;
    }

    return {
      key,
      summary: typeof issue?.summary === "string" ? issue.summary.trim() : "",
      status: trimOptionalString(issue?.status),
      priority: trimOptionalString(issue?.priority),
      issue_type: trimOptionalString(issue?.issue_type),
      assignee: trimOptionalString(issue?.assignee),
      updated: trimOptionalString(issue?.updated),
      url: trimOptionalString(issue?.url),
    } as JiraIssue;
  },
});

function toCreateTaskPrefill(
  projectId: number | null | undefined,
  issueProvider: IssueHosting,
  normalizedIssue: GithubIssue | JiraIssue | null,
): CreateTaskPrefill | null {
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
 */
export function buildCreateTaskPrefillFromGithubIssue(
  projectId: number | null | undefined,
  issue: GithubIssueInput | null | undefined,
): CreateTaskPrefill | null {
  return toCreateTaskPrefill(
    projectId,
    ISSUE_HOSTING.GITHUB,
    GithubIssue.fromSummary(issue),
  );
}

/**
 * Builds a `CreateTaskDialog` step-2 prefill descriptor from an existing Jira issue summary.
 */
export function buildCreateTaskPrefillFromJiraIssue(
  projectId: number | null | undefined,
  issue: JiraIssueInput | null | undefined,
): CreateTaskPrefill | null {
  return toCreateTaskPrefill(
    projectId,
    ISSUE_HOSTING.JIRA,
    JiraIssue.fromSummary(issue),
  );
}

/**
 * Builds a `CreateTaskDialog` step-2 prefill descriptor for either a Jira or GitHub project issue.
 */
export function buildCreateTaskPrefillFromProjectIssue(
  project:
    { id?: number | null; issue_source?: string | null } | null | undefined,
  issue: GithubIssueInput | JiraIssueInput | null | undefined,
): CreateTaskPrefill | null {
  const source = normalizeIssueSource(project?.issue_source);
  return isGithubHosting(source)
    ? buildCreateTaskPrefillFromGithubIssue(
        project?.id,
        issue as GithubIssueInput | null | undefined,
      )
    : buildCreateTaskPrefillFromJiraIssue(
        project?.id,
        issue as JiraIssueInput | null | undefined,
      );
}

/**
 * Builds a `CreateTaskDialog` step-2 prefill descriptor from a created GitHub issue payload.
 */
export function buildCreateTaskPrefillFromCreatedIssue(
  created: CreatedGithubIssueInput | null | undefined,
): CreateTaskPrefill | null {
  return toCreateTaskPrefill(
    created?.projectId,
    ISSUE_HOSTING.GITHUB,
    GithubIssue.fromCreated(created),
  );
}
