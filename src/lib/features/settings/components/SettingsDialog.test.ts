import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { tick, type ComponentProps } from "svelte";
import type {
  ConnectorStatus,
  SlackAccountStatus,
} from "$lib/features/connectors";
import { SETTINGS_SECTION } from "../types.js";

const apiMocks = vi.hoisted(() => ({
  connectAtlassianMcp: vi.fn(),
  disconnectAtlassianMcp: vi.fn(),
  startGithubDeviceFlow: vi.fn(),
  pollGithubDeviceFlow: vi.fn(),
  disconnectGithubAccount: vi.fn(),
  connectSlackMcp: vi.fn(),
  disconnectSlackAccount: vi.fn(),
  getNotificationEnabled: vi.fn(),
  setNotificationEnabled: vi.fn(),
  sendTestNotification: vi.fn(),
  getPreventSystemSleepEnabled: vi.fn(),
  setPreventSystemSleepEnabled: vi.fn(),
  getPreventDisplaySleepEnabled: vi.fn(),
  setPreventDisplaySleepEnabled: vi.fn(),
  getDebugLogsEnabled: vi.fn(),
  setDebugLogsEnabled: vi.fn(),
  getAppVersion: vi.fn(),
  checkForUpdate: vi.fn(),
  installUpdateAndRelaunch: vi.fn(),
  relaunchApp: vi.fn(),
}));

vi.mock("$lib/features/connectors", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("$lib/features/connectors")>();
  return {
    ...actual,
    connectAtlassianMcp: apiMocks.connectAtlassianMcp,
    disconnectAtlassianMcp: apiMocks.disconnectAtlassianMcp,
    startGithubDeviceFlow: apiMocks.startGithubDeviceFlow,
    pollGithubDeviceFlow: apiMocks.pollGithubDeviceFlow,
    disconnectGithubAccount: apiMocks.disconnectGithubAccount,
    connectSlackMcp: apiMocks.connectSlackMcp,
    disconnectSlackAccount: apiMocks.disconnectSlackAccount,
  };
});

vi.mock("$lib/desktop/notifications.js", () => ({
  DESKTOP_NOTIFICATION: {
    PR_READY: "pr_ready",
    PR_MERGED: "pr_merged",
    APPROVAL: "approval",
  },
  getNotificationEnabled: apiMocks.getNotificationEnabled,
  setNotificationEnabled: apiMocks.setNotificationEnabled,
  sendTestNotification: apiMocks.sendTestNotification,
}));

vi.mock("$lib/desktop/os.js", () => ({
  getPreventSystemSleepEnabled: apiMocks.getPreventSystemSleepEnabled,
  setPreventSystemSleepEnabled: apiMocks.setPreventSystemSleepEnabled,
  getPreventDisplaySleepEnabled: apiMocks.getPreventDisplaySleepEnabled,
  setPreventDisplaySleepEnabled: apiMocks.setPreventDisplaySleepEnabled,
}));

vi.mock("$lib/desktop/logs.js", () => ({
  getDebugLogsEnabled: apiMocks.getDebugLogsEnabled,
  setDebugLogsEnabled: apiMocks.setDebugLogsEnabled,
}));

vi.mock("$lib/desktop/index.js", () => ({
  getAppVersion: apiMocks.getAppVersion,
  checkForUpdate: apiMocks.checkForUpdate,
  installUpdateAndRelaunch: apiMocks.installUpdateAndRelaunch,
  relaunchApp: apiMocks.relaunchApp,
}));

import SettingsDialog from "./SettingsDialog.svelte";

function createDeferred<T = unknown>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushUi(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await tick();
}

beforeAll(() => {
  if (typeof HTMLDialogElement !== "undefined") {
    HTMLDialogElement.prototype.showModal ??= function showModal() {
      this.open = true;
    };
    HTMLDialogElement.prototype.close ??= function close() {
      this.open = false;
      this.dispatchEvent(new Event("close"));
    };
  }
});

