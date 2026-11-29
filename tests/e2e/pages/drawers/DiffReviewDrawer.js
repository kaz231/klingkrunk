export class DiffReviewDrawer {
  constructor(page) {
    this.page = page;
    this.root = page.locator("aside[aria-label='Code changes review']");
    this.closeButton = this.root.getByRole("button", { name: "Close sidebar" });
  }

  async close() {
    await this.closeButton.click();
  }
}
