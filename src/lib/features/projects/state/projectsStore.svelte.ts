import { logger } from "$lib/transport/index.js";
import type { IssueHosting } from "$lib/shared/utils/issueHosting.js";
import {
  openDirectoryDialog,
  type OpenDirectoryDialogOptions,
} from "../../../desktop/system.js";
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
} from "../api.js";
import { ProjectName } from "../projectName.js";
import type {
  GitInfo,
  Project,
  ProjectOrchestratorSettings,
  ProjectTechnologies,
  PullStatus,
} from "../types.js";

export interface ProjectsStoreDeps {
  onGithubAccountsChanged?: () => Promise<void> | void;
  onSlackAccountsChanged?: () => Promise<void> | void;
  onOpenFolderError?: (message: string) => void;
  onClearProjectTabs?: (
    projectId: number,
    opts?: { resetActive?: boolean },
  ) => void;
  onProjectRenamed?: (project: Project) => void;
  openDirectoryDialog?: (
    options?: OpenDirectoryDialogOptions,
  ) => Promise<string | null>;
  openProjectFolder?: (path: string) => Promise<void>;
}

export interface ProjectActionResult {
  ok: boolean;
  error?: string;
}

export interface ProjectsStoreTaskInput {
  id: number;
  archived_at?: string | null;
  worktree_path?: string | null;
}

export interface ProjectsStore {
  readonly projects: Project[];
  readonly projectErrorMsg: string;
  readonly gitInfoByProject: Record<number, GitInfo>;
  readonly localBranchesByProject: Record<number, string[]>;
  readonly pullStatusByProject: Record<number, PullStatus>;
  readonly checkingPullStatusByProject: Record<number, boolean>;
  readonly techInfoByProject: Record<number, ProjectTechnologies>;
  readonly gitInfoByTask: Record<number, GitInfo>;
  setProjects: (list: Project[]) => void;
  setProjectErrorMsg: (msg?: string) => void;
  getTaskGitInfo: (taskId: number | null | undefined) => GitInfo | null;
  clearTaskGitInfo: (taskId: number | null | undefined) => void;
  loadProjects: () => Promise<Project[]>;
  refreshProjectGitInfo: (project: Project | null | undefined) => Promise<void>;
  refreshProjectLocalBranches: (
    project: Project | null | undefined,
  ) => Promise<string[]>;
  refreshProjectPullStatus: (
    project: Project | null | undefined,
  ) => Promise<PullStatus | null>;
  refreshProjectGitControls: (
    project: Project | null | undefined,
  ) => Promise<void>;
  switchProjectBranch: (
    project: Project | null | undefined,
    branch: string,
  ) => Promise<void>;
  pullProjectBranch: (project: Project | null | undefined) => Promise<string>;
  refreshProjectTechInfo: (
    project: Project | null | undefined,
  ) => Promise<void>;
  refreshAllProjectsMeta: (list?: Project[]) => Promise<void>;
  refreshTaskGitInfo: (
    task: ProjectsStoreTaskInput | null | undefined,
  ) => Promise<void>;
  handleAddProject: () => Promise<Project | null>;
  handleRemoveProject: (projectId: number) => Promise<ProjectActionResult>;
  handleAssignGithubAccount: (
    projectId: number,
    connectorId: string | null,
  ) => Promise<ProjectActionResult | null>;
  handleAssignSlackAccount: (
    projectId: number,
    connectorId: string | null,
  ) => Promise<ProjectActionResult | null>;
  handleSetIssueSource: (
    projectId: number,
    issueSource: IssueHosting,
  ) => Promise<Project | null>;
  handleSetJiraJql: (
    projectId: number,
    jiraJql: string | null,
  ) => Promise<Project | null>;
  handleSetOrchestratorSettings: (
    projectId: number,
    settings: ProjectOrchestratorSettings,
  ) => Promise<Project | null>;
  handleRenameProject: (
    projectId: number,
    name: string,
  ) => Promise<Project | null>;
  openFolder: (path: string) => Promise<void>;
  init: () => () => void;
  dispose: () => void;
}

/**
 * Create a reactive store managing projects, per-project git/tech metadata,
 * per-task git info, and project connector bindings.
 */
