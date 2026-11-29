export class TaskTabBarComponent {
  constructor(page) {
    this.page = page;
    this.closeActiveTerminalTabButton = page.getByRole("button", {
      name: /^Close .* tab$/,
    });
  }

  async closeTerminalTab() {
    await this.closeActiveTerminalTabButton.click();
  }
}
