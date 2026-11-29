export class SettingsDialog {
  constructor(page) {
    this.page = page;
    this.root = page.getByRole("dialog", { name: "Settings" });
    this.heading = this.root.getByRole("heading", {
      level: 2,
      name: "Settings",
    });
    this.connectorsHeading = this.root.getByRole("heading", {
      level: 3,
      name: "Connectors",
    });
    this.llmsHeading = this.root.getByRole("heading", {
      level: 3,
      name: "LLMs",
    });
    this.closeButton = this.root.getByRole("button", {
      name: "Close settings",
    });
  }

  tabButton(name) {
    return this.root.getByRole("button", { name });
  }

  notificationSwitch(name) {
    return this.root.getByRole("switch", { name });
  }

  llmModelHeading(name) {
    return this.root.getByRole("heading", { name, exact: true });
  }

  async openTab(name) {
    await this.tabButton(name).click();
  }

  async close() {
    await this.closeButton.click();
  }
}
