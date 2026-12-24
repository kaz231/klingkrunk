import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { invokeMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

import { createPersona, listPersonas, updatePersona } from "./api.js";

beforeEach(() => {
  invokeMock.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("personas/api.js", () => {
  it("invokes list_personas, create_persona, and update_persona with exact args", async () => {
    invokeMock.mockResolvedValueOnce([]);
    await listPersonas();
    expect(invokeMock).toHaveBeenCalledWith("list_personas");

    invokeMock.mockResolvedValueOnce({ id: 1 });
    await createPersona({ name: "Reviewer", prompt: "Review carefully." });
    expect(invokeMock).toHaveBeenCalledWith("create_persona", {
      input: { name: "Reviewer", prompt: "Review carefully." },
    });

    invokeMock.mockResolvedValueOnce({ id: 4 });
    await updatePersona(4, { name: "QA", prompt: "Verify edge cases." });
    expect(invokeMock).toHaveBeenCalledWith("update_persona", {
      id: 4,
      input: { name: "QA", prompt: "Verify edge cases." },
    });
  });

  it("normalizes invoke() rejections into plain serializable TransportError objects", async () => {
    invokeMock.mockRejectedValueOnce("backend error");
    await expect(listPersonas()).rejects.toEqual({
      name: "TransportError",
      kind: "command",
      code: "command_failed",
      message: "backend error",
      source: "tauri",
      target: "list_personas",
      rawCode: null,
      details: null,
      retryable: false,
    });
  });
});
