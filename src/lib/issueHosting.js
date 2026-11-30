// @ts-check

export const ISSUE_HOSTING = Object.freeze({
  JIRA: "jira",
  GITHUB: "github",
});

export const TOAST_TYPE = Object.freeze({
  SUCCESS: "success",
  ERROR: "error",
});

export const CONNECTOR_STATUS = Object.freeze({
  CONNECTED: "connected",
});

export const CODING_AGENT = Object.freeze({
  CLAUDE: "claude",
});

/**
 * @param {{ status?: string | null } | null | undefined} connector
 * @returns {boolean}
 */
export function isConnectorConnected(connector) {
  return connector?.status === CONNECTOR_STATUS.CONNECTED;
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

/**
 * @param {string | null | undefined} agentId
 * @returns {boolean}
 */
export function isClaudeAgent(agentId) {
  return agentId === CODING_AGENT.CLAUDE;
}

/**
 * @param {string | null | undefined} agentId
 * @returns {string}
 */
export function formatAgentLabel(agentId) {
  return isClaudeAgent(agentId) ? "Claude Code" : String(agentId ?? "");
}

/**
 * @param {{ hosting: string, key: string, url?: string | null }} created
 * @returns {{ message: string, type: "success", linkUrl: string | null, linkLabel: string }}
 */
export function formatIssueCreatedToast({ hosting, key, url = null }) {
  const provider = formatIssueHostingLabel(hosting);
  return {
    message: `Created ${provider} issue ${key}.`,
    type: TOAST_TYPE.SUCCESS,
    linkUrl: url ?? null,
    linkLabel: `Open ${key}`,
  };
}
