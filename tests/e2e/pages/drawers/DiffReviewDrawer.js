export class DiffReviewDrawer {
  constructor(page) {
    this.page = page;
    this.root = page.locator("aside[aria-label='Code changes review']");
    this.closeButton = this.root.getByRole("button", { name: "Close sidebar" });
    this.showNextButton = this.root.getByRole("button", { name: /Show next/ });
    this.showAllButton = this.root.getByRole("button", { name: "Show all" });
  }

  fileToggle(pathPattern) {
    const matcher =
      pathPattern instanceof RegExp
        ? pathPattern
        : new RegExp(pathPattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    return this.root.getByRole("button", { name: matcher });
  }

  async toggleFile(pathPattern) {
    await this.fileToggle(pathPattern).click();
  }

  async showNext() {
    await this.showNextButton.click();
  }

  async showAll() {
    await this.showAllButton.click();
  }

  async close() {
    await this.closeButton.click();
  }
}
