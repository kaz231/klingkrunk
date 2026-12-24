// @ts-check
import { transport } from "$lib/transport/index.js";

/**
 * @returns {Promise<import("./types.js").IssueSpec[]>}
 */
export function listIssueSpecs() {
  return transport.request("list_issue_specs");
}

/**
 * @param {import("./types.js").IssueSpecInput} input
 * @returns {Promise<import("./types.js").IssueSpec>}
 */
export function createIssueSpec(input) {
  return transport.request("create_issue_spec", { input });
}

/**
 * @param {number} id
 * @param {import("./types.js").IssueSpecInput} input
 * @returns {Promise<import("./types.js").IssueSpec>}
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
 *   previousDraft?: import("./types.js").GeneratedIssueDraft | null,
 *   feedback?: string | null,
 * }} params
 * @returns {Promise<import("./types.js").GeneratedIssueDraft>}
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
 *   previousDraft?: import("./types.js").GeneratedIssueDraft | null,
 *   feedback?: string | null,
 * }} params
 * @returns {Promise<import("./types.js").RefinedIssueDraft>}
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
 * @returns {Promise<import("./types.js").JiraProject[]>}
 */
export function listAtlassianProjects() {
  return transport.request("list_atlassian_projects");
}

/**
 * @param {string} projectKey
 * @returns {Promise<import("./types.js").JiraIssueType[]>}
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
 * @returns {Promise<import("./types.js").CreatedJiraIssue>}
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
 *   subtasks: import("./types.js").SubtaskDraft[],
 * }} params
 * @returns {Promise<import("./types.js").CreatedJiraIssueWithSubtasks>}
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
 * @returns {Promise<import("./types.js").CreatedGithubIssue>}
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
 *   subtasks: import("./types.js").SubtaskDraft[],
 *   connectorId?: string | null,
 *   projectId?: number | null,
 * }} params
 * @returns {Promise<import("./types.js").CreatedGithubIssueWithSubtasks>}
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
 * @returns {Promise<import("./types.js").UpdatedJiraIssue>}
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
 * @returns {Promise<import("./types.js").UpdatedGithubIssue>}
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
