// @ts-check
import {
  openProjectFileInVscode,
  openProjectFolder,
  openProjectInVscode,
  revealProjectFileInFinder,
} from "$lib/features/projects";
import {
  isVscodeAvailable,
  openDirectoryDialog,
  openExternalUrl,
} from "./system.js";

/**
 * @typedef {Object} VscodeCapabilities
 * @property {() => Promise<boolean>} isAvailable
 * @property {(projectPath: string, relativePath: string) => Promise<void>} openFile
 * @property {(path: string) => Promise<void>} openDirectory
 */

/**
 * @typedef {Object} FileManagerCapabilities
 * @property {(path: string) => Promise<void>} openDirectory
 * @property {(projectPath: string, relativePath: string) => Promise<void>} revealFile
 */

/**
 * @typedef {Object} DialogCapabilities
 * @property {(options?: import("./system.js").OpenDirectoryDialogOptions) => Promise<string | null>} openDirectory
 */

/**
 * @typedef {Object} BrowserCapabilities
 * @property {(url: string) => Promise<void>} openUrl
 */

/**
 * @typedef {Object} DesktopCapabilities
 * @property {VscodeCapabilities} vscode
 * @property {FileManagerCapabilities} fileManager
 * @property {DialogCapabilities} dialogs
 * @property {BrowserCapabilities} browser
 */

/**
 * Create explicit grouped desktop capability callbacks injected from the app
 * shell into platform-agnostic feature views and stores.
 *
 * @returns {DesktopCapabilities}
 */
export function createDesktopCapabilities() {
  return Object.freeze({
    vscode: Object.freeze({
      isAvailable: isVscodeAvailable,
      openFile: openProjectFileInVscode,
      openDirectory: openProjectInVscode,
    }),
    fileManager: Object.freeze({
      openDirectory: openProjectFolder,
      revealFile: revealProjectFileInFinder,
    }),
    dialogs: Object.freeze({
      openDirectory: openDirectoryDialog,
    }),
    browser: Object.freeze({
      openUrl: openExternalUrl,
    }),
  });
}
