export const CONNECTOR_STATUS = Object.freeze({
  CONNECTED: "connected",
} as const);

export function isConnectorConnected(
  connector: { status?: string | null } | null | undefined,
): boolean {
  return connector?.status === CONNECTOR_STATUS.CONNECTED;
}

export interface AtlassianSite {
  id: string;
  name: string;
  url: string;
}

export interface ConnectorStatus {
  id: string;
  provider: string;
  endpoint: string;
  status: string;
  account_name: string | null;
  account_email: string | null;
  tenant_id: string | null;
  tenant_name: string | null;
  tenant_url: string | null;
  sites: AtlassianSite[];
  last_error: string | null;
  updated_at: string | null;
}

export interface JiraIssueSummary {
  key: string;
  summary: string;
  status: string | null;
  priority: string | null;
  issue_type: string | null;
  assignee: string | null;
  updated: string | null;
  url: string | null;
  parent_key?: string | null;
  is_subtask?: boolean;
  subtask_count?: number;
  subtasks?: JiraIssueSummary[];
}

export interface JiraComment {
  author: string | null;
  created: string | null;
  body: string;
}

export interface JiraIssueDetail {
  key: string;
  summary: string;
  status: string | null;
  priority: string | null;
  issue_type: string | null;
  assignee: string | null;
  reporter: string | null;
  labels: string[];
  created: string | null;
  updated: string | null;
  description: string;
  comments: JiraComment[];
  url: string | null;
}

export interface GithubAccountStatus {
  id: string;
  provider: string;
  endpoint: string;
  status: string;
  account_name: string | null;
  account_email: string | null;
  account_id: string | null;
  scope: string | null;
  client_id: string | null;
  assigned_project_count: number;
  last_error: string | null;
  updated_at: string | null;
}

export interface GithubDeviceFlowStart {
  device_code: string;
  user_code: string;
  verification_uri: string;
  expires_in: number;
  interval: number;
  client_id: string;
}

export type GithubDeviceFlowPollStatus =
  "pending" | "slow_down" | "connected" | "expired" | "denied" | "error";

export interface GithubDeviceFlowPollResult {
  status: GithubDeviceFlowPollStatus;
  interval: number | null;
  account: GithubAccountStatus | null;
  error: string | null;
}

export interface DisconnectGithubResult {
  disconnected: boolean;
  affected_projects: number;
  connector_id: string;
}

export interface GithubSubIssuesSummary {
  total: number;
  completed: number;
  percent_completed: number;
}

export interface GithubIssueSummary {
  key: string;
  number: number;
  repo: string;
  summary: string;
  status: string | null;
  priority: string | null;
  issue_type: string | null;
  assignee: string | null;
  labels: string[];
  updated: string | null;
  url: string | null;
  parent_key?: string | null;
  parent_number?: number | null;
  sub_issues_summary?: GithubSubIssuesSummary | null;
}

export interface GithubComment {
  author: string | null;
  created: string | null;
  body: string;
}

export interface GithubIssueDetail {
  key: string;
  number: number;
  repo: string;
  summary: string;
  status: string | null;
  priority: string | null;
  issue_type: string | null;
  assignee: string | null;
  reporter: string | null;
  labels: string[];
  created: string | null;
  updated: string | null;
  description: string;
  comments: GithubComment[];
  url: string | null;
  parent_key?: string | null;
  parent_number?: number | null;
  sub_issues_summary?: GithubSubIssuesSummary | null;
}

export interface SlackAccountStatus {
  id: string;
  provider: string;
  endpoint: string;
  status: string;
  account_name: string | null;
  account_id: string | null;
  workspace_id: string | null;
  workspace_name: string | null;
  workspace_url: string | null;
  scope: string | null;
  client_id: string | null;
  assigned_project_count: number;
  last_error: string | null;
  updated_at: string | null;
}

export interface DisconnectSlackResult {
  disconnected: boolean;
  requires_confirmation: boolean;
  assigned_project_count: number;
}

export interface LlmModelInfo {
  id: string;
  name: string;
  description: string;
  filename: string;
  expectedSizeBytes: number;
  sha256: string;
  status: "installed" | "downloading" | "not_installed" | (string & {});
  installedBytes: number | null;
  downloadedBytes: number;
  totalBytes: number;
  localPath: string;
}

export interface LlmUsageLog {
  id: number;
  modelId: string;
  taskType: string;
  coldLoad: boolean;
  modelLoadMs: number;
  inferenceMs: number;
  totalMs: number;
  promptChars: number;
  promptTokens: number | null;
  completionTokens: number | null;
  outputText: string | null;
  error: string | null;
  createdAt: string;
}

export interface LlmDownloadProgressEvent {
  modelId: string;
  modelName: string;
  status:
    | "downloading"
    | "verifying"
    | "completed"
    | "cancelled"
    | "error"
    | (string & {});
  downloadedBytes: number;
  totalBytes: number;
  error: string | null;
}

export interface GithubCredentialsExpiredEvent {
  connectorId: string | null;
  accountName: string | null;
  error: string;
}
