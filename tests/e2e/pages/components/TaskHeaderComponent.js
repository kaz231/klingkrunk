export class TaskHeaderComponent {
  constructor(page) {
    this.page = page;
    this.root = page.locator("header");
    this.title = page.getByRole("heading", { level: 1 });
    this.issueBadge = this.root.getByTestId("task-issue-badge");
    this.archivedBadge = this.root.getByText("Archived", { exact: true });
    this.toggleIssueDescriptionButton = this.root.getByRole("button", {
      name: "Toggle issue description",
    });
    this.openTerminalButton = this.root.getByRole("button", {
      name: "Open Terminal in Worktree",
    });
    this.standaloneArchiveButton = this.root.getByRole("button", {
      name: /Archive/,
    });
    this.standaloneDeleteButton = this.root.getByRole("button", {
      name: "Delete",
      exact: true,
    });
    this.prDetailsButton = page.getByTestId("timeline-pr-summary");
    this.worktreePath = this.root.getByTestId("task-worktree-path");
    this.openVscodeButton = this.root.getByRole("button", {
      name: "Open in VS Code",
      exact: true,
    });
    this.vscodeError = this.root.getByTestId("task-vscode-error");
    this.refreshIssueButton = this.root.getByRole("button", {
      name: "Refresh Issue",
    });
    this.actionsMenuTrigger = this.root.getByTestId("task-actions-trigger");
    this.actionsMenu = this.root.getByTestId("task-actions-menu");
    this.exportMenuItem = this.actionsMenu.getByRole("menuitem", {
      name: "Export",
    });
    this.exportingMenuItem = this.actionsMenu.getByRole("menuitem", {
      name: "Exporting...",
    });
    this.archiveMenuItem = this.actionsMenu.getByRole("menuitem", {
      name: "Archive",
    });
    this.archivingMenuItem = this.actionsMenu.getByRole("menuitem", {
      name: "Archiving...",
    });
    this.deleteMenuItem = this.actionsMenu.getByRole("menuitem", {
      name: "Delete",
    });
  }

  projectLink(name) {
    return this.root.getByRole("button", { name, exact: true });
  }

  async openProject(name) {
    await this.projectLink(name).click();
  }

  async openExternalIssueLink(options) {
    await this.issueBadge.click(options);
  }

  async refreshIssue() {
    await this.refreshIssueButton.click();
  }

  async openInVscode() {
    await this.openVscodeButton.click();
  }

  async openActionsMenu() {
    await this.actionsMenuTrigger.click();
  }

  async openPrDetails() {
    await this.prDetailsButton.click();
  }

  async archiveTask() {
    await this.openActionsMenu();
    await this.archiveMenuItem.click();
  }

  async exportTask() {
    await this.openActionsMenu();
    await this.exportMenuItem.click();
  }

  async deleteTask() {
    await this.openActionsMenu();
    await this.deleteMenuItem.click();
  }
}
