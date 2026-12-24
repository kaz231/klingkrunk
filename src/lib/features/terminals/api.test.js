import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { invokeMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

import * as terminalApi from "./api.js";

beforeEach(() => {
  invokeMock.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("features/terminals/api.js", () => {
  it.each([
    [
      "spawnTerminal",
      () =>
        terminalApi.spawnTerminal({
          id: "t-1",
          cwd: "/tmp/wt",
          cols: 120,
          rows: 40,
        }),
      "spawn_terminal",
      { id: "t-1", cwd: "/tmp/wt", cols: 120, rows: 40 },
    ],
    [
      "attachTerminal",
      () => terminalApi.attachTerminal("t-1"),
      "attach_terminal",
      { id: "t-1" },
    ],
    [
      "writeTerminal",
      () => terminalApi.writeTerminal("t-1", "ls\n"),
      "write_terminal",
      { id: "t-1", data: "ls\n" },
    ],
    [
      "resizeTerminal",
      () => terminalApi.resizeTerminal("t-1", 100, 30),
      "resize_terminal",
      { id: "t-1", cols: 100, rows: 30 },
    ],
    [
      "closeTerminal",
      () => terminalApi.closeTerminal("t-1"),
      "close_terminal",
      { id: "t-1" },
    ],
  ])("%s invokes %s with exact args", async (_label, callFn, cmd, args) => {
    const sentinel = { ok: cmd };
    invokeMock.mockResolvedValueOnce(sentinel);

    const res = await callFn();
    expect(res).toBe(sentinel);
    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledWith(cmd, args);
  });
});
