export class SidebarComponent {
  constructor(page) {
    this.page = page;
    this.root = page.locator("aside[aria-label='Task sidebar']");
    this.brand = this.root.getByText("KlingKrunk");
    this.backButton = this.root.getByRole("button", {
      name: "Go back",
      exact: true,
    });
    this.forwardButton = this.root.getByRole("button", {
      name: "Go forward",
      exact: true,
    });
    this.activeTasksCount = this.root.getByTestId("active-tasks-count");
    this.emptyStateMessage = this.root.getByText("No tasks yet");
    this.loadingMessage = this.root.getByText("Loading tasks...");
    this.newTaskButton = this.root
      .getByRole("button", { name: "New task", exact: true })
      .first();

    this.projectsButton = this.root.getByRole("button", { name: /^Projects/ });
    this.issueSpecsButton = this.root.getByRole("button", {
      name: /^Issue Specs/,
    });
    this.atlassianIssuesButton = this.root.getByRole("button", {
      name: "Atlassian Issues",
    });
    this.githubIssuesButton = this.root.getByRole("button", {
      name: "GitHub Issues",
    });
    this.settingsButton = this.root.getByRole("button", {
      name: "Settings",
      exact: true,
    });
    this.archivedToggle = this.root.getByRole("button", { name: /^Archived/ });
  }

  get atlassianStatusIndicator() {
    return this.atlassianIssuesButton.getByTestId("connector-status");
  }

  get githubStatusIndicator() {
    return this.githubIssuesButton.getByTestId("connector-status");
  }

  taskItem(issueKey) {
    return this.root.locator(
      `[data-testid='task-item'][data-issue-key='${issueKey}']`,
    );
  }

  archivedTaskItem(issueKey) {
    return this.root.locator(
      `[data-testid='archived-task-item'][data-issue-key='${issueKey}']`,
    );
  }

  async goBack() {
    await this.backButton.click();
  }

  async goForward() {
    await this.forwardButton.click();
  }

  async openNewTask() {
    await this.newTaskButton.click();
  }

  async selectTask(issueKey) {
    await this.taskItem(issueKey).click();
  }

  async toggleArchivedSection() {
    await this.archivedToggle.click();
  }

  async selectArchivedTask(issueKey) {
    await this.archivedTaskItem(issueKey).click();
  }

  async openProjects() {
    await this.projectsButton.click();
  }

  async openIssueSpecs() {
    await this.issueSpecsButton.click();
  }

  async openAtlassianIssues() {
    await this.atlassianIssuesButton.click();
  }

  async openGithubIssues() {
    await this.githubIssuesButton.click();
  }

  async openSettings() {
    await this.settingsButton.click();
  }
}
