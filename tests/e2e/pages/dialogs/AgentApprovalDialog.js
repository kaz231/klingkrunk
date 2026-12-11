export class AgentApprovalDialog {
  constructor(page) {
    this.page = page;
    this.root = page.getByTestId("agent-approval-dialog");
    this.agentBadge = this.root.getByTestId("approval-dialog-agent");
    this.toolBadge = this.root.getByTestId("approval-dialog-tool");
    this.target = this.root.getByTestId("approval-dialog-target");
    this.preview = this.root.getByTestId("approval-dialog-preview");
    this.reason = this.root.getByTestId("approval-dialog-reason");
    this.alternativePrompt = this.root.getByTestId(
      "approval-alternative-prompt",
    );
    this.approveButton = this.root.getByTestId("approval-approve-btn");
    this.rejectButton = this.root.getByTestId("approval-reject-btn");
  }

  async approve() {
    await this.approveButton.click();
  }

  async reject(alternativeInstructions = "") {
    if (alternativeInstructions) {
      await this.alternativePrompt.fill(alternativeInstructions);
    }
    await this.rejectButton.click();
  }
}
