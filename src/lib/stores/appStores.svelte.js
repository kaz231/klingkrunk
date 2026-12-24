import { APP_VIEW } from "../shared/state/appViews.js";
import { createApprovalsStore } from "./approvalsStore.svelte.js";
import { createConnectorsStore } from "./connectorsStore.svelte.js";
import { createIssueSpecsStore } from "./issueSpecsStore.svelte.js";
import { createLocalIpcApprovalsStore } from "./localIpcApprovalsStore.svelte.js";
import { createOrchestratorsStore } from "$lib/features/orchestrators";
import { createPersonasStore } from "./personasStore.svelte.js";
import {
  createProjectsStore,
  resolveIssueCreatedRedirectTabId,
} from "$lib/features/projects";
import { createTasksStore } from "$lib/features/tasks";
import { createTerminalsStore } from "$lib/features/terminals";

/**
 * Create and wire the root application stores and return them along with an `init` lifecycle helper.
 *
 * @param {Object} deps
 * @param {ReturnType<typeof import("../shared/state/routerStore.svelte.js").createRouterStore>} deps.router
 * @param {(message: string, type?: string, extra?: Record<string, unknown>) => void} deps.onToast
 * @param {(created: unknown) => void} [deps.onIssueCreated]
 * @param {(updated: unknown) => void} [deps.onIssueUpdated]
 * @param {(payload: import("../api/events.js").GithubCredentialsExpiredEvent) => void} [deps.onGithubCredentialsExpired]
 * @param {(sidebar: { type: string, stepKey?: string }) => void} deps.onOpenSidebar
 * @param {() => void} deps.onCloseSidebar
 * @param {(options?: import("../desktop/system.js").OpenDirectoryDialogOptions) => Promise<string | null>} [deps.openDirectoryDialog]
 * @param {(path: string) => Promise<void>} [deps.openProjectFolder]
 */
export function createAppStores({
  router,
  onToast,
  onIssueCreated,
  onIssueUpdated,
  onGithubCredentialsExpired,
  onOpenSidebar,
  onCloseSidebar,
  openDirectoryDialog,
  openProjectFolder,
}) {
  const terminalsStore = createTerminalsStore({
    getProjectById: (projectId) =>
      projectsStore.projects.find((p) => p.id === projectId) ?? null,
    resolveIssueCreatedRedirectTabId,
    onIssueCreated,
    onIssueUpdated,
  });
  const approvalsStore = createApprovalsStore();
  const localIpcApprovalsStore = createLocalIpcApprovalsStore();
  const issueSpecsStore = createIssueSpecsStore();
  const orchestratorsStore = createOrchestratorsStore({
    onOrchestratorArchived: (orchestrator) =>
      tasksStore.handleOrchestratorArchived(orchestrator),
    onToast,
  });
  const personasStore = createPersonasStore();
  const projectsStore = createProjectsStore({
    onGithubAccountsChanged: () => connectorsStore.loadGithubAccounts(),
    onSlackAccountsChanged: () => connectorsStore.loadSlackAccounts(),
    onOpenFolderError: (msg) => tasksStore.setErrorMsg(msg),
    onClearProjectTabs: (projectId, opts) =>
      terminalsStore.clearProjectTabs(projectId, opts),
    onProjectRenamed: (project) => {
      tasksStore.syncProjectName(project);
      issueSpecsStore.syncProjectName(project);
    },
    openDirectoryDialog,
    openProjectFolder,
  });
  const connectorsStore = createConnectorsStore({
    onProjectsRefresh: () => projectsStore.loadProjects(),
    onToast,
    onGithubCredentialsExpired,
  });
  const tasksStore = createTasksStore({
    onLoadProjects: () => projectsStore.loadProjects(),
    onRefreshProjectsMeta: (list) => projectsStore.refreshAllProjectsMeta(list),
    onRefreshTaskGitInfo: (task) => projectsStore.refreshTaskGitInfo(task),
    onClearTaskGitInfo: (taskId) => projectsStore.clearTaskGitInfo(taskId),
    onTaskAgentTerminal: (payload, task) =>
      terminalsStore.handleTaskAgentTerminal(payload, task),
    onClearTaskTabs: (taskId, opts) =>
      terminalsStore.clearTaskTabs(taskId, opts),
    onOpenTaskView: () => {
      router.navigate({
        view: APP_VIEW.TASK,
        params:
          tasksStore.selectedTaskId != null
            ? { taskId: tasksStore.selectedTaskId }
            : {},
      });
    },
    onOpenSidebar,
    onCloseSidebar,
  });

  function init() {
    const disposeProjects = projectsStore.init();
    const disposeConnectors = connectorsStore.init();
    const disposeTasks = tasksStore.init();
    const disposeApprovals = approvalsStore.init();
    const disposeLocalIpcApprovals = localIpcApprovalsStore.init();
    const disposeOrchestrators = orchestratorsStore.init();
    issueSpecsStore.refresh();
    personasStore.refresh();

    return () => {
      disposeProjects();
      disposeConnectors();
      disposeTasks();
      disposeApprovals();
      disposeLocalIpcApprovals();
      disposeOrchestrators();
      issueSpecsStore.destroy();
      personasStore.destroy();
      terminalsStore.destroy();
    };
  }

  return {
    terminalsStore,
    approvalsStore,
    localIpcApprovalsStore,
    issueSpecsStore,
    orchestratorsStore,
    personasStore,
    projectsStore,
    connectorsStore,
    tasksStore,
    init,
  };
}
