// @ts-check
import { transport } from "../transport/index.js";
import { open } from "@tauri-apps/plugin-dialog";

/**
 * @typedef {Object} OpenDirectoryDialogOptions
 * @property {string} [title]
 * @property {string} [defaultPath]
 * @property {boolean} [multiple]
 * @property {boolean} [directory]
 * @property {boolean} [recursive]
 * @property {boolean} [canCreateDirectories]
 */

/**
 * Check whether the VS Code CLI (`code`) is available on the host.
 *
 * @returns {Promise<boolean>}
 */
export function isVscodeAvailable() {
  return transport.request("is_vscode_available");
}

/**
 * Open an external HTTP(S) URL in the host's default browser.
 *
 * @param {string} url
 * @returns {Promise<void>}
 */
export function openExternalUrl(url) {
  return transport.request("open_external_url", { url });
}

/**
 * Open a native directory selection dialog and return the chosen folder path,
 * or `null` if cancelled or non-string/empty.
 *
 * @param {OpenDirectoryDialogOptions} [options={}]
 * @returns {Promise<string | null>}
 */
export async function openDirectoryDialog(options = {}) {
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
