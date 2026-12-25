// @ts-check
import { transport } from "../../transport/index.js";
import { ProjectName } from "./projectName.js";
import { PULL_SYNC_ERROR_KIND } from "./types.js";

export { PULL_SYNC_ERROR_KIND };

/**
 * @typedef {import("./types.js").Project} Project
 * @typedef {import("./types.js").GitInfo} GitInfo
 * @typedef {import("./types.js").PullSyncErrorKind} PullSyncErrorKind
 * @typedef {import("./types.js").PullStatus} PullStatus
 * @typedef {import("./types.js").JsScriptEntry} JsScriptEntry
 * @typedef {import("./types.js").JsInstallTarget} JsInstallTarget
 * @typedef {import("./types.js").JsPackageInfo} JsPackageInfo
 * @typedef {import("./types.js").JavascriptTechInfo} JavascriptTechInfo
 * @typedef {import("./types.js").MakefileInfo} MakefileInfo
 * @typedef {import("./types.js").GoTechInfo} GoTechInfo
 * @typedef {import("./types.js").ProjectTechnologies} ProjectTechnologies
 * @typedef {import("./types.js").ProjectGithubRepo} ProjectGithubRepo
 * @typedef {import("./types.js").PrTemplateInfo} PrTemplateInfo
 * @typedef {import("./types.js").ProjectFileContent} ProjectFileContent
 * @typedef {import("./types.js").GithubWorkflowInfo} GithubWorkflowInfo
 * @typedef {import("./types.js").ProjectNote} ProjectNote
 */

/**
 * @returns {Promise<Project[]>}
 */
export function listProjects() {
  return transport.request("list_projects");
}

/**
 * @param {string} path
 * @returns {Promise<Project>}
 */
export function addProject(path) {
  return transport.request("add_project", { path });
}

/**
 * @param {number} id
 * @returns {Promise<void>}
 */
export function removeProject(id) {
  return transport.request("remove_project", { id });
}

/**
 * @param {number} projectId
 * @param {string} name
 * @returns {Promise<Project>}
 */
export function renameProject(projectId, name) {
  return transport.request("rename_project", {
    projectId,
    name: ProjectName.normalize(name),
  });
}

/**
 * @param {string} path
 * @returns {Promise<void>}
 */
export function openProjectFolder(path) {
  return transport.request("open_project_folder", { path });
}

/**
 * @param {string} path
 * @returns {Promise<void>}
 */
export function openProjectInVscode(path) {
  return transport.request("open_project_in_vscode", { path });
}

/**
 * @param {string} projectPath
 * @param {string} relativePath
 * @returns {Promise<ProjectFileContent>}
 */
export function readProjectFile(projectPath, relativePath) {
  return transport.request("read_project_file", { projectPath, relativePath });
}

/**
 * @param {string} projectPath
 * @param {string} relativePath
 * @returns {Promise<void>}
 */
export function openProjectFileInVscode(projectPath, relativePath) {
  return transport.request("open_project_file_in_vscode", {
    projectPath,
    relativePath,
  });
}

/**
 * @param {string} projectPath
 * @param {string} relativePath
 * @returns {Promise<void>}
 */
export function revealProjectFileInFinder(projectPath, relativePath) {
  return transport.request("reveal_project_file_in_finder", {
    projectPath,
    relativePath,
  });
}

/**
 * @param {string} path
 * @returns {Promise<GitInfo>}
 */
export function getGitInfo(path) {
  return transport.request("get_git_info", { path });
}

/**
 * @param {string} path
 * @returns {Promise<ProjectTechnologies>}
 */
export function detectProjectTechnologies(path) {
  return transport.request("detect_project_technologies", { path });
}

/**
 * @param {string} projectPath
 * @returns {Promise<[string, string] | null>}
 */
export function detectProjectGithubRepo(projectPath) {
  return transport.request("detect_project_github_repo", { projectPath });
}

/**
 * @returns {Promise<ProjectGithubRepo[]>}
 */
export function listProjectGithubRepos() {
  return transport.request("list_project_github_repos");
}

/**
 * @param {number} projectId
 * @returns {Promise<PrTemplateInfo[]>}
 */
export function listProjectPrTemplates(projectId) {
  return transport.request("list_project_pr_templates", { projectId });
}

