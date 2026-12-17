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
    this.orderingBanner = this.root.getByTestId("orchestrator-ordering-banner");
    this.pausedBanner = this.root.getByTestId("orchestrator-paused-banner");
    this.failedBanner = this.root.getByTestId("orchestrator-failed-banner");
    this.archivedBanner = this.root.getByTestId("orchestrator-archived-banner");
    this.subtasksList = this.root.getByTestId("orchestrator-subtasks-list");
    this.subtaskItems = this.root.getByTestId("orchestrator-subtask-item");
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
}
