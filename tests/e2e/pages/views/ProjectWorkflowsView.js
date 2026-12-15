import { waitForSideDrawerSettled } from "./drawerSettled.js";

const STEP_LABEL_TO_TYPE = Object.freeze({
  "Add Script Step": "script",
  "Add AI Agent Step": "ai_agent",
  "Add GitHub MCP Step": "github_mcp",
  "Add Commit & Push Step": "commit_push",
  "Add Create Pull Request Step": "create_pull_request",
  "Update PR Description": "update_pr_description",
  "Issue Update": "issue_update",
  "Install pnpm dependencies": "js_install",
  "Install npm dependencies": "js_install",
  "Run pnpm script": "js_script",
  "Run npm script": "js_script",
  "Run Makefile target": "makefile",
});

function resolveStepType(stepTypeOrLabel) {
  if (typeof stepTypeOrLabel === "string") {
    return STEP_LABEL_TO_TYPE[stepTypeOrLabel] ?? stepTypeOrLabel;
  }
  const src = stepTypeOrLabel?.source ?? "";
  if (src.includes("GitHub MCP")) return "github_mcp";
  if (src.includes("Create Pull Request")) return "create_pull_request";
  if (src.includes("Update PR Description")) return "update_pr_description";
  if (src.includes("Issue Update")) return "issue_update";
  if (src.includes("AI Agent")) return "ai_agent";
  if (src.includes("Commit")) return "commit_push";
  if (src.includes("Install")) return "js_install";
  if (src.includes("Makefile")) return "makefile";
  if (src.includes("Run")) return "js_script";
  return "script";
}

