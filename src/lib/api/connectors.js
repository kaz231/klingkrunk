// @ts-check
import { transport } from "../transport/index.js";

/**
 * @typedef {Object} AtlassianSite
 * @property {string} id
 * @property {string} name
 * @property {string} url
 */

/**
 * @typedef {Object} ConnectorStatus
 * @property {string} id
 * @property {string} provider
 * @property {string} endpoint
 * @property {string} status
 * @property {string | null} account_name
 * @property {string | null} account_email
 * @property {string | null} tenant_id
 * @property {string | null} tenant_name
 * @property {string | null} tenant_url
 * @property {AtlassianSite[]} sites
 * @property {string | null} last_error
 * @property {string | null} updated_at
 */

/**
 * @typedef {Object} JiraIssueSummary
 * @property {string} key
 * @property {string} summary
 * @property {string | null} status
 * @property {string | null} priority
 * @property {string | null} issue_type
 * @property {string | null} assignee
 * @property {string | null} updated
 * @property {string | null} url
 * @property {string | null} [parent_key]
 * @property {boolean} [is_subtask]
 */

/**
 * @typedef {Object} JiraComment
 * @property {string | null} author
 * @property {string | null} created
 * @property {string} body
 */

/**
 * @typedef {Object} JiraIssueDetail
 * @property {string} key
 * @property {string} summary
 * @property {string | null} status
 * @property {string | null} priority
 * @property {string | null} issue_type
 * @property {string | null} assignee
 * @property {string | null} reporter
 * @property {string[]} labels
 * @property {string | null} created
 * @property {string | null} updated
 * @property {string} description
 * @property {JiraComment[]} comments
 * @property {string | null} url
 */

/**
 * @typedef {Object} GithubAccountStatus
 * @property {string} id
 * @property {string} provider
 * @property {string} endpoint
 * @property {string} status
 * @property {string | null} account_name
 * @property {string | null} account_email
 * @property {string | null} account_id
 * @property {string | null} scope
 * @property {string | null} client_id
 * @property {number} assigned_project_count
 * @property {string | null} last_error
 * @property {string | null} updated_at
 */

/**
 * @typedef {Object} GithubDeviceFlowStart
 * @property {string} device_code
 * @property {string} user_code
 * @property {string} verification_uri
 * @property {number} expires_in
 * @property {number} interval
 * @property {string} client_id
 */

/**
 * @typedef {Object} GithubDeviceFlowPollResult
 * @property {"pending" | "slow_down" | "connected" | "expired" | "denied" | "error"} status
 * @property {number | null} interval
 * @property {GithubAccountStatus | null} account
 * @property {string | null} error
 */

/**
 * @typedef {Object} DisconnectGithubResult
 * @property {boolean} disconnected
 * @property {number} affected_projects
 * @property {string} connector_id
 */

/**
 * @typedef {Object} GithubSubIssuesSummary
 * @property {number} total
 * @property {number} completed
 * @property {number} percent_completed
 */

/**
 * @typedef {Object} GithubIssueSummary
 * @property {string} key
 * @property {number} number
 * @property {string} repo
 * @property {string} summary
 * @property {string | null} status
 * @property {string | null} priority
 * @property {string | null} issue_type
 * @property {string | null} assignee
 * @property {string[]} labels
 * @property {string | null} updated
 * @property {string | null} url
 * @property {string | null} [parent_key]
 * @property {number | null} [parent_number]
 * @property {GithubSubIssuesSummary | null} [sub_issues_summary]
 */

/**
 * @typedef {Object} GithubComment
 * @property {string | null} author
 * @property {string | null} created
 * @property {string} body
 */

/**
 * @typedef {Object} GithubIssueDetail
 * @property {string} key
 * @property {number} number
 * @property {string} repo
 * @property {string} summary
 * @property {string | null} status
 * @property {string | null} priority
 * @property {string | null} issue_type
 * @property {string | null} assignee
 * @property {string | null} reporter
 * @property {string[]} labels
 * @property {string | null} created
 * @property {string | null} updated
 * @property {string} description
 * @property {GithubComment[]} comments
 * @property {string | null} url
 * @property {string | null} [parent_key]
 * @property {number | null} [parent_number]
 * @property {GithubSubIssuesSummary | null} [sub_issues_summary]
 */

/**
 * @typedef {Object} SlackAccountStatus
 * @property {string} id
 * @property {string} provider
 * @property {string} endpoint
 * @property {string} status
 * @property {string | null} account_name
 * @property {string | null} account_id
 * @property {string | null} workspace_id
 * @property {string | null} workspace_name
 * @property {string | null} workspace_url
 * @property {string | null} scope
 * @property {string | null} client_id
 * @property {number} assigned_project_count
 * @property {string | null} last_error
 * @property {string | null} updated_at
 */

