import { describe, expect, it } from "vitest";
import {
  PersonaName,
  PersonaPrompt,
  validateAndBuildPersonaInput,
} from "./personaForm.js";

describe("PersonaName / PersonaPrompt", () => {
  it("parses trimmed non-empty strings and rejects blank or non-string values", () => {
    expect(PersonaName.parse("  Security Reviewer  ")).toBe(
      "Security Reviewer",
    );
    expect(PersonaName.parse("")).toBeNull();
    expect(PersonaName.parse(" \t\n ")).toBeNull();
    expect(PersonaName.parse(null)).toBeNull();
    expect(PersonaName.parse(42)).toBeNull();

    expect(PersonaPrompt.parse("  Audit auth boundaries.  ")).toBe(
      "Audit auth boundaries.",
    );
    expect(PersonaPrompt.parse("")).toBeNull();
    expect(PersonaPrompt.parse("   ")).toBeNull();
    expect(PersonaPrompt.parse(undefined)).toBeNull();
  });
});

describe("validateAndBuildPersonaInput", () => {
  it("trims valid name and prompt", () => {
    expect(
      validateAndBuildPersonaInput({
        name: "  Security Reviewer  ",
        prompt: "  Check auth and input validation.  ",
      }),
    ).toEqual({
      valid: true,
      payload: {
        name: "Security Reviewer",
        prompt: "Check auth and input validation.",
      },
    });
  });

  it("rejects empty or whitespace-only name and prompt", () => {
    expect(validateAndBuildPersonaInput({ name: "", prompt: "   " })).toEqual({
      valid: false,
      errors: {
        name: "Persona name is required.",
        prompt: "Persona prompt is required.",
      },
    });

    expect(
      validateAndBuildPersonaInput({ name: " \t\n ", prompt: "Valid prompt" }),
    ).toEqual({
      valid: false,
      errors: {
        name: "Persona name is required.",
        prompt: "",
      },
    });

    expect(
      validateAndBuildPersonaInput({ name: "Valid Name", prompt: "\n  " }),
    ).toEqual({
      valid: false,
      errors: {
        name: "",
        prompt: "Persona prompt is required.",
      },
    });
  });
});
