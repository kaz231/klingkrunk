import {
  createAtlassianStatus,
  createEmptySeed,
  createLlmModel,
  createLlmUsageLog,
  createPopulatedSeed,
  createWorkflow,
  expect,
  installSandboxDistRoute,
  test,
} from "./helpers/fixtures.js";
import {
  clearCalls,
  emitTauriEvent,
  failCommand,
  getCalls,
  getMockState,
  installTauriMock,
  overrideCommand,
} from "./helpers/tauriMock.js";

function attachErrorGuards(page) {
  const errors = [];
  page.on("pageerror", (err) => {
    errors.push(`pageerror: ${err.message}`);
  });
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      errors.push(`console.error: ${msg.text()}`);
    }
  });
  return errors;
}

test.describe("Tier 1 — F9 Settings Dialog Core Flows", () => {
  test("T1.1 Settings navigation, deep-link section opening, and Close/Escape reset", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(
      page,
      createPopulatedSeed({
        workflows: [
          createWorkflow({
            id: 1,
            project_id: 1,
            branch_template: "feat/{key}-{ai-title}",
          }),
        ],
        llmModels: [createLlmModel({ status: "not_installed" })],
      }),
    );
    await page.goto("/");

    const sidebar = page.locator("aside[aria-label='Task sidebar']");
    await sidebar
      .getByRole("button", { name: "Settings", exact: true })
      .click();

    const dialog = page.getByRole("dialog", { name: "Settings" });
    await expect(dialog).toBeVisible();
    const nav = dialog.getByRole("complementary", {
      name: "Settings navigation",
    });

    await expect(
      nav.getByRole("button", { name: "Connectors" }),
    ).toHaveAttribute("aria-current", "page");
    await expect(
      dialog.getByRole("heading", { level: 3, name: "Connectors" }),
    ).toBeVisible();

    await nav.getByRole("button", { name: "Notifications" }).click();
    await expect(
      nav.getByRole("button", { name: "Notifications" }),
    ).toHaveAttribute("aria-current", "page");
    await expect(
      dialog.getByRole("heading", { level: 3, name: "Notifications" }),
    ).toBeVisible();

    await nav.getByRole("button", { name: "LLMs" }).click();
    await expect(nav.getByRole("button", { name: "LLMs" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(
      dialog.getByRole("heading", { level: 3, name: "LLMs" }),
    ).toBeVisible();

    await dialog.getByRole("button", { name: "Close settings" }).click();
    await expect(dialog).toBeHidden();

    // Deep-link via CreateTaskDialog -> Open LLMs
    await sidebar
      .getByRole("button", { name: "New task", exact: true })
      .first()
      .click();
    const createDialog = page.getByRole("dialog", { name: /New Task/ });
    await createDialog.getByRole("button", { name: "Next" }).click();
    await createDialog.getByRole("button", { name: /SF-101/ }).click();
    await createDialog.getByRole("button", { name: "Next" }).click();
    await createDialog.getByRole("button", { name: "Open LLMs" }).click();

    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole("heading", { level: 3, name: "LLMs" }),
    ).toBeVisible();

    // Close SettingsDialog via Escape, close underlying CreateTaskDialog, then reopen via Sidebar -> resets to Connectors
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await createDialog.getByRole("button", { name: "Cancel" }).click();
    await expect(createDialog).toBeHidden();
    await sidebar
      .getByRole("button", { name: "Settings", exact: true })
      .click();
    await expect(
      dialog.getByRole("heading", { level: 3, name: "Connectors" }),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("T1.2 Atlassian MCP v2 connect & disconnect lifecycle", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(page, createEmptySeed());
    await page.goto("/");

    const sidebar = page.locator("aside[aria-label='Task sidebar']");
    await sidebar
      .getByRole("button", { name: "Settings", exact: true })
      .click();

    const dialog = page.getByRole("dialog", { name: "Settings" });
    const atlassianCard = dialog.locator("div.rounded-xl").filter({
      has: page.getByRole("heading", { level: 4, name: "Atlassian MCP v2" }),
    });

    await expect(atlassianCard).toContainText("Disconnected");
    await atlassianCard.getByRole("button", { name: "Connect" }).click();

    await expect
      .poll(async () => (await getCalls(page, "connect_atlassian_mcp")).length)
      .toBe(1);
    await expect(atlassianCard).toContainText("Connected");
    await expect(atlassianCard).toContainText("Ada Lovelace");
    await expect(atlassianCard).toContainText("ada@acme.dev");
    await expect(
      sidebar.locator("[title='Atlassian MCP v2 connected']"),
    ).toBeVisible();

    await atlassianCard.getByRole("button", { name: "Disconnect" }).click();
    await expect
      .poll(
        async () => (await getCalls(page, "disconnect_atlassian_mcp")).length,
      )
      .toBe(1);
    await expect(atlassianCard).toContainText("Disconnected");
    expect(errors).toEqual([]);
  });

  test("T1.3 GitHub MCP Device Flow (pending -> connected) and unassigned disconnect", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await page.clock.install();
    await installTauriMock(
      page,
      createEmptySeed({
        githubDeviceFlow: {
          sequence: [
            "pending",
            {
              status: "connected",
              account: {
                account_name: "dev-user",
                account_email: "dev@example.com",
              },
            },
          ],
        },
      }),
    );
    await page.goto("/");

    const sidebar = page.locator("aside[aria-label='Task sidebar']");
    await sidebar
      .getByRole("button", { name: "Settings", exact: true })
      .click();

    const dialog = page.getByRole("dialog", { name: "Settings" });
    const ghCard = dialog.locator("div.rounded-xl").filter({
      has: page.getByRole("heading", { level: 4, name: "GitHub MCP" }),
    });

    await expect(ghCard).toContainText("Disconnected");
    await ghCard.getByRole("button", { name: "Connect" }).click();

    await expect(
      ghCard.getByText("Waiting for GitHub authorization..."),
    ).toBeVisible();
    await expect(ghCard.locator("code")).toHaveText("ABCD-1234");
    const deviceLink = ghCard.getByRole("link", {
      name: "https://github.com/login/device",
    });
    await expect(deviceLink).toBeVisible();
    await deviceLink.click();
    await expect
      .poll(async () => (await getCalls(page, "open_external_url")).length)
      .toBe(1);

    // First poll: pending
    await page.clock.fastForward(1000);
    await expect(
      ghCard.getByText("Waiting for GitHub authorization..."),
    ).toBeVisible();

    // Second poll: connected
    await page.clock.fastForward(1000);
    await expect(ghCard).toContainText("1 account");
    await expect(ghCard).toContainText("dev-user");
    await expect(ghCard).toContainText("0 projects");
    await expect(
      ghCard.getByRole("button", { name: "Add GitHub Account" }),
    ).toBeVisible();
    await expect(
      sidebar.getByRole("button", { name: "GitHub Issues" }),
    ).toBeVisible();

    // Disconnect unassigned account immediately without confirmation prompt
    await ghCard.getByRole("button", { name: "Disconnect" }).click();
    await expect
      .poll(
        async () => (await getCalls(page, "disconnect_github_account")).length,
      )
      .toBe(1);
    expect((await getCalls(page, "disconnect_github_account"))[0].args).toEqual(
      {
        connectorId: "gh-1",
        force: false,
      },
    );
    await expect(ghCard).toContainText("Disconnected");
    expect(errors).toEqual([]);
  });

  test("T1.4 Slack MCP connect with OAuth overrides and unassigned disconnect", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(page, createEmptySeed());
    await page.goto("/");

    await page
      .locator("aside[aria-label='Task sidebar']")
      .getByRole("button", { name: "Settings", exact: true })
      .click();

    const dialog = page.getByRole("dialog", { name: "Settings" });
    const slackCard = dialog.locator("div.rounded-xl").filter({
      has: page.getByRole("heading", { level: 4, name: "Slack MCP" }),
    });

    await slackCard
      .getByRole("button", {
        name: "OAuth overrides (Client ID / Redirect URI)",
      })
      .click();
    await expect(
      slackCard.getByRole("button", { name: "Hide OAuth overrides" }),
    ).toBeVisible();

    await slackCard.getByLabel("Client ID (optional)").fill("  cid-custom  ");
    await slackCard
      .getByLabel("Client Secret (optional)")
      .fill("  sec-custom  ");
    await slackCard
      .getByLabel("Redirect URI (optional)")
      .fill("  https://example.com/cb  ");

    await slackCard.getByRole("button", { name: "Connect" }).click();
    await expect
      .poll(async () => (await getCalls(page, "connect_slack_mcp")).length)
      .toBe(1);
    expect((await getCalls(page, "connect_slack_mcp"))[0].args).toEqual({
      clientId: "cid-custom",
      clientSecret: "sec-custom",
      redirectUri: "https://example.com/cb",
    });

    await expect(slackCard).toContainText("1 workspace");
    await expect(slackCard).toContainText("Acme Eng");
    await expect(slackCard).toContainText("@ada");
    await expect(slackCard).toContainText("https://acme.slack.com");
    await expect(
      slackCard.getByRole("button", { name: "Add Slack Workspace" }),
    ).toBeVisible();

    await slackCard.getByRole("button", { name: "Disconnect" }).click();
    await expect(slackCard).toContainText("Disconnected");
    expect(errors).toEqual([]);
  });

  test("T1.5 Notifications tab load, toggle switches, and Send test notification", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(
      page,
      createEmptySeed({
        notifications: { prReady: true, prMerged: false },
      }),
    );
    await page.goto("/");

    await page
      .locator("aside[aria-label='Task sidebar']")
      .getByRole("button", { name: "Settings", exact: true })
      .click();
    const dialog = page.getByRole("dialog", { name: "Settings" });
    await dialog
      .getByRole("complementary", { name: "Settings navigation" })
      .getByRole("button", { name: "Notifications" })
      .click();

    const readySwitch = dialog.getByRole("switch", {
      name: "Toggle PR ready-to-merge notifications",
    });
    const mergedSwitch = dialog.getByRole("switch", {
      name: "Toggle PR merged notifications",
    });

    await expect(readySwitch).toHaveAttribute("aria-checked", "true");
    await expect(mergedSwitch).toHaveAttribute("aria-checked", "false");

    await readySwitch.click();
    await expect(readySwitch).toHaveAttribute("aria-checked", "false");
    expect(
      (await getCalls(page, "set_pr_ready_notifications_enabled"))[0].args,
    ).toEqual({ enabled: false });

    await mergedSwitch.click();
    await expect(mergedSwitch).toHaveAttribute("aria-checked", "true");
    expect(
      (await getCalls(page, "set_pr_merged_notifications_enabled"))[0].args,
    ).toEqual({ enabled: true });

    await dialog
      .getByRole("button", { name: "Send test notification" })
      .click();
    await expect
      .poll(async () => (await getCalls(page, "send_test_notification")).length)
      .toBe(1);
    expect(errors).toEqual([]);
  });

  test("T1.6 Local LLM download lifecycle, usage profiler refresh, Clear, and Delete", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    const log1 = createLlmUsageLog({ id: 1 });
    const log2 = createLlmUsageLog({
      id: 2,
      coldLoad: false,
      modelLoadMs: 0,
      inferenceMs: 95,
      totalMs: 95,
      promptTokens: 24,
      completionTokens: 5,
      outputText: "add-retry-backoff",
    });
    await installTauriMock(
      page,
      createEmptySeed({
        llmModels: [createLlmModel({ status: "not_installed" })],
        llmUsageLogs: [log1],
      }),
    );
    await page.goto("/");

    await page
      .locator("aside[aria-label='Task sidebar']")
      .getByRole("button", { name: "Settings", exact: true })
      .click();
    const dialog = page.getByRole("dialog", { name: "Settings" });
    await dialog
      .getByRole("complementary", { name: "Settings navigation" })
      .getByRole("button", { name: "LLMs" })
      .click();

    await expect(dialog).toContainText("Not installed");
    await expect(dialog).toContainText("Size: 2.33 GB");
    await expect(dialog).toContainText("185ms");
    await expect(dialog).toContainText("605ms");
    await expect(dialog).toContainText("tokens: 38 in / 8 out");

    await dialog.getByRole("button", { name: "Download" }).click();
    await expect
      .poll(async () => (await getCalls(page, "download_llm_model")).length)
      .toBe(1);
    await expect(dialog).toContainText("Downloading");
    await expect(dialog).toContainText("0 MB / 2.33 GB");

    await emitTauriEvent(page, "llm-download-progress", {
      modelId: "qwen3-4b-instruct-2507",
      modelName: "Qwen3-4B-Instruct-2507",
      status: "downloading",
      downloadedBytes: 1248640560,
      totalBytes: 2497281120,
      error: null,
    });
    await expect(dialog).toContainText("1.16 GB / 2.33 GB");
    await expect(dialog).toContainText("50%");

    await emitTauriEvent(page, "llm-download-progress", {
      modelId: "qwen3-4b-instruct-2507",
      modelName: "Qwen3-4B-Instruct-2507",
      status: "verifying",
      downloadedBytes: 2497281120,
      totalBytes: 2497281120,
      error: null,
    });
    await expect(dialog).toContainText("Verifying SHA-256");
    await expect(dialog).toContainText("Verifying SHA-256 checksum...");
    await expect(dialog.getByRole("button", { name: "Cancel" })).toBeDisabled();

    await emitTauriEvent(page, "llm-download-progress", {
      modelId: "qwen3-4b-instruct-2507",
      modelName: "Qwen3-4B-Instruct-2507",
      status: "completed",
      downloadedBytes: 2497281120,
      totalBytes: 2497281120,
      error: null,
    });
    await expect(dialog).toContainText("Installed");
    await expect(page.getByRole("status")).toContainText(
      "Qwen3-4B-Instruct-2507 downloaded and verified.",
    );

    // Live llm-usage-recorded event refreshes profiler
    await overrideCommand(page, "list_llm_usage_logs", {
      result: [log2, log1],
    });
    await emitTauriEvent(page, "llm-usage-recorded", null);
    await expect(dialog).toContainText("add-retry-backoff");
    await expect(dialog).toContainText("140ms");

    // Clear usage logs
    await dialog.getByRole("button", { name: "Clear" }).click();
    await expect(
      dialog.getByText("No local LLM runs recorded yet."),
    ).toBeVisible();

    // Delete installed model
    await dialog.getByRole("button", { name: "Delete" }).click();
    await expect(dialog).toContainText("Not installed");
    expect(errors).toEqual([]);
  });
});

