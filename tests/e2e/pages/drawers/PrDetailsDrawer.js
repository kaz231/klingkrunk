export class PrDetailsDrawer {
  constructor(page) {
    this.page = page;
    this.root = page.locator("aside[aria-label='Pull request details']");
    this.closeButton = this.root.getByRole("button", { name: "Close sidebar" });
  }

  async close() {
    await this.closeButton.click();
  }
}
