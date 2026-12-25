// @ts-check

export const PULL_SYNC_ERROR_KIND = Object.freeze({
  DETACHED_HEAD: "detached_head",
  MISSING_UPSTREAM: "missing_upstream",
  FETCH_ERROR: "fetch_error",
});

/**
 * @typedef {"detached_head" | "missing_upstream" | "fetch_error"} PullSyncErrorKind
 */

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
 * @typedef {{
 *   name: string,
 *   relative_path: string,
 *   filename: string,
 * }} GithubWorkflowInfo
 */

/**
 * @typedef {Object} ProjectNote
 * @property {number} id
 * @property {number} project_id
 * @property {string} content
 * @property {string} updated_at
 * @property {string} created_at
 */
