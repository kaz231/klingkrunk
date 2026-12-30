export class SidebarComponent {
  constructor(page) {
    this.page = page;
    this.root = page.locator("aside[aria-label='Task sidebar']");
    this.activeTasksCount = this.root.getByTestId("active-tasks-count");
    this.emptyStateMessage = this.root.getByText(
      "No tasks are executed right now",
    );
    this.loadingMessage = this.root.getByText("Loading tasks...");
    this.newTaskButton = this.root
      .getByRole("button", { name: "New task", exact: true })
      .first();

    this.orchestratorsSection = this.root.getByTestId(
      "sidebar-orchestrators-section",
    );
    this.activeOrchestratorsCount = this.root.getByTestId(
      "active-orchestrators-count",
    );
    this.orchestratorItems = this.root.getByTestId("sidebar-orchestrator-item");
    this.projectsSectionHeading = this.root.getByRole("heading", {
      name: "Projects",
    });
    this.projectsCount = this.root.getByTestId("projects-count");
    this.addProjectButton = this.root.getByRole("button", {
      name: "Add project",
      exact: true,
    });
    this.seeAllProjectsButton = this.root.getByTestId("projects-see-all");
    this.projectItems = this.root.getByTestId("sidebar-project-item");
    this.projectsEmptyMessage = this.root.getByText("No projects yet");
    this.issueSpecsButton = this.root.getByRole("button", {
      name: /^Issue Specs/,
    });
    this.personasButton = this.root.getByRole("button", {
      name: /^Personas/,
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
    this.taskMergeReadyTooltip = page.getByTestId("task-merge-ready-tooltip");
  }

  taskItem(issueKey) {
    return this.root.locator(
      `[data-testid='task-item'][data-issue-key='${issueKey}']`,
    );
  }

  taskMergeReadyIcon(issueKey) {
    return this.taskItem(issueKey).getByTestId("task-merge-ready-icon");
  }

  projectItem(name) {
    return this.projectItems.filter({ hasText: name });
  }

  orchestratorItem(issueKey) {
    return this.orchestratorItems.filter({ hasText: issueKey });
  }

  async selectOrchestrator(issueKey) {
    await this.orchestratorItem(issueKey).click();
  }

  async openNewTask() {
    await this.newTaskButton.click();
  }

  async selectTask(issueKey) {
    await this.taskItem(issueKey).click();
  }

  async openProjects() {
    await this.seeAllProjectsButton.click();
  }

  async openAddProject() {
    await this.addProjectButton.click();
  }

  async selectProject(name) {
    await this.projectItem(name).click();
  }

  async openIssueSpecs() {
    await this.issueSpecsButton.click();
  }

  async openPersonas() {
    await this.personasButton.click();
  }

  async openSettings() {
    await this.settingsButton.click();
  }
}
