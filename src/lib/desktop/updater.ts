import { relaunch } from "@tauri-apps/plugin-process";
import {
  check,
  type CheckOptions,
  type DownloadEvent,
  type Update,
} from "@tauri-apps/plugin-updater";

export type UpdateDownloadEvent = DownloadEvent;

export interface AppUpdate {
  readonly version: string;
  readonly currentVersion: string;
  readonly date?: string;
  readonly body?: string;
  readonly downloadAndInstall: (
    onEvent?: (event: UpdateDownloadEvent) => void,
  ) => Promise<void>;
  readonly close: () => Promise<void>;
}

function toAppUpdate(update: Update): AppUpdate {
  return Object.freeze({
    version: update.version,
    currentVersion: update.currentVersion,
    date: update.date,
    body: update.body,
    downloadAndInstall: (onEvent?: (event: UpdateDownloadEvent) => void) =>
      update.downloadAndInstall(onEvent),
    close: () => update.close(),
  });
}

/**
 * Check for an available application update via the Tauri updater plugin.
 */
export async function checkForUpdate(
  options?: CheckOptions,
): Promise<AppUpdate | null> {
  const update = await check(options);
  return update ? toAppUpdate(update) : null;
}

/**
 * Download and install a pending update, then relaunch the application.
 */
export async function installUpdateAndRelaunch(
  update: AppUpdate,
  onEvent?: (event: UpdateDownloadEvent) => void,
): Promise<void> {
  await update.downloadAndInstall(onEvent);
  await relaunch();
}

/**
 * Relaunch the current application process.
 */
export function relaunchApp(): Promise<void> {
  return relaunch();
}
