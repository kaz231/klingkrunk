// @ts-check
import { createAtlassianIssue, createGithubIssue } from "../api/issueSpecs.js";
import { detectProjectGithubRepo } from "../api/projects.js";
import { ISSUE_HOSTING, isJiraHosting } from "../issueHosting.js";

/**
 * Returns whether `IssueSpecRunner` has active unsaved input, a draft, or an
 * in-flight generation/creation request that should guard against navigation.
 *
 * @param {{
 *   userDescription?: string | null,
 *   generating?: boolean,
 *   creating?: boolean,
 *   draft?: unknown,
 *   draftTitle?: string | null,
 *   draftDescription?: string | null,
 * }} [state]
 * @returns {boolean}
 */
export function hasActiveIssueSpecWork({
  userDescription = "",
  generating = false,
  creating = false,
  draft = null,
  draftTitle = "",
  draftDescription = "",
} = {}) {
  return (
    Boolean(generating) ||
    Boolean(creating) ||
    Boolean(userDescription?.trim()) ||
    Boolean(draft) ||
    Boolean(draftTitle?.trim()) ||
    Boolean(draftDescription?.trim())
  );
}

/**
 * @returns {string}
 */
export function makeDraftRequestId() {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  return `draft-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * @param {{
 *   spec: import("../api/issueSpecs.js").IssueSpec | null | undefined,
 *   atlassianConnected: boolean,
 *   atlassianHasWriteScope: boolean,
 *   githubConnected: boolean,
 * }} ctx
 * @returns {string | null}
 */
export function getMcpBlockedReason({
  spec,
  atlassianConnected,
  atlassianHasWriteScope,
  githubConnected,
}) {
  if (!spec) return null;
  if (isJiraHosting(spec.issue_hosting)) {
    if (!atlassianConnected) {
      return "Atlassian MCP is not connected. Connect it in Settings to create Jira issues.";
    }
    if (!atlassianHasWriteScope) {
      return "Atlassian MCP needs Jira write permission. Reconnect Atlassian in Settings to create issues.";
    }
  } else if (!githubConnected) {
    return "No GitHub account is connected. Connect GitHub in Settings to create GitHub issues.";
  }
  return null;
}

/**
 * @param {string} repoString
 * @returns {{ owner: string, repo: string } | null}
 */
export function parseGithubOwnerRepo(repoString) {
  const parts = String(repoString ?? "")
    .split("/")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length !== 2) return null;
  return { owner: parts[0], repo: parts[1] };
}

/**
 * Resolves `{ owner, repo }` from a spec's explicit `github_repo` or falls back
 * to detecting the git remote from `spec.project_path`.
 *
 * @param {Pick<import("../api/issueSpecs.js").IssueSpec, "github_repo" | "project_path">} spec
 * @param {(path: string) => Promise<[string, string] | null>} [detectRepo]
 * @returns {Promise<{ owner: string, repo: string }>}
 */
export async function resolveGithubOwnerRepo(
  spec,
  detectRepo = detectProjectGithubRepo,
) {
  let full = spec.github_repo?.trim() ?? "";
  if (!full && spec.project_path) {
    const detected = await detectRepo(spec.project_path);
    if (detected && detected.length === 2) {
      full = `${detected[0]}/${detected[1]}`;
    }
  }
  const parsed = parseGithubOwnerRepo(full);
  if (!parsed) {
    throw new Error(
      "Could not determine GitHub repository (owner/repo). Edit this spec to set the repository.",
    );
  }
  return parsed;
}

/**
 * Creates a Jira or GitHub issue for the given spec and returns a normalized created-issue summary.
 *
 * @param {{
 *   spec: import("../api/issueSpecs.js").IssueSpec,
 *   title: string,
 *   description: string,
 *   deps?: {
 *     createAtlassianIssue?: typeof createAtlassianIssue,
 *     createGithubIssue?: typeof createGithubIssue,
 *     detectProjectGithubRepo?: typeof detectProjectGithubRepo,
 *   },
 * }} params
 * @returns {Promise<{ hosting: string, key: string, url: string | null, title: string }>}
 */
export async function createIssueForSpec({ spec, title, description, deps }) {
  const createJira = deps?.createAtlassianIssue ?? createAtlassianIssue;
  const createGh = deps?.createGithubIssue ?? createGithubIssue;
  const detectRepo = deps?.detectProjectGithubRepo ?? detectProjectGithubRepo;

  if (isJiraHosting(spec.issue_hosting)) {
    const created = await createJira({
      projectKey: spec.jira_project_key ?? "",
      issueTypeName: spec.jira_issue_type ?? "",
      summary: title,
      description,
      labels: spec.labels ?? [],
    });
    return {
      hosting: ISSUE_HOSTING.JIRA,
      key: created.key,
      url: created.url,
      title: created.summary || title,
    };
  }

  const { owner, repo } = await resolveGithubOwnerRepo(spec, detectRepo);
  const created = await createGh({
    owner,
    repo,
    title,
    body: description,
    labels: spec.labels ?? [],
    projectId: spec.project_id,
  });
  return {
    hosting: ISSUE_HOSTING.GITHUB,
    key: created.key,
    url: created.url,
    title: created.title || title,
  };
}
