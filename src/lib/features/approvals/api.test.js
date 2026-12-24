import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { invokeMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

import { resolveApproval, resolveLocalIpcApproval } from "./api.js";

beforeEach(() => {
  invokeMock.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("approvals/api.js", () => {
  it("invokes resolve_approval with trimmed feedback or null", async () => {
    invokeMock.mockResolvedValue({ requestId: "req-1" });
    await resolveApproval("req-1", "allow", "   ");
    expect(invokeMock).toHaveBeenCalledWith("resolve_approval", {
      requestId: "req-1",
      decision: "allow",
      feedback: null,
    });

    await resolveApproval("req-2", "deny", "  Not allowed  ");
    expect(invokeMock).toHaveBeenCalledWith("resolve_approval", {
      requestId: "req-2",
      decision: "deny",
      feedback: "Not allowed",
    });
  });

  it("invokes resolve_local_ipc_approval with trimmed reason or null", async () => {
    invokeMock.mockResolvedValue({ requestId: "ipc-req-1", decision: "allow" });
    await resolveLocalIpcApproval("ipc-req-1", "allow");
    expect(invokeMock).toHaveBeenCalledWith("resolve_local_ipc_approval", {
      requestId: "ipc-req-1",
      decision: "allow",
      reason: null,
    });

    await resolveLocalIpcApproval("ipc-req-2", "deny", "  Not now  ");
    expect(invokeMock).toHaveBeenCalledWith("resolve_local_ipc_approval", {
      requestId: "ipc-req-2",
      decision: "deny",
      reason: "Not now",
    });
  });
});
