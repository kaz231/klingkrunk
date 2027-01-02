export class StatusFooterComponent {
  constructor(page) {
    this.page = page;
    this.root = page.locator("footer[aria-live='polite']");
    this.prPollProgressBar = this.root.getByRole("progressbar", {
      name: "GitHub polling progress",
    });
    this.offlineButton = this.root.getByRole("button", {
      name: /GitHub: Offline/,
    });
  }

  text(content) {
    return this.root.getByText(content);
  }

  async retryOffline() {
    await this.offlineButton.click();
  }
}
