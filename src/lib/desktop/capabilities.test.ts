import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(),
  save: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-updater", () => ({
  check: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-process", () => ({
  relaunch: vi.fn(),
}));

import { createDesktopCapabilities } from "./capabilities.js";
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
} from "./system.js";
import {
  checkForUpdate,
  installUpdateAndRelaunch,
  relaunchApp,
} from "./updater.js";

describe("desktop/capabilities.ts", () => {
  it("groups desktop capabilities into frozen domain namespaces", () => {
    const caps = createDesktopCapabilities();

    expect(Object.isFrozen(caps)).toBe(true);
    expect(Object.keys(caps).sort()).toEqual([
      "browser",
      "dialogs",
      "fileManager",
      "updater",
      "vscode",
    ]);

    expect(Object.isFrozen(caps.vscode)).toBe(true);
    expect(caps.vscode).toEqual({
      isAvailable: isVscodeAvailable,
      openFile: openProjectFileInVscode,
      openDirectory: openProjectInVscode,
    });

    expect(Object.isFrozen(caps.fileManager)).toBe(true);
    expect(caps.fileManager).toEqual({
      openDirectory: openProjectFolder,
      revealFile: revealProjectFileInFinder,
    });

    expect(Object.isFrozen(caps.dialogs)).toBe(true);
    expect(caps.dialogs).toEqual({
      openDirectory: openDirectoryDialog,
      saveFile: saveFileDialog,
    });

    expect(Object.isFrozen(caps.browser)).toBe(true);
    expect(caps.browser).toEqual({
      openUrl: openExternalUrl,
    });

    expect(Object.isFrozen(caps.updater)).toBe(true);
    expect(caps.updater).toEqual({
      check: checkForUpdate,
      installAndRelaunch: installUpdateAndRelaunch,
      relaunch: relaunchApp,
    });
  });
});
