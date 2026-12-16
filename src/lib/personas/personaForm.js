// @ts-check

/**
 * Validated, trimmed non-empty persona display name.
 * @typedef {string & { readonly __brand: "PersonaName" }} PersonaName
 */

/**
 * Validated, trimmed non-empty persona prompt.
 * @typedef {string & { readonly __brand: "PersonaPrompt" }} PersonaPrompt
 */

/**
 * Trims a raw persona name, returning `null` when empty or not a string.
 * @param {unknown} raw
 * @returns {PersonaName | null}
 */
function parsePersonaName(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed ? /** @type {PersonaName} */ (trimmed) : null;
}

/**
 * Trims a raw persona prompt, returning `null` when empty or not a string.
 * @param {unknown} raw
 * @returns {PersonaPrompt | null}
 */
function parsePersonaPrompt(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed ? /** @type {PersonaPrompt} */ (trimmed) : null;
}

export const PersonaName = Object.freeze({
  parse: parsePersonaName,
});

export const PersonaPrompt = Object.freeze({
  parse: parsePersonaPrompt,
});

/**
 * Validates persona form fields and returns normalized input or per-field errors.
 *
 * @param {{ name: unknown, prompt: unknown }} fields
 * @returns {{ valid: true, payload: { name: PersonaName, prompt: PersonaPrompt } } | { valid: false, errors: { name: string, prompt: string } }}
 */
export function validateAndBuildPersonaInput(fields) {
  const name = PersonaName.parse(fields.name);
  const prompt = PersonaPrompt.parse(fields.prompt);

  const errors = {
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
