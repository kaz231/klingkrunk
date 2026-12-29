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
    this.loopGroups = this.main.getByTestId("timeline-loop-group");
    this.endNodes = this.main.getByTestId("timeline-end-node");
    this.edgePaths = this.main.getByTestId("timeline-edge-path");
    this.edgeLabels = this.main.getByTestId("timeline-edge-label");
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

  loopGroup(index = 0) {
    return this.loopGroups.nth(index);
  }

  loopGroupByKey(groupKey) {
    return this.main.locator(
      `[data-testid="timeline-loop-group"][data-loop-group-key="${groupKey}"]`,
    );
  }

  loopGroupHeader(index = 0) {
    return this.loopGroup(index).getByTestId("timeline-loop-group-header");
  }

  loopGroupIterationCount(index = 0) {
    return this.loopGroup(index).getByTestId("loop-group-iteration-count");
  }

  loopGroupExitStatus(index = 0) {
    return this.loopGroup(index).getByTestId("loop-group-exit-status");
  }

  endNode(nodeKey) {
    return this.main.locator(
      `[data-testid="timeline-end-node"][data-node-key="${nodeKey}"]`,
    );
  }

  edgePathFor(sourceId, targetId) {
    return this.main.locator(
      `[data-testid="timeline-edge-path"][data-edge-source="${sourceId}"][data-edge-target="${targetId}"]`,
    );
  }

  edgePathByEvent(event) {
    return this.main.locator(
      `[data-testid="timeline-edge-path"][data-edge-event="${event}"]`,
    );
  }

  edgeLabelFor(sourceId, targetId) {
    return this.main.locator(
      `[data-testid="timeline-edge-label"][data-edge-source="${sourceId}"][data-edge-target="${targetId}"]`,
    );
  }

  highlightedEdgePaths() {
    return this.main.locator(
      '[data-testid="timeline-edge-path"][data-edge-highlighted="true"]',
    );
  }

  highlightedEdgeLabels() {
    return this.main.locator(
      '[data-testid="timeline-edge-label"][data-edge-highlighted="true"]',
    );
  }

  async hoverStepByKey(stepKey) {
    await this.waitForLayoutSettled();
    await this.stepByKey(stepKey).hover();
  }

  async hoverEdgePath(edgePathLocator) {
    await this.waitForLayoutSettled();
    const point = await edgePathLocator
      .locator(".svelte-flow__edge-path")
      .evaluate((pathEl) => {
        const totalLength = pathEl.getTotalLength();
        const mid = pathEl.getPointAtLength(totalLength / 2);
        const ctm = pathEl.getScreenCTM();
        if (!ctm) {
          const rect = pathEl.getBoundingClientRect();
          return {
            x: rect.left + rect.width / 2,
            y: rect.top + rect.height / 2,
          };
        }
        return {
          x: mid.x * ctm.a + mid.y * ctm.c + ctm.e,
          y: mid.x * ctm.b + mid.y * ctm.d + ctm.f,
        };
      });
    await this.page.mouse.move(point.x, point.y);
  }

  async clearCanvasHover() {
    await this.heading.hover();
  }

  async clickEdgeLabel(sourceId, targetId) {
    await this.hoverEdgePath(this.edgePathFor(sourceId, targetId).first());
    await this.edgeLabelFor(sourceId, targetId).first().click();
  }

  stepAttemptBadge(stepKey) {
    return this.stepByKey(stepKey).getByTestId("step-attempt-badge");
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
