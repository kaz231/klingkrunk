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
  LlmDownloadProgressEvent,
  LlmModelInfo,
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
  downloadLlmModel: vi.fn(),
  cancelLlmDownload: vi.fn(),
  deleteLlmModel: vi.fn(),
  listLlmUsageLogs: vi.fn(),
  clearLlmUsageLogs: vi.fn(),
  getPrReadyNotificationsEnabled: vi.fn(),
  setPrReadyNotificationsEnabled: vi.fn(),
  getPrMergedNotificationsEnabled: vi.fn(),
  setPrMergedNotificationsEnabled: vi.fn(),
  sendTestNotification: vi.fn(),
  getPreventSystemSleepEnabled: vi.fn(),
  setPreventSystemSleepEnabled: vi.fn(),
  getPreventDisplaySleepEnabled: vi.fn(),
  setPreventDisplaySleepEnabled: vi.fn(),
  getAppVersion: vi.fn(),
  checkForUpdate: vi.fn(),
  installUpdateAndRelaunch: vi.fn(),
  relaunchApp: vi.fn(),
  onLlmUsageRecorded: vi.fn(),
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
    downloadLlmModel: apiMocks.downloadLlmModel,
    cancelLlmDownload: apiMocks.cancelLlmDownload,
    deleteLlmModel: apiMocks.deleteLlmModel,
    listLlmUsageLogs: apiMocks.listLlmUsageLogs,
    clearLlmUsageLogs: apiMocks.clearLlmUsageLogs,
    onLlmUsageRecorded: apiMocks.onLlmUsageRecorded,
  };
});

vi.mock("$lib/desktop/notifications.js", () => ({
  getPrReadyNotificationsEnabled: apiMocks.getPrReadyNotificationsEnabled,
  setPrReadyNotificationsEnabled: apiMocks.setPrReadyNotificationsEnabled,
  getPrMergedNotificationsEnabled: apiMocks.getPrMergedNotificationsEnabled,
  setPrMergedNotificationsEnabled: apiMocks.setPrMergedNotificationsEnabled,
  sendTestNotification: apiMocks.sendTestNotification,
}));

vi.mock("$lib/desktop/os.js", () => ({
  getPreventSystemSleepEnabled: apiMocks.getPreventSystemSleepEnabled,
  setPreventSystemSleepEnabled: apiMocks.setPreventSystemSleepEnabled,
  getPreventDisplaySleepEnabled: apiMocks.getPreventDisplaySleepEnabled,
  setPreventDisplaySleepEnabled: apiMocks.setPreventDisplaySleepEnabled,
}));

vi.mock("$lib/desktop/index.js", () => ({
  getAppVersion: apiMocks.getAppVersion,
  checkForUpdate: apiMocks.checkForUpdate,
  installUpdateAndRelaunch: apiMocks.installUpdateAndRelaunch,
  relaunchApp: apiMocks.relaunchApp,
}));

