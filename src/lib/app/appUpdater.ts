import type { AppUpdate } from "$lib/desktop/index.js";
import type { LogContextInput } from "$lib/transport/index.js";
import { TOAST_TYPE } from "$lib/ui";
import type { ToastType } from "$lib/ui/patterns/ToastBanner.svelte";

export const APP_UPDATE_TOAST_KIND = "app_update_available" as const;

export interface StartupUpdateCheckDeps {
  checkForUpdate: () => Promise<AppUpdate | null>;
  installAndRelaunch: (update: AppUpdate) => Promise<void>;
  showToast: (
    message: string,
    type?: ToastType,
    extra?: Record<string, unknown>,
  ) => void;
  logWarn: (
    target: string,
    message: string,
    context?: LogContextInput,
    error?: unknown,
  ) => void;
  logError: (
    target: string,
    message: string,
    context?: LogContextInput,
    error?: unknown,
  ) => void;
  isDisposed?: () => boolean;
}

export interface StartupUpdateController {
  readonly done: Promise<void>;
  readonly dispose: () => void;
}

/**
 * Run a non-blocking update check on app startup, surfacing an actionable toast
 * when a newer version is available and logging errors silently.
 */
export function startStartupUpdateCheck(
  deps: StartupUpdateCheckDeps,
): StartupUpdateController {
  let disposed = false;
  let installing = false;
  let pendingUpdate: AppUpdate | null = null;

  const isDisposed = () => disposed || Boolean(deps.isDisposed?.());

  async function installUpdate(update: AppUpdate): Promise<void> {
    if (installing || isDisposed()) return;
    installing = true;
    try {
      await deps.installAndRelaunch(update);
      pendingUpdate = null;
    } catch (err) {
      deps.logError(
        "updater",
        "Failed to install application update",
        { version: update.version },
        err,
      );
      if (!isDisposed()) {
        const message = err instanceof Error ? err.message : String(err);
        deps.showToast(`Update failed: ${message}`, TOAST_TYPE.ERROR);
      }
    } finally {
      installing = false;
    }
  }

  const done = (async () => {
    try {
      const update = await deps.checkForUpdate();
      if (isDisposed()) {
        if (update) {
          void update.close().catch(() => {});
        }
        return;
      }
      if (!update) return;

      pendingUpdate = update;
      deps.showToast(
        `Version ${update.version} is available.`,
        TOAST_TYPE.SUCCESS,
        {
          kind: APP_UPDATE_TOAST_KIND,
          persistent: true,
          actionLabel: "Update",
          onAction: () => {
            void installUpdate(update);
          },
        },
      );
    } catch (err) {
      if (!isDisposed()) {
        deps.logWarn("updater", "Startup update check failed", undefined, err);
      }
    }
  })();

  return Object.freeze({
    done,
    dispose: () => {
      disposed = true;
      if (pendingUpdate && !installing) {
        const updateToClose = pendingUpdate;
        pendingUpdate = null;
        void updateToClose.close().catch(() => {});
      }
    },
  });
}
