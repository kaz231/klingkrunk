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
    await this.typeText(command);
    await this.pressKey("Enter");
  }

  async typeText(text) {
    await this.page.keyboard.type(text);
  }

  async pressKey(key) {
    await this.page.keyboard.press(key);
  }
}
