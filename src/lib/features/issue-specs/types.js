// @ts-check

export const ISSUE_SPECS_PANEL_MODE = Object.freeze({
  RUN: "run",
  CREATE: "create",
  EDIT: "edit",
});

/**
 * @typedef {Object} IssueSpec
 * @property {number} id
 * @property {string} title
 * @property {number} project_id
 * @property {string} project_name
 * @property {string} project_path
 * @property {"jira" | "github"} issue_hosting
 * @property {string | null} jira_project_key
 * @property {string | null} jira_issue_type
 * @property {string | null} github_repo
 * @property {string[]} labels
 * @property {string} title_spec
 * @property {string} description_spec
 * @property {boolean} [split_subtasks]
 * @property {string} [split_prompt]
 * @property {string} agent_id
 * @property {string | null} agent_model
 * @property {string | null} agent_effort
 * @property {string} updated_at
 * @property {string} created_at
 */

/**
 * @typedef {Object} IssueSpecInput
 * @property {string} title
 * @property {number} project_id
 * @property {"jira" | "github"} issue_hosting
 * @property {string | null} [jira_project_key]
 * @property {string | null} [jira_issue_type]
 * @property {string | null} [github_repo]
 * @property {string[]} [labels]
 * @property {string} [title_spec]
 * @property {string} [description_spec]
 * @property {boolean} [split_subtasks]
 * @property {string} [split_prompt]
 * @property {string} agent_id
 * @property {string | null} [agent_model]
 * @property {string | null} [agent_effort]
 */

/**
 * @typedef {Object} SubtaskDraft
 * @property {string} title
 * @property {string} description
 */

/**
 * @typedef {Object} DraftMentionedFile
 * @property {string} name
 * @property {string} path
 * @property {string | null} [lines]
 */

/**
 * @typedef {Object} GeneratedIssueDraft
 * @property {string} title
 * @property {string} description
 * @property {SubtaskDraft[]} [subtasks]
 * @property {DraftMentionedFile[]} [files]
 */

/**
 * @typedef {Object} RefinedIssueDraft
 * @property {boolean} needs_refinement
 * @property {string} title
 * @property {string} description
 */

/**
 * @typedef {Object} UpdatedJiraIssue
 * @property {string} key
 * @property {string} summary
 * @property {string | null} url
 */

/**
 * @typedef {Object} UpdatedGithubIssue
 * @property {number} number
 * @property {string} key
 * @property {string} repo
 * @property {string} title
 * @property {string | null} url
 */

/**
 * @typedef {Object} FailedSubtaskCreation
 * @property {number} index
 * @property {string} title
 * @property {string} error
 */

/**
 * @typedef {Object} CreatedJiraIssue
 * @property {string} key
 * @property {string | null} id
 * @property {string} summary
 * @property {string | null} url
 */

/**
 * @typedef {Object} CreatedGithubIssue
 * @property {number} number
 * @property {string} key
 * @property {string} repo
 * @property {string} title
 * @property {string | null} url
 */

/**
 * @typedef {Object} CreatedJiraIssueWithSubtasks
 * @property {CreatedJiraIssue} main_issue
 * @property {CreatedJiraIssue[]} subtasks
 * @property {FailedSubtaskCreation[]} failed_subtasks
 */

/**
 * @typedef {Object} CreatedGithubIssueWithSubtasks
 * @property {CreatedGithubIssue} main_issue
 * @property {CreatedGithubIssue[]} subtasks
 * @property {FailedSubtaskCreation[]} failed_subtasks
 */

/**
 * @typedef {Object} JiraProject
 * @property {string} id
 * @property {string} key
 * @property {string} name
 */

/**
 * @typedef {Object} JiraIssueType
 * @property {string} id
 * @property {string} name
 * @property {string | null} description
 */

/**
 * @typedef {Object} IssueDraftProgressEvent
 * @property {string} request_id
 * @property {string} message
 * @property {string} kind
 */
