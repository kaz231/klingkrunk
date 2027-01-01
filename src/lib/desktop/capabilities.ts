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
  saveFileDialog,
  type OpenDirectoryDialogOptions,
  type SaveFileDialogOptions,
} from "./system.js";
import {
  checkForUpdate,
  installUpdateAndRelaunch,
  relaunchApp,
  type AppUpdate,
  type UpdateDownloadEvent,
} from "./updater.js";
import type { CheckOptions } from "@tauri-apps/plugin-updater";

export interface VscodeCapabilities {
  readonly isAvailable: () => Promise<boolean>;
  readonly openFile: (
    projectPath: string,
    relativePath: string,
  ) => Promise<void>;
  readonly openDirectory: (path: string) => Promise<void>;
}

export interface FileManagerCapabilities {
  readonly openDirectory: (path: string) => Promise<void>;
  readonly revealFile: (
    projectPath: string,
    relativePath: string,
  ) => Promise<void>;
}

export interface DialogCapabilities {
  readonly openDirectory: (
    options?: OpenDirectoryDialogOptions,
  ) => Promise<string | null>;
  readonly saveFile: (
    options?: SaveFileDialogOptions,
  ) => Promise<string | null>;
}

export interface BrowserCapabilities {
  readonly openUrl: (url: string) => Promise<void>;
}

export interface UpdaterCapabilities {
  readonly check: (options?: CheckOptions) => Promise<AppUpdate | null>;
  readonly installAndRelaunch: (
    update: AppUpdate,
    onEvent?: (event: UpdateDownloadEvent) => void,
  ) => Promise<void>;
  readonly relaunch: () => Promise<void>;
}

export interface DesktopCapabilities {
  readonly vscode: VscodeCapabilities;
  readonly fileManager: FileManagerCapabilities;
  readonly dialogs: DialogCapabilities;
  readonly browser: BrowserCapabilities;
  readonly updater: UpdaterCapabilities;
}

/**
 * Create explicit grouped desktop capability callbacks injected from the app
 * shell into platform-agnostic feature views and stores.
 */
export function createDesktopCapabilities(): DesktopCapabilities {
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
      saveFile: saveFileDialog,
    }),
    browser: Object.freeze({
      openUrl: openExternalUrl,
    }),
    updater: Object.freeze({
      check: checkForUpdate,
      installAndRelaunch: installUpdateAndRelaunch,
      relaunch: relaunchApp,
    }),
  });
}
