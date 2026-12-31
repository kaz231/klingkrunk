import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { invokeMock, openMock, saveMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
  openMock: vi.fn(),
  saveMock: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: openMock,
  save: saveMock,
}));

import {
  isVscodeAvailable,
  openDirectoryDialog,
  openExternalUrl,
  saveFileDialog,
} from "./system.js";

describe("desktop/system.ts", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    openMock.mockReset();
    saveMock.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("isVscodeAvailable invokes is_vscode_available", async () => {
    invokeMock.mockResolvedValueOnce(true);
    await expect(isVscodeAvailable()).resolves.toBe(true);
    expect(invokeMock).toHaveBeenCalledWith("is_vscode_available");
  });

  it("openExternalUrl invokes open_external_url with url", async () => {
    invokeMock.mockResolvedValueOnce(undefined);
    await expect(
      openExternalUrl("https://example.com"),
    ).resolves.toBeUndefined();
    expect(invokeMock).toHaveBeenCalledWith("open_external_url", {
      url: "https://example.com",
    });
  });

  it("openDirectoryDialog wraps plugin-dialog open() and normalizes non-string/empty results to null", async () => {
    openMock.mockResolvedValueOnce("/Users/dev/project");
    await expect(
      openDirectoryDialog({ title: "Select Project Folder" }),
    ).resolves.toBe("/Users/dev/project");
    expect(openMock).toHaveBeenCalledWith({
      directory: true,
      multiple: false,
      title: "Select Project Folder",
    });

    openMock.mockResolvedValueOnce(null);
    await expect(openDirectoryDialog()).resolves.toBeNull();
    expect(openMock).toHaveBeenLastCalledWith({
      directory: true,
      multiple: false,
    });

    openMock.mockResolvedValueOnce("");
    await expect(openDirectoryDialog()).resolves.toBeNull();

    openMock.mockResolvedValueOnce(["/a", "/b"]);
    await expect(openDirectoryDialog()).resolves.toBeNull();

    openMock.mockRejectedValueOnce(new Error("dialog cancelled abnormally"));
    await expect(openDirectoryDialog()).rejects.toThrow(
      "dialog cancelled abnormally",
    );
  });

  it("saveFileDialog wraps plugin-dialog save() and normalizes non-string/empty results to null", async () => {
    const opts = {
      title: "Export Workflow Execution",
      defaultPath: "workflow_execution_demo_1.json",
      filters: [{ name: "JSON", extensions: ["json"] }],
    };
    saveMock.mockResolvedValueOnce("/Users/dev/workflow_execution_demo_1.json");
    await expect(saveFileDialog(opts)).resolves.toBe(
      "/Users/dev/workflow_execution_demo_1.json",
    );
    expect(saveMock).toHaveBeenCalledWith(opts);

    saveMock.mockResolvedValueOnce(null);
    await expect(saveFileDialog()).resolves.toBeNull();
    expect(saveMock).toHaveBeenLastCalledWith({});

    saveMock.mockResolvedValueOnce("");
    await expect(saveFileDialog()).resolves.toBeNull();

    saveMock.mockRejectedValueOnce(new Error("save dialog failed"));
    await expect(saveFileDialog()).rejects.toThrow("save dialog failed");
  });
});
