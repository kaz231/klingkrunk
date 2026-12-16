// @ts-check
import { invoke } from "@tauri-apps/api/core";

/**
 * @typedef {Object} Persona
 * @property {number} id
 * @property {string} name
 * @property {string} prompt
 * @property {string} updated_at
 * @property {string} created_at
 */

/**
 * @typedef {Object} PersonaInput
 * @property {string} name
 * @property {string} prompt
 */

/**
 * @returns {Promise<Persona[]>}
 */
export function listPersonas() {
  return invoke("list_personas");
}

/**
 * @param {PersonaInput} input
 * @returns {Promise<Persona>}
 */
export function createPersona(input) {
  return invoke("create_persona", { input });
}

/**
 * @param {number} id
 * @param {PersonaInput} input
 * @returns {Promise<Persona>}
 */
export function updatePersona(id, input) {
  return invoke("update_persona", { id, input });
}
