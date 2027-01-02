import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { tick } from "svelte";

const logsMocks = vi.hoisted(() => ({
  getDebugLogsEnabled: vi.fn(),
  setDebugLogsEnabled: vi.fn(),
}));

vi.mock("$lib/desktop/logs.js", () => ({
  getDebugLogsEnabled: logsMocks.getDebugLogsEnabled,
  setDebugLogsEnabled: logsMocks.setDebugLogsEnabled,
}));

import LogsSettingsTab from "./LogsSettingsTab.svelte";

async function flushUi(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await tick();
}

function createDeferred<T = unknown>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.clearAllMocks();
  logsMocks.getDebugLogsEnabled.mockResolvedValue(false);
  logsMocks.setDebugLogsEnabled.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("LogsSettingsTab", () => {
  it("defaults debug logs toggle to off and loads persisted value", async () => {
    const pending = createDeferred<boolean>();
    logsMocks.getDebugLogsEnabled.mockReturnValueOnce(pending.promise);

    render(LogsSettingsTab, { props: { open: true } });

    const debugSwitch = screen.getByRole("switch", {
      name: "Toggle debug logs",
    });

    expect(debugSwitch.getAttribute("aria-checked")).toBe("false");
    expect(debugSwitch.hasAttribute("disabled")).toBe(true);

    pending.resolve(true);
    await flushUi();

    expect(debugSwitch.getAttribute("aria-checked")).toBe("true");
    expect(debugSwitch.hasAttribute("disabled")).toBe(false);
  });

  it("saves debug logs toggle changes when clicked", async () => {
    render(LogsSettingsTab, { props: { open: true } });
    await flushUi();

    const debugSwitch = screen.getByRole("switch", {
      name: "Toggle debug logs",
    });
    expect(debugSwitch.getAttribute("aria-checked")).toBe("false");

    await fireEvent.click(debugSwitch);
    await flushUi();
    expect(logsMocks.setDebugLogsEnabled).toHaveBeenCalledWith(true);
    expect(debugSwitch.getAttribute("aria-checked")).toBe("true");

    await fireEvent.click(debugSwitch);
    await flushUi();
    expect(logsMocks.setDebugLogsEnabled).toHaveBeenLastCalledWith(false);
    expect(debugSwitch.getAttribute("aria-checked")).toBe("false");
  });

  it("displays an Alert when loading debug logs setting fails and keeps default off", async () => {
    logsMocks.getDebugLogsEnabled.mockRejectedValueOnce(
      new Error("Failed to read app_settings"),
    );

    render(LogsSettingsTab, { props: { open: true } });
    await flushUi();

    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("Failed to read app_settings");
    expect(
      screen
        .getByRole("switch", { name: "Toggle debug logs" })
        .getAttribute("aria-checked"),
    ).toBe("false");
  });

  it("displays an Alert when saving debug logs fails without flipping state", async () => {
    logsMocks.setDebugLogsEnabled.mockRejectedValueOnce("SQLite write failed");

    render(LogsSettingsTab, { props: { open: true } });
    await flushUi();

    const debugSwitch = screen.getByRole("switch", {
      name: "Toggle debug logs",
    });
    await fireEvent.click(debugSwitch);
    await flushUi();

    expect(screen.getByRole("alert").textContent).toContain(
      "SQLite write failed",
    );
    expect(debugSwitch.getAttribute("aria-checked")).toBe("false");
  });
});
