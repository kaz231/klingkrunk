import { getVersion } from "@tauri-apps/api/app";
import { open } from "@tauri-apps/plugin-dialog";
import { transport } from "../transport/index.js";

export interface OpenDirectoryDialogOptions {
  title?: string;
  defaultPath?: string;
  multiple?: boolean;
  directory?: boolean;
  recursive?: boolean;
  canCreateDirectories?: boolean;
}

/**
 * Get the current application version string from the Tauri runtime.
 */
export function getAppVersion(): Promise<string> {
  return getVersion();
}

/**
 * Check whether the VS Code CLI (`code`) is available on the host.
 */
export function isVscodeAvailable(): Promise<boolean> {
  return transport.request<boolean>("is_vscode_available");
}

/**
 * Open an external HTTP(S) URL in the host's default browser.
 */
export function openExternalUrl(url: string): Promise<void> {
  return transport.request<void>("open_external_url", { url });
}

/**
 * Open a native directory selection dialog and return the chosen folder path,
 * or `null` if cancelled or non-string/empty.
 */
export async function openDirectoryDialog(
  options: OpenDirectoryDialogOptions = {},
): Promise<string | null> {
  const selected = await open({
    directory: true,
    multiple: false,
    ...options,
  });
  if (!selected || typeof selected !== "string") {
    return null;
  }
  return selected;
}
