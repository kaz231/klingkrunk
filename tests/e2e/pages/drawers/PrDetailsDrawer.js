export class PrDetailsDrawer {
  constructor(page) {
    this.page = page;
    this.root = page.locator("aside[aria-label='Pull request details']");
    this.closeButton = this.root.getByRole("button", { name: "Close sidebar" });
    this.refreshButton = this.root.getByRole("button", { name: "Refresh" });
  }

  sectionHeading(name) {
    return this.root.getByRole("heading", { level: 3, name });
  }

  link(name) {
    return this.root.getByRole("link", { name });
  }

  async refresh() {
    await this.refreshButton.click();
  }

  async close() {
    await this.closeButton.click();
  }
}
