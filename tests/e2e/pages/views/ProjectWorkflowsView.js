export class ProjectWorkflowsView {
  constructor(page) {
    this.page = page;
    this.main = page.locator("main");
    this.backToProjectsButton = page.getByRole("button", {
      name: "Projects",
      exact: true,
    });
    this.newWorkflowButton = page.getByRole("button", { name: "New Workflow" });
    this.createWorkflowButton = page.getByRole("button", {
      name: "Create Workflow",
    });
    this.saveChangesButton = page.getByRole("button", {
      name: "Save Changes",
    });
    this.deleteWorkflowButton = page.getByRole("button", {
      name: "Delete Workflow",
    });
    this.nameInput = page.getByLabel("Workflow Name");
    this.defaultCheckbox = page.getByLabel("Default for this project");
    this.branchTemplateInput = page.getByLabel("Branch Naming Template");
    this.branchPreview = page.getByTestId("branch-preview");
    this.baseBranchSelect = page.getByLabel(/Base Branch/);
    this.errorBanner = page.getByTestId("workflow-error-banner");
    this.savedBanner = page.getByText("Workflow saved.");
    this.workflowActionsMenu = page.getByTestId("workflow-actions-menu");
    this.duplicateMenuItem = page.getByRole("menuitem", { name: "Duplicate" });
    this.stepCards = page.getByTestId("workflow-step-card");
    this.reviewSubWorkflowEditors = page.getByTestId(
      "review-sub-workflow-editor",
    );
  }

  reviewSubWorkflowEditor(index = 0) {
    return this.reviewSubWorkflowEditors.nth(index);
  }

  subWorkflowStepCards(editorIndex = 0) {
    return this.reviewSubWorkflowEditor(editorIndex).getByTestId(
      "sub-workflow-step-card",
    );
  }

  async addSubWorkflowStep(stepType, editorIndex = 0) {
    await this.reviewSubWorkflowEditor(editorIndex)
      .getByTestId(`add-sub-workflow-step-${stepType}`)
      .click();
  }

  heading(projectName) {
    return this.page.getByRole("heading", {
      level: 1,
      name: projectName ? `${projectName} — Workflows` : /— Workflows$/,
    });
  }

  workflowButton(namePattern) {
    return this.page.getByRole("button", { name: namePattern });
  }

  workflowItem(namePattern) {
    return this.page
      .getByTestId("workflow-item")
      .filter({ has: this.workflowButton(namePattern) });
  }

  workflowActionsButton(namePattern) {
    return this.workflowItem(namePattern).getByTestId(
      "workflow-actions-trigger",
    );
  }

  async openWorkflowActions(namePattern) {
    await this.workflowActionsButton(namePattern).click();
  }

  async duplicateWorkflow(namePattern) {
    await this.openWorkflowActions(namePattern);
    await this.duplicateMenuItem.click();
  }

  stepCard(index) {
    return this.stepCards.nth(index);
  }

  addStepButton(name) {
    return this.page.getByRole("button", { name });
  }

  async addStep(name) {
    await this.addStepButton(name).click();
  }

  async selectWorkflow(namePattern) {
    await this.workflowButton(namePattern).click();
  }

  async createWorkflow() {
    await this.createWorkflowButton.click();
  }

  async saveChanges() {
    await this.saveChangesButton.click();
  }

  async deleteWorkflow() {
    await this.deleteWorkflowButton.click();
  }

  backButton(label) {
    return this.page.getByRole("button", { name: label, exact: true });
  }

  async backTo(label) {
    await this.backButton(label).click();
  }

  async backToProjects() {
    await this.backToProjectsButton.click();
  }
}
