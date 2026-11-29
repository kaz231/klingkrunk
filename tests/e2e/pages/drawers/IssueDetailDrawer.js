export class IssueDetailDrawer {
  constructor(page) {
    this.page = page;
    this.root = page.locator("aside[aria-label='Jira description']");
    this.metadata = this.root.locator("dl");
    this.closeButton = this.root.getByRole("button", { name: "Close sidebar" });
  }

  link(name) {
    return this.root.getByRole("link", { name });
  }

  async openExternalIssueLink(options) {
    await this.link(/Open/).click(options);
  }

  async close() {
    await this.closeButton.click();
  }
}
