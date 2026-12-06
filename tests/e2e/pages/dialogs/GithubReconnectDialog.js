export class GithubReconnectDialog {
  constructor(page) {
    this.page = page;
    this.root = page.getByRole("dialog", { name: "Reconnect GitHub MCP" });
    this.heading = this.root.getByRole("heading", {
      level: 2,
      name: "Reconnect GitHub MCP",
    });
    this.closeButton = this.root.getByRole("button", { name: "Close dialog" });
    this.cancelButton = this.root.getByRole("button", { name: "Cancel" });
    this.copyButton = this.root.getByRole("button", {
      name: /^(Copy|Copied)$/,
    });
    this.tryAgainButton = this.root.getByRole("button", { name: "Try Again" });
    this.userCode = this.root.locator("code");
    this.alert = this.root.getByRole("alert");
  }

  verificationLink(url = "https://github.com/login/device") {
    return this.root.getByRole("link", { name: url });
  }
}
