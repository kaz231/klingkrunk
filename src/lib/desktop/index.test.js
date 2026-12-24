import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(),
}));

import * as desktopIndex from "./index.js";
import * as capabilities from "./capabilities.js";
import * as listeners from "./listeners.js";
import * as notifications from "./notifications.js";
import * as os from "./os.js";
import * as platform from "../shared/utils/platform.js";
import * as shortcuts from "./shortcuts.js";
import * as system from "./system.js";

describe("desktop/index.js", () => {
  it("re-exports all desktop shell modules and builds capability callbacks", () => {
    const modules = [
      capabilities,
      listeners,
      notifications,
      os,
      platform,
      shortcuts,
      system,
    ];

    const expectedKeys = [];
    for (const mod of modules) {
      for (const [key, value] of Object.entries(mod)) {
        expectedKeys.push(key);
        expect(desktopIndex[key]).toBe(value);
      }
    }

    expect(Object.keys(desktopIndex).sort()).toEqual(expectedKeys.sort());

    const caps = desktopIndex.createDesktopCapabilities();
    expect(typeof caps.isVscodeAvailable).toBe("function");
    expect(typeof caps.openExternalUrl).toBe("function");
    expect(typeof caps.openDirectoryDialog).toBe("function");
    expect(typeof caps.openProjectFolder).toBe("function");
    expect(typeof caps.openProjectInVscode).toBe("function");
    expect(typeof caps.openProjectFileInVscode).toBe("function");
    expect(typeof caps.revealProjectFileInFinder).toBe("function");
  });
});
