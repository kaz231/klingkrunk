// @ts-check
/**
 * @typedef {import("./types.js").PullSyncErrorKind} PullSyncErrorKind
 * @typedef {import("./types.js").Project} Project
 * @typedef {import("./types.js").GitInfo} GitInfo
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
export {
  PULL_SYNC_ERROR_KIND,
  listProjects,
  addProject,
  removeProject,
  renameProject,
  openProjectFolder,
  openProjectInVscode,
  readProjectFile,
  openProjectFileInVscode,
  revealProjectFileInFinder,
  getGitInfo,
  detectProjectTechnologies,
  detectProjectGithubRepo,
  listProjectGithubRepos,
  listProjectPrTemplates,
  listProjectGithubWorkflows,
  fetchProjectOrigin,
  listProjectRemoteBranches,
  listProjectLocalBranches,
  getProjectPullStatus,
  switchProjectBranch,
  pullProjectBranch,
  setProjectGithubAccount,
  setProjectIssueSource,
  setProjectJiraJql,
  setProjectSlackAccount,
  setProjectOrchestratorSettings,
  listProjectIssueStatuses,
  listProjectNotes,
  createProjectNote,
  updateProjectNote,
  deleteProjectNote,
} from "./api.js";
export { createProjectsStore } from "./state/projectsStore.svelte.js";
export { createProjectIssuesController } from "./state/projectIssuesController.svelte.js";
export { ProjectName } from "./projectName.js";
export { filterProjects, stepSearchResultIndex } from "./projectSearch.js";
export {
  EMPTY_PROJECT_NOTE_PLACEHOLDER,
  PROJECT_NOTE_PREVIEW_MAX_LENGTH,
  sortProjectNotesNewestFirst,
  prepareProjectNotes,
  upsertProjectNoteInList,
  removeProjectNoteFromList,
  formatProjectNotePreview,
  buildProjectNoteMenuItems,
} from "./projectNotes.js";
export {
  PROJECT_OVERVIEW_TAB_ID,
  PROJECT_ISSUES_TAB_ID,
  PROJECT_SPECS_TAB_ID,
  PROJECT_NOTES_TAB_ID,
  PROJECT_ARCHIVED_TAB_ID,
  PROJECT_SETTINGS_TAB_ID,
  GITHUB_PROJECT_ISSUES_QUERY,
  JIRA_PROJECT_ISSUES_DEFAULT_ORDER,
  JIRA_ASSIGNED_TO_ME_CLAUSE,
  JIRA_PROJECT_ISSUES_MAX_RESULTS,
  ISSUE_ITEM_FALLBACK,
  GITHUB_ISSUE_FALLBACK,
  JIRA_ISSUE_FALLBACK,
  PROJECT_TAB_KIND,
  ARCHIVED_ITEM_FALLBACK,
  PROJECT_GIT_STATUS,
  PROJECT_SYNC_STATUS,
  formatProjectGitBranch,
  buildProjectPageInfo,
  buildLocalBranchOptions,
  buildLocalBranchMenuItems,
  formatPullWarningTooltip,
  canPullProjectBranch,
  resolveProjectSyncButtonState,
  filterArchivedTasksForProject,
  sortArchivedTasksNewestFirst,
  formatPrLinkLabel,
  formatArchivedElapsed,
  formatArchivedCost,
  formatArchivedTaskItem,
  prepareArchivedTasks,
  filterIssueSpecsForProject,
  filterMatchingIssueSpecsForProject,
  formatProjectSpecTitle,
  formatProjectSpecAgentLabel,
  buildProjectSpecItemMenuItems,
  buildProjectNewTabMenuItems,
  buildProjectActionMenuItems,
  formatSlackAccountOptionLabel,
  buildProjectExtraTabs,
  resolveIssueCreatedRedirectTabId,
  resolveProjectGithubConnector,
  extractGithubLoginFromAccountName,
  normalizeGithubIssueKey,
  isOpenGithubIssue,
  resolveProjectIssueStatusBadgeVariant,
  buildProjectIssuesRequestKey,
  buildProjectJiraIssuesRequestKey,
  composeJiraProjectJql,
  isIssueAssignedToLogin,
  findTaskForGithubIssue,
  normalizeJiraIssueKey,
  findTaskForJiraIssue,
  formatProjectGithubIssueItem,
  prepareProjectGithubIssues,
  formatProjectJiraIssueItem,
  prepareProjectJiraIssues,
  groupProjectIssues,
  toCreatedGithubIssueSummary,
  toCreatedJiraIssueSummary,
  mergeCreatedProjectIssues,
  findIndexedCreatedIssueKeys,
  mergeCachedGithubSubtasks,
  resolveGithubIssueOwnerRepo,
  prepareOrchestratorStartPayload,
  setIssueTabGenerating,
  clearIssueTabGenerating,
  enrichProjectTabs,
  resolveProjectActiveTabs,
} from "./projectPageHelpers.js";
export { default as ProjectsPanel } from "./components/ProjectsPanel.svelte";
export { default as ProjectPage } from "./components/ProjectPage.svelte";
export { default as ProjectHeader } from "./components/ProjectHeader.svelte";
export { default as ProjectGitControls } from "./components/ProjectGitControls.svelte";
export { default as ProjectArchivedTab } from "./components/ProjectArchivedTab.svelte";
export { default as ProjectIssuesTab } from "./components/ProjectIssuesTab.svelte";
export { default as ProjectIssuesList } from "./components/ProjectIssuesList.svelte";
export { default as ProjectIssueDetailDrawer } from "./components/ProjectIssueDetailDrawer.svelte";
export { default as ProjectNotesTab } from "./components/ProjectNotesTab.svelte";
export { default as ProjectNoteDrawer } from "./components/ProjectNoteDrawer.svelte";
export { default as ProjectSettingsTab } from "./components/ProjectSettingsTab.svelte";
export { default as ProjectSpecsTab } from "./components/ProjectSpecsTab.svelte";
