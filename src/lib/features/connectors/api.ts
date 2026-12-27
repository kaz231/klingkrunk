import { transport } from "$lib/transport/index.js";
import type {
  ConnectorStatus,
  DisconnectGithubResult,
  DisconnectSlackResult,
  GithubAccountStatus,
  GithubDeviceFlowPollResult,
  GithubDeviceFlowStart,
  GithubIssueDetail,
  GithubIssueSummary,
  JiraIssueDetail,
  JiraIssueSummary,
  LlmModelInfo,
  LlmUsageLog,
  SlackAccountStatus,
} from "./types.js";

export interface SearchGithubIssuesParams {
  owner: string;
  repo: string;
  query: string;
  connectorId?: string | null;
  projectId?: number | null;
  maxResults?: number | null;
}

export interface GetGithubIssueParams {
  owner: string;
  repo: string;
  issueNumber: number;
  connectorId?: string | null;
  projectId?: number | null;
}

export interface ConnectSlackMcpParams {
  clientId?: string | null;
  clientSecret?: string | null;
  redirectUri?: string | null;
}

export function getAtlassianConnectorStatus(): Promise<ConnectorStatus> {
  return transport.request<ConnectorStatus>("get_atlassian_connector_status");
}

export function connectAtlassianMcp(): Promise<ConnectorStatus> {
  return transport.request<ConnectorStatus>("connect_atlassian_mcp");
}

export function disconnectAtlassianMcp(): Promise<ConnectorStatus> {
  return transport.request<ConnectorStatus>("disconnect_atlassian_mcp");
}

export function searchAtlassianIssues(
  query: string,
  maxResults: number | null = 25,
): Promise<JiraIssueSummary[]> {
  return transport.request<JiraIssueSummary[]>("search_atlassian_issues", {
    query,
    maxResults,
  });
}

export function getAtlassianIssue(issueKey: string): Promise<JiraIssueDetail> {
  return transport.request<JiraIssueDetail>("get_atlassian_issue", {
    issueKey,
  });
}

export function listGithubAccounts(): Promise<GithubAccountStatus[]> {
  return transport.request<GithubAccountStatus[]>("list_github_accounts");
}

export function startGithubDeviceFlow(
  clientId: string | null = null,
): Promise<GithubDeviceFlowStart> {
  return transport.request<GithubDeviceFlowStart>("start_github_device_flow", {
    clientId,
  });
}

export function pollGithubDeviceFlow(
  deviceCode: string,
  clientId: string,
): Promise<GithubDeviceFlowPollResult> {
  return transport.request<GithubDeviceFlowPollResult>(
    "poll_github_device_flow",
    { deviceCode, clientId },
  );
}

export function disconnectGithubAccount(
  connectorId: string,
  force: boolean | null = false,
): Promise<DisconnectGithubResult> {
  return transport.request<DisconnectGithubResult>(
    "disconnect_github_account",
    { connectorId, force },
  );
}

export function searchGithubIssues({
  owner,
  repo,
  query,
  connectorId = null,
  projectId = null,
  maxResults = 25,
}: SearchGithubIssuesParams): Promise<GithubIssueSummary[]> {
  return transport.request<GithubIssueSummary[]>("search_github_issues", {
    owner,
    repo,
    query,
    connectorId,
    projectId,
    maxResults,
  });
}

export function getGithubIssue({
  owner,
  repo,
  issueNumber,
  connectorId = null,
  projectId = null,
}: GetGithubIssueParams): Promise<GithubIssueDetail> {
  return transport.request<GithubIssueDetail>("get_github_issue", {
    owner,
    repo,
    issueNumber,
    connectorId,
    projectId,
  });
}

export function getGithubIssueSubtasks({
  owner,
  repo,
  issueNumber,
  connectorId = null,
  projectId = null,
}: GetGithubIssueParams): Promise<GithubIssueSummary[]> {
  return transport.request<GithubIssueSummary[]>("get_github_issue_subtasks", {
    owner,
    repo,
    issueNumber,
    connectorId,
    projectId,
  });
}

export function listSlackAccounts(): Promise<SlackAccountStatus[]> {
  return transport.request<SlackAccountStatus[]>("list_slack_accounts");
}

export function connectSlackMcp({
  clientId = null,
  clientSecret = null,
  redirectUri = null,
}: ConnectSlackMcpParams = {}): Promise<SlackAccountStatus> {
  return transport.request<SlackAccountStatus>("connect_slack_mcp", {
    clientId,
    clientSecret,
    redirectUri,
  });
}

export function disconnectSlackAccount(
  connectorId: string,
  force: boolean | null = false,
): Promise<DisconnectSlackResult> {
  return transport.request<DisconnectSlackResult>("disconnect_slack_account", {
    connectorId,
    force,
  });
}

export function listLlmModels(): Promise<LlmModelInfo[]> {
  return transport.request<LlmModelInfo[]>("list_llm_models");
}

export function downloadLlmModel(modelId: string): Promise<void> {
  return transport.request<void>("download_llm_model", { modelId });
}

export function cancelLlmDownload(modelId: string): Promise<void> {
  return transport.request<void>("cancel_llm_download", { modelId });
}

export function deleteLlmModel(modelId: string): Promise<void> {
  return transport.request<void>("delete_llm_model", { modelId });
}

export function generateBranchTitle(
  title: string,
  description = "",
): Promise<string> {
  return transport.request<string>("generate_branch_title", {
    title,
    description,
  });
}

export function listLlmUsageLogs(
  limit: number | null = 30,
): Promise<LlmUsageLog[]> {
  return transport.request<LlmUsageLog[]>("list_llm_usage_logs", { limit });
}

export function clearLlmUsageLogs(): Promise<void> {
  return transport.request<void>("clear_llm_usage_logs");
}
