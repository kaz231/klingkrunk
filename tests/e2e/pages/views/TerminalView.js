export class TerminalView {
  constructor(page) {
    this.page = page;
    this.activePanel = page.locator(
      "[data-testid='terminal-panel'][data-active='true']",
    );
    this.activeXterm = this.activePanel.locator(".xterm");
    this.activeRows = this.activePanel.locator(".xterm-rows");
  }

  async focus() {
    await this.activeXterm.click();
  }

  async typeCommand(command) {
    await this.focus();
    await this.page.keyboard.type(command);
    await this.page.keyboard.press("Enter");
  }
}
