export class ToastBannerComponent {
  constructor(page) {
    this.page = page;
    this.root = page.getByRole("status");
    this.dismissButton = page.getByRole("button", {
      name: "Dismiss notification",
    });
  }

  actionButton(name) {
    return this.root.getByRole("button", { name });
  }

  async dismiss() {
    await this.dismissButton.click();
  }
}
