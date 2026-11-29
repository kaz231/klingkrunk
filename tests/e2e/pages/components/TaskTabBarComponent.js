export class TaskTabBarComponent {
  constructor(page) {
    this.page = page;
    this.tablist = page.getByRole("tablist", { name: "Task tabs" });
    this.overviewTab = this.tablist.getByRole("tab", { name: "Overview" });
    this.newTerminalButton = page.getByRole("button", {
      name: "New terminal tab",
    });
    this.closeActiveTerminalTabButton = page.getByRole("button", {
      name: /^Close .* tab$/,
    });
  }

  tab(name) {
    return this.tablist.getByRole("tab", { name });
  }

  closeTabButton(tabName) {
    return this.page.getByRole("button", { name: `Close ${tabName} tab` });
  }

  async selectOverview() {
    await this.overviewTab.click();
  }

  async openNewTerminalTab() {
    await this.newTerminalButton.click();
  }

  async closeTerminalTab(tabName) {
    if (tabName) {
      await this.closeTabButton(tabName).click();
    } else {
      await this.closeActiveTerminalTabButton.click();
    }
  }
}
