export class StepLogsDrawer {
  constructor(page) {
    this.page = page;
    this.root = page.locator("aside[aria-label='Execution log stream']");
    this.output = this.root.locator("pre");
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
