import { createPopulatedSeed, expect, test } from "./helpers/fixtures.js";

test.describe("Local IPC Interactive Approval Gate", () => {
  test("queues approval prompts, shows prompt metadata, and handles Allow and Deny", async ({
    app,
  }) => {
    const seed = createPopulatedSeed();
    await app.boot(seed);

    const dialog = app.localIpcApprovalDialog;
    await expect(dialog.root).not.toBeVisible();

    const firstPrompt = {
      requestId: "ipc-req-e2e-1",
      method: "update_workflow",
      riskClass: "destructive",
      targetProjectId: 1,
      targetWorkflowId: 10,
      summary:
        "Update workflow 10 ('CI Pipeline') on project 'Backend' (/repo)",
      reasons: ["Replaces existing workflow 10 configuration and steps"],
      peerUid: 501,
      clientPid: 4321,
      clientName: "antigravity-mcp",
    };

    const secondPrompt = {
      requestId: "ipc-req-e2e-2",
      method: "create_workflow",
      riskClass: "privileged",
      targetProjectId: 1,
      targetWorkflowId: null,
      summary: "Create workflow 'Deploy' on project 'Backend' (/repo)",
      reasons: ["Workflow contains shell script execution steps"],
      peerUid: 501,
      clientPid: 9876,
      clientName: "klingkrunk-mcp",
    };

    await app.emitEvent("local-ipc://approval-required", firstPrompt);
    await app.emitEvent("local-ipc://approval-required", secondPrompt);

    await expect(dialog.root).toBeVisible();
    await expect(dialog.methodBadge).toContainText("update_workflow");
    await expect(dialog.riskBadge).toContainText("Destructive");
    await expect(dialog.queueBadge).toContainText("1 of 2 pending");
    await expect(dialog.summary).toContainText(
      "Update workflow 10 ('CI Pipeline') on project 'Backend' (/repo)",
    );
    await expect(dialog.reasons).toContainText(
      "Replaces existing workflow 10 configuration and steps",
    );
    await expect(dialog.targets).toContainText("Project #1");
    await expect(dialog.targets).toContainText("Workflow #10");
    await expect(dialog.client).toContainText("antigravity-mcp");
    await expect(dialog.client).toContainText("PID 4321");
    await expect(dialog.client).toContainText("UID 501");

    // Allow the first queued prompt; dialog stays open and advances to the second prompt.
    await dialog.allow();

    await expect(dialog.root).toBeVisible();
    await expect(dialog.methodBadge).toContainText("create_workflow");
    await expect(dialog.riskBadge).toContainText("Privileged");
    await expect(dialog.queueBadge).not.toBeVisible();
    await expect(dialog.client).toContainText("klingkrunk-mcp");

    // Deny the second prompt with a reason.
    await dialog.deny("Do not add shell script steps");
    await expect(dialog.root).not.toBeVisible();

    const calls = await app.getCalls("resolve_local_ipc_approval");
    expect(calls).toHaveLength(2);
    expect(calls[0].args).toEqual({
      requestId: "ipc-req-e2e-1",
      decision: "allow",
      reason: null,
    });
    expect(calls[1].args).toEqual({
      requestId: "ipc-req-e2e-2",
      decision: "deny",
      reason: "Do not add shell script steps",
    });
  });

  test("dismisses pending dialog when host emits local-ipc://approval-resolved (e.g. timeout)", async ({
    app,
  }) => {
    const seed = createPopulatedSeed();
    await app.boot(seed);

    const dialog = app.localIpcApprovalDialog;
    await app.emitEvent("local-ipc://approval-required", {
      requestId: "ipc-req-timeout-1",
      method: "update_workflow",
      riskClass: "destructive",
      targetProjectId: 2,
      targetWorkflowId: 5,
      summary: "Update workflow 5 ('Release') on project 'Frontend'",
      reasons: ["Modifies workflow steps"],
      peerUid: 501,
      clientPid: null,
      clientName: null,
    });

    await expect(dialog.root).toBeVisible();
    await expect(dialog.client).toContainText("Unknown MCP client");

    await app.emitEvent("local-ipc://approval-resolved", {
      requestId: "ipc-req-timeout-1",
      decision: "deny",
      reason:
        "Secondary host approval timed out after 60s for 'update_workflow'",
    });

    await expect(dialog.root).not.toBeVisible();
  });
});