beforeEach(() => {
  vi.clearAllMocks();
  apiMocks.getNotificationEnabled.mockImplementation(async (notification) => {
    if (notification === "pr_merged") return false;
    return true;
  });
  apiMocks.setNotificationEnabled.mockResolvedValue(undefined);
  apiMocks.sendTestNotification.mockResolvedValue(undefined);
  apiMocks.getPreventSystemSleepEnabled.mockResolvedValue(false);
  apiMocks.getPreventDisplaySleepEnabled.mockResolvedValue(false);
  apiMocks.setPreventSystemSleepEnabled.mockResolvedValue(undefined);
  apiMocks.setPreventDisplaySleepEnabled.mockResolvedValue(undefined);
  apiMocks.getDebugLogsEnabled.mockResolvedValue(false);
  apiMocks.setDebugLogsEnabled.mockResolvedValue(undefined);
  apiMocks.getAppVersion.mockResolvedValue("0.1.0");
  apiMocks.checkForUpdate.mockResolvedValue(null);
  apiMocks.installUpdateAndRelaunch.mockResolvedValue(undefined);
  apiMocks.relaunchApp.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

type SettingsDialogProps = ComponentProps<typeof SettingsDialog>;

function baseProps(
  overrides: Partial<SettingsDialogProps> = {},
): SettingsDialogProps {
  return {
    open: true,
    initialSection: SETTINGS_SECTION.CONNECTORS,
    connectorStatus: {
      status: "disconnected",
    } as unknown as ConnectorStatus,
    githubAccounts: [],
    slackAccounts: [],
    onConnectorChange: vi.fn(),
    onGithubAccountsChange: vi.fn(),
    onSlackAccountsChange: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
}

describe("SettingsDialog", () => {
  it("navigates between tabs with aria-current, respects initialSection, and calls onClose", async () => {
    const onClose = vi.fn();
    render(SettingsDialog, {
      props: baseProps({
        initialSection: SETTINGS_SECTION.NOTIFICATIONS,
        onClose,
      }),
    });
    await flushUi();

    const notifNav = screen.getByRole("button", { name: "Notifications" });
    expect(notifNav.getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("heading", { name: "Notifications" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "LLMs" })).toBeNull();

    await fireEvent.click(screen.getByRole("button", { name: "OS" }));
    await flushUi();
    expect(
      screen.getByRole("button", { name: "OS" }).getAttribute("aria-current"),
    ).toBe("page");
    expect(screen.getByRole("heading", { name: "OS" })).toBeTruthy();

    await fireEvent.click(screen.getByRole("button", { name: "Logs" }));
    await flushUi();
    expect(
      screen.getByRole("button", { name: "Logs" }).getAttribute("aria-current"),
    ).toBe("page");
    expect(screen.getByRole("heading", { name: "Logs" })).toBeTruthy();

    await fireEvent.click(screen.getByRole("button", { name: "About" }));
    await flushUi();
    expect(
      screen
        .getByRole("button", { name: "About" })
        .getAttribute("aria-current"),
    ).toBe("page");
    expect(screen.getByRole("heading", { name: "About" })).toBeTruthy();

    await fireEvent.click(
      screen.getByRole("button", { name: "Close settings" }),
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("handles GitHub Device Flow pending -> slow_down -> connected, cancel, close, and unmount", async () => {
    vi.useFakeTimers();
    const onGithubAccountsChange = vi.fn().mockResolvedValue(undefined);
    apiMocks.startGithubDeviceFlow.mockResolvedValue({
      device_code: "dev-1",
      user_code: "WXYZ-9876",
      verification_uri: "https://github.com/login/device",
      expires_in: 900,
      interval: 5,
      client_id: "cid-1",
    });
    apiMocks.pollGithubDeviceFlow
      .mockResolvedValueOnce({ status: "pending" })
      .mockResolvedValueOnce({ status: "slow_down" })
      .mockResolvedValueOnce({ status: "connected" });

    const { rerender, unmount } = render(SettingsDialog, {
      props: baseProps({ onGithubAccountsChange }),
    });

    const connectButtons = screen.getAllByRole("button", { name: "Connect" });
    await fireEvent.click(connectButtons[1]); // GitHub Connect button
    await flushUi();

    expect(screen.getByText("WXYZ-9876")).toBeTruthy();
    const link = screen.getByRole("link", {
      name: "https://github.com/login/device",
    });
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");

    // 5s -> pending
    await vi.advanceTimersByTimeAsync(5000);
    await flushUi();
    expect(apiMocks.pollGithubDeviceFlow).toHaveBeenCalledTimes(1);

    // 5s -> slow_down (+5s -> 10s next)
    await vi.advanceTimersByTimeAsync(5000);
    await flushUi();
    expect(apiMocks.pollGithubDeviceFlow).toHaveBeenCalledTimes(2);

    // Must wait 10s, not 5s
    await vi.advanceTimersByTimeAsync(5000);
    await flushUi();
    expect(apiMocks.pollGithubDeviceFlow).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(5000);
    await flushUi();
    expect(apiMocks.pollGithubDeviceFlow).toHaveBeenCalledTimes(3);
    expect(onGithubAccountsChange).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("WXYZ-9876")).toBeNull();

    // Start again, then test Cancel button
    apiMocks.pollGithubDeviceFlow.mockResolvedValue({ status: "pending" });
    await fireEvent.click(
      screen.getAllByRole("button", { name: "Connect" })[1],
    );
    await flushUi();
    expect(screen.getByText("WXYZ-9876")).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await flushUi();
    expect(screen.queryByText("WXYZ-9876")).toBeNull();
    await vi.advanceTimersByTimeAsync(20000);
    expect(apiMocks.pollGithubDeviceFlow).toHaveBeenCalledTimes(3);

    // Start again, close via open = false -> stops polling
    await fireEvent.click(
      screen.getAllByRole("button", { name: "Connect" })[1],
    );
    await flushUi();
    await rerender(baseProps({ open: false, onGithubAccountsChange }));
    await flushUi();
    await vi.advanceTimersByTimeAsync(20000);
    expect(apiMocks.pollGithubDeviceFlow).toHaveBeenCalledTimes(3);

    // Reopen, start again, then unmount mid-poll -> cancels cleanly
    await rerender(baseProps({ open: true, onGithubAccountsChange }));
    await flushUi();
    await fireEvent.click(
      screen.getAllByRole("button", { name: "Connect" })[1],
    );
    await flushUi();
    unmount();
    await vi.advanceTimersByTimeAsync(20000);
    expect(apiMocks.pollGithubDeviceFlow).toHaveBeenCalledTimes(3);
  });

  it("supports Atlassian connect/disconnect and Slack OAuth overrides + disconnect confirmation", async () => {
    const onConnectorChange = vi.fn();
    const onSlackAccountsChange = vi.fn().mockResolvedValue(undefined);
    apiMocks.connectAtlassianMcp.mockResolvedValue({
      status: "connected",
      account_name: "Ada Lovelace",
      account_email: "ada@example.com",
    });
    apiMocks.connectSlackMcp.mockResolvedValue(undefined);
    apiMocks.disconnectSlackAccount
      .mockResolvedValueOnce({
        requires_confirmation: true,
        assigned_project_count: 2,
      })
      .mockResolvedValueOnce({ requires_confirmation: false });

    const { rerender } = render(SettingsDialog, {
      props: baseProps({
        onConnectorChange,
        onSlackAccountsChange,
        slackAccounts: [
          {
            id: "sl-1",
            workspace_name: "Acme",
            account_name: "ada",
            assigned_project_count: 2,
          } as unknown as SlackAccountStatus,
        ],
      }),
    });

    await fireEvent.click(
      screen.getAllByRole("button", { name: "Connect" })[0],
    );
    await flushUi();
    expect(onConnectorChange).toHaveBeenCalledWith(
      expect.objectContaining({ status: "connected" }),
    );

    await fireEvent.click(
      screen.getByRole("button", {
        name: "OAuth overrides (Client ID / Redirect URI)",
      }),
    );
    await fireEvent.input(
      screen.getByPlaceholderText("12692588905076.12690818640593"),
      { target: { value: "  cid-custom  " } },
    );
    await fireEvent.input(
      screen.getByPlaceholderText("Only if PKCE not enabled"),
      {
        target: { value: "   " },
      },
    );
    await fireEvent.click(
      screen.getByRole("button", { name: "Add Slack Workspace" }),
    );
    await flushUi();
    expect(apiMocks.connectSlackMcp).toHaveBeenCalledWith({
      clientId: "cid-custom",
      clientSecret: null,
      redirectUri: null,
    });

    await fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    await flushUi();
    expect(screen.getByText(/currently assigned to/)).toBeTruthy();

    await fireEvent.click(
      screen.getByRole("button", { name: /Disconnect & Unassign/ }),
    );
    await flushUi();
    expect(apiMocks.disconnectSlackAccount).toHaveBeenLastCalledWith(
      "sl-1",
      true,
    );
    expect(onSlackAccountsChange).toHaveBeenCalledTimes(2);

    // Rerender with connected Atlassian to verify Disconnect path
    apiMocks.disconnectAtlassianMcp.mockResolvedValue({
      status: "disconnected",
    });
    await rerender(
      baseProps({
        connectorStatus: {
          status: "connected",
          account_name: "Ada Lovelace",
        } as unknown as ConnectorStatus,
        onConnectorChange,
      }),
    );
    await fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    await flushUi();
    expect(onConnectorChange).toHaveBeenCalledWith({ status: "disconnected" });
  });

  it("loads and toggles notification switches and sends test notification", async () => {
    render(SettingsDialog, {
      props: baseProps({ initialSection: SETTINGS_SECTION.NOTIFICATIONS }),
    });
    await flushUi();

    const approvalSwitch = screen.getByRole("switch", {
      name: "Toggle AI agent approval notifications",
    });
    const readySwitch = screen.getByRole("switch", {
      name: "Toggle PR ready-to-merge notifications",
    });
    const mergedSwitch = screen.getByRole("switch", {
      name: "Toggle PR merged notifications",
    });
    expect(approvalSwitch.getAttribute("aria-checked")).toBe("true");
    expect(readySwitch.getAttribute("aria-checked")).toBe("true");
    expect(mergedSwitch.getAttribute("aria-checked")).toBe("false");

    await fireEvent.click(approvalSwitch);
    await flushUi();
    expect(apiMocks.setNotificationEnabled).toHaveBeenCalledWith(
      "approval",
      false,
    );
    expect(approvalSwitch.getAttribute("aria-checked")).toBe("false");

    await fireEvent.click(readySwitch);
    await flushUi();
    expect(apiMocks.setNotificationEnabled).toHaveBeenCalledWith(
      "pr_ready",
      false,
    );
    expect(readySwitch.getAttribute("aria-checked")).toBe("false");

    await fireEvent.click(mergedSwitch);
    await flushUi();
    expect(apiMocks.setNotificationEnabled).toHaveBeenCalledWith(
      "pr_merged",
      true,
    );
    expect(mergedSwitch.getAttribute("aria-checked")).toBe("true");

    await fireEvent.click(
      screen.getByRole("button", { name: "Send test notification" }),
    );
    await flushUi();
    expect(apiMocks.sendTestNotification).toHaveBeenCalledTimes(1);
  });

  it("loads and toggles OS sleep settings and surfaces errors inline", async () => {
    render(SettingsDialog, {
      props: baseProps({ initialSection: SETTINGS_SECTION.OS }),
    });
    await flushUi();

    const systemSwitch = screen.getByRole("switch", {
      name: "Toggle prevent idle system sleep",
    });
    const displaySwitch = screen.getByRole("switch", {
      name: "Toggle prevent display sleep",
    });
    expect(systemSwitch.getAttribute("aria-checked")).toBe("false");
    expect(displaySwitch.getAttribute("aria-checked")).toBe("false");

    await fireEvent.click(systemSwitch);
    await flushUi();
    expect(apiMocks.setPreventSystemSleepEnabled).toHaveBeenCalledWith(true);
    expect(systemSwitch.getAttribute("aria-checked")).toBe("true");

    apiMocks.setPreventDisplaySleepEnabled.mockRejectedValueOnce(
      "Save display sleep failed",
    );
    await fireEvent.click(displaySwitch);
    await flushUi();
    expect(screen.getByRole("alert").textContent).toContain(
      "Save display sleep failed",
    );
    expect(displaySwitch.getAttribute("aria-checked")).toBe("false");
  });

  it("loads and toggles Logs debug setting and surfaces errors inline", async () => {
    render(SettingsDialog, {
      props: baseProps({ initialSection: SETTINGS_SECTION.LOGS }),
    });
    await flushUi();

    const debugSwitch = screen.getByRole("switch", {
      name: "Toggle debug logs",
    });
    expect(debugSwitch.getAttribute("aria-checked")).toBe("false");

    await fireEvent.click(debugSwitch);
    await flushUi();
    expect(apiMocks.setDebugLogsEnabled).toHaveBeenCalledWith(true);
    expect(debugSwitch.getAttribute("aria-checked")).toBe("true");

    apiMocks.setDebugLogsEnabled.mockRejectedValueOnce(
      "Save debug logs failed",
    );
    await fireEvent.click(debugSwitch);
    await flushUi();
    expect(screen.getByRole("alert").textContent).toContain(
      "Save debug logs failed",
    );
    expect(debugSwitch.getAttribute("aria-checked")).toBe("true");
  });

  it("displays the app version in Settings > About and handles loading and error states", async () => {
    const pendingVersion = createDeferred<string>();
    apiMocks.getAppVersion.mockReturnValueOnce(pendingVersion.promise);

    const { rerender } = render(SettingsDialog, {
      props: baseProps({ initialSection: SETTINGS_SECTION.ABOUT }),
    });
    await flushUi();

    expect(screen.getByText("Loading...")).toBeTruthy();

    pendingVersion.resolve("0.1.0");
    await flushUi();

    expect(screen.getByTestId("about-app-version").textContent?.trim()).toBe(
      "0.1.0",
    );
    expect(
      screen.getByRole("button", { name: "Copy app version" }),
    ).toBeTruthy();

    // Switching away and back picks up refreshed version
    apiMocks.getAppVersion.mockResolvedValueOnce("1.4.2");
    await fireEvent.click(screen.getByRole("button", { name: "OS" }));
    await flushUi();
    await fireEvent.click(screen.getByRole("button", { name: "About" }));
    await flushUi();

    expect(screen.getByTestId("about-app-version").textContent?.trim()).toBe(
      "1.4.2",
    );

    // Error state shows an inline alert without crashing
    apiMocks.getAppVersion.mockRejectedValueOnce(
      new Error("Version lookup failed"),
    );
    await rerender(
      baseProps({ open: false, initialSection: SETTINGS_SECTION.ABOUT }),
    );
    await flushUi();
    await rerender(
      baseProps({ open: true, initialSection: SETTINGS_SECTION.ABOUT }),
    );
    await flushUi();

    expect(screen.getByRole("alert").textContent).toContain(
      "Version lookup failed",
    );
  });
});
