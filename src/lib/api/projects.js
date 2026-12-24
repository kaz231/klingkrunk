// @ts-check
import { transport } from "../transport/index.js";
import { ProjectName } from "../projectName.js";

/**
 * @typedef {Object} Project
 * @property {number} id
 * @property {string} name
 * @property {string} path
 * @property {"jira" | "github"} [issue_source]
 * @property {string | null} [jira_jql]
 * @property {string | null} github_connector_id
 * @property {string | null} slack_connector_id
 * @property {string} [orchestrator_agent_id]
 * @property {string} [orchestrator_model]
 * @property {number | null} [orchestrator_workflow_id]
 * @property {string} updated_at
 * @property {string} created_at
 */

/**
 * @typedef {Object} GitInfo
 * @property {boolean} is_repo
 * @property {string | null} branch
 * @property {boolean} is_detached
 */

export const PULL_SYNC_ERROR_KIND = Object.freeze({
  DETACHED_HEAD: "detached_head",
  MISSING_UPSTREAM: "missing_upstream",
  FETCH_ERROR: "fetch_error",
});

/**
 * @typedef {"detached_head" | "missing_upstream" | "fetch_error"} PullSyncErrorKind
 */

/**
 * @typedef {Object} PullStatus
 * @property {boolean} has_uncommitted_changes
 * @property {string[]} uncommitted_files
 * @property {number} [behind_count]
 * @property {PullSyncErrorKind | null} [sync_error_kind]
 * @property {string | null} [sync_error]
 */

/**
 * @typedef {Object} JsScriptEntry
 * @property {string} name
 * @property {string} command
 */

/**
 * @typedef {Object} JsInstallTarget
 * @property {string} cwd
 * @property {string | null} name
 * @property {string} package_manager
 */

/**
 * @typedef {Object} JsPackageInfo
 * @property {string} cwd
 * @property {string | null} name
 * @property {string} package_manager
 * @property {JsScriptEntry[]} scripts
 */

/**
 * @typedef {Object} JavascriptTechInfo
 * @property {boolean} detected
 * @property {string} primary_package_manager
 * @property {JsPackageInfo[]} packages
 * @property {JsInstallTarget[]} install_targets
 */

/**
 * @typedef {Object} MakefileInfo
 * @property {string} cwd
 * @property {string} filename
 * @property {string[]} targets
 */

/**
 * @typedef {Object} GoTechInfo
 * @property {boolean} detected
 * @property {MakefileInfo[]} makefiles
 */

/**
 * @typedef {Object} ProjectTechnologies
 * @property {JavascriptTechInfo | null} javascript
 * @property {GoTechInfo | null} [go]
 */

/**
 * @typedef {Object} ProjectGithubRepo
 * @property {number} project_id
 * @property {string} project_name
 * @property {string} owner
 * @property {string} repo
 * @property {string} full_name
 * @property {string | null} github_connector_id
 */

/**
 * @typedef {Object} PrTemplateInfo
 * @property {string} name
 * @property {string} relative_path
 */

/**
 * @typedef {Object} ProjectFileContent
 * @property {string} relative_path
 * @property {string} content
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
 * @typedef {{
 *   name: string,
 *   relative_path: string,
 *   filename: string,
 * }} GithubWorkflowInfo
 */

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