export class ProjectWorkflowsView {
  constructor(page) {
    this.page = page;
    this.main = page.locator("main");
    this.backToProjectsButton = this.main.getByRole("button", {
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

    // Flow canvas, nodes, drawer, and add dialog
    this.canvas = page.getByTestId("workflow-flow-canvas");
    this.worktreeNode = page.getByTestId("workflow-worktree-node");
    this.stepNodes = page.getByTestId("workflow-step-node");
    this.slackNodes = page.getByTestId("workflow-slack-node");
    this.issueUpdateNodes = page.getByTestId("workflow-issue-update-node");
    this.reviewTriggerNodes = page.getByTestId("workflow-review-trigger-node");
    this.reviewStepNodes = page.getByTestId("workflow-review-step-node");
    this.conflictTriggerNodes = page.getByTestId(
      "workflow-conflict-trigger-node",
    );
    this.conflictStepNodes = page.getByTestId("workflow-conflict-step-node");
    this.mergedTriggerNodes = page.getByTestId("workflow-merged-trigger-node");
    this.mergedStepNodes = page.getByTestId("workflow-merged-step-node");
    this.actionFailureTriggerNodes = page.getByTestId(
      "workflow-action-failure-trigger-node",
    );
    this.actionFailureStepNodes = page.getByTestId(
      "workflow-action-failure-step-node",
    );
    this.manualTriggerNodes = page.getByTestId("workflow-manual-trigger-node");
    this.failureTriggerNodes = page.getByTestId(
      "workflow-failure-trigger-node",
    );
    this.failureStepNodes = page.getByTestId("workflow-failure-step-node");
    this.addMainButton = page.getByTestId("workflow-add-node-main");
    this.addStepButtons = page.getByTestId("workflow-add-node-step");
    this.addReviewButtons = page.getByTestId("workflow-add-node-review");
    this.addConflictButtons = page.getByTestId("workflow-add-node-conflict");
    this.addMergedButtons = page.getByTestId("workflow-add-node-merged");
    this.addActionFailureButtons = page.getByTestId(
      "workflow-add-node-action-failure",
    );
    this.addManualButtons = page.getByTestId("workflow-add-node-manual");
    this.addFailureButtons = page.getByTestId("workflow-add-node-failure");
    this.drawer = page.getByTestId("workflow-config-drawer");
    this.closeDrawerButton = page.getByRole("button", {
      name: "Close configuration drawer",
    });
    this.addDialog = page.getByTestId("add-workflow-node-dialog");
    this.confirmAddButton = page.getByTestId("confirm-add-workflow-node");
    this.cancelAddButton = this.addDialog.getByRole("button", {
      name: "Cancel",
    });
    this.blackboardDialog = page.getByTestId("blackboard-context-dialog");
    this.blackboardAddButton = this.blackboardDialog.getByTestId(
      "blackboard-add-confirm",
    );
    this.blackboardCancelButton = this.blackboardDialog.getByRole("button", {
      name: "Cancel",
    });
    this.blackboardExamplesDialog = page.getByTestId(
      "blackboard-examples-dialog",
    );
    this.blackboardExamplesCloseButton =
      this.blackboardExamplesDialog.getByTestId("blackboard-examples-close");
  }

  blackboardBranch(id) {
    return this.blackboardDialog.getByTestId(`blackboard-branch-${id}`);
  }

  blackboardLeaf(path) {
    return this.blackboardDialog.getByTestId(`blackboard-leaf-${path}`);
  }

  blackboardPreviewButton(path) {
    return this.blackboardDialog.getByTestId(`blackboard-preview-${path}`);
  }

  blackboardPreviewTooltipWrapper(path) {
    return this.blackboardDialog.getByTestId(
      `blackboard-preview-tooltip-wrapper-${path}`,
    );
  }

  blackboardPreviewTooltip(path) {
    return this.page.getByTestId(`blackboard-preview-tooltip-${path}`);
  }

  blackboardExampleItem(index) {
    return this.blackboardExamplesDialog.getByTestId(
      `blackboard-example-item-${index}`,
    );
  }

  async openAddContext(testId = "add-context-button") {
    await this.drawer.getByTestId(testId).click();
    await this.blackboardDialog.waitFor({ state: "visible" });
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

  nodeButton(locator) {
    return locator.locator('[role="button"][tabindex="0"]');
  }

  async waitForCanvasSettled() {
    await waitForSideDrawerSettled(this.drawer);
  }

  async openWorktreeConfig() {
    await this.waitForCanvasSettled();
    await this.nodeButton(this.worktreeNode).click();
  }

  async openStepConfig(index = 0) {
    await this.waitForCanvasSettled();
    await this.nodeButton(this.stepNodes.nth(index)).click();
  }

  async openSlackConfig(index = 0) {
    await this.waitForCanvasSettled();
    await this.nodeButton(this.slackNodes.nth(index)).click();
  }

  async openIssueUpdateConfig(index = 0) {
    await this.waitForCanvasSettled();
    await this.nodeButton(this.issueUpdateNodes.nth(index)).click();
  }

  async openReviewTriggerConfig(index = 0) {
    await this.waitForCanvasSettled();
    await this.nodeButton(this.reviewTriggerNodes.nth(index)).click();
  }

  async openReviewStepConfig(index = 0) {
    await this.waitForCanvasSettled();
    await this.nodeButton(this.reviewStepNodes.nth(index)).click();
  }

  async openManualTriggerConfig(index = 0) {
    await this.waitForCanvasSettled();
    await this.nodeButton(this.manualTriggerNodes.nth(index)).click();
  }

  async openFailureTriggerConfig(index = 0) {
    await this.waitForCanvasSettled();
    await this.nodeButton(this.failureTriggerNodes.nth(index)).click();
  }

  async openFailureStepConfig(index = 0) {
    await this.waitForCanvasSettled();
    await this.nodeButton(this.failureStepNodes.nth(index)).click();
  }

  async closeDrawer() {
    await this.closeDrawerButton.click();
  }

  addDialogOption(optionId) {
    return this.addDialog.getByTestId(`add-node-option-${optionId}`);
  }

  async openAddMainDialog() {
    await this.waitForCanvasSettled();
    await this.addMainButton.click();
  }

  async openAddStepDialog(stepIndex = 0) {
    await this.waitForCanvasSettled();
    await this.addStepButtons.nth(stepIndex).click();
  }

  async openConflictTriggerConfig(index = 0) {
    await this.waitForCanvasSettled();
    await this.nodeButton(this.conflictTriggerNodes.nth(index)).click();
  }

  async openConflictStepConfig(index = 0) {
    await this.waitForCanvasSettled();
    await this.nodeButton(this.conflictStepNodes.nth(index)).click();
  }

  async openAddConflictDialog(index = 0) {
    await this.waitForCanvasSettled();
    await this.addConflictButtons.nth(index).click();
  }

  async addConflictStep(stepType, index = 0) {
    await this.openAddConflictDialog(index);
    await this.addDialogOption(`step:${stepType}`).click();
    await this.confirmAddButton.click();
  }

  async openMergedTriggerConfig(index = 0) {
    await this.waitForCanvasSettled();
    await this.nodeButton(this.mergedTriggerNodes.nth(index)).click();
  }

  async openMergedStepConfig(index = 0) {
    await this.waitForCanvasSettled();
    await this.nodeButton(this.mergedStepNodes.nth(index)).click();
  }

  async openAddMergedDialog(index = 0) {
    await this.waitForCanvasSettled();
    await this.addMergedButtons.nth(index).click();
  }

  async addMergedStep(stepType, index = 0) {
    await this.openAddMergedDialog(index);
    await this.addDialogOption(`step:${stepType}`).click();
    await this.confirmAddButton.click();
  }

  async openActionFailureTriggerConfig(index = 0) {
    await this.waitForCanvasSettled();
    await this.nodeButton(this.actionFailureTriggerNodes.nth(index)).click();
  }

  async openActionFailureStepConfig(index = 0) {
    await this.waitForCanvasSettled();
    await this.nodeButton(this.actionFailureStepNodes.nth(index)).click();
  }

  async openAddActionFailureDialog(index = 0) {
    await this.waitForCanvasSettled();
    await this.addActionFailureButtons.nth(index).click();
  }

  async addActionFailureStep(stepType, index = 0) {
    await this.openAddActionFailureDialog(index);
    await this.addDialogOption(`step:${stepType}`).click();
    await this.confirmAddButton.click();
  }

  async openAddReviewDialog(index = 0) {
    await this.waitForCanvasSettled();
    await this.addReviewButtons.nth(index).click();
  }

  async openAddManualDialog(index = 0) {
    await this.waitForCanvasSettled();
    await this.addManualButtons.nth(index).click();
  }

  async openAddFailureDialog(index = 0) {
    await this.waitForCanvasSettled();
    await this.addFailureButtons.nth(index).click();
  }

  async confirmAddOption(optionId) {
    await this.addDialogOption(optionId).click();
    await this.confirmAddButton.click();
  }

  async addStep(stepTypeOrLabel) {
    const stepType = resolveStepType(stepTypeOrLabel);
    await this.openAddMainDialog();
    await this.confirmAddOption(`step:${stepType}`);
  }

  async attachToStep(stepIndex, attachmentOptionId) {
    await this.openAddStepDialog(stepIndex);
    await this.confirmAddOption(attachmentOptionId);
  }

  async addSubWorkflowStep(stepType, index = 0) {
    await this.openAddReviewDialog(index);
    await this.confirmAddOption(`step:${stepType}`);
  }

  async addFailureSubWorkflowStep(stepType, index = 0) {
    await this.openAddFailureDialog(index);
    await this.confirmAddOption(`step:${stepType}`);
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
    return this.main.getByRole("button", { name: label, exact: true });
  }

  async backTo(label) {
    await this.backButton(label).click();
  }

  async backToProjects() {
    await this.backToProjectsButton.click();
  }
}
