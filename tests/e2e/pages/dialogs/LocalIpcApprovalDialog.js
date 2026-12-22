export class LocalIpcApprovalDialog {
  constructor(page) {
    this.page = page;
    this.root = page.getByTestId("local-ipc-approval-dialog");
    this.methodBadge = this.root.getByTestId("local-ipc-approval-method");
    this.riskBadge = this.root.getByTestId("local-ipc-approval-risk");
    this.queueBadge = this.root.getByTestId("local-ipc-approval-queue");
    this.summary = this.root.getByTestId("local-ipc-approval-summary");
    this.reasons = this.root.getByTestId("local-ipc-approval-reasons");
    this.targets = this.root.getByTestId("local-ipc-approval-targets");
    this.client = this.root.getByTestId("local-ipc-approval-client");
    this.reasonInput = this.root.getByTestId("local-ipc-approval-reason-input");
    this.errorAlert = this.root.getByTestId("local-ipc-approval-error");
    this.allowButton = this.root.getByTestId("local-ipc-approval-allow-btn");
    this.denyButton = this.root.getByTestId("local-ipc-approval-deny-btn");
  }

  async allow() {
    await this.allowButton.click();
  }

  async deny(reason = "") {
    if (reason) {
      await this.reasonInput.fill(reason);
    }
    await this.denyButton.click();
  }
}
