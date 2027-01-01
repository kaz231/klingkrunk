import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { checkMock, relaunchMock } = vi.hoisted(() => ({
  checkMock: vi.fn(),
  relaunchMock: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-updater", () => ({
  check: checkMock,
}));

vi.mock("@tauri-apps/plugin-process", () => ({
  relaunch: relaunchMock,
}));

import {
  checkForUpdate,
  installUpdateAndRelaunch,
  relaunchApp,
} from "./updater.js";

describe("desktop/updater.ts", () => {
  beforeEach(() => {
    checkMock.mockReset();
    relaunchMock.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("checkForUpdate returns null when no update is available", async () => {
    checkMock.mockResolvedValueOnce(null);
    await expect(checkForUpdate()).resolves.toBeNull();
    expect(checkMock).toHaveBeenCalledWith(undefined);
  });

  it("checkForUpdate wraps Update metadata, downloadAndInstall, and close", async () => {
    const downloadAndInstall = vi.fn().mockResolvedValue(undefined);
    const close = vi.fn().mockResolvedValue(undefined);
    checkMock.mockResolvedValueOnce({
      version: "0.2.0",
      currentVersion: "0.1.0",
      date: "2026-12-31T15:00:00Z",
      body: "Bug fixes",
      downloadAndInstall,
      close,
    });

    const update = await checkForUpdate({ timeout: 5000 });
    expect(checkMock).toHaveBeenCalledWith({ timeout: 5000 });
    expect(update).not.toBeNull();
    expect(Object.isFrozen(update)).toBe(true);
    expect(update?.version).toBe("0.2.0");
    expect(update?.currentVersion).toBe("0.1.0");
    expect(update?.date).toBe("2026-12-31T15:00:00Z");
    expect(update?.body).toBe("Bug fixes");

    const onEvent = vi.fn();
    await update?.downloadAndInstall(onEvent);
    expect(downloadAndInstall).toHaveBeenCalledWith(onEvent);

    await update?.close();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("installUpdateAndRelaunch downloads, installs, and relaunches the app", async () => {
    const callOrder: string[] = [];
    const downloadAndInstall = vi.fn().mockImplementation(async (onEvent) => {
      callOrder.push("downloadAndInstall");
      onEvent?.({ event: "Started", data: { contentLength: 100 } });
      onEvent?.({ event: "Finished" });
    });
    relaunchMock.mockImplementation(async () => {
      callOrder.push("relaunch");
    });

    const events: unknown[] = [];
    await installUpdateAndRelaunch(
      {
        version: "0.2.0",
        currentVersion: "0.1.0",
        downloadAndInstall,
        close: vi.fn().mockResolvedValue(undefined),
      },
      (event) => events.push(event),
    );

    expect(callOrder).toEqual(["downloadAndInstall", "relaunch"]);
    expect(events).toEqual([
      { event: "Started", data: { contentLength: 100 } },
      { event: "Finished" },
    ]);
  });

  it("installUpdateAndRelaunch does not relaunch if downloadAndInstall rejects", async () => {
    const downloadAndInstall = vi
      .fn()
      .mockRejectedValueOnce(new Error("Signature verification failed"));

    await expect(
      installUpdateAndRelaunch({
        version: "0.2.0",
        currentVersion: "0.1.0",
        downloadAndInstall,
        close: vi.fn().mockResolvedValue(undefined),
      }),
    ).rejects.toThrow("Signature verification failed");
    expect(relaunchMock).not.toHaveBeenCalled();
  });

  it("relaunchApp forwards to plugin-process relaunch", async () => {
    relaunchMock.mockResolvedValueOnce(undefined);
    await expect(relaunchApp()).resolves.toBeUndefined();
    expect(relaunchMock).toHaveBeenCalledTimes(1);
  });
});