/**
 * @param {number} projectId
 * @returns {Promise<GithubWorkflowInfo[]>}
 */
export function listProjectGithubWorkflows(projectId) {
  return transport.request("list_project_github_workflows", { projectId });
}

/**
 * @param {number} projectId
 * @returns {Promise<void>}
 */
export function fetchProjectOrigin(projectId) {
  return transport.request("fetch_project_origin", { projectId });
}

/**
 * @param {number} projectId
 * @returns {Promise<string[]>}
 */
export function listProjectRemoteBranches(projectId) {
  return transport.request("list_project_remote_branches", { projectId });
}

/**
 * @param {number} projectId
 * @returns {Promise<string[]>}
 */
export function listProjectLocalBranches(projectId) {
  return transport.request("list_project_local_branches", { projectId });
}

/**
 * @param {number} projectId
 * @returns {Promise<PullStatus>}
 */
export function getProjectPullStatus(projectId) {
  return transport.request("get_project_pull_status", { projectId });
}

/**
 * @param {number} projectId
 * @param {string} branch
 * @returns {Promise<void>}
 */
export function switchProjectBranch(projectId, branch) {
  return transport.request("switch_project_branch", { projectId, branch });
}

/**
 * @param {number} projectId
 * @returns {Promise<string>}
 */
export function pullProjectBranch(projectId) {
  return transport.request("pull_project_branch", { projectId });
}

/**
 * @param {number} projectId
 * @param {string | null} [connectorId=null]
 * @returns {Promise<Project>}
 */
export function setProjectGithubAccount(projectId, connectorId = null) {
  return transport.request("set_project_github_account", {
    projectId,
    connectorId: connectorId || null,
  });
}

/**
 * @param {number} projectId
 * @param {"jira" | "github"} issueSource
 * @returns {Promise<Project>}
 */
export function setProjectIssueSource(projectId, issueSource) {
  return transport.request("set_project_issue_source", {
    projectId,
    issueSource,
  });
}

/**
 * @param {number} projectId
 * @param {string | null} [jiraJql=null]
 * @returns {Promise<Project>}
 */
export function setProjectJiraJql(projectId, jiraJql = null) {
  const normalized = typeof jiraJql === "string" ? jiraJql.trim() : "";
  return transport.request("set_project_jira_jql", {
    projectId,
    jiraJql: normalized || null,
  });
}

/**
 * @param {number} projectId
 * @param {string | null} [connectorId=null]
 * @returns {Promise<Project>}
 */
export function setProjectSlackAccount(projectId, connectorId = null) {
  return transport.request("set_project_slack_account", {
    projectId,
    connectorId: connectorId || null,
  });
}

/**
 * @param {number} projectId
 * @param {{ agentId: string, model: string, workflowId: number | null }} settings
 * @returns {Promise<Project>}
 */
export function setProjectOrchestratorSettings(
  projectId,
  { agentId, model, workflowId },
) {
  return transport.request("set_project_orchestrator_settings", {
    projectId,
    agentId: typeof agentId === "string" ? agentId.trim() : "",
    model: typeof model === "string" ? model.trim() : "",
    workflowId: workflowId ?? null,
  });
}

/**
 * @param {number} projectId
 * @returns {Promise<string[]>}
 */
export function listProjectIssueStatuses(projectId) {
  return transport.request("list_project_issue_statuses", { projectId });
}

/**
 * @param {number} projectId
 * @returns {Promise<ProjectNote[]>}
 */
export function listProjectNotes(projectId) {
  return transport.request("list_project_notes", { projectId });
}

/**
 * @param {number} projectId
 * @param {string} [content=""]
 * @returns {Promise<ProjectNote>}
 */
export function createProjectNote(projectId, content = "") {
  return transport.request("create_project_note", {
    projectId,
    content: typeof content === "string" ? content : "",
  });
}

/**
 * @param {number} noteId
 * @param {string} [content=""]
 * @returns {Promise<ProjectNote>}
 */
export function updateProjectNote(noteId, content = "") {
  return transport.request("update_project_note", {
    noteId,
    content: typeof content === "string" ? content : "",
  });
}

/**
 * @param {number} noteId
 * @returns {Promise<void>}
 */
export function deleteProjectNote(noteId) {
  return transport.request("delete_project_note", { noteId });
}
