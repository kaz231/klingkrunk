import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { invokeMock, listenMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
  listenMock: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: listenMock,
}));

import {
  TRANSPORT_ERROR_CODE,
  TRANSPORT_ERROR_KIND,
  createTransportError,
  getTransportErrorMessage,
  isTransportError,
  normalizeTransportError,
  request,
  subscribe,
  subscribeWithReady,
  transport,
} from "./index.js";

beforeEach(() => {
  invokeMock.mockReset();
  listenMock.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("transport/index.js", () => {
  it("exposes default Tauri transport instance and top-level helpers", async () => {
    invokeMock.mockResolvedValueOnce({ ok: true });
    await expect(request("list_projects")).resolves.toEqual({ ok: true });
    expect(invokeMock).toHaveBeenCalledWith("list_projects");

    invokeMock.mockResolvedValueOnce({ ok: 2 });
    await expect(
      transport.request("add_project", { path: "/a" }),
    ).resolves.toEqual({
      ok: 2,
    });
    expect(invokeMock).toHaveBeenCalledWith("add_project", { path: "/a" });
  });

  it("delegates subscribe and subscribeWithReady to default transport", async () => {
    const unlisten1 = vi.fn();
    const unlisten2 = vi.fn();
    listenMock
      .mockResolvedValueOnce(unlisten1)
      .mockResolvedValueOnce(unlisten2);

    const unsub = subscribe("task-created", vi.fn());
    const sub = subscribeWithReady("orchestrator-updated", vi.fn());
    await sub.ready;

    unsub();
    sub.unsubscribe();
    expect(unlisten1).toHaveBeenCalledTimes(1);
    expect(unlisten2).toHaveBeenCalledTimes(1);
  });

  it("re-exports error helpers and constants", () => {
    const err = createTransportError({
      kind: TRANSPORT_ERROR_KIND.COMMAND,
      code: TRANSPORT_ERROR_CODE.COMMAND_FAILED,
      message: "failed",
    });
    expect(isTransportError(err)).toBe(true);
    expect(getTransportErrorMessage(err)).toBe("failed");
    expect(normalizeTransportError("raw").message).toBe("raw");
  });
});
