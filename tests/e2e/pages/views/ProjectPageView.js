export class ProjectPageView {
  constructor(page) {
    this.page = page;
    this.root = page.getByTestId("project-page");
    this.header = this.root.locator("header");
    this.backToProjectsButton = this.header.getByRole("button", {
      name: "Back to projects",
      exact: true,
    });
    this.openWorkflowsButton = this.header.getByRole("button", {
      name: "Open Workflows",
      exact: true,
    });
    this.nameValue = this.header.getByTestId("project-page-name");
    this.openGithubButton = this.header.getByRole("button", {
      name: "Open GitHub repository",
      exact: true,
    });
    this.githubError = this.header.getByTestId("project-github-error");
    this.pathValue = this.header.getByTestId("project-page-path");
    this.openVscodeButton = this.header.getByRole("button", {
      name: "Open in VS Code",
      exact: true,
    });
    this.vscodeError = this.header.getByTestId("project-vscode-error");
    this.branchValue = this.header.getByTestId("project-page-branch");
    this.branchMenu = this.header.getByTestId("project-page-branch-menu");
    this.branchOptions = this.branchMenu.getByRole("menuitemradio");
    this.pullButton = this.header.getByTestId("project-page-pull-branch");
    this.syncButton = this.pullButton;
    this.syncIcon = this.header.getByTestId("project-page-sync-icon");
    this.pullWrapper = this.header.getByTestId("project-page-pull-wrapper");
    this.syncTooltip = this.header.getByTestId("project-page-sync-tooltip");
    this.pullWarningTooltip = this.syncTooltip;
    this.gitError = this.header.getByTestId("project-git-error");
    this.actionsTrigger = this.header.getByTestId("project-actions-trigger");
    this.actionsMenu = this.header.getByTestId("project-actions-menu");
    this.deleteActionItem = this.actionsMenu.getByTestId(
      "project-action-delete",
    );
    this.deleteError = this.header.getByTestId("project-delete-error");
    this.overviewPanel = this.root.getByTestId("project-overview-panel");
    this.issuesPanel = this.root.getByTestId("project-issues-panel");
    this.issuesList = this.issuesPanel.getByTestId("project-issues-list");
    this.issueItems = this.issuesPanel.getByTestId("project-issue-item");
    this.issueSubtaskLists = this.issuesPanel.getByTestId(
      "project-issue-subtasks",
    );
    this.issuesAssignedToMeCheckbox = this.issuesPanel.getByRole("checkbox", {
      name: "Assigned to me",
    });
    this.issuesLoading = this.issuesPanel.getByTestId("project-issues-loading");
    this.issuesEmpty = this.issuesPanel.getByTestId("project-issues-empty");
    this.issuesDisconnected = this.issuesPanel.getByTestId(
      "project-issues-disconnected",
    );
    this.issuesNoRepo = this.issuesPanel.getByTestId("project-issues-no-repo");
    this.issuesError = this.issuesPanel.getByTestId("project-issues-error");
    this.issuesOrchestratorError = this.issuesPanel.getByTestId(
      "project-issues-orchestrator-error",
    );
    this.issueDetailDrawer = this.issuesPanel.getByTestId(
      "project-issue-detail-drawer",
    );
    this.issueDetailLoading = this.issueDetailDrawer.getByTestId(
      "project-issue-detail-loading",
    );
    this.issueDetailError = this.issueDetailDrawer.getByTestId(
      "project-issue-detail-error",
    );
    this.issueDetailRetryButton = this.issueDetailDrawer.getByTestId(
      "project-issue-detail-retry",
    );
    this.issueDetailContent = this.issueDetailDrawer.getByTestId(
      "project-issue-detail-content",
    );
    this.issueDetailCloseButton = this.issueDetailDrawer.getByRole("button", {
      name: "Close issue details",
    });
    this.specsPanel = this.root.getByTestId("project-specs-panel");
    this.specsList = this.specsPanel.getByTestId("project-specs-list");
    this.specsItems = this.specsPanel.getByTestId("project-spec-item");
    this.specsEmpty = this.specsPanel.getByTestId("project-specs-empty");
    this.specsError = this.specsPanel.getByTestId("project-specs-error");
    this.specsNewButton = this.specsPanel.getByTestId(
      "project-specs-new-button",
    );
    this.specsEmptyNewButton = this.specsPanel.getByTestId(
      "project-specs-empty-new-button",
    );
    this.specEditorBackButton = this.specsPanel.getByTestId(
      "project-spec-editor-back",
    );
    this.specTitleInput = this.specsPanel.getByLabel("Spec Title");
    this.specProjectSelect = this.specsPanel.getByLabel("KlingKrunk Project");
    this.specJiraHostingButton = this.specsPanel.getByRole("button", {
      name: /Jira \(Atlassian MCP\)/,
    });
    this.specGithubHostingButton = this.specsPanel.getByRole("button", {
      name: /GitHub \(GitHub MCP\)/,
    });
    this.specGithubRepoInput = this.specsPanel.getByLabel(/GitHub Repository/);
    this.specJiraProjectField = this.specsPanel.getByLabel("Jira Project");
    this.specJiraIssueTypeField = this.specsPanel.getByLabel(/Issue Type/);
    this.specCreateButton = this.specsPanel.getByRole("button", {
      name: "Create Spec",
    });
    this.specSaveChangesButton = this.specsPanel.getByRole("button", {
      name: "Save Changes",
    });
    this.specDeleteDialog = page.getByTestId("project-spec-delete-dialog");
    this.specDeleteConfirmButton = this.specDeleteDialog.getByTestId(
      "project-spec-delete-confirm",
    );
    this.specDeleteCancelButton = this.specDeleteDialog.getByRole("button", {
      name: "Cancel",
    });
    this.notesPanel = this.root.getByTestId("project-notes-panel");
    this.notesList = this.notesPanel.getByTestId("project-notes-list");
    this.noteItems = this.notesPanel.getByTestId("project-note-item");
    this.notesEmpty = this.notesPanel.getByTestId("project-notes-empty");
    this.notesError = this.notesPanel.getByTestId("project-notes-error");
    this.notesNewButton = this.notesPanel.getByTestId(
      "project-notes-new-button",
    );
    this.noteDrawer = this.root.getByTestId("project-note-drawer");
    this.noteDrawerMarkdownView = this.noteDrawer.getByTestId(
      "project-note-drawer-markdown-view",
    );
    this.noteDrawerEmptyContent = this.noteDrawer.getByTestId(
      "project-note-drawer-empty-content",
    );
    this.noteDrawerEditButton = this.noteDrawer.getByTestId(
      "project-note-drawer-edit-button",
    );
    this.noteDrawerCloseButton = this.noteDrawer.getByRole("button", {
      name: "Close note drawer",
    });
    this.noteDrawerError = this.noteDrawer.getByTestId(
      "project-note-drawer-error",
    );
    this.noteEditorTextarea = this.noteDrawer.getByTestId(
      "project-note-editor-textarea",
    );
    this.noteEditorSaveButton = this.noteDrawer.getByTestId(
      "project-note-editor-save",
    );
    this.noteEditorCancelButton = this.noteDrawer.getByTestId(
      "project-note-editor-cancel",
    );
    this.noteDeleteDialog = page.getByTestId("project-note-delete-dialog");
    this.noteDeleteConfirmButton = this.noteDeleteDialog.getByTestId(
      "project-note-delete-confirm",
    );
    this.noteDeleteCancelButton = this.noteDeleteDialog.getByRole("button", {
      name: "Cancel",
    });
    this.archivedPanel = this.root.getByTestId("project-archived-panel");
    this.settingsPanel = this.root.getByTestId("project-settings-panel");
    this.projectNameInput = this.settingsPanel.getByTestId(
      "project-settings-name-input",
    );
    this.projectNameSaveButton = this.settingsPanel.getByTestId(
      "project-settings-name-save",
    );
    this.projectNameError = this.settingsPanel.getByTestId(
      "project-settings-name-error",
    );
    this.issueSourceSelect = this.settingsPanel.getByTestId(
      "project-page-issue-source",
    );
    this.issueSourceError = this.settingsPanel.getByTestId(
      "project-issue-source-error",
    );
    this.jiraJqlInput = this.settingsPanel.getByTestId(
      "project-settings-jira-jql",
    );
    this.jiraJqlSaveButton = this.settingsPanel.getByTestId(
      "project-settings-jira-jql-save",
    );
    this.jiraJqlError = this.settingsPanel.getByTestId(
      "project-settings-jira-jql-error",
    );
    this.orchestratorSettingsSection = this.settingsPanel.getByTestId(
      "project-settings-orchestrator-section",
    );
    this.orchestratorModelSelect = this.settingsPanel.getByTestId(
      "project-settings-orchestrator-model",
    );
    this.orchestratorWorkflowSelect = this.settingsPanel.getByTestId(
      "project-settings-orchestrator-workflow",
    );
    this.orchestratorSettingsError = this.settingsPanel.getByTestId(
      "project-settings-orchestrator-error",
    );
    this.githubAccountSelect = this.settingsPanel.getByTestId(
      "project-settings-github-select",
    );
    this.slackWorkspaceSelect = this.settingsPanel.getByTestId(
      "project-settings-slack-select",
    );
    this.connectorSelects = this.settingsPanel.locator(
      '[data-testid="project-settings-github-select"], [data-testid="project-settings-slack-select"]',
    );
    this.connectorError = this.settingsPanel.getByTestId(
      "project-settings-connector-error",
    );
    this.connectGithubButton = this.settingsPanel.getByTestId(
      "project-settings-connect-github",
    );
    this.connectSlackButton = this.settingsPanel.getByTestId(
      "project-settings-connect-slack",
    );
    this.archivedList = this.archivedPanel.getByTestId("project-archived-list");
    this.archivedItems = this.archivedPanel.getByTestId(
      "archived-project-item",
    );
    this.archivedEmpty = this.archivedPanel.getByTestId(
      "project-archived-empty",
    );
    this.archivedError = this.archivedPanel.getByTestId(
      "project-archived-error",
    );
    this.tablist = this.root.getByRole("tablist", { name: "Project tabs" });
    this.overviewTab = this.tablist.getByRole("tab", { name: "Overview" });
    this.issuesTab = this.tablist.getByRole("tab", { name: "Issues" });
    this.specsTab = this.tablist.getByRole("tab", { name: "Specs" });
    this.notesTab = this.tablist.getByRole("tab", { name: "Notes" });
    this.archivedTab = this.tablist.getByRole("tab", { name: "Archived" });
    this.settingsTab = this.tablist.getByRole("tab", { name: "Settings" });
    this.newTabButton = this.tablist.getByTestId("project-new-tab-trigger");
    this.newTabMenu = page.getByTestId("project-new-tab-menu");
    this.newTabTerminalMenuItem = this.newTabMenu.getByRole("menuitem", {
      name: "Terminal",
    });
    this.newTabIssueMenuItem = this.newTabMenu.getByRole("menuitem", {
      name: /Issue/,
    });
    this.issueSubmenu = page.getByTestId("project-new-tab-issue-submenu");
    this.newSpecMenuItem = this.issueSubmenu.getByRole("menuitem", {
      name: "New spec",
    });
    this.issueSpecPanels = this.root.getByTestId("project-issue-spec-panel");
    this.newSpecPanel = this.root.getByTestId("project-new-spec-panel");
    this.newSpecTitleInput = this.newSpecPanel.getByLabel("Spec Title");
    this.newSpecProjectSelect =
      this.newSpecPanel.getByLabel("KlingKrunk Project");
    this.newSpecJiraHostingButton = this.newSpecPanel.getByRole("button", {
      name: /Jira \(Atlassian MCP\)/,
    });
    this.newSpecGithubHostingButton = this.newSpecPanel.getByRole("button", {
      name: /GitHub \(GitHub MCP\)/,
    });
    this.newSpecGithubRepoInput =
      this.newSpecPanel.getByLabel(/GitHub Repository/);
    this.newSpecLabelsInput = this.newSpecPanel.getByLabel(/Labels/);
    this.newSpecCreateButton = this.newSpecPanel.getByRole("button", {
      name: "Create Spec",
    });
    this.newSpecCancelButton = this.newSpecPanel.getByRole("button", {
      name: "Cancel",
    });
    this.newSpecErrorAlert = this.newSpecPanel.getByRole("alert");
    this.refineDialog = page.getByTestId("refine-issue-dialog");
    this.refineSpecSelect = this.refineDialog.getByTestId(
      "refine-issue-spec-select",
    );
    this.refineSubmitButton = this.refineDialog.getByTestId(
      "refine-issue-submit",
    );
    this.refineCancelButton = this.refineDialog.getByTestId(
      "refine-issue-cancel",
    );
    this.refineNoSpecsError = this.refineDialog.getByTestId(
      "refine-issue-no-specs-error",
    );
    this.refineMcpError = this.refineDialog.getByTestId(
      "refine-issue-mcp-error",
    );
    this.refineError = this.refineDialog.getByTestId("refine-issue-error");
  }

  heading(projectName) {
    return this.header.getByRole("heading", { level: 1, name: projectName });
  }

  tab(name) {
    return this.tablist.getByRole("tab", { name });
  }

  issueSpecTabIcon(name) {
    return this.tab(name).getByTestId("issue-spec-tab-icon");
  }

  closeTabButton(tabName) {
    return this.tablist.getByRole("button", { name: `Close ${tabName} tab` });
  }

  async backToProjects() {
    await this.backToProjectsButton.click();
  }

  async openWorkflows() {
    await this.openWorkflowsButton.click();
  }

  async openFolder() {
    await this.pathValue.click();
  }

  async openInVscode() {
    await this.openVscodeButton.click();
  }

  async openGithubRepo() {
    await this.openGithubButton.click();
  }

  async selectIssueSource(source) {
    await this.issueSourceSelect.selectOption(source);
  }

  branchOption(branch) {
    return this.branchMenu.getByRole("menuitemradio", {
      name: branch,
      exact: true,
    });
  }

  async openBranchMenu() {
    await this.branchValue.click();
  }

  async selectBranch(branch) {
    await this.openBranchMenu();
    await this.branchOption(branch).click();
  }

  async pullBranch() {
    await this.pullButton.click();
  }

  async selectOverview() {
    await this.overviewTab.click();
  }

  async selectIssues() {
    await this.issuesTab.click();
  }

  async selectSpecs() {
    await this.specsTab.click();
  }

  async selectNotes() {
    await this.notesTab.click();
  }

  async selectArchived() {
    await this.archivedTab.click();
  }

  async selectSettings() {
    await this.settingsTab.click();
  }

  async selectGithubAccount(value) {
    await this.githubAccountSelect.selectOption(value);
  }

  async saveJiraJql(jql) {
    await this.jiraJqlInput.fill(jql);
    await this.jiraJqlSaveButton.click();
  }

  async renameProject(name) {
    await this.projectNameInput.fill(name);
    await this.projectNameSaveButton.click();
  }

  async selectSlackWorkspace(value) {
    await this.slackWorkspaceSelect.selectOption(value);
  }

  async clickConnectGithubInSettings() {
    await this.connectGithubButton.click();
  }

  async clickConnectSlackInSettings() {
    await this.connectSlackButton.click();
  }

  async openActionsMenu() {
    await this.actionsTrigger.click();
  }

  async deleteProject() {
    await this.openActionsMenu();
    await this.deleteActionItem.click();
  }

  specItem(title) {
    return this.specsPanel.getByTestId("project-spec-item").filter({
      has: this.page.getByTestId("project-spec-title").getByText(title, {
        exact: true,
      }),
    });
  }

  specItemTitle(title) {
    return this.specItem(title).getByTestId("project-spec-title");
  }

  specItemAgent(title) {
    return this.specItem(title).getByTestId("project-spec-agent");
  }

  async openSpecOptions(title) {
    await this.specItem(title)
      .getByTestId("project-spec-actions-trigger")
      .click();
  }

  specOptionMenuItem(title, actionName) {
    return this.specItem(title)
      .getByTestId("project-spec-actions-menu")
      .getByRole("menuitem", { name: actionName, exact: true });
  }

  async clickSpecOption(title, actionName) {
    await this.openSpecOptions(title);
    await this.specOptionMenuItem(title, actionName).click();
  }

  archivedItem(issueKey) {
    return this.archivedPanel.locator(
      `[data-testid="archived-project-item"][data-issue-key="${issueKey}"]`,
    );
  }

  async openArchivedWorkflow(issueKey) {
    await this.archivedItem(issueKey)
      .getByRole("button", { name: "Open Workflow" })
      .click();
  }

  async retryArchivedLoad() {
    await this.archivedError.getByRole("button", { name: "Retry" }).click();
  }

  issueItem(issueKey) {
    return this.issuesPanel.locator(
      `[data-testid="project-issue-item"][data-issue-key="${issueKey}"]`,
    );
  }

  issueLink(issueKey) {
    return this.issueItem(issueKey).getByTestId("project-issue-link");
  }

  issueSubtaskCount(issueKey) {
    return this.issueItem(issueKey).getByTestId("project-issue-subtask-count");
  }

  issueRunOrchestratorButton(issueKey) {
    return this.issueItem(issueKey).getByTestId(
      "project-issue-run-orchestrator",
    );
  }

  issueExpandButton(issueKey) {
    return this.issueItem(issueKey).getByTestId("project-issue-expand");
  }

  async toggleIssueSubtasks(issueKey) {
    await this.issueExpandButton(issueKey).click();
  }

  async openIssueDetail(issueKey) {
    await this.issueItem(issueKey).getByTestId("project-issue-title").click();
  }

  async openIssueWorkflow(issueKey) {
    await this.issueItem(issueKey)
      .getByRole("button", { name: "Open Workflow" })
      .click();
  }

  async runIssueWorkflow(issueKey) {
    await this.issueItem(issueKey)
      .getByRole("button", { name: "Run Workflow" })
      .click();
  }

  issueActionsTrigger(issueKey) {
    return this.issueItem(issueKey).getByTestId(
      "project-issue-actions-trigger",
    );
  }

  issueActionsMenu(issueKey) {
    return this.issueItem(issueKey).getByTestId("project-issue-actions-menu");
  }

  issueRefineButton(issueKey) {
    return this.issueItem(issueKey).getByTestId("project-issue-refine");
  }

  async refineIssue(issueKey) {
    await this.issueActionsTrigger(issueKey).click();
    await this.issueRefineButton(issueKey).click();
  }

  async retryIssuesLoad() {
    await this.issuesError.getByRole("button", { name: "Retry" }).click();
  }

  async openNewTabMenu() {
    await this.newTabButton.click();
  }

  async openIssueSubmenu() {
    await this.openNewTabMenu();
    await this.newTabIssueMenuItem.hover();
  }

  async openNewTerminalTab() {
    await this.openNewTabMenu();
    await this.newTabTerminalMenuItem.click();
  }

  async openIssueSpecTab(specTitle) {
    await this.openNewTabMenu();
    await this.newTabIssueMenuItem.click();
    await this.issueSubmenu
      .getByRole("menuitem", { name: specTitle, exact: true })
      .click();
  }

  async clickNewSpec() {
    await this.openNewTabMenu();
    await this.newTabIssueMenuItem.click();
    await this.newSpecMenuItem.click();
  }

  activeIssueSpecPanel() {
    return this.root.locator(
      '[data-testid="project-issue-spec-panel"]:not(.hidden)',
    );
  }

  async closeTerminalTab(tabName, index = 0) {
    await this.closeTabButton(tabName).nth(index).click();
  }

  noteItem(noteId) {
    return this.notesPanel.locator(
      `[data-testid="project-note-item"][data-note-id="${noteId}"]`,
    );
  }

  noteOpenButton(noteId) {
    return this.noteItem(noteId).getByTestId("project-note-open-button");
  }

  noteActionsTrigger(noteId) {
    return this.noteItem(noteId).getByTestId("project-note-actions-trigger");
  }

  async createNewNote() {
    await this.notesNewButton.click();
  }

  async openNote(noteId) {
    await this.noteOpenButton(noteId).click();
  }

  async openNoteDraftTaskMenu(noteId) {
    await this.noteActionsTrigger(noteId).click();
    await this.page.getByTestId("project-note-action-draft-task").click();
  }

  async createDraftTaskFromNote(noteId, specTitle) {
    await this.openNoteDraftTaskMenu(noteId);
    await this.page
      .getByTestId("project-note-action-draft-task-submenu")
      .getByRole("menuitem", { name: specTitle, exact: true })
      .click();
  }

  async deleteNoteWithConfirm(noteId) {
    await this.noteActionsTrigger(noteId).click();
    await this.page.getByTestId("project-note-action-delete").click();
    await this.noteDeleteConfirmButton.click();
  }
}
