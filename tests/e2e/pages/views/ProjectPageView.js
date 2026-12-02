export class ProjectPageView {
  constructor(page) {
    this.page = page;
    this.root = page.getByTestId("project-page");
    this.backToProjectsButton = page.getByRole("button", {
      name: "Projects",
      exact: true,
    });
    this.openWorkflowsButton = page.getByRole("button", {
      name: "Open Workflows",
      exact: true,
    });
    this.nameValue = page.getByTestId("project-page-name");
    this.pathValue = page.getByTestId("project-page-path");
    this.branchValue = page.getByTestId("project-page-branch");
  }

  heading(projectName) {
    return this.page.getByRole("heading", { level: 1, name: projectName });
  }

  async backToProjects() {
    await this.backToProjectsButton.click();
  }

  async openWorkflows() {
    await this.openWorkflowsButton.click();
  }
}
