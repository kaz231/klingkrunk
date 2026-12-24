import {
  PULL_SYNC_ERROR_KIND,
  addProject,
  detectProjectTechnologies,
  getGitInfo,
  getProjectPullStatus,
  listProjectLocalBranches,
  listProjects,
  openProjectFolder,
  pullProjectBranch as pullProjectBranchApi,
  removeProject,
  renameProject,
  setProjectGithubAccount,
  setProjectIssueSource,
  setProjectJiraJql,
  setProjectOrchestratorSettings,
  setProjectSlackAccount,
  switchProjectBranch as switchProjectBranchApi,
} from "../api/projects.js";
import { openDirectoryDialog } from "../desktop/system.js";
import { ProjectName } from "../projectName.js";

/**
 * Create a reactive store managing projects, per-project git/tech metadata,
 * per-task git info, and project connector bindings.
 *
 * @param {Object} [deps]
 * @param {() => Promise<void> | void} [deps.onGithubAccountsChanged]
 * @param {() => Promise<void> | void} [deps.onSlackAccountsChanged]
 * @param {(message: string) => void} [deps.onOpenFolderError]
 * @param {(projectId: number, opts?: { resetActive?: boolean }) => void} [deps.onClearProjectTabs]
 * @param {(project: import("../api/projects.js").Project) => void} [deps.onProjectRenamed]
 * @param {(options?: import("../desktop/system.js").OpenDirectoryDialogOptions) => Promise<string | null>} [deps.openDirectoryDialog]
 * @param {(path: string) => Promise<void>} [deps.openProjectFolder]
 */
