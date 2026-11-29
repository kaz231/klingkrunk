export class ProjectsView {
  constructor(page) {
    this.page = page;
    this.main = page.locator("main");
    this.heading = page.getByRole("heading", { level: 1, name: "Projects" });
    this.addProjectButton = page
      .getByRole("button", { name: "Add Project" })
      .first();
  }

  projectHeading(name) {
    return this.page.getByRole("heading", { level: 2, name });
  }

  async addProject() {
    await this.addProjectButton.click();
  }
}
