// @ts-check
import { transport } from "../transport/index.js";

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
 * @returns {Promise<IssueSpec[]>}
 */
export function listIssueSpecs() {
  return transport.request("list_issue_specs");
}

/**
 * @param {IssueSpecInput} input
 * @returns {Promise<IssueSpec>}
 */
export function createIssueSpec(input) {
  return transport.request("create_issue_spec", { input });
}

/**
 * @param {number} id
 * @param {IssueSpecInput} input
 * @returns {Promise<IssueSpec>}
 */
export function updateIssueSpec(id, input) {
  return transport.request("update_issue_spec", { id, input });
}

/**
 * @param {number} id
 * @returns {Promise<boolean>}
 */
export function deleteIssueSpec(id) {
  return transport.request("delete_issue_spec", { id });
}

/**
 * @param {{
 *   requestId: string,
 *   specId: number,
 *   userDescription: string,
 *   previousDraft?: GeneratedIssueDraft | null,
 *   feedback?: string | null,
 * }} params
 * @returns {Promise<GeneratedIssueDraft>}
 */
export function generateIssueDraft({
  requestId,
  specId,
  userDescription,
  previousDraft = null,
  feedback = null,
}) {
  return transport.request("generate_issue_draft", {
    requestId,
    specId,
    userDescription,
    previousDraft,
    feedback,
  });
}

/**
 * @param {{
 *   requestId: string,
 *   specId: number,
 *   issueKey: string,
 *   currentTitle: string,
 *   currentDescription: string,
 *   previousDraft?: GeneratedIssueDraft | null,
 *   feedback?: string | null,
 * }} params
 * @returns {Promise<RefinedIssueDraft>}
 */
export function refineIssueDraft({
  requestId,
  specId,
  issueKey,
  currentTitle,
  currentDescription,
  previousDraft = null,
  feedback = null,
}) {
  return transport.request("refine_issue_draft", {
    requestId,
    specId,
    issueKey,
    currentTitle,
    currentDescription,
    previousDraft,
    feedback,
  });
}

/**
 * @param {string} requestId
 * @returns {Promise<boolean>}
 */
export function cancelIssueDraft(requestId) {
  return transport.request("cancel_issue_draft", { requestId });
}

/**
 * @returns {Promise<JiraProject[]>}
 */
export function listAtlassianProjects() {
  return transport.request("list_atlassian_projects");
}

/**
 * @param {string} projectKey
 * @returns {Promise<JiraIssueType[]>}
 */
export function listAtlassianIssueTypes(projectKey) {
  return transport.request("list_atlassian_issue_types", { projectKey });
}

/**
 * @param {{
 *   projectKey: string,
 *   issueTypeName: string,
 *   summary: string,
 *   description: string,
 *   labels?: string[],
 * }} params
 * @returns {Promise<CreatedJiraIssue>}
 */
export function createAtlassianIssue({
  projectKey,
  issueTypeName,
  summary,
  description,
  labels = [],
}) {
  return transport.request("create_atlassian_issue", {
    projectKey,
    issueTypeName,
    summary,
    description,
    labels,
  });
}

/**
 * @param {{
 *   projectKey: string,
 *   issueTypeName: string,
 *   summary: string,
 *   description: string,
 *   labels?: string[],
 *   subtasks: SubtaskDraft[],
 * }} params
 * @returns {Promise<CreatedJiraIssueWithSubtasks>}
 */
export function createAtlassianIssueWithSubtasks({
  projectKey,
  issueTypeName,
  summary,
  description,
  labels = [],
  subtasks = [],
}) {
  return transport.request("create_atlassian_issue_with_subtasks", {
    projectKey,
    issueTypeName,
    summary,
    description,
    labels,
    subtasks,
  });
}

/**
 * @param {{
 *   owner: string,
 *   repo: string,
 *   title: string,
 *   body: string,
 *   labels?: string[],
 *   connectorId?: string | null,
 *   projectId?: number | null,
 * }} params
 * @returns {Promise<CreatedGithubIssue>}
 */
export function createGithubIssue({
  owner,
  repo,
  title,
  body,
  labels = [],
  connectorId = null,
  projectId = null,
}) {
  return transport.request("create_github_issue", {
    owner,
    repo,
    title,
    body,
    labels,
    connectorId,
    projectId,
  });
}

/**
 * @param {{
 *   owner: string,
 *   repo: string,
 *   title: string,
 *   body: string,
 *   labels?: string[],
 *   subtasks: SubtaskDraft[],
 *   connectorId?: string | null,
 *   projectId?: number | null,
 * }} params
 * @returns {Promise<CreatedGithubIssueWithSubtasks>}
 */
export function createGithubIssueWithSubtasks({
  owner,
  repo,
  title,
  body,
  labels = [],
  subtasks = [],
  connectorId = null,
  projectId = null,
}) {
  return transport.request("create_github_issue_with_subtasks", {
    owner,
    repo,
    title,
    body,
    labels,
    subtasks,
    connectorId,
    projectId,
  });
}

/**
 * @param {{
 *   issueKey: string,
 *   summary: string,
 *   description: string,
 * }} params
 * @returns {Promise<UpdatedJiraIssue>}
 */
export function updateAtlassianIssueContent({
  issueKey,
  summary,
  description,
}) {
  return transport.request("update_atlassian_issue_content", {
    issueKey,
    summary,
    description,
  });
}

/**
 * @param {{
 *   owner: string,
 *   repo: string,
 *   issueNumber: number,
 *   title: string,
 *   body: string,
 *   connectorId?: string | null,
 *   projectId?: number | null,
 * }} params
 * @returns {Promise<UpdatedGithubIssue>}
 */
export function updateGithubIssueContent({
  owner,
  repo,
  issueNumber,
  title,
  body,
  connectorId = null,
  projectId = null,
}) {
  return transport.request("update_github_issue_content", {
    owner,
    repo,
    issueNumber,
    title,
    body,
    connectorId,
    projectId,
  });
}