test.describe("Tier 2 — F9 Settings Dialog Boundary & Error Cases", () => {
  test("T2.1 GitHub Device Flow slow_down backoff, expired_token, Cancel, and poll error", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await page.clock.install();
    await installTauriMock(
      page,
      createEmptySeed({
        githubDeviceFlow: {
          sequence: [
            { status: "slow_down", interval: 6 },
            { status: "expired_token", error: null },
          ],
        },
      }),
    );
    await page.goto("/");

    await page
      .locator("aside[aria-label='Task sidebar']")
      .getByRole("button", { name: "Settings", exact: true })
      .click();
    const dialog = page.getByRole("dialog", { name: "Settings" });
    const ghCard = dialog.locator("div.rounded-xl").filter({
      has: page.getByRole("heading", { level: 4, name: "GitHub MCP" }),
    });

    // Sub-case A: slow_down backoff (1s -> 6s) then expired_token
    await ghCard.getByRole("button", { name: "Connect" }).click();
    await page.clock.fastForward(1000);
    await expect
      .poll(
        async () => (await getCalls(page, "poll_github_device_flow")).length,
      )
      .toBe(1);

    // After 1000ms more, 6s backoff must NOT have fired yet
    await page.clock.fastForward(1000);
    expect(await getCalls(page, "poll_github_device_flow")).toHaveLength(1);

    // Complete remaining 5000ms -> expired_token fires
    await page.clock.fastForward(5000);
    await expect(ghCard).toContainText("GitHub authorization expired");
    await expect(
      ghCard.getByText("Waiting for GitHub authorization..."),
    ).toHaveCount(0);

    // Sub-case B: Cancel mid-flow clears without error and stops background polling
    await clearCalls(page);
    await ghCard.getByRole("button", { name: "Connect" }).click();
    await expect(
      ghCard.getByText("Waiting for GitHub authorization..."),
    ).toBeVisible();
    await ghCard.getByRole("button", { name: "Cancel" }).click();
    await expect(
      ghCard.getByText("Waiting for GitHub authorization..."),
    ).toHaveCount(0);
    await page.clock.fastForward(5000);
    expect(await getCalls(page, "poll_github_device_flow")).toHaveLength(0);

    // Sub-case C: poll_github_device_flow IPC error
    await clearCalls(page);
    await failCommand(page, "poll_github_device_flow", "GitHub OAuth 502", {
      once: true,
    });
    await ghCard.getByRole("button", { name: "Connect" }).click();
    await page.clock.fastForward(1000);
    await expect(ghCard).toContainText("GitHub OAuth 502");
    expect(errors).toEqual([]);
  });

  test("T2.2 Guarded disconnect confirmation & force unassign for GitHub and Slack accounts", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(page, createPopulatedSeed());
    await page.goto("/");

    await page
      .locator("aside[aria-label='Task sidebar']")
      .getByRole("button", { name: "Settings", exact: true })
      .click();
    const dialog = page.getByRole("dialog", { name: "Settings" });

    // GitHub guarded disconnect: Cancel then Disconnect & Unassign
    const ghCard = dialog.locator("div.rounded-xl").filter({
      has: page.getByRole("heading", { level: 4, name: "GitHub MCP" }),
    });
    await ghCard.getByRole("button", { name: "Disconnect" }).click();
    await expect(ghCard).toContainText(
      "This account is currently assigned to 1 project.",
    );
    await ghCard.getByRole("button", { name: "Cancel" }).click();
    await expect(ghCard).toContainText("octocat");

    await ghCard.getByRole("button", { name: "Disconnect" }).click();
    await ghCard.getByRole("button", { name: "Disconnect & Unassign" }).click();
    await expect(ghCard).toContainText("Disconnected");

    // Slack guarded disconnect: Disconnect & Unassign
    const slackCard = dialog.locator("div.rounded-xl").filter({
      has: page.getByRole("heading", { level: 4, name: "Slack MCP" }),
    });
    await slackCard.getByRole("button", { name: "Disconnect" }).click();
    await expect(slackCard).toContainText(
      "This workspace is currently assigned to 1 project.",
    );
    await slackCard
      .getByRole("button", { name: "Disconnect & Unassign" })
      .click();
    await expect(slackCard).toContainText("Disconnected");

    const state = await getMockState(page);
    expect(state.projects[0].github_connector_id).toBeNull();
    expect(state.projects[0].slack_connector_id).toBeNull();
    expect(errors).toEqual([]);
  });

  test("T2.3 Slack OAuth whitespace coercion and connect_slack_mcp / connect_atlassian_mcp IPC errors", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(
      page,
      createEmptySeed({
        atlassianStatus: createAtlassianStatus({ status: "disconnected" }),
      }),
    );
    await failCommand(page, "connect_slack_mcp", "Invalid Slack redirect URI");
    await failCommand(
      page,
      "connect_atlassian_mcp",
      "OAuth callback timed out",
    );
    await page.goto("/");

    await page
      .locator("aside[aria-label='Task sidebar']")
      .getByRole("button", { name: "Settings", exact: true })
      .click();
    const dialog = page.getByRole("dialog", { name: "Settings" });

    const slackCard = dialog.locator("div.rounded-xl").filter({
      has: page.getByRole("heading", { level: 4, name: "Slack MCP" }),
    });
    await slackCard
      .getByRole("button", {
        name: "OAuth overrides (Client ID / Redirect URI)",
      })
      .click();
    await slackCard.getByLabel("Client ID (optional)").fill("   ");
    await slackCard.getByLabel("Client Secret (optional)").fill("   ");
    await slackCard.getByLabel("Redirect URI (optional)").fill("   ");
    await slackCard.getByRole("button", { name: "Connect" }).click();

    await expect(slackCard).toContainText("Invalid Slack redirect URI");
    expect((await getCalls(page, "connect_slack_mcp"))[0].args).toEqual({
      clientId: null,
      clientSecret: null,
      redirectUri: null,
    });

    const atlassianCard = dialog.locator("div.rounded-xl").filter({
      has: page.getByRole("heading", { level: 4, name: "Atlassian MCP v2" }),
    });
    await atlassianCard.getByRole("button", { name: "Connect" }).click();
    await expect(atlassianCard).toContainText("OAuth callback timed out");
    await expect(atlassianCard).toContainText("Disconnected");
    expect(errors).toEqual([]);
  });

  test("T2.4 LLM download failure, progress error toast, mid-download Cancel, and delete error", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(
      page,
      createEmptySeed({
        llmModels: [createLlmModel({ status: "not_installed" })],
      }),
    );
    await failCommand(page, "download_llm_model", "Insufficient disk space", {
      once: true,
    });
    await page.goto("/");

    await page
      .locator("aside[aria-label='Task sidebar']")
      .getByRole("button", { name: "Settings", exact: true })
      .click();
    const dialog = page.getByRole("dialog", { name: "Settings" });
    await dialog
      .getByRole("complementary", { name: "Settings navigation" })
      .getByRole("button", { name: "LLMs" })
      .click();

    // 1. download_llm_model rejects -> inline error banner
    await dialog.getByRole("button", { name: "Download" }).click();
    await expect(dialog).toContainText("Insufficient disk space");
    await expect(dialog).toContainText("Not installed");

    // 2. Progress error event -> ToastBanner & reverts to Not installed
    await dialog.getByRole("button", { name: "Download" }).click();
    await emitTauriEvent(page, "llm-download-progress", {
      modelId: "qwen3-4b-instruct-2507",
      modelName: "Qwen3-4B-Instruct-2507",
      status: "error",
      downloadedBytes: 0,
      totalBytes: 2497281120,
      error: "Checksum mismatch",
    });
    await expect(page.getByRole("status")).toContainText("Checksum mismatch");
    await expect(dialog).toContainText("Not installed");

    // 3. Cancel active download -> invokes cancel_llm_download & reverts cleanly
    await dialog.getByRole("button", { name: "Download" }).click();
    await expect(dialog).toContainText("Downloading");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect
      .poll(async () => (await getCalls(page, "cancel_llm_download")).length)
      .toBe(1);
    await expect(dialog).toContainText("Not installed");

    // 4. Delete error on installed model
    await emitTauriEvent(page, "llm-download-progress", {
      modelId: "qwen3-4b-instruct-2507",
      modelName: "Qwen3-4B-Instruct-2507",
      status: "completed",
      downloadedBytes: 2497281120,
      totalBytes: 2497281120,
      error: null,
    });
    await expect(dialog).toContainText("Installed");
    await failCommand(page, "delete_llm_model", "File busy", { once: true });
    await dialog.getByRole("button", { name: "Delete" }).click();
    await expect(dialog).toContainText("File busy");
    await expect(dialog).toContainText("Installed");
    expect(errors).toEqual([]);
  });

  test("T2.5 LLM Profiler all-error usage logs, promptChars fallback, and list/clear usage errors", async ({
    page,
    context,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(
      page,
      createEmptySeed({
        llmUsageLogs: [
          createLlmUsageLog({
            id: 1,
            coldLoad: true,
            inferenceMs: 999,
            totalMs: 1200,
            promptTokens: null,
            completionTokens: null,
            promptChars: 210,
            outputText: null,
            error: "Model OOM",
          }),
        ],
      }),
    );
    await failCommand(page, "clear_llm_usage_logs", "DB locked", {
      once: true,
    });
    await page.goto("/");

    await page
      .locator("aside[aria-label='Task sidebar']")
      .getByRole("button", { name: "Settings", exact: true })
      .click();
    const dialog = page.getByRole("dialog", { name: "Settings" });
    await dialog
      .getByRole("complementary", { name: "Settings navigation" })
      .getByRole("button", { name: "LLMs" })
      .click();

    await expect(dialog).toContainText("Model OOM");
    await expect(dialog).toContainText("prompt: 210 chars");
    const avgInfCard = dialog
      .getByText("Avg Inference", { exact: true })
      .locator("..");
    const avgTotCard = dialog
      .getByText("Avg Total", { exact: true })
      .locator("..");
    await expect(avgInfCard.getByText("0ms", { exact: true })).toBeVisible();
    await expect(avgTotCard.getByText("0ms", { exact: true })).toBeVisible();

    // Clear fails -> shows DB locked and keeps logs
    await dialog.getByRole("button", { name: "Clear" }).click();
    await expect(dialog).toContainText("DB locked");
    await expect(dialog).toContainText("Model OOM");

    // Sub-case B: list_llm_usage_logs failure degrades gracefully
    const pageB = await context.newPage();
    await installSandboxDistRoute(pageB);
    const errorsB = attachErrorGuards(pageB);
    await installTauriMock(pageB, createEmptySeed());
    await failCommand(pageB, "list_llm_usage_logs", "Usage query failed");
    await pageB.goto("/");

    await pageB
      .locator("aside[aria-label='Task sidebar']")
      .getByRole("button", { name: "Settings", exact: true })
      .click();
    const dialogB = pageB.getByRole("dialog", { name: "Settings" });
    await dialogB
      .getByRole("complementary", { name: "Settings navigation" })
      .getByRole("button", { name: "LLMs" })
      .click();

    await expect(
      dialogB.getByRole("heading", {
        level: 4,
        name: "Qwen3-4B-Instruct-2507",
      }),
    ).toBeVisible();
    await expect(
      dialogB.getByText("No local LLM runs recorded yet."),
    ).toBeVisible();
    await pageB.close();
    expect(errors).toEqual([]);
    expect(errorsB).toEqual([]);
  });

  test("T2.6 Notifications IPC failure rollback and send_test_notification error", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(
      page,
      createEmptySeed({
        notifications: { prReady: true, prMerged: false },
      }),
    );
    await failCommand(
      page,
      "set_pr_ready_notifications_enabled",
      "Defaults write failed",
    );
    await failCommand(
      page,
      "set_pr_merged_notifications_enabled",
      "Plist locked",
    );
    await failCommand(
      page,
      "send_test_notification",
      "Notification permission denied",
    );
    await page.goto("/");

    await page
      .locator("aside[aria-label='Task sidebar']")
      .getByRole("button", { name: "Settings", exact: true })
      .click();
    const dialog = page.getByRole("dialog", { name: "Settings" });
    await dialog
      .getByRole("complementary", { name: "Settings navigation" })
      .getByRole("button", { name: "Notifications" })
      .click();

    const readySwitch = dialog.getByRole("switch", {
      name: "Toggle PR ready-to-merge notifications",
    });
    const mergedSwitch = dialog.getByRole("switch", {
      name: "Toggle PR merged notifications",
    });

    await readySwitch.click();
    await expect(dialog).toContainText("Defaults write failed");
    await expect(readySwitch).toHaveAttribute("aria-checked", "true");

    await mergedSwitch.click();
    await expect(dialog).toContainText("Plist locked");
    await expect(mergedSwitch).toHaveAttribute("aria-checked", "false");

    await dialog
      .getByRole("button", { name: "Send test notification" })
      .click();
    await expect(dialog).toContainText("Notification permission denied");
    expect(errors).toEqual([]);
  });
});
