import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { tick } from "svelte";

const osMocks = vi.hoisted(() => ({
  getPreventSystemSleepEnabled: vi.fn(),
  setPreventSystemSleepEnabled: vi.fn(),
  getPreventDisplaySleepEnabled: vi.fn(),
  setPreventDisplaySleepEnabled: vi.fn(),
}));

vi.mock("$lib/desktop/os.js", () => ({
  getPreventSystemSleepEnabled: osMocks.getPreventSystemSleepEnabled,
  setPreventSystemSleepEnabled: osMocks.setPreventSystemSleepEnabled,
  getPreventDisplaySleepEnabled: osMocks.getPreventDisplaySleepEnabled,
  setPreventDisplaySleepEnabled: osMocks.setPreventDisplaySleepEnabled,
}));

import OsSettingsTab from "./OsSettingsTab.svelte";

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
  osMocks.getPreventSystemSleepEnabled.mockResolvedValue(false);
  osMocks.getPreventDisplaySleepEnabled.mockResolvedValue(false);
  osMocks.setPreventSystemSleepEnabled.mockResolvedValue(undefined);
  osMocks.setPreventDisplaySleepEnabled.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("OsSettingsTab", () => {
  it("defaults both sleep toggles to off and loads persisted values", async () => {
    const pendingSystem = createDeferred<boolean>();
    const pendingDisplay = createDeferred<boolean>();
    osMocks.getPreventSystemSleepEnabled.mockReturnValueOnce(
      pendingSystem.promise,
    );
    osMocks.getPreventDisplaySleepEnabled.mockReturnValueOnce(
      pendingDisplay.promise,
    );

    render(OsSettingsTab, { props: { open: true } });

    const systemSwitch = screen.getByRole("switch", {
      name: "Toggle prevent idle system sleep",
    });
    const displaySwitch = screen.getByRole("switch", {
      name: "Toggle prevent display sleep",
    });

    // While loading, both switches default to false and are disabled.
    expect(systemSwitch.getAttribute("aria-checked")).toBe("false");
    expect(displaySwitch.getAttribute("aria-checked")).toBe("false");
    expect(systemSwitch.hasAttribute("disabled")).toBe(true);
    expect(displaySwitch.hasAttribute("disabled")).toBe(true);

    pendingSystem.resolve(true);
    pendingDisplay.resolve(false);
    await flushUi();

    expect(systemSwitch.getAttribute("aria-checked")).toBe("true");
    expect(displaySwitch.getAttribute("aria-checked")).toBe("false");
    expect(systemSwitch.hasAttribute("disabled")).toBe(false);
    expect(displaySwitch.hasAttribute("disabled")).toBe(false);
  });

  it("saves both toggles independently when clicked", async () => {
    render(OsSettingsTab, { props: { open: true } });
    await flushUi();

    const systemSwitch = screen.getByRole("switch", {
      name: "Toggle prevent idle system sleep",
    });
    const displaySwitch = screen.getByRole("switch", {
      name: "Toggle prevent display sleep",
    });

    expect(systemSwitch.getAttribute("aria-checked")).toBe("false");
    expect(displaySwitch.getAttribute("aria-checked")).toBe("false");

    await fireEvent.click(systemSwitch);
    await flushUi();
    expect(osMocks.setPreventSystemSleepEnabled).toHaveBeenCalledWith(true);
    expect(systemSwitch.getAttribute("aria-checked")).toBe("true");

    await fireEvent.click(displaySwitch);
    await flushUi();
    expect(osMocks.setPreventDisplaySleepEnabled).toHaveBeenCalledWith(true);
    expect(displaySwitch.getAttribute("aria-checked")).toBe("true");

    await fireEvent.click(systemSwitch);
    await flushUi();
    expect(osMocks.setPreventSystemSleepEnabled).toHaveBeenLastCalledWith(
      false,
    );
    expect(systemSwitch.getAttribute("aria-checked")).toBe("false");
  });

  it("displays an inline error when loading OS settings fails and keeps defaults off", async () => {
    osMocks.getPreventSystemSleepEnabled.mockRejectedValueOnce(
      new Error("Failed to read app_settings"),
    );

    render(OsSettingsTab, { props: { open: true } });
    await flushUi();

    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("Failed to read app_settings");
    expect(
      screen
        .getByRole("switch", { name: "Toggle prevent idle system sleep" })
        .getAttribute("aria-checked"),
    ).toBe("false");
    expect(
      screen
        .getByRole("switch", { name: "Toggle prevent display sleep" })
        .getAttribute("aria-checked"),
    ).toBe("false");
  });

  it("displays an inline error when saving either toggle fails without flipping state", async () => {
    osMocks.setPreventSystemSleepEnabled.mockRejectedValueOnce(
      "SQLite write failed",
    );
    osMocks.setPreventDisplaySleepEnabled.mockRejectedValueOnce(
      "Display setting write failed",
    );

    render(OsSettingsTab, { props: { open: true } });
    await flushUi();

    const systemSwitch = screen.getByRole("switch", {
      name: "Toggle prevent idle system sleep",
    });
    const displaySwitch = screen.getByRole("switch", {
      name: "Toggle prevent display sleep",
    });

    await fireEvent.click(systemSwitch);
    await flushUi();
    expect(screen.getByRole("alert").textContent).toContain(
      "SQLite write failed",
    );
    expect(systemSwitch.getAttribute("aria-checked")).toBe("false");

    await fireEvent.click(displaySwitch);
    await flushUi();
    expect(screen.getByRole("alert").textContent).toContain(
      "Display setting write failed",
    );
    expect(displaySwitch.getAttribute("aria-checked")).toBe("false");
  });
});
