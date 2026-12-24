import { waitForSideDrawerSettled } from "./drawerSettled.js";

export class TaskTimelineView {
  constructor(page) {
    this.page = page;
    this.main = page.locator("main");
    this.sideDrawer = page.locator("aside[data-side-drawer]").first();
    this.heading = page.getByRole("heading", { name: "Execution Timeline" });
    this.emptyStateHeading = page.getByRole("heading", {
      level: 2,
      name: "No tasks yet",
    });
    this.onboardingNewTaskButton = page.getByRole("button", {
      name: "New Task",
      exact: true,
    });
    this.startNode = this.main.getByTestId("timeline-start-node");
    this.startButton = this.main.getByTestId("timeline-start-button");
    this.startKey = this.main.getByTestId("timeline-start-key");
    this.startSummary = this.main.getByTestId("timeline-start-summary");
    this.steps = this.main.getByTestId("timeline-step");
    this.claudeSessionButton = this.main.getByRole("button", {
      name: "Claude Session",
      exact: true,
    });
    this.antigravitySessionButton = this.main.getByRole("button", {
      name: "Antigravity Session",
      exact: true,
    });
    this.codexSessionButton = this.main.getByRole("button", {
      name: "Codex Session",
      exact: true,
    });
    this.workflowDurationPill = this.main.locator('[title^="Started:"]');
    this.workflowCostPill = this.main.locator(
      '[title="Combined API cost for all Claude Code sessions in this workflow"]',
    );
    this.prMergedHeading = this.main.getByRole("heading", {
      level: 3,
      name: "PR merged",
    });
    this.archivedFinalHeading = this.main.getByRole("heading", {
      level: 3,
      name: "Task archived & worktree removed",
    });
    this.archiveWorktreeButton = this.main.getByRole("button", {
      name: "Archive & Remove Worktree",
    });
    this.retryFromHereButton = this.main.getByRole("button", {
      name: "Retry from here",
      exact: true,
    });
    this.reviewBranches = this.main.getByTestId("review-sub-workflow-branch");
    this.failureBranches = this.main.getByTestId("failure-sub-workflow-branch");
    this.failureSubSteps = this.main.getByTestId("timeline-failure-sub-step");
    this.prSummary = this.main.getByTestId("timeline-pr-summary");
    this.prChecksBadge = this.main.getByTestId("pr-checks-badge");
    this.prReviewBadge = this.main.getByTestId("pr-review-badge");
    this.prCommentsBadge = this.main.getByTestId("pr-comments-badge");
    this.prRefreshButton = this.prSummary.getByRole("button", {
      name: "Refresh PR status",
      exact: true,
    });
    this.prExternalLink = this.prSummary.getByRole("link", {
      name: "Open Pull Request on GitHub",
      exact: true,
    });
    this.flowCanvas = this.main.getByTestId("timeline-flow-canvas");
    this.flowViewport = this.flowCanvas.locator(".svelte-flow__viewport");
    this.flowBackground = this.flowCanvas.getByTestId(
      "svelte-flow__background",
    );
    this.flowEdges = this.flowCanvas.locator(".svelte-flow__edge");
    this.controls = this.flowCanvas.getByTestId("svelte-flow__controls");
    this.zoomInButton = this.controls.locator(".svelte-flow__controls-zoomin");
    this.zoomOutButton = this.controls.locator(
      ".svelte-flow__controls-zoomout",
    );
    this.fitViewButton = this.controls.locator(
      ".svelte-flow__controls-fitview",
    );
  }

  reviewBranch(index) {
    return this.reviewBranches.nth(index);
  }

  reviewBranchStep(branchIndex) {
    return this.reviewBranch(branchIndex).getByTestId("timeline-review-step");
  }

  reviewBranchSubSteps(branchIndex) {
    return this.main.locator(
      `[data-testid="timeline-sub-workflow-step"][data-review-branch-index="${branchIndex}"]`,
    );
  }

  reviewBranchType(branchIndex) {
    return this.reviewBranch(branchIndex).getByTestId("review-step-type");
  }

  reviewBranchCommentCount(branchIndex) {
    return this.reviewBranch(branchIndex).getByTestId(
      "review-step-comment-count",
    );
  }

  reviewBranchDuration(branchIndex) {
    return this.reviewBranch(branchIndex).getByTestId("sub-workflow-duration");
  }

  reviewBranchCost(branchIndex) {
    return this.reviewBranch(branchIndex).getByTestId("sub-workflow-cost");
  }

  failureBranch(index = 0) {
    return this.failureBranches.nth(index);
  }

  failureBranchTryCount(index = 0) {
    return this.failureBranch(index).getByTestId(
      "failure-sub-workflow-try-count",
    );
  }

  failureBranchStep(index = 0) {
    return this.failureBranch(index).getByTestId("timeline-failure-step");
  }

  async openReviewBranchDetails(branchIndex) {
    await this.waitForLayoutSettled();
    await this.reviewBranchStep(branchIndex).click();
  }

  stepByKey(stepKey) {
    return this.main.locator(
      `[data-testid='timeline-step'][data-step-key='${stepKey}']`,
    );
  }

  stepButton(titlePattern) {
    const matcher =
      titlePattern instanceof RegExp
        ? titlePattern
        : new RegExp(titlePattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    return this.main.getByRole("button", { name: matcher }).first();
  }

  stepCard(titleText) {
    return this.main.getByRole("button").filter({ hasText: titleText }).first();
  }

  stepTime(stepLocator) {
    return stepLocator.getByTestId("step-time");
  }

  stepApprovalNotice(titleText) {
    return this.stepCard(titleText).getByTestId("step-approval-notice");
  }

  async openApprovalDialog(titleText) {
    await this.waitForLayoutSettled();
    await this.stepCard(titleText)
      .getByTestId("open-approval-dialog-btn")
      .click();
  }

  async openTaskDetails() {
    await this.waitForLayoutSettled();
    await this.startButton.click();
  }

  async openStepLogs(titlePattern) {
    await this.waitForLayoutSettled();
    await this.stepButton(titlePattern).click();
  }

  async openStepReview(titlePattern) {
    await this.waitForLayoutSettled();
    await this.stepButton(titlePattern)
      .getByRole("button", { name: "Review", exact: true })
      .click();
  }

  async waitForLayoutSettled() {
    if ((await this.sideDrawer.count()) > 0) {
      await waitForSideDrawerSettled(this.sideDrawer);
    }
  }

  async retryFromHere(titleText) {
    await this.waitForLayoutSettled();
    if (titleText) {
      await this.stepCard(titleText)
        .getByRole("button", { name: "Retry from here" })
        .click();
    } else {
      await this.retryFromHereButton.click();
    }
    await this.waitForLayoutSettled();
  }

  async resumeClaudeSession() {
    await this.waitForLayoutSettled();
    await this.claudeSessionButton.click();
  }

  async resumeAntigravitySession() {
    await this.waitForLayoutSettled();
    await this.antigravitySessionButton.click();
  }

  async resumeCodexSession() {
    await this.waitForLayoutSettled();
    await this.codexSessionButton.click();
  }

  async archiveAndRemoveWorktree() {
    await this.waitForLayoutSettled();
    await this.archiveWorktreeButton.click();
  }

  async clickOnboardingNewTask() {
    await this.onboardingNewTaskButton.click();
  }
}
