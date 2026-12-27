/**
 * Validated, trimmed non-empty persona display name.
 */
export type PersonaName = string & { readonly __brand: "PersonaName" };

/**
 * Validated, trimmed non-empty persona prompt.
 */
export type PersonaPrompt = string & { readonly __brand: "PersonaPrompt" };

export interface PersonaFormFields {
  name: unknown;
  prompt: unknown;
}

export interface PersonaFormErrors {
  name: string;
  prompt: string;
}

export type PersonaFormValidationResult =
  | { valid: true; payload: { name: PersonaName; prompt: PersonaPrompt } }
  | { valid: false; errors: PersonaFormErrors };

/**
 * Trims a raw persona name, returning `null` when empty or not a string.
 */
function parsePersonaName(raw: unknown): PersonaName | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed ? (trimmed as PersonaName) : null;
}

/**
 * Trims a raw persona prompt, returning `null` when empty or not a string.
 */
function parsePersonaPrompt(raw: unknown): PersonaPrompt | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed ? (trimmed as PersonaPrompt) : null;
}

export const PersonaName = Object.freeze({
  parse: parsePersonaName,
});

export const PersonaPrompt = Object.freeze({
  parse: parsePersonaPrompt,
});

/**
 * Validates persona form fields and returns normalized input or per-field errors.
 */
export function validateAndBuildPersonaInput(
  fields: PersonaFormFields,
): PersonaFormValidationResult {
  const name = PersonaName.parse(fields.name);
  const prompt = PersonaPrompt.parse(fields.prompt);

  const errors: PersonaFormErrors = {
    name: name ? "" : "Persona name is required.",
    prompt: prompt ? "" : "Persona prompt is required.",
  };

  if (!name || !prompt) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    payload: {
      name,
      prompt,
    },
  };
}
