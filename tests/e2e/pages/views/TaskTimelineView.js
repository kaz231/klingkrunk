export class TaskTimelineView {
  constructor(page) {
    this.page = page;
    this.main = page.locator("main");
    this.heading = page.getByRole("heading", { name: "Execution Timeline" });
    this.emptyStateHeading = page.getByRole("heading", {
      level: 2,
      name: "No tasks yet",
    });
    this.onboardingNewTaskButton = page.getByRole("button", {
      name: "New Task",
      exact: true,
    });
  }

  stepButton(titlePattern) {
    const matcher =
      titlePattern instanceof RegExp
        ? titlePattern
        : new RegExp(titlePattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    return this.main.getByRole("button", { name: matcher }).first();
  }

  async openStepLogs(titlePattern) {
    await this.stepButton(titlePattern).click();
  }

  async openStepReview(titlePattern) {
    await this.stepButton(titlePattern)
      .getByRole("button", { name: "Review", exact: true })
      .click();
  }

  async clickOnboardingNewTask() {
    await this.onboardingNewTaskButton.click();
  }
}
