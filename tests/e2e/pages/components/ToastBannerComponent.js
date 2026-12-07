export class ToastBannerComponent {
  constructor(page) {
    this.page = page;
    this.root = page.getByRole("status");
    this.dismissButton = page.getByRole("button", {
      name: "Dismiss notification",
    });
  }

  get links() {
    return this.root.getByRole("link");
  }

  link(name) {
    return this.root.getByRole("link", { name });
  }

  actionButton(name) {
    return this.root.getByRole("button", { name });
  }

  async dismiss() {
    await this.dismissButton.click();
  }
}
