export class CreateTaskDialog {
  constructor(page) {
    this.page = page;
    this.root = page.getByRole("dialog", { name: /New Task/ });
    this.taskStepHeading = this.root.getByRole("heading", {
      name: "New Task — Select Task",
    });
    this.workflowStepHeading = this.root.getByRole("heading", {
      name: "New Task — Select Workflow",
    });
    this.projectSelect = this.root.getByLabel("Project");
    this.workflowSelect = this.root.getByLabel("Workflow");
    this.addProjectInlineButton = this.root.getByRole("button", {
      name: "+ Add project",
    });
    this.issueSourceDisplay = this.root.getByTestId("issue-source-display");
    this.providerToggleButtons = this.root.getByRole("button", {
      name: /^(Atlassian Jira|GitHub Issues)$/,
    });
    this.githubAccountSelect = this.root.getByLabel("GitHub account");
    this.jiraSearchInput = this.root.getByPlaceholder(
      "Search by text, key (e.g. PROJ-123), or JQL",
    );
    this.githubSearchInput = this.root.getByPlaceholder(
      "Search by text, #number, or GitHub query (e.g. label:bug)",
    );
    this.searchButton = this.root.getByRole("button", {
      name: "Search",
      exact: true,
    });
    this.myOpenPresetButton = this.root.getByRole("button", {
      name: "My Open",
    });
    this.assignedToMePresetButton = this.root.getByRole("button", {
      name: "Assigned to me",
    });
    this.openPresetButton = this.root.getByRole("button", {
      name: "Open",
      exact: true,
    });
    this.openConnectorSettingsButton = this.root.getByRole("button", {
      name: "Open Connector Settings",
    });
    this.openLlmsButton = this.root.getByRole("button", { name: "Open LLMs" });
    this.nextButton = this.root.getByRole("button", { name: "Next" });
    this.backButton = this.root.getByRole("button", { name: "Back" });
    this.cancelButton = this.root.getByRole("button", { name: "Cancel" });
    this.createTaskButton = this.root.getByRole("button", {
      name: "Create Task",
    });
    this.branchInput = this.root.getByLabel("Branch & Worktree Name");
    this.baseBranchTrigger = this.root.getByTestId("task-base-branch-trigger");
    this.baseBranchPanel = this.root.getByTestId("task-base-branch-panel");
    this.baseBranchSearchInput = this.root.getByTestId(
      "task-base-branch-search",
    );
    this.baseBranchLoading = this.root.getByTestId("task-base-branch-loading");
    this.baseBranchError = this.root.getByTestId("task-base-branch-error");
    this.advancedButton = this.root.getByRole("button", { name: "Advanced" });
    this.additionalContextInput = this.root.getByLabel(/Additional context/i);
    this.worktreePathLabel = this.root.getByText(/Worktree path:/);
  }

  issueOption(keyOrPattern) {
    const matcher =
      keyOrPattern instanceof RegExp
        ? keyOrPattern
        : new RegExp(keyOrPattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    return this.root.getByRole("button", { name: matcher });
  }

  async addProjectInline() {
    await this.addProjectInlineButton.click();
  }

  async selectProject(value) {
    await this.projectSelect.selectOption(value);
  }

  async selectWorkflow(value) {
    await this.workflowSelect.selectOption(value);
  }

  baseBranchOption(name) {
    return this.baseBranchPanel.getByRole("option", { name, exact: true });
  }

  async openBaseBranchSelector() {
    await this.baseBranchTrigger.click();
  }

  async selectBaseBranch(name, filterText = name) {
    await this.openBaseBranchSelector();
    if (filterText) {
      await this.baseBranchSearchInput.fill(filterText);
    }
    await this.baseBranchOption(name).click();
  }

  async searchJira(query) {
    await this.jiraSearchInput.fill(query);
    await this.searchButton.click();
  }

  async searchGithub(query) {
    await this.githubSearchInput.fill(query);
    await this.searchButton.click();
  }

  async selectIssue(keyOrPattern) {
    await this.issueOption(keyOrPattern).click();
  }

  async next() {
    await this.nextButton.click();
  }

  async back() {
    await this.backButton.click();
  }

  async submit() {
    await this.createTaskButton.click();
  }

  async cancel() {
    await this.cancelButton.click();
  }

  async expandAdvanced() {
    if ((await this.advancedButton.getAttribute("aria-expanded")) !== "true") {
      await this.advancedButton.click();
    }
  }
}
