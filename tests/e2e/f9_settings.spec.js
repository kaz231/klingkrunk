import {
  createAtlassianStatus,
  createEmptySeed,
  createGithubAccount,
  createPopulatedSeed,
  expect,
  test,
} from "./helpers/fixtures.js";

test.describe("Tier 1 — F9 Settings Dialog Core Flows", () => {
  test("T1.1 Settings navigation and Close/Escape reset", async ({ app }) => {
    await app.boot(createPopulatedSeed());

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

    await settings.openTab("OS");
    await expect(settings.tabButton("OS")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(settings.osHeading).toBeVisible();

    await settings.openTab("Logs");
    await expect(settings.tabButton("Logs")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(settings.logsHeading).toBeVisible();

    await settings.openTab("About");
    await expect(settings.tabButton("About")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(settings.aboutHeading).toBeVisible();

    // Close SettingsDialog via Escape, then reopen via Sidebar -> resets to Connectors
    await app.page.keyboard.press("Escape");
    await expect(settings.root).toBeHidden();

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
        notifications: { prReady: true, prMerged: false, approval: true },
      }),
    );

    await app.sidebar.openSettings();
    const settings = app.settingsDialog;
    await settings.openTab("Notifications");

    const approvalSwitch = settings.notificationSwitch(
      "Toggle AI agent approval notifications",
    );
    const readySwitch = settings.notificationSwitch(
      "Toggle PR ready-to-merge notifications",
    );
    const mergedSwitch = settings.notificationSwitch(
      "Toggle PR merged notifications",
    );

    await expect(approvalSwitch).toHaveAttribute("aria-checked", "true");
    await expect(readySwitch).toHaveAttribute("aria-checked", "true");
    await expect(mergedSwitch).toHaveAttribute("aria-checked", "false");

    await approvalSwitch.click();
    await expect(approvalSwitch).toHaveAttribute("aria-checked", "false");

    await readySwitch.click();
    await expect(readySwitch).toHaveAttribute("aria-checked", "false");

    await mergedSwitch.click();
    await expect(mergedSwitch).toHaveAttribute("aria-checked", "true");

    const notificationCalls = await app.getCalls("set_notification_enabled");
    expect(notificationCalls.map((call) => call.args)).toEqual([
      { notification: "approval", enabled: false },
      { notification: "pr_ready", enabled: false },
      { notification: "pr_merged", enabled: true },
    ]);

    await settings.sendTestNotificationButton.click();
    await expect
      .poll(async () => (await app.getCalls("send_test_notification")).length)
      .toBe(1);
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

  test("T1.10 Logs tab defaults off, toggles debug logs, and persists", async ({
    app,
  }) => {
    await app.boot(createEmptySeed());

    await app.sidebar.openSettings();
    const settings = app.settingsDialog;
    await settings.openTab("Logs");
    await expect(settings.logsHeading).toBeVisible();

    const debugSwitch = settings.logsSwitch();
    await expect(debugSwitch).toHaveAttribute("aria-checked", "false");

    await debugSwitch.click();
    await expect(debugSwitch).toHaveAttribute("aria-checked", "true");
    expect((await app.getCalls("set_debug_logs_enabled"))[0].args).toEqual({
      enabled: true,
    });

    // Close and reopen Settings -> Logs tab preserves persisted state
    await settings.close();
    await expect(settings.root).toBeHidden();

    await app.sidebar.openSettings();
    await settings.openTab("Logs");
    await expect(debugSwitch).toHaveAttribute("aria-checked", "true");

    await debugSwitch.click();
    await expect(debugSwitch).toHaveAttribute("aria-checked", "false");
    expect((await app.getCalls("set_debug_logs_enabled"))[1].args).toEqual({
      enabled: false,
    });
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

  test("T2.6 Notifications IPC failure rollback and send_test_notification error", async ({
    app,
  }) => {
    await app.boot(
      createEmptySeed({
        notifications: { prReady: true, prMerged: false },
      }),
      {
        beforeGoto: async () => {
          await app.overrideCommand("set_notification_enabled", (args) => {
            if (args?.notification === "pr_ready") {
              throw new Error("Defaults write failed");
            }
            if (args?.notification === "pr_merged") {
              throw new Error("Plist locked");
            }
            return null;
          });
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

  test("T2.11 Logs settings IPC failure shows inline alert and preserves switch state", async ({
    app,
  }) => {
    await app.boot(
      createEmptySeed({
        logSettings: { debugLogsEnabled: false },
      }),
      {
        beforeGoto: async () => {
          await app.failCommand(
            "set_debug_logs_enabled",
            "Failed to persist debug logs setting",
          );
        },
      },
    );

    await app.sidebar.openSettings();
    const settings = app.settingsDialog;
    await settings.openTab("Logs");

    const debugSwitch = settings.logsSwitch();
    await expect(debugSwitch).toHaveAttribute("aria-checked", "false");

    await debugSwitch.click();
    await expect(settings.root.getByRole("alert")).toContainText(
      "Failed to persist debug logs setting",
    );
    await expect(debugSwitch).toHaveAttribute("aria-checked", "false");
  });
});
