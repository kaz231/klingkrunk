import { describe, expect, it, vi } from "vitest";
import type { AppUpdate } from "$lib/desktop/index.js";
import { TOAST_TYPE } from "$lib/ui";
import {
  APP_UPDATE_TOAST_KIND,
  startStartupUpdateCheck,
} from "./appUpdater.js";

function createDeferred<T = unknown>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createFakeUpdate(version = "0.2.0"): AppUpdate {
  return {
    version,
    currentVersion: "0.1.0",
    date: "2026-12-31T15:00:00Z",
    body: "Release notes",
    downloadAndInstall: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
  };
}

describe("app/appUpdater.ts", () => {
  it("shows no toast when already up to date", async () => {
    const showToast = vi.fn();
    const logWarn = vi.fn();
    const logError = vi.fn();

    const controller = startStartupUpdateCheck({
      checkForUpdate: vi.fn().mockResolvedValue(null),
      installAndRelaunch: vi.fn(),
      showToast,
      logWarn,
      logError,
    });

    await controller.done;
    expect(showToast).not.toHaveBeenCalled();
    expect(logWarn).not.toHaveBeenCalled();
    expect(logError).not.toHaveBeenCalled();
  });

  it("shows an actionable toast with the available version and installs on CTA click", async () => {
    const update = createFakeUpdate("0.2.0");
    const installAndRelaunch = vi.fn().mockResolvedValue(undefined);
    const showToast = vi.fn();
    const logWarn = vi.fn();
    const logError = vi.fn();

    const controller = startStartupUpdateCheck({
      checkForUpdate: vi.fn().mockResolvedValue(update),
      installAndRelaunch,
      showToast,
      logWarn,
      logError,
    });

    await controller.done;
    expect(showToast).toHaveBeenCalledTimes(1);
    const [message, type, extra] = showToast.mock.calls[0];
    expect(message).toContain("0.2.0");
    expect(type).toBe(TOAST_TYPE.SUCCESS);
    expect(extra).toMatchObject({
      kind: APP_UPDATE_TOAST_KIND,
      persistent: true,
      actionLabel: "Update",
    });
    expect(typeof extra.onAction).toBe("function");

    (extra.onAction as () => void)();
    await Promise.resolve();
    await Promise.resolve();

    expect(installAndRelaunch).toHaveBeenCalledTimes(1);
    expect(installAndRelaunch).toHaveBeenCalledWith(update);
    expect(logWarn).not.toHaveBeenCalled();
    expect(logError).not.toHaveBeenCalled();
  });

  it("logs startup check failures without showing an error toast", async () => {
    const checkError = new Error("Network unreachable");
    const showToast = vi.fn();
    const logWarn = vi.fn();
    const logError = vi.fn();

    const controller = startStartupUpdateCheck({
      checkForUpdate: vi.fn().mockRejectedValue(checkError),
      installAndRelaunch: vi.fn(),
      showToast,
      logWarn,
      logError,
    });

    await controller.done;
    expect(showToast).not.toHaveBeenCalled();
    expect(logWarn).toHaveBeenCalledWith(
      "updater",
      "Startup update check failed",
      undefined,
      checkError,
    );
    expect(logError).not.toHaveBeenCalled();
  });

  it("logs and surfaces an error toast if clicking the update CTA fails", async () => {
    const update = createFakeUpdate("0.3.0");
    const installError = new Error("Signature verification failed");
    const installAndRelaunch = vi.fn().mockRejectedValue(installError);
    const showToast = vi.fn();
    const logWarn = vi.fn();
    const logError = vi.fn();

    const controller = startStartupUpdateCheck({
      checkForUpdate: vi.fn().mockResolvedValue(update),
      installAndRelaunch,
      showToast,
      logWarn,
      logError,
    });

    await controller.done;
    const onAction = showToast.mock.calls[0][2].onAction as () => void;
    onAction();
    await Promise.resolve();
    await Promise.resolve();

    expect(logError).toHaveBeenCalledWith(
      "updater",
      "Failed to install application update",
      { version: "0.3.0" },
      installError,
    );
    expect(showToast).toHaveBeenLastCalledWith(
      "Update failed: Signature verification failed",
      TOAST_TYPE.ERROR,
    );
  });

  it("closes an update and skips showing a toast if disposed before check resolves", async () => {
    const pendingCheck = createDeferred<AppUpdate | null>();
    const update = createFakeUpdate("0.4.0");
    const showToast = vi.fn();

    const controller = startStartupUpdateCheck({
      checkForUpdate: () => pendingCheck.promise,
      installAndRelaunch: vi.fn(),
      showToast,
      logWarn: vi.fn(),
      logError: vi.fn(),
    });

    controller.dispose();
    pendingCheck.resolve(update);
    await controller.done;

    expect(showToast).not.toHaveBeenCalled();
    expect(update.close).toHaveBeenCalledTimes(1);
  });

  it("closes a pending update when disposed after the toast was shown", async () => {
    const update = createFakeUpdate("0.5.0");
    const controller = startStartupUpdateCheck({
      checkForUpdate: vi.fn().mockResolvedValue(update),
      installAndRelaunch: vi.fn(),
      showToast: vi.fn(),
      logWarn: vi.fn(),
      logError: vi.fn(),
    });

    await controller.done;
    controller.dispose();
    expect(update.close).toHaveBeenCalledTimes(1);
  });
});
