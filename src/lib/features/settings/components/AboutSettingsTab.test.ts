import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { tick } from "svelte";
import type {
  AppUpdate,
  UpdateDownloadEvent,
  UpdaterCapabilities,
} from "$lib/desktop/index.js";

const desktopMocks = vi.hoisted(() => ({
  getAppVersion: vi.fn(),
  checkForUpdate: vi.fn(),
  installUpdateAndRelaunch: vi.fn(),
  relaunchApp: vi.fn(),
}));

vi.mock("$lib/desktop/index.js", () => ({
  getAppVersion: desktopMocks.getAppVersion,
  checkForUpdate: desktopMocks.checkForUpdate,
  installUpdateAndRelaunch: desktopMocks.installUpdateAndRelaunch,
  relaunchApp: desktopMocks.relaunchApp,
}));

import AboutSettingsTab from "./AboutSettingsTab.svelte";

async function flushUi(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await tick();
}

function createDeferred<T = unknown>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createFakeUpdate(overrides: Partial<AppUpdate> = {}): AppUpdate {
  return {
    version: "0.2.0",
    currentVersion: "0.1.0",
    date: "2026-12-31T15:00:00Z",
    body: "Faster workflow execution.",
    downloadAndInstall: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

function createMockUpdater(
  overrides: Partial<UpdaterCapabilities> = {},
): UpdaterCapabilities {
  return {
    check: vi.fn().mockResolvedValue(null),
    installAndRelaunch: vi.fn().mockResolvedValue(undefined),
    relaunch: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  desktopMocks.getAppVersion.mockResolvedValue("0.1.0");
  desktopMocks.checkForUpdate.mockResolvedValue(null);
  desktopMocks.installUpdateAndRelaunch.mockResolvedValue(undefined);
  desktopMocks.relaunchApp.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("AboutSettingsTab", () => {
  it("displays checking loading state and transitions to up-to-date when no update exists", async () => {
    const pendingCheck = createDeferred<AppUpdate | null>();
    const updater = createMockUpdater({
      check: vi.fn().mockReturnValueOnce(pendingCheck.promise),
    });

    render(AboutSettingsTab, { props: { open: true, updater } });
    await flushUi();

    const checkBtn = screen.getByRole("button", { name: "Check for updates" });
    await fireEvent.click(checkBtn);
    await flushUi();

    const checkingBtn = screen.getByRole("button", { name: "Checking..." });
    expect(checkingBtn.hasAttribute("disabled")).toBe(true);
    expect(screen.getByTestId("about-update-status").textContent).toContain(
      "Checking for updates...",
    );

    pendingCheck.resolve(null);
    await flushUi();

    expect(screen.getByText("Up to date")).toBeTruthy();
    expect(screen.getByTestId("about-update-status").textContent).toContain(
      "You're up to date (0.1.0).",
    );
    expect(
      screen
        .getByRole("button", { name: "Check for updates" })
        .hasAttribute("disabled"),
    ).toBe(false);
  });

  it("displays available update details, shows install loading progress, and calls installAndRelaunch", async () => {
    const fakeUpdate = createFakeUpdate();
    const pendingInstall = createDeferred<void>();
    let capturedOnEvent: ((event: UpdateDownloadEvent) => void) | undefined;

    const updater = createMockUpdater({
      check: vi.fn().mockResolvedValueOnce(fakeUpdate),
      installAndRelaunch: vi.fn().mockImplementation((_update, onEvent) => {
        capturedOnEvent = onEvent;
        return pendingInstall.promise;
      }),
    });

    render(AboutSettingsTab, { props: { open: true, updater } });
    await flushUi();

    await fireEvent.click(
      screen.getByRole("button", { name: "Check for updates" }),
    );
    await flushUi();

    expect(screen.getByText("v0.2.0 available")).toBeTruthy();
    expect(screen.getByText("Faster workflow execution.")).toBeTruthy();
    expect(screen.getByTestId("about-update-status").textContent).toContain(
      "Version 0.2.0 is available to install.",
    );

    await fireEvent.click(
      screen.getByRole("button", { name: "Install update" }),
    );
    await flushUi();

    const installingBtn = screen.getByRole("button", { name: "Installing..." });
    expect(installingBtn.hasAttribute("disabled")).toBe(true);
    expect(screen.getByText("Installing")).toBeTruthy();
    expect(screen.getByTestId("about-update-status").textContent).toContain(
      "Downloading and installing update...",
    );

    capturedOnEvent?.({ event: "Started", data: { contentLength: 200 } });
    capturedOnEvent?.({ event: "Progress", data: { chunkLength: 100 } });
    await flushUi();

    expect(screen.getByTestId("about-update-status").textContent).toContain(
      "Downloading and installing update (50%)...",
    );

    pendingInstall.resolve(undefined);
    await flushUi();

    expect(updater.installAndRelaunch).toHaveBeenCalledWith(
      fakeUpdate,
      expect.any(Function),
    );
  });

  it("displays an error alert when checking for updates fails and allows retrying", async () => {
    const updater = createMockUpdater({
      check: vi
        .fn()
        .mockRejectedValueOnce(new Error("Failed to fetch latest.json"))
        .mockResolvedValueOnce(null),
    });

    render(AboutSettingsTab, { props: { open: true, updater } });
    await flushUi();

    await fireEvent.click(
      screen.getByRole("button", { name: "Check for updates" }),
    );
    await flushUi();

    expect(screen.getByTestId("about-update-error").textContent).toContain(
      "Failed to fetch latest.json",
    );

    await fireEvent.click(
      screen.getByRole("button", { name: "Check for updates" }),
    );
    await flushUi();

    expect(screen.queryByTestId("about-update-error")).toBeNull();
    expect(screen.getByText("Up to date")).toBeTruthy();
  });

  it("displays an error alert when installing fails and keeps the update retryable", async () => {
    const fakeUpdate = createFakeUpdate();
    const updater = createMockUpdater({
      check: vi.fn().mockResolvedValueOnce(fakeUpdate),
      installAndRelaunch: vi
        .fn()
        .mockRejectedValueOnce(new Error("Signature mismatch")),
    });

    render(AboutSettingsTab, { props: { open: true, updater } });
    await flushUi();

    await fireEvent.click(
      screen.getByRole("button", { name: "Check for updates" }),
    );
    await flushUi();

    await fireEvent.click(
      screen.getByRole("button", { name: "Install update" }),
    );
    await flushUi();

    expect(screen.getByTestId("about-update-error").textContent).toContain(
      "Signature mismatch",
    );
    expect(
      screen
        .getByRole("button", { name: "Install update" })
        .hasAttribute("disabled"),
    ).toBe(false);
  });

  it("closes a pending update resource when the tab closes", async () => {
    const fakeUpdate = createFakeUpdate();
    const updater = createMockUpdater({
      check: vi.fn().mockResolvedValueOnce(fakeUpdate),
    });

    const { rerender } = render(AboutSettingsTab, {
      props: { open: true, updater },
    });
    await flushUi();

    await fireEvent.click(
      screen.getByRole("button", { name: "Check for updates" }),
    );
    await flushUi();

    await rerender({ open: false, updater });
    await flushUi();

    expect(fakeUpdate.close).toHaveBeenCalledTimes(1);
  });
});
