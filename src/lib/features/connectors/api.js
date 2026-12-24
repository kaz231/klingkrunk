// @ts-check
import { transport } from "$lib/transport/index.js";

/**
 * @returns {Promise<import("./types.js").ConnectorStatus>}
 */
export function getAtlassianConnectorStatus() {
  return transport.request("get_atlassian_connector_status");
}

/**
 * @returns {Promise<import("./types.js").ConnectorStatus>}
 */
export function connectAtlassianMcp() {
  return transport.request("connect_atlassian_mcp");
}

/**
 * @returns {Promise<import("./types.js").ConnectorStatus>}
 */
export function disconnectAtlassianMcp() {
  return transport.request("disconnect_atlassian_mcp");
}

/**
 * @param {string} query
 * @param {number | null} [maxResults=25]
 * @returns {Promise<import("./types.js").JiraIssueSummary[]>}
 */
export function searchAtlassianIssues(query, maxResults = 25) {
  return transport.request("search_atlassian_issues", { query, maxResults });
}

/**
 * @param {string} issueKey
 * @returns {Promise<import("./types.js").JiraIssueDetail>}
 */
export function getAtlassianIssue(issueKey) {
  return transport.request("get_atlassian_issue", { issueKey });
}

/**
 * @returns {Promise<import("./types.js").GithubAccountStatus[]>}
 */
export function listGithubAccounts() {
  return transport.request("list_github_accounts");
}

/**
 * @param {string | null} [clientId=null]
 * @returns {Promise<import("./types.js").GithubDeviceFlowStart>}
 */
export function startGithubDeviceFlow(clientId = null) {
  return transport.request("start_github_device_flow", { clientId });
}

/**
 * @param {string} deviceCode
 * @param {string} clientId
 * @returns {Promise<import("./types.js").GithubDeviceFlowPollResult>}
 */
export function pollGithubDeviceFlow(deviceCode, clientId) {
  return transport.request("poll_github_device_flow", { deviceCode, clientId });
}

/**
 * @param {string} connectorId
 * @param {boolean | null} [force=false]
 * @returns {Promise<import("./types.js").DisconnectGithubResult>}
 */
export function disconnectGithubAccount(connectorId, force = false) {
  return transport.request("disconnect_github_account", { connectorId, force });
}

/**
 * @param {{ owner: string, repo: string, query: string, connectorId?: string | null, projectId?: number | null, maxResults?: number | null }} params
 * @returns {Promise<import("./types.js").GithubIssueSummary[]>}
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
 * @returns {Promise<import("./types.js").GithubIssueDetail>}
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
 * @returns {Promise<import("./types.js").GithubIssueSummary[]>}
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
 * @returns {Promise<import("./types.js").SlackAccountStatus[]>}
 */
export function listSlackAccounts() {
  return transport.request("list_slack_accounts");
}

/**
 * @param {{ clientId?: string | null, clientSecret?: string | null, redirectUri?: string | null }} [params]
 * @returns {Promise<import("./types.js").SlackAccountStatus>}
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
 * @returns {Promise<import("./types.js").DisconnectSlackResult>}
 */
export function disconnectSlackAccount(connectorId, force = false) {
  return transport.request("disconnect_slack_account", { connectorId, force });
}

/**
 * @returns {Promise<import("./types.js").LlmModelInfo[]>}
 */
export function listLlmModels() {
  return transport.request("list_llm_models");
}

/**
 * @param {string} modelId
 * @returns {Promise<void>}
 */
export function downloadLlmModel(modelId) {
  return transport.request("download_llm_model", { modelId });
}

/**
 * @param {string} modelId
 * @returns {Promise<void>}
 */
export function cancelLlmDownload(modelId) {
  return transport.request("cancel_llm_download", { modelId });
}

/**
 * @param {string} modelId
 * @returns {Promise<void>}
 */
export function deleteLlmModel(modelId) {
  return transport.request("delete_llm_model", { modelId });
}

/**
 * @param {string} title
 * @param {string} [description=""]
 * @returns {Promise<string>}
 */
export function generateBranchTitle(title, description = "") {
  return transport.request("generate_branch_title", { title, description });
}

/**
 * @param {number | null} [limit=30]
 * @returns {Promise<import("./types.js").LlmUsageLog[]>}
 */
export function listLlmUsageLogs(limit = 30) {
  return transport.request("list_llm_usage_logs", { limit });
}

/**
 * @returns {Promise<void>}
 */
export function clearLlmUsageLogs() {
  return transport.request("clear_llm_usage_logs");
}
