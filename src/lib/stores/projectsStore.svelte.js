import {
  addProject,
  detectProjectTechnologies,
  getGitInfo,
  listProjects,
  openProjectFolder,
  removeProject,
  setProjectGithubAccount,
  setProjectIssueSource,
  setProjectSlackAccount,
} from "../api/projects.js";
import { openDirectoryDialog } from "../api/system.js";

/**
 * Create a reactive store managing projects, per-project git/tech metadata,
 * per-task git info, and project connector bindings.
 *
 * @param {Object} [deps]
 * @param {() => Promise<void> | void} [deps.onGithubAccountsChanged]
 * @param {() => Promise<void> | void} [deps.onSlackAccountsChanged]
 * @param {(message: string) => void} [deps.onOpenFolderError]
 * @param {(projectId: number, opts?: { resetActive?: boolean }) => void} [deps.onClearProjectTabs]
 */
export function createProjectsStore(deps = {}) {
  let projects = $state([]);
  let projectErrorMsg = $state("");
  let gitInfoByProject = $state({});
  let techInfoByProject = $state({});
  let gitInfoByTask = $state({});

  let initialized = false;
  let disposed = false;
  let epoch = 0;
  let projectsListReqSeq = 0;
  const projectGitSeqById = Object.create(null);
  const projectTechSeqById = Object.create(null);
  const taskGitSeqById = Object.create(null);
  const assignGithubSeqByProjectId = Object.create(null);
  const assignSlackSeqByProjectId = Object.create(null);
  const assignIssueSourceSeqByProjectId = Object.create(null);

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
      const selectedPath = await openDirectoryDialog({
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
    if (disposed) return;
    const reqEpoch = epoch;
    projectErrorMsg = "";
    try {
      await removeProject(projectId);
      if (disposed || reqEpoch !== epoch) return;
      projectsListReqSeq += 1;
      assignGithubSeqByProjectId[projectId] =
        (assignGithubSeqByProjectId[projectId] ?? 0) + 1;
      assignSlackSeqByProjectId[projectId] =
        (assignSlackSeqByProjectId[projectId] ?? 0) + 1;
      assignIssueSourceSeqByProjectId[projectId] =
        (assignIssueSourceSeqByProjectId[projectId] ?? 0) + 1;
      projects = projects.filter((p) => p.id !== projectId);
      deps.onClearProjectTabs?.(projectId, { resetActive: true });
    } catch (err) {
      if (disposed || reqEpoch !== epoch) return;
      projectErrorMsg = String(err);
    }
  }

  async function handleAssignGithubAccount(projectId, connectorId) {
    if (disposed) return;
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
        return;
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
        return;
      }
    } catch (err) {
      if (
        disposed ||
        reqEpoch !== epoch ||
        assignGithubSeqByProjectId[projectId] !== reqSeq
      ) {
        return;
      }
      projectErrorMsg = String(err);
    }
  }

  async function handleAssignSlackAccount(projectId, connectorId) {
    if (disposed) return;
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
        return;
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
        return;
      }
    } catch (err) {
      if (
        disposed ||
        reqEpoch !== epoch ||
        assignSlackSeqByProjectId[projectId] !== reqSeq
      ) {
        return;
      }
      projectErrorMsg = String(err);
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

  async function openFolder(path) {
    if (disposed) return;
    const reqEpoch = epoch;
    try {
      await openProjectFolder(path);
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
    refreshProjectTechInfo,
    refreshAllProjectsMeta,
    refreshTaskGitInfo,
    handleAddProject,
    handleRemoveProject,
    handleAssignGithubAccount,
    handleAssignSlackAccount,
    handleSetIssueSource,
    openFolder,
    init,
    dispose,
  };
}
