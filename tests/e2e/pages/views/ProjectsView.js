export class ProjectsView {
  constructor(page) {
    this.page = page;
    this.main = page.locator("main");
    this.heading = page.getByRole("heading", { level: 1, name: "Projects" });
    this.emptyStateHeading = page.getByRole("heading", {
      level: 2,
      name: "No projects added yet",
    });
    this.addProjectButtons = page.getByRole("button", { name: "Add Project" });
    this.addProjectButton = this.addProjectButtons.first();
    this.javascriptBadges = page.locator("img[alt='JavaScript']");
    this.goBadges = page.locator("img[alt='Go']");
    this.connectorSelects = this.main.locator("select");
  }

  projectHeading(name) {
    return this.page.getByRole("heading", { level: 2, name });
  }

  pathButton(projectPath) {
    return this.page.getByRole("button", { name: projectPath });
  }

  removeButton(projectName) {
    return this.page.getByRole("button", {
      name: `Remove project ${projectName}`,
    });
  }

  githubAccountSelect(projectName) {
    return this.page.getByLabel(`GitHub account for ${projectName}`);
  }

  slackWorkspaceSelect(projectName) {
    return this.page.getByLabel(`Slack workspace for ${projectName}`);
  }

  openProjectButton(projectName) {
    return this.page.getByRole("button", {
      name: `Open project ${projectName}`,
    });
  }

  workflowsButton(index = 0) {
    return this.page
      .getByRole("button", { name: "Workflows", exact: true })
      .nth(index);
  }

  detachedHeadBadge(refName) {
    return this.page.locator(`[title='Detached HEAD at ${refName}']`);
  }

  async addProject() {
    await this.addProjectButton.click();
  }

  async removeProject(projectName) {
    await this.removeButton(projectName).click();
  }

  async openProjectFolder(projectPath) {
    await this.pathButton(projectPath).click();
  }

  async openProject(projectName) {
    await this.openProjectButton(projectName).click();
  }

  async openWorkflows(index = 0) {
    await this.workflowsButton(index).click();
  }

  async selectGithubAccount(projectName, value) {
    await this.githubAccountSelect(projectName).selectOption(value);
  }

  async selectSlackWorkspace(projectName, value) {
    await this.slackWorkspaceSelect(projectName).selectOption(value);
  }

  async clickConnectGithubInSettings() {
    await this.page
      .getByRole("button", { name: "Connect a GitHub account in Settings" })
      .click();
  }

  async clickConnectSlackInSettings() {
    await this.page
      .getByRole("button", { name: "Connect a Slack workspace in Settings" })
      .click();
  }
}
