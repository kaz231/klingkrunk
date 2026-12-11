export class ProjectsView {
  constructor(page) {
    this.page = page;
    this.main = page.locator("main");
    this.heading = page.getByRole("heading", { level: 1, name: "Projects" });
    this.emptyStateHeading = page.getByRole("heading", {
      level: 2,
      name: "No projects added yet",
    });
    this.grid = this.main.getByTestId("projects-grid");
    this.cards = this.main.getByTestId("project-card");
    this.addProjectButtons = this.main.getByRole("button", {
      name: "Add Project",
    });
    this.addProjectButton = this.addProjectButtons.first();
    this.javascriptBadges = page.locator("img[alt='JavaScript']");
    this.goBadges = page.locator("img[alt='Go']");
    this.connectorSelects = this.main.locator("select");
    this.workflowButtons = this.main.getByRole("button", {
      name: /Workflows/i,
    });
    this.openButtons = this.main.getByRole("button", {
      name: /^Open( project)?$/i,
    });
    this.removeButtons = this.main.getByRole("button", {
      name: /Remove project/i,
    });
  }

  projectHeading(name) {
    return this.page.getByRole("heading", { level: 2, name });
  }

  projectCard(name) {
    return this.cards.filter({ has: this.projectHeading(name) });
  }

  projectCardTrigger(name) {
    return this.projectCard(name).getByRole("button", { name, exact: true });
  }

  pathButton(projectPath) {
    return this.page.getByRole("button", { name: projectPath });
  }

  detachedHeadBadge(refName) {
    return this.page.locator(`[title='Detached HEAD at ${refName}']`);
  }

  async addProject() {
    await this.addProjectButton.click();
  }

  async openProjectFolder(projectPath) {
    await this.pathButton(projectPath).click();
  }

  async openProject(projectName) {
    await this.projectCard(projectName).click();
  }

  async openProjectByIndex(index = 0) {
    await this.cards.nth(index).click();
  }
}
