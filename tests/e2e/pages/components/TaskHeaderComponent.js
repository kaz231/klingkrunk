export class TaskHeaderComponent {
  constructor(page) {
    this.page = page;
    this.root = page.locator("header");
    this.title = page.getByRole("heading", { level: 1 });
    this.archivedBadge = this.root.getByText("Archived", { exact: true });
    this.toggleIssueDescriptionButton = page.getByRole("button", {
      name: "Toggle issue description",
    });
    this.openTerminalButton = page.getByRole("button", {
      name: "Open Terminal in Worktree",
    });
    this.prDetailsButton = page.getByRole("button", {
      name: "PR details →",
      exact: true,
    });
    this.archiveButton = page.getByRole("button", {
      name: "Archive task and remove worktree",
    });
    this.refreshIssueButton = page.getByRole("button", {
      name: "Refresh Issue",
    });
    this.deleteButton = page.getByRole("button", {
      name: "Delete",
      exact: true,
    });
  }

  projectLink(name) {
    return this.root.getByRole("button", { name, exact: true });
  }

  async openProject(name) {
    await this.projectLink(name).click();
  }

  async refreshIssue() {
    await this.refreshIssueButton.click();
  }

  async toggleIssueDescription() {
    await this.toggleIssueDescriptionButton.click();
  }

  async openTerminal() {
    await this.openTerminalButton.click();
  }

  async openPrDetails() {
    await this.prDetailsButton.click();
  }

  async archiveTask() {
    await this.archiveButton.click();
  }

  async deleteTask() {
    await this.deleteButton.click();
  }
}
