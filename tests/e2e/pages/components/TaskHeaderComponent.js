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
}
