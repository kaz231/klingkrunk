export class ConfirmDialogs {
  constructor(page) {
    this.page = page;
    this.root = page.getByRole("dialog");
  }

  button(name) {
    return this.root.getByRole("button", { name });
  }

  async confirm(buttonName) {
    await this.button(buttonName).click();
  }

  async cancel() {
    await this.button("Cancel").click();
  }
}
