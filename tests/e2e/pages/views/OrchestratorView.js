export class OrchestratorView {
  constructor(page) {
    this.page = page;
    this.root = page.getByTestId("orchestrator-view");
    this.header = this.root.getByTestId("orchestrator-header");
    this.parentSummary = this.header.getByTestId("orchestrator-parent-summary");
    this.parentDescription = this.header.getByTestId(
      "orchestrator-parent-description",
    );
    this.statusBadge = this.header.getByTestId("orchestrator-status");
    this.workflowName = this.header.getByTestId("orchestrator-workflow-name");
    this.modelLabel = this.header.getByTestId("orchestrator-model-label");
    this.actionsTrigger = this.header.getByTestId(
      "orchestrator-actions-trigger",
    );
    this.actionsMenu = this.header.getByTestId("orchestrator-actions-menu");
    this.archiveAction = this.header.getByTestId("orchestrator-action-archive");
    this.archiveDialog = page.getByTestId("archive-orchestrator-dialog");
    this.archiveForceCheckbox = page.getByTestId(
      "archive-orchestrator-force-checkbox",
    );
    this.archiveError = page.getByTestId("archive-orchestrator-error");
    this.archiveConfirmButton = page.getByTestId(
      "archive-orchestrator-confirm",
    );
    this.archiveCancelButton = page.getByTestId("archive-orchestrator-cancel");
    this.orderingBanner = this.root.getByTestId("orchestrator-ordering-banner");
    this.pausedBanner = this.root.getByTestId("orchestrator-paused-banner");
    this.failedBanner = this.root.getByTestId("orchestrator-failed-banner");
    this.archivedBanner = this.root.getByTestId("orchestrator-archived-banner");
    this.partialFailureBanner = this.root.getByTestId(
      "orchestrator-partial-failure-banner",
    );
    this.parallelStatus = this.root.getByTestId("orchestrator-parallel-status");
    this.progressSummary = this.root.getByTestId(
      "orchestrator-progress-summary",
    );
    this.subtasksList = this.root.getByTestId("orchestrator-subtasks-list");
    this.subtaskItems = this.root.getByTestId("orchestrator-subtask-item");
  }

  async openArchiveDialog() {
    await this.actionsTrigger.click();
    await this.archiveAction.click();
  }

  subtaskItem(issueKey) {
    return this.subtasksList.locator(
      `[data-testid='orchestrator-subtask-item'][data-issue-key='${issueKey}']`,
    );
  }

  subtaskStatus(issueKey) {
    return this.subtaskItem(issueKey).getByTestId(
      "orchestrator-subtask-status",
    );
  }

  subtaskDependencies(issueKey) {
    return this.subtaskItem(issueKey).getByTestId(
      "orchestrator-subtask-dependencies",
    );
  }

  subtaskSourceBranch(issueKey) {
    return this.subtaskItem(issueKey).getByTestId(
      "orchestrator-subtask-source-branch",
    );
  }

  subtaskBranch(issueKey) {
    return this.subtaskItem(issueKey).getByTestId(
      "orchestrator-subtask-branch",
    );
  }

  subtaskBlocked(issueKey) {
    return this.subtaskItem(issueKey).getByTestId(
      "orchestrator-subtask-blocked",
    );
  }

  subtaskPrLink(issueKey) {
    return this.subtaskItem(issueKey).getByTestId(
      "orchestrator-subtask-pr-link",
    );
  }
}
