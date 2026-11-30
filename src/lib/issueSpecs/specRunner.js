// @ts-check
import { isJiraHosting } from "../issueHosting.js";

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
