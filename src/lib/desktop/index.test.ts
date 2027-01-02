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

import * as desktopIndex from "./index.js";
import * as capabilities from "./capabilities.js";
import * as listeners from "./listeners.js";
import * as logs from "./logs.js";
import * as notifications from "./notifications.js";
import * as os from "./os.js";
import * as platform from "../shared/utils/platform.js";
import * as shortcuts from "./shortcuts.js";
import * as system from "./system.js";
import * as updater from "./updater.js";

describe("desktop/index.ts", () => {
  it("re-exports all desktop shell modules and builds capability callbacks", () => {
    const modules = [
      capabilities,
      listeners,
      logs,
      notifications,
      os,
      platform,
      shortcuts,
      system,
      updater,
    ];

    const expectedKeys: string[] = [];
    for (const mod of modules) {
      for (const [key, value] of Object.entries(mod)) {
        expectedKeys.push(key);
        expect((desktopIndex as Record<string, unknown>)[key]).toBe(value);
      }
    }

    expect(Object.keys(desktopIndex).sort()).toEqual(expectedKeys.sort());

    const caps = desktopIndex.createDesktopCapabilities();
    expect(Object.isFrozen(caps)).toBe(true);
    expect(Object.isFrozen(caps.vscode)).toBe(true);
    expect(Object.isFrozen(caps.fileManager)).toBe(true);
    expect(Object.isFrozen(caps.dialogs)).toBe(true);
    expect(Object.isFrozen(caps.browser)).toBe(true);
    expect(Object.isFrozen(caps.updater)).toBe(true);
    expect(typeof caps.vscode.isAvailable).toBe("function");
    expect(typeof caps.vscode.openFile).toBe("function");
    expect(typeof caps.vscode.openDirectory).toBe("function");
    expect(typeof caps.fileManager.openDirectory).toBe("function");
    expect(typeof caps.fileManager.revealFile).toBe("function");
    expect(typeof caps.dialogs.openDirectory).toBe("function");
    expect(typeof caps.dialogs.saveFile).toBe("function");
    expect(typeof caps.browser.openUrl).toBe("function");
    expect(typeof caps.updater.check).toBe("function");
    expect(typeof caps.updater.installAndRelaunch).toBe("function");
    expect(typeof caps.updater.relaunch).toBe("function");
  });
});
