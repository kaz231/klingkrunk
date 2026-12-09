export class PrDetailsDrawer {
  constructor(page) {
    this.page = page;
    this.root = page.locator("aside[aria-label='Pull request details']");
    this.closeButton = this.root.getByRole("button", { name: "Close sidebar" });
    this.codeReviewButton = this.root.getByRole("button", {
      name: "Code review",
    });
    this.refreshButton = this.root.getByRole("button", { name: "Refresh" });
    this.commentsBadge = this.root.getByTestId("pr-drawer-comments-badge");
  }

  sectionHeading(name) {
    return this.root.getByRole("heading", { level: 3, name });
  }

  commentResolutionBadges(label) {
    return this.root.getByText(label, { exact: true });
  }

  link(name) {
    return this.root.getByRole("link", { name });
  }

  async openCodeReview() {
    await this.codeReviewButton.click();
  }

  async refresh() {
    await this.refreshButton.click();
  }

  async close() {
    await this.closeButton.click();
  }
}
