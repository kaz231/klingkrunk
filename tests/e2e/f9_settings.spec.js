import {
  createAtlassianStatus,
  createEmptySeed,
  createGithubAccount,
  createLlmModel,
  createLlmUsageLog,
  createPopulatedSeed,
  createWorkflow,
  expect,
  test,
} from "./helpers/fixtures.js";

test.describe("Tier 1 — F9 Settings Dialog Core Flows", () => {
  test("T1.1 Settings navigation, deep-link section opening, and Close/Escape reset", async ({
    app,
  }) => {
    await app.boot(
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

    await app.sidebar.openSettings();

    const settings = app.settingsDialog;
    await expect(settings.root).toBeVisible();
    await expect(settings.tabButton("Connectors")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(settings.connectorsHeading).toBeVisible();

    await settings.openTab("Notifications");
    await expect(settings.tabButton("Notifications")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(settings.notificationsHeading).toBeVisible();

    await settings.openTab("LLMs");
    await expect(settings.tabButton("LLMs")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(settings.llmsHeading).toBeVisible();

    await settings.openTab("OS");
    await expect(settings.tabButton("OS")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(settings.osHeading).toBeVisible();

    await settings.openTab("About");
    await expect(settings.tabButton("About")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(settings.aboutHeading).toBeVisible();

    await settings.close();
    await expect(settings.root).toBeHidden();

    // Deep-link via CreateTaskDialog -> Open LLMs
    await app.sidebar.openNewTask();
    await app.createTaskDialog.selectIssue("SF-101");
    await app.createTaskDialog.next();
    await app.createTaskDialog.openLlmsButton.click();

    await expect(settings.root).toBeVisible();
    await expect(settings.llmsHeading).toBeVisible();

    // Close SettingsDialog via Escape, close underlying CreateTaskDialog, then reopen via Sidebar -> resets to Connectors
    await app.page.keyboard.press("Escape");
    await expect(settings.root).toBeHidden();
    await app.createTaskDialog.cancel();
    await expect(app.createTaskDialog.root).toBeHidden();

    await app.sidebar.openSettings();
    await expect(settings.connectorsHeading).toBeVisible();
  });

  test("T1.2 Atlassian MCP v2 connect & disconnect lifecycle", async ({
    app,
  }) => {
    await app.boot(createEmptySeed());

    await app.sidebar.openSettings();

    const atlassianCard = app.settingsDialog.atlassianCard;
    await expect(atlassianCard).toContainText("Disconnected");
    await atlassianCard.getByRole("button", { name: "Connect" }).click();

    await expect
      .poll(async () => (await app.getCalls("connect_atlassian_mcp")).length)
      .toBe(1);
    await expect(atlassianCard).toContainText("Connected");
    await expect(atlassianCard).toContainText("Ada Lovelace");
    await expect(atlassianCard).toContainText("ada@acme.dev");
    await expect(app.sidebar.atlassianIssuesButton).toHaveCount(0);

    await atlassianCard.getByRole("button", { name: "Disconnect" }).click();
    await expect
      .poll(async () => (await app.getCalls("disconnect_atlassian_mcp")).length)
      .toBe(1);
    await expect(atlassianCard).toContainText("Disconnected");
  });

  test("T1.3 GitHub MCP Device Flow (pending -> connected) and unassigned disconnect", async ({
    app,
  }) => {
    await app.page.clock.install();
    await app.boot(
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

    await app.sidebar.openSettings();
    const ghCard = app.settingsDialog.githubCard;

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
      .poll(async () => (await app.getCalls("open_external_url")).length)
      .toBe(1);

    // First poll: pending
    await app.page.clock.fastForward(1000);
    await expect(
      ghCard.getByText("Waiting for GitHub authorization..."),
    ).toBeVisible();

    // Second poll: connected
    await app.page.clock.fastForward(1000);
    await expect(ghCard).toContainText("1 account");
    await expect(ghCard).toContainText("dev-user");
    await expect(ghCard).toContainText("0 projects");
    await expect(
      ghCard.getByRole("button", { name: "Add GitHub Account" }),
    ).toBeVisible();
    await expect(app.sidebar.githubIssuesButton).toHaveCount(0);

    // Disconnect unassigned account immediately without confirmation prompt
    await ghCard.getByRole("button", { name: "Disconnect" }).click();
    await expect
      .poll(
        async () => (await app.getCalls("disconnect_github_account")).length,
      )
      .toBe(1);
    expect((await app.getCalls("disconnect_github_account"))[0].args).toEqual({
      connectorId: "gh-1",
      force: false,
    });
    await expect(ghCard).toContainText("Disconnected");
  });

  test("T1.4 Slack MCP connect with OAuth overrides and unassigned disconnect", async ({
    app,
  }) => {
    await app.boot(createEmptySeed());

    await app.sidebar.openSettings();
    const slackCard = app.settingsDialog.slackCard;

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
      .poll(async () => (await app.getCalls("connect_slack_mcp")).length)
      .toBe(1);
    expect((await app.getCalls("connect_slack_mcp"))[0].args).toEqual({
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
  });

  test("T1.5 Notifications tab load, toggle switches, and Send test notification", async ({
    app,
  }) => {
    await app.boot(
      createEmptySeed({
        notifications: { prReady: true, prMerged: false },
      }),
    );

    await app.sidebar.openSettings();
    const settings = app.settingsDialog;
    await settings.openTab("Notifications");

    const readySwitch = settings.notificationSwitch(
      "Toggle PR ready-to-merge notifications",
    );
    const mergedSwitch = settings.notificationSwitch(
      "Toggle PR merged notifications",
    );

    await expect(readySwitch).toHaveAttribute("aria-checked", "true");
    await expect(mergedSwitch).toHaveAttribute("aria-checked", "false");

    await readySwitch.click();
    await expect(readySwitch).toHaveAttribute("aria-checked", "false");
    expect(
      (await app.getCalls("set_pr_ready_notifications_enabled"))[0].args,
    ).toEqual({ enabled: false });

    await mergedSwitch.click();
    await expect(mergedSwitch).toHaveAttribute("aria-checked", "true");
    expect(
      (await app.getCalls("set_pr_merged_notifications_enabled"))[0].args,
    ).toEqual({ enabled: true });

    await settings.sendTestNotificationButton.click();
    await expect
      .poll(async () => (await app.getCalls("send_test_notification")).length)
      .toBe(1);
  });

  test("T1.6 Local LLM download lifecycle, usage profiler refresh, Clear, and Delete", async ({
    app,
  }) => {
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
    await app.boot(
      createEmptySeed({
        llmModels: [createLlmModel({ status: "not_installed" })],
        llmUsageLogs: [log1],
      }),
    );

    await app.sidebar.openSettings();
    const settings = app.settingsDialog;
    await settings.openTab("LLMs");

    await expect(settings.root).toContainText("Not installed");
    await expect(settings.root).toContainText("Size: 2.33 GB");
    await expect(settings.root).toContainText("185ms");
    await expect(settings.root).toContainText("605ms");
    await expect(settings.root).toContainText("tokens: 38 in / 8 out");

    await settings.downloadModelButton.click();
    await expect
      .poll(async () => (await app.getCalls("download_llm_model")).length)
      .toBe(1);
    await expect(settings.root).toContainText("Downloading");
    await expect(settings.root).toContainText("0 MB / 2.33 GB");

    await app.emitEvent("llm-download-progress", {
      modelId: "qwen3-4b-instruct-2507",
      modelName: "Qwen3-4B-Instruct-2507",
      status: "downloading",
      downloadedBytes: 1248640560,
      totalBytes: 2497281120,
      error: null,
    });
    await expect(settings.root).toContainText("1.16 GB / 2.33 GB");
    await expect(settings.root).toContainText("50%");

    await app.emitEvent("llm-download-progress", {
      modelId: "qwen3-4b-instruct-2507",
      modelName: "Qwen3-4B-Instruct-2507",
      status: "verifying",
      downloadedBytes: 2497281120,
      totalBytes: 2497281120,
      error: null,
    });
    await expect(settings.root).toContainText("Verifying SHA-256");
    await expect(settings.root).toContainText("Verifying SHA-256 checksum...");
    await expect(settings.cancelDownloadButton).toBeDisabled();

    await app.emitEvent("llm-download-progress", {
      modelId: "qwen3-4b-instruct-2507",
      modelName: "Qwen3-4B-Instruct-2507",
      status: "completed",
      downloadedBytes: 2497281120,
      totalBytes: 2497281120,
      error: null,
    });
    await expect(settings.root).toContainText("Installed");
    await expect(app.toast.root).toContainText(
      "Qwen3-4B-Instruct-2507 downloaded and verified.",
    );

    // Live llm-usage-recorded event refreshes profiler
    await app.overrideCommand("list_llm_usage_logs", {
      result: [log2, log1],
    });
    await app.emitEvent("llm-usage-recorded", null);
    await expect(settings.root).toContainText("add-retry-backoff");
    await expect(settings.root).toContainText("140ms");

    // Clear usage logs
    await settings.clearUsageLogsButton.click();
    await expect(
      settings.root.getByText("No local LLM runs recorded yet."),
    ).toBeVisible();

    // Delete installed model
    await settings.deleteModelButton.click();
    await expect(settings.root).toContainText("Not installed");
  });

  test("T1.7 OS tab defaults off, toggles idle system and display sleep, and persists", async ({
    app,
  }) => {
    await app.boot(createEmptySeed());

    await app.sidebar.openSettings();
    const settings = app.settingsDialog;
    await settings.openTab("OS");
    await expect(settings.osHeading).toBeVisible();

    const systemSwitch = settings.osSwitch("Toggle prevent idle system sleep");
    const displaySwitch = settings.osSwitch("Toggle prevent display sleep");

    await expect(systemSwitch).toHaveAttribute("aria-checked", "false");
    await expect(displaySwitch).toHaveAttribute("aria-checked", "false");

    await systemSwitch.click();
    await expect(systemSwitch).toHaveAttribute("aria-checked", "true");
    expect(
      (await app.getCalls("set_prevent_system_sleep_enabled"))[0].args,
    ).toEqual({ enabled: true });

    await displaySwitch.click();
    await expect(displaySwitch).toHaveAttribute("aria-checked", "true");
    expect(
      (await app.getCalls("set_prevent_display_sleep_enabled"))[0].args,
    ).toEqual({ enabled: true });

    // Close and reopen Settings -> OS tab preserves persisted state
    await settings.close();
    await expect(settings.root).toBeHidden();

    await app.sidebar.openSettings();
    await settings.openTab("OS");
    await expect(systemSwitch).toHaveAttribute("aria-checked", "true");
    await expect(displaySwitch).toHaveAttribute("aria-checked", "true");
  });

  test("T1.8 About tab displays the app version", async ({ app }) => {
    await app.boot(createEmptySeed());

    await app.sidebar.openSettings();
    const settings = app.settingsDialog;
    await settings.openTab("About");

    await expect(settings.aboutHeading).toBeVisible();
    await expect(settings.aboutAppVersion).toHaveText("0.1.0");
    await expect
      .poll(async () => (await app.getCalls("plugin:app|version")).length)
      .toBe(1);
  });

  test("T1.9 Startup update toast and Settings > About update check and install", async ({
    app,
    openAppPage,
  }) => {
    // 1. Startup check finds update -> toast with version & CTA triggers download_and_install + restart
    await app.boot(
      createEmptySeed({
        appVersion: "0.1.0",
        availableUpdate: {
          version: "0.2.0",
          body: "Automated updates support.",
        },
      }),
    );

    await expect(app.toast.root).toContainText("Version 0.2.0 is available.");
    await app.toast.actionButton("Update").click();

    await expect
      .poll(
        async () =>
          (await app.getCalls("plugin:updater|download_and_install")).length,
      )
      .toBe(1);
    await expect
      .poll(async () => (await app.getCalls("plugin:process|restart")).length)
      .toBe(1);

    // 2. About tab -> up-to-date state when no update is returned
    const appUpToDate = await openAppPage();
    await appUpToDate.boot(createEmptySeed({ appVersion: "0.1.0" }));
    await appUpToDate.sidebar.openSettings();
    const settingsA = appUpToDate.settingsDialog;
    await settingsA.openTab("About");

    await settingsA.checkUpdatesButton.click();
    await expect(settingsA.root).toContainText("Up to date");
    await expect(settingsA.aboutUpdateStatus).toContainText(
      "You're up to date (0.1.0).",
    );

    // 3. About tab -> available update check & install flow
    const appUpdateAvailable = await openAppPage();
    await appUpdateAvailable.boot(
      createEmptySeed({
        appVersion: "0.1.0",
        availableUpdate: {
          version: "0.2.0",
          body: "Automated updates support.",
        },
      }),
    );
    await appUpdateAvailable.sidebar.openSettings();
    const settingsB = appUpdateAvailable.settingsDialog;
    await settingsB.openTab("About");

    await settingsB.checkUpdatesButton.click();
    await expect(settingsB.root).toContainText("v0.2.0 available");
    await expect(settingsB.root).toContainText("Automated updates support.");
    await settingsB.installUpdateButton.click();

    await expect
      .poll(
        async () =>
          (
            await appUpdateAvailable.getCalls(
              "plugin:updater|download_and_install",
            )
          ).length,
      )
      .toBe(1);
    await expect
      .poll(
        async () =>
          (await appUpdateAvailable.getCalls("plugin:process|restart")).length,
      )
      .toBe(1);
  });
});

test.describe("Tier 2 — F9 Settings Dialog Boundary & Error Cases", () => {
  test("T2.1 GitHub Device Flow slow_down backoff, expired_token, Cancel, and poll error", async ({
    app,
  }) => {
    await app.page.clock.install();
    await app.boot(
      createEmptySeed({
        githubDeviceFlow: {
          sequence: [
            { status: "slow_down", interval: 6 },
            { status: "expired_token", error: null },
          ],
        },
      }),
    );

    await app.sidebar.openSettings();
    const ghCard = app.settingsDialog.githubCard;

    // Sub-case A: slow_down backoff (1s -> 6s) then expired_token
    await ghCard.getByRole("button", { name: "Connect" }).click();
    await app.page.clock.fastForward(1000);
    await expect
      .poll(async () => (await app.getCalls("poll_github_device_flow")).length)
      .toBe(1);

    // After 1000ms more, 6s backoff must NOT have fired yet
    await app.page.clock.fastForward(1000);
    expect(await app.getCalls("poll_github_device_flow")).toHaveLength(1);

    // Complete remaining 5000ms -> expired_token fires
    await app.page.clock.fastForward(5000);
    await expect(ghCard).toContainText("GitHub authorization expired");
    await expect(
      ghCard.getByText("Waiting for GitHub authorization..."),
    ).toHaveCount(0);

    // Sub-case B: Cancel mid-flow clears without error and stops background polling
    await app.clearCalls();
    await ghCard.getByRole("button", { name: "Connect" }).click();
    await expect(
      ghCard.getByText("Waiting for GitHub authorization..."),
    ).toBeVisible();
    await ghCard.getByRole("button", { name: "Cancel" }).click();
    await expect(
      ghCard.getByText("Waiting for GitHub authorization..."),
    ).toHaveCount(0);
    await app.page.clock.fastForward(5000);
    expect(await app.getCalls("poll_github_device_flow")).toHaveLength(0);

    // Sub-case C: poll_github_device_flow IPC error
    await app.clearCalls();
    await app.failCommand("poll_github_device_flow", "GitHub OAuth 502", {
      once: true,
    });
    await ghCard.getByRole("button", { name: "Connect" }).click();
    await app.page.clock.fastForward(1000);
    await expect(ghCard).toContainText("GitHub OAuth 502");
  });

  test("T2.2 Guarded disconnect confirmation & force unassign for GitHub and Slack accounts", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed());

    await app.sidebar.openSettings();

    // GitHub guarded disconnect: Cancel then Disconnect & Unassign
    const ghCard = app.settingsDialog.githubCard;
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
    const slackCard = app.settingsDialog.slackCard;
    await slackCard.getByRole("button", { name: "Disconnect" }).click();
    await expect(slackCard).toContainText(
      "This workspace is currently assigned to 1 project.",
    );
    await slackCard
      .getByRole("button", { name: "Disconnect & Unassign" })
      .click();
    await expect(slackCard).toContainText("Disconnected");

    const state = await app.getMockState();
    expect(state.projects[0].github_connector_id).toBeNull();
    expect(state.projects[0].slack_connector_id).toBeNull();
  });

  test("T2.3 Slack OAuth whitespace coercion and connect_slack_mcp / connect_atlassian_mcp IPC errors", async ({
    app,
  }) => {
    await app.boot(
      createEmptySeed({
        atlassianStatus: createAtlassianStatus({ status: "disconnected" }),
      }),
      {
        beforeGoto: async () => {
          await app.failCommand(
            "connect_slack_mcp",
            "Invalid Slack redirect URI",
          );
          await app.failCommand(
            "connect_atlassian_mcp",
            "OAuth callback timed out",
          );
        },
      },
    );

    await app.sidebar.openSettings();

    const slackCard = app.settingsDialog.slackCard;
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
    expect((await app.getCalls("connect_slack_mcp"))[0].args).toEqual({
      clientId: null,
      clientSecret: null,
      redirectUri: null,
    });

    const atlassianCard = app.settingsDialog.atlassianCard;
    await atlassianCard.getByRole("button", { name: "Connect" }).click();
    await expect(atlassianCard).toContainText("OAuth callback timed out");
    await expect(atlassianCard).toContainText("Disconnected");
  });

  test("T2.4 LLM download failure, progress error toast, mid-download Cancel, and delete error", async ({
    app,
  }) => {
    await app.boot(
      createEmptySeed({
        llmModels: [createLlmModel({ status: "not_installed" })],
      }),
      {
        beforeGoto: () =>
          app.failCommand("download_llm_model", "Insufficient disk space", {
            once: true,
          }),
      },
    );

    await app.sidebar.openSettings();
    const settings = app.settingsDialog;
    await settings.openTab("LLMs");

    // 1. download_llm_model rejects -> inline error banner
    await settings.downloadModelButton.click();
    await expect(settings.root).toContainText("Insufficient disk space");
    await expect(settings.root).toContainText("Not installed");

    // 2. Progress error event -> ToastBanner & reverts to Not installed
    await settings.downloadModelButton.click();
    await app.emitEvent("llm-download-progress", {
      modelId: "qwen3-4b-instruct-2507",
      modelName: "Qwen3-4B-Instruct-2507",
      status: "error",
      downloadedBytes: 0,
      totalBytes: 2497281120,
      error: "Checksum mismatch",
    });
    await expect(app.toast.root).toContainText("Checksum mismatch");
    await expect(settings.root).toContainText("Not installed");

    // 3. Cancel active download -> invokes cancel_llm_download & reverts cleanly
    await settings.downloadModelButton.click();
    await expect(settings.root).toContainText("Downloading");
    await settings.cancelDownloadButton.click();
    await expect
      .poll(async () => (await app.getCalls("cancel_llm_download")).length)
      .toBe(1);
    await expect(settings.root).toContainText("Not installed");

    // 4. Delete error on installed model
    await app.emitEvent("llm-download-progress", {
      modelId: "qwen3-4b-instruct-2507",
      modelName: "Qwen3-4B-Instruct-2507",
      status: "completed",
      downloadedBytes: 2497281120,
      totalBytes: 2497281120,
      error: null,
    });
    await expect(settings.root).toContainText("Installed");
    await app.failCommand("delete_llm_model", "File busy", { once: true });
    await settings.deleteModelButton.click();
    await expect(settings.root).toContainText("File busy");
    await expect(settings.root).toContainText("Installed");
  });

  test("T2.5 LLM Profiler all-error usage logs, promptChars fallback, and list/clear usage errors", async ({
    app,
    openAppPage,
  }) => {
    await app.boot(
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
      {
        beforeGoto: () =>
          app.failCommand("clear_llm_usage_logs", "DB locked", {
            once: true,
          }),
      },
    );

    await app.sidebar.openSettings();
    const settings = app.settingsDialog;
    await settings.openTab("LLMs");

    await expect(settings.root).toContainText("Model OOM");
    await expect(settings.root).toContainText("prompt: 210 chars");
    await expect(
      settings.avgInferenceStat.getByText("0ms", { exact: true }),
    ).toBeVisible();
    await expect(
      settings.avgTotalStat.getByText("0ms", { exact: true }),
    ).toBeVisible();

    // Clear fails -> shows DB locked and keeps logs
    await settings.clearUsageLogsButton.click();
    await expect(settings.root).toContainText("DB locked");
    await expect(settings.root).toContainText("Model OOM");

    // Sub-case B: list_llm_usage_logs failure degrades gracefully
    const appB = await openAppPage();
    await appB.boot(createEmptySeed(), {
      beforeGoto: () =>
        appB.failCommand("list_llm_usage_logs", "Usage query failed"),
    });

    await appB.sidebar.openSettings();
    await appB.settingsDialog.openTab("LLMs");

    await expect(
      appB.settingsDialog.llmModelHeading("Qwen3-4B-Instruct-2507"),
    ).toBeVisible();
    await expect(
      appB.settingsDialog.root.getByText("No local LLM runs recorded yet."),
    ).toBeVisible();
  });

  test("T2.6 Notifications IPC failure rollback and send_test_notification error", async ({
    app,
  }) => {
    await app.boot(
      createEmptySeed({
        notifications: { prReady: true, prMerged: false },
      }),
      {
        beforeGoto: async () => {
          await app.failCommand(
            "set_pr_ready_notifications_enabled",
            "Defaults write failed",
          );
          await app.failCommand(
            "set_pr_merged_notifications_enabled",
            "Plist locked",
          );
          await app.failCommand(
            "send_test_notification",
            "Notification permission denied",
          );
        },
      },
    );

    await app.sidebar.openSettings();
    const settings = app.settingsDialog;
    await settings.openTab("Notifications");

    const readySwitch = settings.notificationSwitch(
      "Toggle PR ready-to-merge notifications",
    );
    const mergedSwitch = settings.notificationSwitch(
      "Toggle PR merged notifications",
    );

    await readySwitch.click();
    await expect(settings.root).toContainText("Defaults write failed");
    await expect(readySwitch).toHaveAttribute("aria-checked", "true");

    await mergedSwitch.click();
    await expect(settings.root).toContainText("Plist locked");
    await expect(mergedSwitch).toHaveAttribute("aria-checked", "false");

    await settings.sendTestNotificationButton.click();
    await expect(settings.root).toContainText("Notification permission denied");
  });

  test("T2.7 GitHub MCP credentials expired shows deduplicated error toast, supports manual dismiss, and reconnects via Device Flow dialog", async ({
    app,
  }) => {
    await app.page
      .context()
      .grantPermissions(["clipboard-read", "clipboard-write"]);
    await app.page.clock.install();
    await app.boot(
      createEmptySeed({
        githubAccounts: [
          createGithubAccount({
            id: "gh-1",
            status: "connected",
            account_name: "@octocat",
          }),
        ],
        githubDeviceFlow: {
          user_code: "RECN-9876",
          sequence: [
            "pending",
            {
              status: "connected",
              account: {
                id: "gh-1",
                account_name: "@octocat",
                account_email: "octocat@github.com",
              },
            },
          ],
        },
      }),
    );

    await expect(app.sidebar.githubIssuesButton).toHaveCount(0);

    // 1. Multiple concurrent credential-expired events show a single error toast
    await app.emitEvent("github-mcp-credentials-expired", {
      connectorId: "gh-1",
      accountName: "@octocat",
      error: "GitHub MCP initialize HTTP 401 Unauthorized: Bad credentials",
    });
    await app.emitEvent("github-mcp-credentials-expired", {
      connectorId: "gh-1",
      accountName: "@octocat",
      error: "GitHub MCP tools/call HTTP 401 Unauthorized: token expired",
    });

    await expect(app.toast.root).toHaveCount(1);
    await expect(app.toast.root).toHaveAttribute("data-variant", "error");
    await expect(app.toast.root).toContainText(
      "GitHub MCP credentials expired",
    );
    const reconnectBtn = app.toast.actionButton("Reconnect");
    await expect(reconnectBtn).toBeVisible();

    // Persistent error toast stays visible past normal auto-dismiss timeout
    await app.page.clock.fastForward(12000);
    await expect(app.toast.root).toBeVisible();

    // 2. Manual dismissal hides the toast without opening the reconnect dialog
    await app.toast.dismiss();
    await expect(app.toast.root).toHaveCount(0);
    await expect(app.githubReconnectDialog.root).toHaveCount(0);

    // 3. Subsequent expired event shows the toast again; clicking Reconnect dismisses toast and opens Device Flow dialog
    await app.emitEvent("github-mcp-credentials-expired", {
      connectorId: "gh-1",
      accountName: "@octocat",
      error: "bad_refresh_token. Please reconnect the GitHub account.",
    });
    await expect(app.toast.root).toBeVisible();
    await app.toast.actionButton("Reconnect").click();

    await expect(app.toast.root).toHaveCount(0);
    const dialog = app.githubReconnectDialog;
    await expect(dialog.root).toBeVisible();
    await expect(dialog.heading).toBeVisible();

    await expect
      .poll(async () => (await app.getCalls("start_github_device_flow")).length)
      .toBe(1);
    await expect(dialog.userCode).toHaveText("RECN-9876");
    await expect(dialog.verificationLink()).toBeVisible();
    await expect(dialog.copyButton).toBeVisible();

    // Copy button copies user code
    await dialog.copyButton.click();
    await expect(dialog.copyButton).toHaveText("Copied");

    // 4. First poll: pending (dialog stays open)
    await app.page.clock.fastForward(1000);
    await expect
      .poll(async () => (await app.getCalls("poll_github_device_flow")).length)
      .toBe(1);
    await expect(dialog.root).toBeVisible();

    // 5. Second poll: connected -> refreshes GitHub accounts and auto-closes dialog
    await app.page.clock.fastForward(1000);
    await expect(dialog.root).toHaveCount(0);
    await expect
      .poll(async () => (await app.getCalls("list_github_accounts")).length)
      .toBeGreaterThanOrEqual(3);
  });

  test("T2.8 Cancelling the GitHub reconnect dialog cancels active Device Flow polling", async ({
    app,
  }) => {
    await app.page.clock.install();
    await app.boot(
      createEmptySeed({
        githubDeviceFlow: {
          user_code: "STOP-4321",
          sequence: ["pending", "pending", "connected"],
        },
      }),
    );

    await app.emitEvent("github-mcp-credentials-expired", {
      connectorId: "gh-1",
      accountName: "@octocat",
      error: "GitHub MCP HTTP 401 Unauthorized",
    });
    await app.toast.actionButton("Reconnect").click();

    const dialog = app.githubReconnectDialog;
    await expect(dialog.root).toBeVisible();
    await expect(dialog.userCode).toHaveText("STOP-4321");

    await dialog.cancelButton.click();
    await expect(dialog.root).toHaveCount(0);

    await app.page.clock.fastForward(10000);
    expect(await app.getCalls("poll_github_device_flow")).toHaveLength(0);
  });

  test("T2.9 OS settings IPC failure shows inline error and preserves switch state", async ({
    app,
  }) => {
    await app.boot(
      createEmptySeed({
        osSettings: { preventSystemSleep: false, preventDisplaySleep: true },
      }),
      {
        beforeGoto: async () => {
          await app.failCommand(
            "set_prevent_system_sleep_enabled",
            "Failed to persist system sleep setting",
          );
          await app.failCommand(
            "set_prevent_display_sleep_enabled",
            "Failed to persist display sleep setting",
          );
        },
      },
    );

    await app.sidebar.openSettings();
    const settings = app.settingsDialog;
    await settings.openTab("OS");

    const systemSwitch = settings.osSwitch("Toggle prevent idle system sleep");
    const displaySwitch = settings.osSwitch("Toggle prevent display sleep");

    await expect(systemSwitch).toHaveAttribute("aria-checked", "false");
    await expect(displaySwitch).toHaveAttribute("aria-checked", "true");

    await systemSwitch.click();
    await expect(settings.root.getByRole("alert")).toContainText(
      "Failed to persist system sleep setting",
    );
    await expect(systemSwitch).toHaveAttribute("aria-checked", "false");

    await displaySwitch.click();
    await expect(settings.root.getByRole("alert")).toContainText(
      "Failed to persist display sleep setting",
    );
    await expect(displaySwitch).toHaveAttribute("aria-checked", "true");
  });

  test("T2.10 Startup update failure logs silently without error toast, and About tab surfaces check errors", async ({
    app,
  }) => {
    await app.boot(createEmptySeed(), {
      beforeGoto: () =>
        app.failCommand("plugin:updater|check", "Update server unreachable"),
    });

    await expect
      .poll(async () => (await app.getCalls("plugin:updater|check")).length)
      .toBe(1);
    await expect(app.toast.root).toHaveCount(0);
    await expect
      .poll(async () => {
        const logCalls = await app.getCalls("write_frontend_log");
        return logCalls.some(
          (call) =>
            call.args?.level === "warn" && call.args?.target === "updater",
        );
      })
      .toBe(true);

    await app.sidebar.openSettings();
    const settings = app.settingsDialog;
    await settings.openTab("About");
    await settings.checkUpdatesButton.click();

    await expect(settings.aboutUpdateError).toContainText(
      "Update server unreachable",
    );
  });
});
