export class ProjectPageView {
  constructor(page) {
    this.page = page;
    this.root = page.getByTestId("project-page");
    this.header = this.root.locator("header");
    this.backToProjectsButton = this.header.getByRole("button", {
      name: "Projects",
      exact: true,
    });
    this.openWorkflowsButton = this.header.getByRole("button", {
      name: "Open Workflows",
      exact: true,
    });
    this.openTerminalButton = this.header.getByRole("button", {
      name: "Open Terminal in Project Directory",
    });
    this.nameValue = this.header.getByTestId("project-page-name");
    this.pathValue = this.header.getByTestId("project-page-path");
    this.branchValue = this.header.getByTestId("project-page-branch");
    this.issueSourceSelect = this.header.getByTestId(
      "project-page-issue-source",
    );
    this.issueSourceError = this.header.getByTestId(
      "project-issue-source-error",
    );
    this.overviewPanel = this.root.getByTestId("project-overview-panel");
    this.tablist = this.root.getByRole("tablist", { name: "Project tabs" });
    this.overviewTab = this.tablist.getByRole("tab", { name: "Overview" });
    this.newTerminalButton = this.tablist.getByRole("button", {
      name: "New terminal tab",
    });
  }

  heading(projectName) {
    return this.header.getByRole("heading", { level: 1, name: projectName });
  }

  tab(name) {
    return this.tablist.getByRole("tab", { name });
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

  async openTerminal() {
    await this.openTerminalButton.click();
  }

  async openFolder() {
    await this.pathValue.click();
  }

  async selectIssueSource(source) {
    await this.issueSourceSelect.selectOption(source);
  }

  async selectOverview() {
    await this.overviewTab.click();
  }

  async openNewTerminalTab() {
    await this.newTerminalButton.click();
  }

  async closeTerminalTab(tabName, index = 0) {
    await this.closeTabButton(tabName).nth(index).click();
  }
}
