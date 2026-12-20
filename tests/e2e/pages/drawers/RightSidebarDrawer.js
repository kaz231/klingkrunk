import { DiffReviewDrawer } from "./DiffReviewDrawer.js";
import { IssueDetailDrawer } from "./IssueDetailDrawer.js";
import { PrDetailsDrawer } from "./PrDetailsDrawer.js";
import { PrReviewDetailDrawer } from "./PrReviewDetailDrawer.js";
import { StepLogsDrawer } from "./StepLogsDrawer.js";

export class RightSidebarDrawer {
  constructor(page) {
    this.page = page;
    this.root = page.locator("aside[data-right-sidebar]");
    this.mainContent = page.locator("main");
    this.resizeHandle = this.root.getByTestId("right-sidebar-resize-handle");
    this.closedIndicator = page.locator("aside[data-closed]");
    this.issue = new IssueDetailDrawer(page);
    this.logs = new StepLogsDrawer(page);
    this.diff = new DiffReviewDrawer(page);
    this.pr = new PrDetailsDrawer(page);
    this.prReview = new PrReviewDetailDrawer(page);
    this.jiraSegmentedControl = this.root.getByTestId(
      "jira-sidebar-segmented-control",
    );
    this.logsSegmentedControl = this.root.getByTestId(
      "logs-sidebar-segmented-control",
    );
    this.prReviewSegmentedControl = this.root.getByTestId(
      "pr-review-sidebar-segmented-control",
    );
    this.prSegmentedControl = this.root.getByTestId(
      "pr-sidebar-segmented-control",
    );
    this.agentSegmentedControl = this.root.getByTestId(
      "agent-sidebar-segmented-control",
    );
    this.reviewSegmentedControl = this.root.getByTestId(
      "review-sidebar-segmented-control",
    );
    this.agentSummaryContent = this.root.getByTestId("agent-summary-content");
    this.agentSummaryCodeModified = this.root.getByTestId(
      "agent-summary-code-modified",
    );
    this.stepLogsOutput = this.root.getByTestId("step-logs-output");
    this.contextDrawer = this.root.getByTestId("blackboard-context-drawer");
    this.contextWorkflowSection = this.root.getByTestId(
      "context-workflow-section",
    );
    this.contextTaskSection = this.root.getByTestId("context-task-section");
    this.contextBlackboardKey = this.root.getByTestId("context-blackboard-key");
    this.contextEmptyState = this.root.getByTestId("context-empty-state");
  }

  contextTab() {
    return this.root.getByRole("tab", { name: "Context", exact: true });
  }

  async selectContextTab() {
    await this.contextTab().click();
  }

  prTab(name) {
    return this.prSegmentedControl.getByRole("tab", { name, exact: true });
  }

  async selectPrTab(name) {
    await this.prTab(name).click();
  }

  agentTab(name) {
    return this.agentSegmentedControl.getByRole("tab", { name, exact: true });
  }

  async selectAgentTab(name) {
    await this.agentTab(name).click();
  }

  reviewTab(name) {
    return this.reviewSegmentedControl.getByRole("tab", { name, exact: true });
  }

  async selectReviewTab(name) {
    await this.reviewTab(name).click();
  }

  async width() {
    const box = await this.root.boundingBox();
    if (!box) {
      throw new Error("RightSidebar root boundingBox is unavailable");
    }
    return Math.round(box.width);
  }

  async mainWidth() {
    const box = await this.mainContent.boundingBox();
    if (!box) {
      throw new Error("Main content boundingBox is unavailable");
    }
    return Math.round(box.width);
  }

  async dragResizeBy(deltaX) {
    const box = await this.resizeHandle.boundingBox();
    if (!box) {
      throw new Error("RightSidebar resize handle boundingBox is unavailable");
    }
    const startX = box.x + box.width / 2;
    const startY = box.y + box.height / 2;
    await this.page.mouse.move(startX, startY);
    await this.page.mouse.down();
    await this.page.mouse.move(startX + deltaX, startY, { steps: 6 });
    await this.page.mouse.up();
  }
}
