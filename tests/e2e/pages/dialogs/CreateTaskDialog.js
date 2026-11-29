export class CreateTaskDialog {
  constructor(page) {
    this.page = page;
    this.root = page.getByRole("dialog");
    this.projectStepHeading = this.root.getByRole("heading", {
      name: "New Task — Select Project",
    });
    this.issueStepHeading = this.root.getByRole("heading", {
      name: "New Task — Select Issue",
    });
    this.branchStepHeading = this.root.getByRole("heading", {
      name: "New Task — Branch & Worktree",
    });
    this.nextButton = this.root.getByRole("button", { name: "Next" });
    this.cancelButton = this.root.getByRole("button", { name: "Cancel" });
    this.createTaskButton = this.root.getByRole("button", {
      name: "Create Task",
    });
    this.branchInput = this.root.getByLabel("Branch & Worktree Name");
    this.worktreePathLabel = this.root.getByText(/Worktree path:/);
  }

  issueOption(keyOrPattern) {
    const matcher =
      keyOrPattern instanceof RegExp
        ? keyOrPattern
        : new RegExp(keyOrPattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    return this.root.getByRole("button", { name: matcher });
  }

  async next() {
    await this.nextButton.click();
  }

  async selectIssue(keyOrPattern) {
    await this.issueOption(keyOrPattern).click();
  }

  async submit() {
    await this.createTaskButton.click();
  }

  async cancel() {
    await this.cancelButton.click();
  }
}