export function createProjectsStore(deps = {}) {
  const pickDirectory = deps.openDirectoryDialog ?? openDirectoryDialog;
  const openFolderFn = deps.openProjectFolder ?? openProjectFolder;
  let projects = $state([]);
  let projectErrorMsg = $state("");
  let gitInfoByProject = $state({});
  let localBranchesByProject = $state({});
  let pullStatusByProject = $state({});
  let checkingPullStatusByProject = $state({});
  let techInfoByProject = $state({});
  let gitInfoByTask = $state({});

  let initialized = false;
  let disposed = false;
  let epoch = 0;
  let projectsListReqSeq = 0;
  const projectGitSeqById = Object.create(null);
  const projectBranchesSeqById = Object.create(null);
  const projectPullStatusSeqById = Object.create(null);
  const projectTechSeqById = Object.create(null);
  const taskGitSeqById = Object.create(null);
  const assignGithubSeqByProjectId = Object.create(null);
  const assignSlackSeqByProjectId = Object.create(null);
  const assignIssueSourceSeqByProjectId = Object.create(null);
  const assignJiraJqlSeqByProjectId = Object.create(null);
  const orchestratorSettingsSeqByProjectId = Object.create(null);
  const renameSeqByProjectId = Object.create(null);

  function setProjects(list) {
    if (disposed) return;
    projectsListReqSeq += 1;
    projects = list;
  }

  function setProjectErrorMsg(msg = "") {
    if (disposed) return;
    projectErrorMsg = msg;
  }

  function getTaskGitInfo(taskId) {
    return taskId ? (gitInfoByTask[taskId] ?? null) : null;
  }

  function clearTaskGitInfo(taskId) {
    if (disposed || !taskId) return;
    taskGitSeqById[taskId] = (taskGitSeqById[taskId] ?? 0) + 1;
    if (!(taskId in gitInfoByTask)) return;
    const { [taskId]: _, ...restGit } = gitInfoByTask;
    gitInfoByTask = restGit;
  }

  async function refreshProjectGitInfo(project) {
    if (disposed || !project) return;
    const reqEpoch = epoch;
    const reqSeq = (projectGitSeqById[project.id] ?? 0) + 1;
    projectGitSeqById[project.id] = reqSeq;
    try {
      const info = await getGitInfo(project.path);
      if (
        disposed ||
        reqEpoch !== epoch ||
        projectGitSeqById[project.id] !== reqSeq
      ) {
        return;
      }
      gitInfoByProject = {
        ...gitInfoByProject,
        [project.id]: info,
      };
    } catch (err) {
      if (
        disposed ||
        reqEpoch !== epoch ||
        projectGitSeqById[project.id] !== reqSeq
      ) {
        return;
      }
      console.warn(
        `Failed to refresh git info for project ${project.id}:`,
        err,
      );
    }
  }

  async function refreshProjectLocalBranches(project) {
    if (disposed || !project?.id) return [];
    const reqEpoch = epoch;
    const reqSeq = (projectBranchesSeqById[project.id] ?? 0) + 1;
    projectBranchesSeqById[project.id] = reqSeq;
    try {
      const branches = await listProjectLocalBranches(project.id);
      if (
        disposed ||
        reqEpoch !== epoch ||
        projectBranchesSeqById[project.id] !== reqSeq
      ) {
        return [];
      }
      localBranchesByProject = {
        ...localBranchesByProject,
        [project.id]: branches,
      };
      return branches;
    } catch (err) {
      if (
        disposed ||
        reqEpoch !== epoch ||
        projectBranchesSeqById[project.id] !== reqSeq
      ) {
        return [];
      }
      console.warn(
        `Failed to list local branches for project ${project.id}:`,
        err,
      );
      return [];
    }
  }

  async function refreshProjectPullStatus(project) {
    if (disposed || !project?.id) return null;
    const reqEpoch = epoch;
    const reqSeq = (projectPullStatusSeqById[project.id] ?? 0) + 1;
    projectPullStatusSeqById[project.id] = reqSeq;
    checkingPullStatusByProject = {
      ...checkingPullStatusByProject,
      [project.id]: true,
    };
    try {
      const status = await getProjectPullStatus(project.id);
      if (
        disposed ||
        reqEpoch !== epoch ||
        projectPullStatusSeqById[project.id] !== reqSeq
      ) {
        return null;
      }
      pullStatusByProject = {
        ...pullStatusByProject,
        [project.id]: status,
      };
      return status;
    } catch (err) {
      if (
        disposed ||
        reqEpoch !== epoch ||
        projectPullStatusSeqById[project.id] !== reqSeq
      ) {
        return null;
      }
      console.warn(
        `Failed to check pull status for project ${project.id}:`,
        err,
      );
      const message = err instanceof Error ? err.message : String(err);
      pullStatusByProject = {
        ...pullStatusByProject,
        [project.id]: {
          has_uncommitted_changes: false,
          uncommitted_files: [],
          behind_count: 0,
          sync_error_kind: PULL_SYNC_ERROR_KIND.FETCH_ERROR,
          sync_error: message || "Failed to check branch sync status.",
        },
      };
      return null;
    } finally {
      if (
        !disposed &&
        reqEpoch === epoch &&
        projectPullStatusSeqById[project.id] === reqSeq
      ) {
        const { [project.id]: _, ...restChecking } =
          checkingPullStatusByProject;
        checkingPullStatusByProject = restChecking;
      }
    }
  }

  async function refreshProjectGitControls(project) {
    if (disposed || !project?.id) return;
    await Promise.all([
      refreshProjectLocalBranches(project),
      refreshProjectPullStatus(project),
    ]);
  }

  async function switchProjectBranch(project, branch) {
    if (disposed || !project?.id) return;
    const reqEpoch = epoch;
    await switchProjectBranchApi(project.id, branch);
    if (disposed || reqEpoch !== epoch) return;
    await Promise.all([
      refreshProjectGitInfo(project),
      refreshProjectGitControls(project),
    ]);
  }

  async function pullProjectBranch(project) {
    if (disposed || !project?.id) return "";
    const reqEpoch = epoch;
    try {
      const output = await pullProjectBranchApi(project.id);
      if (disposed || reqEpoch !== epoch) return "";
      await Promise.all([
        refreshProjectGitInfo(project),
        refreshProjectGitControls(project),
      ]);
      return output;
    } catch (err) {
      if (!disposed && reqEpoch === epoch) {
        await refreshProjectPullStatus(project);
      }
      throw err;
    }
  }

  async function refreshProjectTechInfo(project) {
    if (disposed || !project) return;
    const reqEpoch = epoch;
    const reqSeq = (projectTechSeqById[project.id] ?? 0) + 1;
    projectTechSeqById[project.id] = reqSeq;
    try {
      const info = await detectProjectTechnologies(project.path);
      if (
        disposed ||
        reqEpoch !== epoch ||
        projectTechSeqById[project.id] !== reqSeq
      ) {
        return;
      }
      techInfoByProject = {
        ...techInfoByProject,
        [project.id]: info,
      };
    } catch (err) {
      if (
        disposed ||
        reqEpoch !== epoch ||
        projectTechSeqById[project.id] !== reqSeq
      ) {
        return;
      }
      console.warn(
        `Failed to detect technologies for project ${project.id}:`,
        err,
      );
    }
  }

  async function refreshAllProjectsMeta(list = projects) {
    if (disposed) return;
    const reqEpoch = epoch;
    await Promise.all([
      ...list.map((p) => refreshProjectGitInfo(p)),
      ...list.map((p) => refreshProjectTechInfo(p)),
    ]);
    if (disposed || reqEpoch !== epoch) return;
  }

  async function refreshTaskGitInfo(task) {
    if (disposed || !task || task.archived_at || !task.worktree_path) return;
    const reqEpoch = epoch;
    const reqSeq = (taskGitSeqById[task.id] ?? 0) + 1;
    taskGitSeqById[task.id] = reqSeq;
    try {
      const info = await getGitInfo(task.worktree_path);
      if (
        disposed ||
        reqEpoch !== epoch ||
        taskGitSeqById[task.id] !== reqSeq
      ) {
        return;
      }
      gitInfoByTask = {
        ...gitInfoByTask,
        [task.id]: info,
      };
    } catch (err) {
      if (
        disposed ||
        reqEpoch !== epoch ||
        taskGitSeqById[task.id] !== reqSeq
      ) {
        return;
      }
      console.warn(`Failed to refresh git info for task ${task.id}:`, err);
    }
  }

  async function loadProjects() {
    if (disposed) return [];
    const reqEpoch = epoch;
    const reqSeq = ++projectsListReqSeq;
    try {
      const list = await listProjects();
      if (disposed || reqEpoch !== epoch || reqSeq !== projectsListReqSeq) {
        return [];
      }
      projects = list;
      return list;
    } catch (err) {
      if (disposed || reqEpoch !== epoch || reqSeq !== projectsListReqSeq) {
        return [];
      }
      throw err;
    }
  }

  async function handleAddProject() {
    if (disposed) return null;
    const reqEpoch = epoch;
    projectErrorMsg = "";
    try {
      const selectedPath = await pickDirectory({
        title: "Select Project Folder",
      });
      if (disposed || reqEpoch !== epoch) return null;

      if (!selectedPath) {
        return null;
      }

      const project = await addProject(selectedPath);
      if (disposed || reqEpoch !== epoch) return null;
      projectsListReqSeq += 1;
      projects = [project, ...projects.filter((p) => p.id !== project.id)];
      refreshProjectGitInfo(project);
      refreshProjectTechInfo(project);
      return project;
    } catch (err) {
      if (disposed || reqEpoch !== epoch) return null;
      projectErrorMsg = String(err);
      return null;
    }
  }

  async function handleRemoveProject(projectId) {
    if (disposed) return { ok: false, error: "" };
    const reqEpoch = epoch;
    projectErrorMsg = "";
    try {
      await removeProject(projectId);
      if (disposed || reqEpoch !== epoch) return { ok: false, error: "" };
      projectsListReqSeq += 1;
      assignGithubSeqByProjectId[projectId] =
        (assignGithubSeqByProjectId[projectId] ?? 0) + 1;
      assignSlackSeqByProjectId[projectId] =
        (assignSlackSeqByProjectId[projectId] ?? 0) + 1;
      assignIssueSourceSeqByProjectId[projectId] =
        (assignIssueSourceSeqByProjectId[projectId] ?? 0) + 1;
      assignJiraJqlSeqByProjectId[projectId] =
        (assignJiraJqlSeqByProjectId[projectId] ?? 0) + 1;
      renameSeqByProjectId[projectId] =
        (renameSeqByProjectId[projectId] ?? 0) + 1;
      projectBranchesSeqById[projectId] =
        (projectBranchesSeqById[projectId] ?? 0) + 1;
      projectPullStatusSeqById[projectId] =
        (projectPullStatusSeqById[projectId] ?? 0) + 1;
      const { [projectId]: _b, ...restBranches } = localBranchesByProject;
      localBranchesByProject = restBranches;
      const { [projectId]: _p, ...restPullStatus } = pullStatusByProject;
      pullStatusByProject = restPullStatus;
      const { [projectId]: _c, ...restChecking } = checkingPullStatusByProject;
      checkingPullStatusByProject = restChecking;
      projects = projects.filter((p) => p.id !== projectId);
      deps.onClearProjectTabs?.(projectId, { resetActive: true });
      return { ok: true };
    } catch (err) {
      if (disposed || reqEpoch !== epoch) return { ok: false, error: "" };
      const message = err instanceof Error ? err.message : String(err);
      projectErrorMsg = String(err);
      return { ok: false, error: message };
    }
  }

  async function handleAssignGithubAccount(projectId, connectorId) {
    if (disposed) return null;
    const reqEpoch = epoch;
    const reqSeq = (assignGithubSeqByProjectId[projectId] =
      (assignGithubSeqByProjectId[projectId] ?? 0) + 1);
    try {
      const updated = await setProjectGithubAccount(
        projectId,
        connectorId || null,
      );
      if (
        disposed ||
        reqEpoch !== epoch ||
        assignGithubSeqByProjectId[projectId] !== reqSeq
      ) {
        return null;
      }
      projectsListReqSeq += 1;
      projects = projects.map((p) =>
        p.id === projectId
          ? {
              ...p,
              github_connector_id:
                updated?.github_connector_id !== undefined
                  ? updated.github_connector_id
                  : connectorId || null,
            }
          : p,
      );
      await deps.onGithubAccountsChanged?.();
      if (
        disposed ||
        reqEpoch !== epoch ||
        assignGithubSeqByProjectId[projectId] !== reqSeq
      ) {
        return null;
      }
      projectErrorMsg = "";
      return { ok: true };
    } catch (err) {
      if (
        disposed ||
        reqEpoch !== epoch ||
        assignGithubSeqByProjectId[projectId] !== reqSeq
      ) {
        return null;
      }
      const message = err instanceof Error ? err.message : String(err);
      projectErrorMsg = String(err);
      return { ok: false, error: message };
    }
  }

  async function handleAssignSlackAccount(projectId, connectorId) {
    if (disposed) return null;
    const reqEpoch = epoch;
    const reqSeq = (assignSlackSeqByProjectId[projectId] =
      (assignSlackSeqByProjectId[projectId] ?? 0) + 1);
    try {
      const updated = await setProjectSlackAccount(
        projectId,
        connectorId || null,
      );
      if (
        disposed ||
        reqEpoch !== epoch ||
        assignSlackSeqByProjectId[projectId] !== reqSeq
      ) {
        return null;
      }
      projectsListReqSeq += 1;
      projects = projects.map((p) =>
        p.id === projectId
          ? {
              ...p,
              slack_connector_id:
                updated?.slack_connector_id !== undefined
                  ? updated.slack_connector_id
                  : connectorId || null,
            }
          : p,
      );
      await deps.onSlackAccountsChanged?.();
      if (
        disposed ||
        reqEpoch !== epoch ||
        assignSlackSeqByProjectId[projectId] !== reqSeq
      ) {
        return null;
      }
      projectErrorMsg = "";
      return { ok: true };
    } catch (err) {
      if (
        disposed ||
        reqEpoch !== epoch ||
        assignSlackSeqByProjectId[projectId] !== reqSeq
      ) {
        return null;
      }
      const message = err instanceof Error ? err.message : String(err);
      projectErrorMsg = String(err);
      return { ok: false, error: message };
    }
  }

  async function handleSetIssueSource(projectId, issueSource) {
    if (disposed) return null;
    const reqEpoch = epoch;
    const reqSeq = (assignIssueSourceSeqByProjectId[projectId] =
      (assignIssueSourceSeqByProjectId[projectId] ?? 0) + 1);
    try {
      const updated = await setProjectIssueSource(projectId, issueSource);
      if (
        disposed ||
        reqEpoch !== epoch ||
        assignIssueSourceSeqByProjectId[projectId] !== reqSeq
      ) {
        return null;
      }
      projectsListReqSeq += 1;
      projects = projects.map((p) =>
        p.id === projectId
          ? {
              ...p,
              issue_source:
                updated?.issue_source !== undefined
                  ? updated.issue_source
                  : issueSource,
            }
          : p,
      );
      return updated ?? null;
    } catch (err) {
      if (
        disposed ||
        reqEpoch !== epoch ||
        assignIssueSourceSeqByProjectId[projectId] !== reqSeq
      ) {
        return null;
      }
      throw err;
    }
  }

  async function handleSetJiraJql(projectId, jiraJql) {
    if (disposed) return null;
    const reqEpoch = epoch;
    const reqSeq = (assignJiraJqlSeqByProjectId[projectId] =
      (assignJiraJqlSeqByProjectId[projectId] ?? 0) + 1);
    const normalizedFallback =
      typeof jiraJql === "string" && jiraJql.trim() ? jiraJql.trim() : null;
    try {
      const updated = await setProjectJiraJql(projectId, jiraJql);
      if (
        disposed ||
        reqEpoch !== epoch ||
        assignJiraJqlSeqByProjectId[projectId] !== reqSeq
      ) {
        return null;
      }
      projectsListReqSeq += 1;
      projects = projects.map((p) =>
        p.id === projectId
          ? {
              ...p,
              jira_jql:
                updated?.jira_jql !== undefined
                  ? updated.jira_jql
                  : normalizedFallback,
            }
          : p,
      );
      return updated ?? null;
    } catch (err) {
      if (
        disposed ||
        reqEpoch !== epoch ||
        assignJiraJqlSeqByProjectId[projectId] !== reqSeq
      ) {
        return null;
      }
      throw err;
    }
  }

  async function handleSetOrchestratorSettings(
    projectId,
    { agentId, model, workflowId },
  ) {
    if (disposed) return null;
    const reqEpoch = epoch;
    const reqSeq = (orchestratorSettingsSeqByProjectId[projectId] =
      (orchestratorSettingsSeqByProjectId[projectId] ?? 0) + 1);
    try {
      const updated = await setProjectOrchestratorSettings(projectId, {
        agentId,
        model,
        workflowId,
      });
      if (
        disposed ||
        reqEpoch !== epoch ||
        orchestratorSettingsSeqByProjectId[projectId] !== reqSeq
      ) {
        return null;
      }
      projectsListReqSeq += 1;
      projects = projects.map((p) =>
        p.id === projectId
          ? {
              ...p,
              ...(updated && typeof updated === "object"
                ? updated
                : {
                    orchestrator_agent_id: agentId,
                    orchestrator_model: model,
                    orchestrator_workflow_id: workflowId ?? null,
                  }),
            }
          : p,
      );
      return updated ?? null;
    } catch (err) {
      if (
        disposed ||
        reqEpoch !== epoch ||
        orchestratorSettingsSeqByProjectId[projectId] !== reqSeq
      ) {
        return null;
      }
      throw err;
    }
  }

  async function handleRenameProject(projectId, name) {
    if (disposed) return null;
    const reqEpoch = epoch;
    const reqSeq = (renameSeqByProjectId[projectId] =
      (renameSeqByProjectId[projectId] ?? 0) + 1);
    const trimmedName = ProjectName.normalize(name);
    try {
      const updated = await renameProject(projectId, trimmedName);
      if (
        disposed ||
        reqEpoch !== epoch ||
        renameSeqByProjectId[projectId] !== reqSeq
      ) {
        return null;
      }
      projectsListReqSeq += 1;
      let renamedProject = updated ?? null;
      projects = projects.map((p) => {
        if (p.id !== projectId) return p;
        const nextProject = {
          ...p,
          ...(updated && typeof updated === "object" ? updated : {}),
          name: ProjectName.parse(updated?.name) ?? trimmedName,
        };
        renamedProject = nextProject;
        return nextProject;
      });
      if (renamedProject) {
        deps.onProjectRenamed?.(renamedProject);
      }
      return renamedProject;
    } catch (err) {
      if (
        disposed ||
        reqEpoch !== epoch ||
        renameSeqByProjectId[projectId] !== reqSeq
      ) {
        return null;
      }
      throw err;
    }
  }

  async function openFolder(path) {
    if (disposed) return;
    const reqEpoch = epoch;
    try {
      await openFolderFn(path);
      if (disposed || reqEpoch !== epoch) return;
    } catch (err) {
      if (disposed || reqEpoch !== epoch) return;
      deps.onOpenFolderError?.(String(err));
    }
  }

  function dispose() {
    disposed = true;
    epoch += 1;
    initialized = false;
  }

  function init() {
    if (initialized) return dispose;
    initialized = true;
    disposed = false;
    epoch += 1;
    return dispose;
  }

  return {
    get projects() {
      return projects;
    },
    get projectErrorMsg() {
      return projectErrorMsg;
    },
    get gitInfoByProject() {
      return gitInfoByProject;
    },
    get localBranchesByProject() {
      return localBranchesByProject;
    },
    get pullStatusByProject() {
      return pullStatusByProject;
    },
    get checkingPullStatusByProject() {
      return checkingPullStatusByProject;
    },
    get techInfoByProject() {
      return techInfoByProject;
    },
    get gitInfoByTask() {
      return gitInfoByTask;
    },
    setProjects,
    setProjectErrorMsg,
    getTaskGitInfo,
    clearTaskGitInfo,
    loadProjects,
    refreshProjectGitInfo,
    refreshProjectLocalBranches,
    refreshProjectPullStatus,
    refreshProjectGitControls,
    switchProjectBranch,
    pullProjectBranch,
    refreshProjectTechInfo,
    refreshAllProjectsMeta,
    refreshTaskGitInfo,
    handleAddProject,
    handleRemoveProject,
    handleAssignGithubAccount,
    handleAssignSlackAccount,
    handleSetIssueSource,
    handleSetJiraJql,
    handleSetOrchestratorSettings,
    handleRenameProject,
    openFolder,
    init,
    dispose,
  };
}
