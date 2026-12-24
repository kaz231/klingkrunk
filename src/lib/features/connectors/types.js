// @ts-check

export const CONNECTOR_STATUS = Object.freeze({
  CONNECTED: "connected",
});

/**
 * @param {{ status?: string | null } | null | undefined} connector
 * @returns {boolean}
 */
export function isConnectorConnected(connector) {
  return connector?.status === CONNECTOR_STATUS.CONNECTED;
}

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
 * @typedef {Object} LlmModelInfo
 * @property {string} id
 * @property {string} name
 * @property {string} description
 * @property {string} filename
 * @property {number} expectedSizeBytes
 * @property {string} sha256
 * @property {"installed" | "downloading" | "not_installed" | string} status
 * @property {number | null} installedBytes
 * @property {number} downloadedBytes
 * @property {number} totalBytes
 * @property {string} localPath
 */

/**
 * @typedef {Object} LlmUsageLog
 * @property {number} id
 * @property {string} modelId
 * @property {string} taskType
 * @property {boolean} coldLoad
 * @property {number} modelLoadMs
 * @property {number} inferenceMs
 * @property {number} totalMs
 * @property {number} promptChars
 * @property {number | null} promptTokens
 * @property {number | null} completionTokens
 * @property {string | null} outputText
 * @property {string | null} error
 * @property {string} createdAt
 */

/**
 * @typedef {Object} LlmDownloadProgressEvent
 * @property {string} modelId
 * @property {string} modelName
 * @property {"downloading" | "verifying" | "completed" | "cancelled" | "error" | string} status
 * @property {number} downloadedBytes
 * @property {number} totalBytes
 * @property {string | null} error
 */

/**
 * @typedef {Object} GithubCredentialsExpiredEvent
 * @property {string | null} connectorId
 * @property {string | null} accountName
 * @property {string} error
 */
