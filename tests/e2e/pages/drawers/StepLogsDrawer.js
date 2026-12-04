export class StepLogsDrawer {
  constructor(page) {
    this.page = page;
    this.root = page.locator("aside[aria-label='Execution log stream']");
    this.outputContainer = this.root.getByTestId("step-logs-output");
    this.output = this.outputContainer.locator(
      ":scope > pre, :scope > .markdown-body",
    );
    this.plainOutput = this.outputContainer.locator(":scope > pre");
    this.markdownOutput = this.outputContainer.locator(
      ":scope > .markdown-body",
    );
    this.closeButton = this.root.getByRole("button", { name: "Close sidebar" });
    this.retryNotificationButton = this.root.getByRole("button", {
      name: "Retry notification",
    });
  }

  async retryNotification() {
    await this.retryNotificationButton.click();
  }

  async close() {
    await this.closeButton.click();
  }
}
