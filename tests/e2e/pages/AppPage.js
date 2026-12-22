import {
  clearCalls,
  emitTauriEvent,
  failCommand,
  getCalls,
  getMockState,
  installTauriMock,
  overrideCommand,
  setDialogResult,
} from "../helpers/tauriMock.js";
import { SidebarComponent } from "./components/SidebarComponent.js";
import { TitleBarComponent } from "./components/TitleBarComponent.js";
import { StatusFooterComponent } from "./components/StatusFooterComponent.js";
import { TaskHeaderComponent } from "./components/TaskHeaderComponent.js";
import { TaskTabBarComponent } from "./components/TaskTabBarComponent.js";
import { ToastBannerComponent } from "./components/ToastBannerComponent.js";
import { AgentApprovalDialog } from "./dialogs/AgentApprovalDialog.js";
import { ConfirmDialogs } from "./dialogs/ConfirmDialogs.js";
import { CreateTaskDialog } from "./dialogs/CreateTaskDialog.js";
import { GithubReconnectDialog } from "./dialogs/GithubReconnectDialog.js";
import { LocalIpcApprovalDialog } from "./dialogs/LocalIpcApprovalDialog.js";
import { PrCodeReviewModal } from "./dialogs/PrCodeReviewModal.js";
import { SettingsDialog } from "./dialogs/SettingsDialog.js";
import { RightSidebarDrawer } from "./drawers/RightSidebarDrawer.js";
import { IssuesView } from "./views/IssuesView.js";
import { IssueSpecsView } from "./views/IssueSpecsView.js";
import { OrchestratorView } from "./views/OrchestratorView.js";
import { PersonasView } from "./views/PersonasView.js";
import { ProjectPageView } from "./views/ProjectPageView.js";
import { ProjectsView } from "./views/ProjectsView.js";
import { ProjectWorkflowsView } from "./views/ProjectWorkflowsView.js";
import { TaskTimelineView } from "./views/TaskTimelineView.js";
import { TerminalView } from "./views/TerminalView.js";

export class AppPage {
  constructor(page) {
    this.page = page;
    this._consoleErrorsAllowed = false;
    this.titleBar = new TitleBarComponent(page);
    this.sidebar = new SidebarComponent(page);
    this.footer = new StatusFooterComponent(page);
    this.toast = new ToastBannerComponent(page);
    this.taskHeader = new TaskHeaderComponent(page);
    this.taskTabs = new TaskTabBarComponent(page);
    this.timeline = new TaskTimelineView(page);
    this.terminal = new TerminalView(page);
    this.projects = new ProjectsView(page);
    this.projectPage = new ProjectPageView(page);
    this.workflows = new ProjectWorkflowsView(page);
    this.issues = new IssuesView(page);
    this.issueSpecs = new IssueSpecsView(page);
    this.orchestrator = new OrchestratorView(page);
    this.personas = new PersonasView(page);
    this.drawer = new RightSidebarDrawer(page);
    this.agentApprovalDialog = new AgentApprovalDialog(page);
    this.createTaskDialog = new CreateTaskDialog(page);
    this.settingsDialog = new SettingsDialog(page);
    this.githubReconnectDialog = new GithubReconnectDialog(page);
    this.localIpcApprovalDialog = new LocalIpcApprovalDialog(page);
    this.prCodeReviewModal = new PrCodeReviewModal(page);
    this.confirmDialog = new ConfirmDialogs(page);
  }

  allowConsoleErrors() {
    this._consoleErrorsAllowed = true;
  }

  async boot(seed, options = {}) {
    await installTauriMock(this.page, seed);
    if (options.beforeGoto) {
      await options.beforeGoto(this.page);
    }
    await this.page.goto("/");
  }

  async emitEvent(eventName, payload) {
    await emitTauriEvent(this.page, eventName, payload);
  }

  async getCalls(command) {
    return getCalls(this.page, command);
  }

  async clearCalls() {
    await clearCalls(this.page);
  }

  async failCommand(command, message, options) {
    await failCommand(this.page, command, message, options);
  }

  async overrideCommand(command, handlerOrValue) {
    await overrideCommand(this.page, command, handlerOrValue);
  }

  async getMockState() {
    return getMockState(this.page);
  }

  async setDialogResult(result) {
    await setDialogResult(this.page, result);
  }

  pageHeading(name) {
    return this.page.getByRole("heading", { level: 1, name });
  }

  async navigateToView(view, params = {}) {
    await this.page.evaluate(
      ({ targetView, targetParams }) => {
        globalThis.__SF_E2E__?.navigate?.({
          view: targetView,
          params: targetParams,
        });
      },
      { targetView: view, targetParams: params },
    );
  }

  async openAtlassianIssues() {
    await this.navigateToView("issues");
  }

  async openGithubIssues() {
    await this.navigateToView("github-issues");
  }
}