// onLlmUsageRecorded is mocked in $lib/features/connectors above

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
  apiMocks.getPrReadyNotificationsEnabled.mockResolvedValue(true);
  apiMocks.getPrMergedNotificationsEnabled.mockResolvedValue(false);
  apiMocks.setPrReadyNotificationsEnabled.mockResolvedValue(undefined);
  apiMocks.setPrMergedNotificationsEnabled.mockResolvedValue(undefined);
  apiMocks.sendTestNotification.mockResolvedValue(undefined);
  apiMocks.getPreventSystemSleepEnabled.mockResolvedValue(false);
  apiMocks.getPreventDisplaySleepEnabled.mockResolvedValue(false);
  apiMocks.setPreventSystemSleepEnabled.mockResolvedValue(undefined);
  apiMocks.setPreventDisplaySleepEnabled.mockResolvedValue(undefined);
  apiMocks.getAppVersion.mockResolvedValue("0.1.0");
  apiMocks.checkForUpdate.mockResolvedValue(null);
  apiMocks.installUpdateAndRelaunch.mockResolvedValue(undefined);
  apiMocks.relaunchApp.mockResolvedValue(undefined);
  apiMocks.listLlmUsageLogs.mockResolvedValue([]);
  apiMocks.clearLlmUsageLogs.mockResolvedValue(undefined);
  apiMocks.onLlmUsageRecorded.mockImplementation(() => () => {});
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
    llmModels: [],
    llmDownload: null,
    onConnectorChange: vi.fn(),
    onGithubAccountsChange: vi.fn(),
    onSlackAccountsChange: vi.fn(),
    onLlmChange: vi.fn(),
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

    await fireEvent.click(screen.getByRole("button", { name: "LLMs" }));
    await flushUi();
    expect(
      screen.getByRole("button", { name: "LLMs" }).getAttribute("aria-current"),
    ).toBe("page");
    expect(screen.getByRole("heading", { name: "LLMs" })).toBeTruthy();

    await fireEvent.click(screen.getByRole("button", { name: "OS" }));
    await flushUi();
    expect(
      screen.getByRole("button", { name: "OS" }).getAttribute("aria-current"),
    ).toBe("page");
    expect(screen.getByRole("heading", { name: "OS" })).toBeTruthy();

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

  it("manages onLlmUsageRecorded subscription lifecycle, Clear race, and model download/delete actions", async () => {
    const unsubscribeMock = vi.fn();
    const usageCallbackRef: { current: (() => void) | null } = {
      current: null,
    };
    apiMocks.onLlmUsageRecorded.mockImplementation((cb: () => void) => {
      usageCallbackRef.current = cb;
      return unsubscribeMock;
    });
    const slowFetch = createDeferred();
    apiMocks.listLlmUsageLogs.mockReturnValueOnce(slowFetch.promise);
    apiMocks.downloadLlmModel.mockResolvedValue(undefined);
    apiMocks.cancelLlmDownload.mockResolvedValue(undefined);
    apiMocks.deleteLlmModel.mockResolvedValue(undefined);
    const onLlmChange = vi.fn().mockResolvedValue(undefined);

    const models = [
      {
        id: "m-1",
        name: "Qwen 2.5",
        description: "Fast local model",
        filename: "qwen.gguf",
        localPath: "~/.sfapp/llms/qwen.gguf",
        status: "not_installed",
        expectedSizeBytes: 1024 * 1024,
      },
      {
        id: "m-2",
        name: "Llama 3",
        description: "Installed model",
        filename: "llama.gguf",
        localPath: "~/.sfapp/llms/llama.gguf",
        status: "installed",
        installedBytes: 2 * 1024 * 1024,
      },
    ] as unknown as LlmModelInfo[];

    const { rerender, unmount } = render(SettingsDialog, {
      props: baseProps({
        open: false,
        initialSection: SETTINGS_SECTION.LLMS,
        llmModels: models,
        onLlmChange,
      }),
    });
    await flushUi();
    expect(apiMocks.onLlmUsageRecorded).not.toHaveBeenCalled();

    // Open on connectors tab -> still no LLM usage subscription
    await rerender(
      baseProps({
        open: true,
        initialSection: SETTINGS_SECTION.CONNECTORS,
        llmModels: models,
        onLlmChange,
      }),
    );
    await flushUi();
    expect(apiMocks.onLlmUsageRecorded).not.toHaveBeenCalled();

    // Switch to LLMs -> subscribes and loads logs
    await fireEvent.click(screen.getByRole("button", { name: "LLMs" }));
    await flushUi();
    expect(apiMocks.onLlmUsageRecorded).toHaveBeenCalledTimes(1);
    expect(apiMocks.listLlmUsageLogs).toHaveBeenCalledWith(30);

    slowFetch.resolve([
      {
        id: 1,
        taskType: "branch_title",
        coldLoad: true,
        modelLoadMs: 500,
        inferenceMs: 120,
        totalMs: 620,
        promptTokens: 0,
        completionTokens: 5,
        outputText: "fix-login",
        createdAt: "2026-11-28T10:00:00Z",
      },
    ]);
    await flushUi();
    expect(screen.getByText("fix-login")).toBeTruthy();
    expect(screen.getByText("tokens: 0 in / 5 out")).toBeTruthy();

    // Event refreshes logs
    const refreshAfterClear = createDeferred();
    apiMocks.listLlmUsageLogs.mockReturnValueOnce(refreshAfterClear.promise);
    usageCallbackRef.current?.();
    await flushUi();
    expect(apiMocks.listLlmUsageLogs).toHaveBeenCalledTimes(2);

    // Clicking Clear invalidates the in-flight listLlmUsageLogs response
    await fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    await flushUi();
    refreshAfterClear.resolve([
      {
        id: 2,
        taskType: "branch_title",
        coldLoad: false,
        inferenceMs: 90,
        totalMs: 90,
        promptChars: 50,
        outputText: "stale-entry",
        createdAt: "2026-11-28T10:01:00Z",
      },
    ]);
    await flushUi();
    expect(screen.queryByText("stale-entry")).toBeNull();

    // Download & Delete actions
    await fireEvent.click(screen.getByRole("button", { name: "Download" }));
    await flushUi();
    expect(apiMocks.downloadLlmModel).toHaveBeenCalledWith("m-1");

    await fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await flushUi();
    expect(apiMocks.deleteLlmModel).toHaveBeenCalledWith("m-2");
    expect(onLlmChange).toHaveBeenCalledTimes(2);

    // Verifying state disables Cancel
    await rerender(
      baseProps({
        open: true,
        initialSection: SETTINGS_SECTION.LLMS,
        llmModels: models,
        llmDownload: {
          modelId: "m-1",
          status: "verifying",
          downloadedBytes: 100,
          totalBytes: 100,
        } as unknown as LlmDownloadProgressEvent,
        onLlmChange,
      }),
    );
    await flushUi();
    expect(screen.getByText("Verifying SHA-256")).toBeTruthy();
    const cancelBtn = screen.getByRole("button", { name: "Cancel" });
    expect(cancelBtn.hasAttribute("disabled")).toBe(true);

    // Switching tab unsubscribes
    await fireEvent.click(screen.getByRole("button", { name: "Connectors" }));
    await flushUi();
    expect(unsubscribeMock).toHaveBeenCalledTimes(1);

    // Re-enter LLMs and unmount -> unsubscribes again
    await fireEvent.click(screen.getByRole("button", { name: "LLMs" }));
    await flushUi();
    unmount();
    expect(unsubscribeMock).toHaveBeenCalledTimes(2);
  });

  it("loads and toggles notification switches and sends test notification", async () => {
    render(SettingsDialog, {
      props: baseProps({ initialSection: SETTINGS_SECTION.NOTIFICATIONS }),
    });
    await flushUi();

    const readySwitch = screen.getByRole("switch", {
      name: "Toggle PR ready-to-merge notifications",
    });
    const mergedSwitch = screen.getByRole("switch", {
      name: "Toggle PR merged notifications",
    });
    expect(readySwitch.getAttribute("aria-checked")).toBe("true");
    expect(mergedSwitch.getAttribute("aria-checked")).toBe("false");

    await fireEvent.click(readySwitch);
    await flushUi();
    expect(apiMocks.setPrReadyNotificationsEnabled).toHaveBeenCalledWith(false);
    expect(readySwitch.getAttribute("aria-checked")).toBe("false");

    await fireEvent.click(mergedSwitch);
    await flushUi();
    expect(apiMocks.setPrMergedNotificationsEnabled).toHaveBeenCalledWith(true);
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

  it("unblocks Refresh when Clear runs during in-flight load and preserves fresh logs on slow Clear", async () => {
    const usageCallbackRef: { current: (() => void) | null } = {
      current: null,
    };
    apiMocks.onLlmUsageRecorded.mockImplementation((cb: () => void) => {
      usageCallbackRef.current = cb;
      return () => {};
    });

    apiMocks.listLlmUsageLogs.mockResolvedValueOnce([
      {
        id: 1,
        taskType: "branch_title",
        coldLoad: false,
        inferenceMs: 50,
        totalMs: 50,
        promptTokens: 10,
        completionTokens: 4,
        outputText: "initial-log",
        createdAt: "2026-11-28T10:00:00Z",
      },
    ]);

    render(SettingsDialog, {
      props: baseProps({ initialSection: SETTINGS_SECTION.LLMS }),
    });
    await flushUi();
    expect(screen.getByText("initial-log")).toBeTruthy();

    // Scenario (a): Refresh in-flight + Clear -> Refresh button unblocked & stale logs ignored
    const inflightRefresh = createDeferred();
    apiMocks.listLlmUsageLogs.mockReturnValueOnce(inflightRefresh.promise);
    await fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await flushUi();

    const refreshBtn = screen.getByRole("button", { name: "Refresh" });
    expect(refreshBtn.hasAttribute("disabled")).toBe(true);

    await fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    await flushUi();

    expect(refreshBtn.hasAttribute("disabled")).toBe(false);

    inflightRefresh.resolve([
      {
        id: 2,
        taskType: "branch_title",
        coldLoad: false,
        inferenceMs: 60,
        totalMs: 60,
        outputText: "stale-refresh-log",
        createdAt: "2026-11-28T10:01:00Z",
      },
    ]);
    await flushUi();
    expect(screen.queryByText("stale-refresh-log")).toBeNull();

    // Scenario (b): slow Clear in-flight + onLlmUsageRecorded reload -> fresh log stays visible
    apiMocks.listLlmUsageLogs.mockResolvedValueOnce([
      {
        id: 3,
        taskType: "branch_title",
        coldLoad: false,
        inferenceMs: 40,
        totalMs: 40,
        outputText: "before-slow-clear",
        createdAt: "2026-11-28T10:02:00Z",
      },
    ]);
    await fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await flushUi();
    expect(screen.getByText("before-slow-clear")).toBeTruthy();

    const slowClear = createDeferred();
    apiMocks.clearLlmUsageLogs.mockReturnValueOnce(slowClear.promise);
    await fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    await flushUi();

    apiMocks.listLlmUsageLogs.mockResolvedValueOnce([
      {
        id: 4,
        taskType: "branch_title",
        coldLoad: false,
        inferenceMs: 30,
        totalMs: 30,
        outputText: "brand-new-log",
        createdAt: "2026-11-28T10:03:00Z",
      },
    ]);
    usageCallbackRef.current?.();
    await flushUi();
    expect(screen.getByText("brand-new-log")).toBeTruthy();

    slowClear.resolve(undefined);
    await flushUi();
    expect(screen.getByText("brand-new-log")).toBeTruthy();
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