export function createProjectsStore(
  deps: ProjectsStoreDeps = {},
): ProjectsStore {
  const pickDirectory = deps.openDirectoryDialog ?? openDirectoryDialog;
  const openFolderFn = deps.openProjectFolder ?? openProjectFolder;
  let projects = $state<Project[]>([]);
  let projectErrorMsg = $state("");
  let gitInfoByProject = $state<Record<number, GitInfo>>({});
  let localBranchesByProject = $state<Record<number, string[]>>({});
  let pullStatusByProject = $state<Record<number, PullStatus>>({});
  let checkingPullStatusByProject = $state<Record<number, boolean>>({});
  let techInfoByProject = $state<Record<number, ProjectTechnologies>>({});
  let gitInfoByTask = $state<Record<number, GitInfo>>({});

  let initialized = false;
  let disposed = false;
  let epoch = 0;
  let projectsListReqSeq = 0;
  const projectGitSeqById: Record<number, number> = Object.create(null);
  const projectBranchesSeqById: Record<number, number> = Object.create(null);
  const projectPullStatusSeqById: Record<number, number> = Object.create(null);
  const projectTechSeqById: Record<number, number> = Object.create(null);
  const taskGitSeqById: Record<number, number> = Object.create(null);
  const assignGithubSeqByProjectId: Record<number, number> =
    Object.create(null);
  const assignSlackSeqByProjectId: Record<number, number> = Object.create(null);
  const assignIssueSourceSeqByProjectId: Record<number, number> =
    Object.create(null);
  const assignJiraJqlSeqByProjectId: Record<number, number> =
    Object.create(null);
  const orchestratorSettingsSeqByProjectId: Record<number, number> =
    Object.create(null);
  const renameSeqByProjectId: Record<number, number> = Object.create(null);

  function setProjects(list: Project[]): void {
    if (disposed) return;
    projectsListReqSeq += 1;
    projects = list;
  }

  function setProjectErrorMsg(msg = ""): void {
    if (disposed) return;
    projectErrorMsg = msg;
  }

  function getTaskGitInfo(taskId: number | null | undefined): GitInfo | null {
    return taskId ? (gitInfoByTask[taskId] ?? null) : null;
  }

  function clearTaskGitInfo(taskId: number | null | undefined): void {
    if (disposed || !taskId) return;
    taskGitSeqById[taskId] = (taskGitSeqById[taskId] ?? 0) + 1;
    if (!(taskId in gitInfoByTask)) return;
    const { [taskId]: _, ...restGit } = gitInfoByTask;
    gitInfoByTask = restGit;
  }

  async function refreshProjectGitInfo(
    project: Project | null | undefined,
  ): Promise<void> {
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
      logger.warn(
        "features.projects",
        "Failed to refresh project git info",
        { project_id: project.id },
        err,
      );
    }
  }

  async function refreshProjectLocalBranches(
    project: Project | null | undefined,
  ): Promise<string[]> {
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
      logger.warn(
        "features.projects",
        "Failed to list project local branches",
        { project_id: project.id },
        err,
      );
      return [];
    }
  }

  async function refreshProjectPullStatus(
    project: Project | null | undefined,
  ): Promise<PullStatus | null> {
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
      logger.warn(
        "features.projects",
        "Failed to check project pull status",
        { project_id: project.id },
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

  async function refreshProjectGitControls(
    project: Project | null | undefined,
  ): Promise<void> {
    if (disposed || !project?.id) return;
    await Promise.all([
      refreshProjectLocalBranches(project),
      refreshProjectPullStatus(project),
    ]);
  }

  async function switchProjectBranch(
    project: Project | null | undefined,
    branch: string,
  ): Promise<void> {
    if (disposed || !project?.id) return;
    const reqEpoch = epoch;
    await switchProjectBranchApi(project.id, branch);
    if (disposed || reqEpoch !== epoch) return;
    await Promise.all([
      refreshProjectGitInfo(project),
      refreshProjectGitControls(project),
    ]);
  }

  async function pullProjectBranch(
    project: Project | null | undefined,
  ): Promise<string> {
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

  async function refreshProjectTechInfo(
    project: Project | null | undefined,
  ): Promise<void> {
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
      logger.warn(
        "features.projects",
        "Failed to detect project technologies",
        { project_id: project.id },
        err,
      );
    }
  }

  async function refreshAllProjectsMeta(
    list: Project[] = projects,
  ): Promise<void> {
    if (disposed) return;
    const reqEpoch = epoch;
    await Promise.all([
      ...list.map((p) => refreshProjectGitInfo(p)),
      ...list.map((p) => refreshProjectTechInfo(p)),
    ]);
    if (disposed || reqEpoch !== epoch) return;
  }

  async function refreshTaskGitInfo(
    task: ProjectsStoreTaskInput | null | undefined,
  ): Promise<void> {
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
      logger.warn(
        "features.projects",
        "Failed to refresh task git info",
        { task_id: task.id },
        err,
      );
    }
  }

  async function loadProjects(): Promise<Project[]> {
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

  async function handleAddProject(): Promise<Project | null> {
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
      void refreshProjectGitInfo(project);
      void refreshProjectTechInfo(project);
      return project;
    } catch (err) {
      if (disposed || reqEpoch !== epoch) return null;
      projectErrorMsg = String(err);
      return null;
    }
  }

  async function handleRemoveProject(
    projectId: number,
  ): Promise<ProjectActionResult> {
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

  async function handleAssignGithubAccount(
    projectId: number,
    connectorId: string | null,
  ): Promise<ProjectActionResult | null> {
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

  async function handleAssignSlackAccount(
    projectId: number,
    connectorId: string | null,
  ): Promise<ProjectActionResult | null> {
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

  async function handleSetIssueSource(
    projectId: number,
    issueSource: IssueHosting,
  ): Promise<Project | null> {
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

  async function handleSetJiraJql(
    projectId: number,
    jiraJql: string | null,
  ): Promise<Project | null> {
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
    projectId: number,
    { agentId, model, workflowId }: ProjectOrchestratorSettings,
  ): Promise<Project | null> {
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

  async function handleRenameProject(
    projectId: number,
    name: string,
  ): Promise<Project | null> {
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
      let renamedProject: Project | null = updated ?? null;
      projects = projects.map((p) => {
        if (p.id !== projectId) return p;
        const nextProject: Project = {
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

  async function openFolder(path: string): Promise<void> {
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

  function dispose(): void {
    disposed = true;
    epoch += 1;
    initialized = false;
  }

  function init(): () => void {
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
