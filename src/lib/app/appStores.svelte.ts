import type {
  OpenDirectoryDialogOptions,
  SaveFileDialogOptions,
} from "$lib/desktop/index.js";
import {
  createApprovalsStore,
  createLocalIpcApprovalsStore,
  type ApprovalsStore,
  type LocalIpcApprovalsStore,
} from "$lib/features/approvals";
import {
  createConnectorsStore,
  type ConnectorsStore,
  type GithubCredentialsExpiredEvent,
} from "$lib/features/connectors";
import {
  createIssueSpecsStore,
  type IssueSpecsStore,
} from "$lib/features/issue-specs";
import {
  createOrchestratorsStore,
  type OrchestratorsStore,
} from "$lib/features/orchestrators";
import {
  createPersonasStore,
  type PersonasStore,
} from "$lib/features/personas";
import {
  createProjectsStore,
  resolveIssueCreatedRedirectTabId,
  type ProjectsStore,
} from "$lib/features/projects";
import {
  createTasksStore,
  type TasksSidebarTarget,
  type TasksStore,
} from "$lib/features/tasks";
import {
  createTerminalsStore,
  type TerminalsStore,
} from "$lib/features/terminals";
import { APP_VIEW } from "$lib/shared/state/appViews.js";
import type { RouterStore } from "$lib/shared/state/routerStore.svelte.js";
import type { ToastType } from "$lib/ui/patterns/ToastBanner.svelte";

export interface AppStoresDeps {
  router: RouterStore;
  onToast: (
    message: string,
    type?: ToastType,
    extra?: Record<string, unknown>,
  ) => void;
  onIssueCreated?: (created: unknown) => void;
  onIssueUpdated?: (updated: unknown) => void;
  onGithubCredentialsExpired?: (payload: GithubCredentialsExpiredEvent) => void;
  onOpenSidebar: (sidebar: TasksSidebarTarget) => void;
  onCloseSidebar: () => void;
  openDirectoryDialog?: (
    options?: OpenDirectoryDialogOptions,
  ) => Promise<string | null>;
  saveFileDialog?: (options?: SaveFileDialogOptions) => Promise<string | null>;
  openProjectFolder?: (path: string) => Promise<void>;
}

export interface AppStores {
  readonly terminalsStore: TerminalsStore;
  readonly approvalsStore: ApprovalsStore;
  readonly localIpcApprovalsStore: LocalIpcApprovalsStore;
  readonly issueSpecsStore: IssueSpecsStore;
  readonly orchestratorsStore: OrchestratorsStore;
  readonly personasStore: PersonasStore;
  readonly projectsStore: ProjectsStore;
  readonly connectorsStore: ConnectorsStore;
  readonly tasksStore: TasksStore;
  init: () => () => void;
}

/**
 * Create and wire the root application stores and return them along with an `init` lifecycle helper.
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
  saveFileDialog,
  openProjectFolder,
}: AppStoresDeps): AppStores {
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
    onToast,
    saveFileDialog,
  });

  function init(): () => void {
    const disposeProjects = projectsStore.init();
    const disposeConnectors = connectorsStore.init();
    const disposeTasks = tasksStore.init();
    const disposeApprovals = approvalsStore.init();
    const disposeLocalIpcApprovals = localIpcApprovalsStore.init();
    const disposeOrchestrators = orchestratorsStore.init();
    void issueSpecsStore.refresh();
    void personasStore.refresh();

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