/**
 * @typedef {Object} DisconnectSlackResult
 * @property {boolean} disconnected
 * @property {boolean} requires_confirmation
 * @property {number} assigned_project_count
 */

/**
 * @returns {Promise<ConnectorStatus>}
 */
export function getAtlassianConnectorStatus() {
  return transport.request("get_atlassian_connector_status");
}

/**
 * @returns {Promise<ConnectorStatus>}
 */
export function connectAtlassianMcp() {
  return transport.request("connect_atlassian_mcp");
}

/**
 * @returns {Promise<ConnectorStatus>}
 */
export function disconnectAtlassianMcp() {
  return transport.request("disconnect_atlassian_mcp");
}

/**
 * @param {string} query
 * @param {number | null} [maxResults=25]
 * @returns {Promise<JiraIssueSummary[]>}
 */
export function searchAtlassianIssues(query, maxResults = 25) {
  return transport.request("search_atlassian_issues", { query, maxResults });
}

/**
 * @param {string} issueKey
 * @returns {Promise<JiraIssueDetail>}
 */
export function getAtlassianIssue(issueKey) {
  return transport.request("get_atlassian_issue", { issueKey });
}

/**
 * @returns {Promise<GithubAccountStatus[]>}
 */
export function listGithubAccounts() {
  return transport.request("list_github_accounts");
}

/**
 * @param {string | null} [clientId=null]
 * @returns {Promise<GithubDeviceFlowStart>}
 */
export function startGithubDeviceFlow(clientId = null) {
  return transport.request("start_github_device_flow", { clientId });
}

/**
 * @param {string} deviceCode
 * @param {string} clientId
 * @returns {Promise<GithubDeviceFlowPollResult>}
 */
export function pollGithubDeviceFlow(deviceCode, clientId) {
  return transport.request("poll_github_device_flow", { deviceCode, clientId });
}

/**
 * @param {string} connectorId
 * @param {boolean | null} [force=false]
 * @returns {Promise<DisconnectGithubResult>}
 */
export function disconnectGithubAccount(connectorId, force = false) {
  return transport.request("disconnect_github_account", { connectorId, force });
}

/**
 * @param {{ owner: string, repo: string, query: string, connectorId?: string | null, projectId?: number | null, maxResults?: number | null }} params
 * @returns {Promise<GithubIssueSummary[]>}
 */
export function searchGithubIssues({
  owner,
  repo,
  query,
  connectorId = null,
  projectId = null,
  maxResults = 25,
}) {
  return transport.request("search_github_issues", {
    owner,
    repo,
    query,
    connectorId,
    projectId,
    maxResults,
  });
}

/**
 * @param {{ owner: string, repo: string, issueNumber: number, connectorId?: string | null, projectId?: number | null }} params
 * @returns {Promise<GithubIssueDetail>}
 */
export function getGithubIssue({
  owner,
  repo,
  issueNumber,
  connectorId = null,
  projectId = null,
}) {
  return transport.request("get_github_issue", {
    owner,
    repo,
    issueNumber,
    connectorId,
    projectId,
  });
}

/**
 * @param {{ owner: string, repo: string, issueNumber: number, connectorId?: string | null, projectId?: number | null }} params
 * @returns {Promise<GithubIssueSummary[]>}
 */
export function getGithubIssueSubtasks({
  owner,
  repo,
  issueNumber,
  connectorId = null,
  projectId = null,
}) {
  return transport.request("get_github_issue_subtasks", {
    owner,
    repo,
    issueNumber,
    connectorId,
    projectId,
  });
}

/**
 * @returns {Promise<SlackAccountStatus[]>}
 */
export function listSlackAccounts() {
  return transport.request("list_slack_accounts");
}

/**
 * @param {{ clientId?: string | null, clientSecret?: string | null, redirectUri?: string | null }} [params]
 * @returns {Promise<SlackAccountStatus>}
 */
export function connectSlackMcp({
  clientId = null,
  clientSecret = null,
  redirectUri = null,
} = {}) {
  return transport.request("connect_slack_mcp", {
    clientId,
    clientSecret,
    redirectUri,
  });
}

/**
 * @param {string} connectorId
 * @param {boolean | null} [force=false]
 * @returns {Promise<DisconnectSlackResult>}
 */
export function disconnectSlackAccount(connectorId, force = false) {
  return transport.request("disconnect_slack_account", { connectorId, force });
}
