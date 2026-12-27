import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Persona, PersonaInput } from "../types.js";
import { createPersonasStore } from "./personasStore.svelte.js";

const mockListPersonas = vi.fn<() => Promise<Persona[]>>();
const mockCreatePersona = vi.fn<(input: PersonaInput) => Promise<Persona>>();
const mockUpdatePersona =
  vi.fn<(id: number, input: PersonaInput) => Promise<Persona>>();

vi.mock("../api.js", () => ({
  listPersonas: () => mockListPersonas(),
  createPersona: (input: PersonaInput) => mockCreatePersona(input),
  updatePersona: (id: number, input: PersonaInput) =>
    mockUpdatePersona(id, input),
}));

const PERSONA_1: Persona = {
  id: 1,
  name: "Security Reviewer",
  prompt: "Focus on auth and input validation.",
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-01T10:00:00Z",
};

describe("createPersonasStore", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("refreshes, creates, and updates personas", async () => {
    mockListPersonas.mockResolvedValue([PERSONA_1]);
    mockCreatePersona.mockResolvedValue({
      ...PERSONA_1,
      id: 2,
      name: "QA Engineer",
      prompt: "Check edge cases.",
    });
    mockUpdatePersona.mockResolvedValue({
      ...PERSONA_1,
      id: 2,
      name: "QA Lead",
      prompt: "Check regression coverage.",
    });

    const store = createPersonasStore();
    await store.refresh();
    expect(store.personas).toHaveLength(1);
    expect(store.personas[0].name).toBe("Security Reviewer");

    const created = await store.create({
      name: "QA Engineer",
      prompt: "Check edge cases.",
    });
    expect(created.id).toBe(2);
    expect(store.personas.map((p) => p.id)).toEqual([2, 1]);

    const updated = await store.update(2, {
      name: "QA Lead",
      prompt: "Check regression coverage.",
    });
    expect(updated.name).toBe("QA Lead");
    expect(store.personas[0].prompt).toBe("Check regression coverage.");

    store.destroy();
  });

  it("captures errors on refresh failure", async () => {
    mockListPersonas.mockRejectedValue(new Error("DB offline"));
    const store = createPersonasStore();
    await store.refresh();
    expect(store.error).toContain("DB offline");
    expect(store.loading).toBe(false);
    store.destroy();
  });
});
