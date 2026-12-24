// @ts-check
import { transport } from "$lib/transport/index.js";

/**
 * @returns {Promise<import("./types.js").Persona[]>}
 */
export function listPersonas() {
  return transport.request("list_personas");
}

/**
 * @param {import("./types.js").PersonaInput} input
 * @returns {Promise<import("./types.js").Persona>}
 */
export function createPersona(input) {
  return transport.request("create_persona", { input });
}

/**
 * @param {number} id
 * @param {import("./types.js").PersonaInput} input
 * @returns {Promise<import("./types.js").Persona>}
 */
export function updatePersona(id, input) {
  return transport.request("update_persona", { id, input });
}
