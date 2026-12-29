import { waitForSideDrawerSettled } from "./drawerSettled.js";

const STEP_LABEL_TO_TYPE = Object.freeze({
  "Add Script Step": "script",
  "Add AI Agent Step": "ai_agent",
  "Add GitHub MCP Step": "github_mcp",
  "Add Commit & Push Step": "commit_push",
  "Add Create Pull Request Step": "create_pull_request",
  "Update PR Description": "update_pr_description",
  "Issue Update": "issue_update",
  "Slack Notification": "slack_notification",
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
  if (src.includes("Slack")) return "slack_notification";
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
    this.validationError = page.getByTestId("workflow-validation-error");
    this.savedBanner = page.getByText("Workflow saved.");
    this.workflowActionsMenu = page.getByTestId("workflow-actions-menu");
    this.duplicateMenuItem = page.getByRole("menuitem", { name: "Duplicate" });

    // Unified flow canvas, nodes, edges, drawer, and add dialog
    this.canvas = page.getByTestId("workflow-flow-canvas");
    this.startNode = page.getByTestId("workflow-start-node");
    this.stepNodes = page.getByTestId("workflow-step-node");
    this.endNodes = page.getByTestId("workflow-end-node");
    this.loopGroupNodes = page.getByTestId("workflow-loop-group-node");
    this.edgePaths = page.getByTestId("workflow-edge-path");
    this.edgeLabels = page.getByTestId("workflow-edge-label");
    this.addStartButton = page.getByTestId("workflow-add-node-start");
    this.addStepButtons = page.getByTestId("workflow-add-node-step");
    this.nodeEventMenu = page.getByTestId("workflow-node-event-menu");
    this.edgeContextMenu = page.getByTestId("workflow-edge-context-menu");
    this.edgeDeleteAction = page.getByTestId("workflow-edge-delete-action");
    this.deleteEdgeDialog = page.getByTestId("delete-workflow-edge-dialog");
    this.deleteEdgeRemovedNodes = page.getByTestId("delete-edge-removed-nodes");
    this.confirmDeleteEdgeButton = page.getByTestId(
      "confirm-delete-workflow-edge",
    );
    this.cancelDeleteEdgeButton = page.getByTestId(
      "cancel-delete-workflow-edge",
    );
    this.newLoopGroupButton = page.getByTestId("canvas-new-loop-group-button");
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
    return locator.locator('[role="button"][tabindex="0"]').first();
  }

  async waitForCanvasSettled() {
    await waitForSideDrawerSettled(this.drawer);
  }

  async openStartConfig() {
    await this.waitForCanvasSettled();
    await this.nodeButton(this.startNode).click();
  }

  async openStepConfig(index = 0) {
    await this.waitForCanvasSettled();
    await this.nodeButton(this.stepNodes.nth(index)).click();
  }

  async openEndConfig(index = 0) {
    await this.waitForCanvasSettled();
    await this.nodeButton(this.endNodes.nth(index)).click();
  }

  async openLoopGroupConfig(index = 0) {
    await this.waitForCanvasSettled();
    await this.loopGroupNodes
      .nth(index)
      .getByTestId("workflow-loop-group-header")
      .click();
  }

  async openEdgeContextMenu(index = 0) {
    await this.waitForCanvasSettled();
    await this.edgeLabels.nth(index).click();
  }

  edgeLabelByEvent(event) {
    return this.canvas.locator(
      `[data-testid="workflow-edge-label"][data-edge-event="${event}"]`,
    );
  }

  nodeEventMenuItem(event) {
    return this.nodeEventMenu.getByTestId(`workflow-event-menu-item-${event}`);
  }

  async openAddStartMenu() {
    await this.waitForCanvasSettled();
    await this.startNode.hover();
    await this.addStartButton.click();
  }

  async openAddStepMenu(stepIndex = 0) {
    await this.waitForCanvasSettled();
    await this.stepNodes.nth(stepIndex).hover();
    await this.addStepButtons.nth(stepIndex).click();
  }

  edgeLabelFor(sourceNodeKey, targetNodeKey) {
    return this.canvas.locator(
      `[data-testid="workflow-edge-label"][data-edge-source="${sourceNodeKey}"][data-edge-target="${targetNodeKey}"]`,
    );
  }

  highlightedEdgeLabels() {
    return this.canvas.locator(
      '[data-testid="workflow-edge-label"][data-edge-highlighted="true"]',
    );
  }

  highlightedEdgePaths() {
    return this.canvas.locator(
      '[data-testid="workflow-edge-path"][data-edge-highlighted="true"]',
    );
  }

  async closeDrawer() {
    await this.closeDrawerButton.click();
  }

  addDialogEvent(event) {
    return this.addDialog.getByTestId(`add-dialog-event-${event}`);
  }

  addDialogOption(optionId) {
    return this.addDialog.getByTestId(`add-node-option-${optionId}`);
  }

  addBranchMode(mode) {
    return this.addDialog.getByTestId(`add-branch-mode-${mode}`);
  }

  async openAddStartDialog(event = "completed") {
    await this.openAddStartMenu();
    await this.nodeEventMenuItem(event).click();
  }

  async openAddStepDialog(stepIndex = 0, event = "completed") {
    await this.openAddStepMenu(stepIndex);
    await this.nodeEventMenuItem(event).click();
  }

  async confirmAddOption(optionId) {
    await this.addDialogOption(optionId).click();
    await this.confirmAddButton.click();
  }

  async addStep(stepTypeOrLabel, { event = "completed", mode = null } = {}) {
    const stepType = resolveStepType(stepTypeOrLabel);
    const stepCount = await this.stepNodes.count();
    if (stepCount === 0) {
      await this.openAddStartDialog(event);
    } else {
      await this.openAddStepDialog(stepCount - 1, event);
    }
    await this.addDialogEvent(event).click();
    await this.addDialogOption(`step:${stepType}`).click();
    if (mode) {
      await this.addBranchMode(mode).click();
    }
    await this.confirmAddButton.click();
  }

  async addBranchFromStep(
    stepIndex,
    {
      event = "completed",
      stepType = null,
      endLabel = null,
      existingNodeKey = null,
      mode = "parallel",
    } = {},
  ) {
    await this.openAddStepDialog(stepIndex, event);
    await this.addDialogEvent(event).click();
    if (stepType) {
      await this.addDialogOption(`step:${stepType}`).click();
      if (mode) {
        const modeBtn = this.addBranchMode(mode);
        if ((await modeBtn.count()) > 0) {
          await modeBtn.click();
        }
      }
    } else if (existingNodeKey) {
      await this.addDialogOption(`existing:${existingNodeKey}`).click();
    } else {
      await this.addDialogOption("end").click();
      if (endLabel !== null) {
        await this.addDialog.getByTestId("add-end-label-input").fill(endLabel);
      }
    }
    await this.confirmAddButton.click();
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
