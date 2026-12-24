// @ts-check
import { transport } from "../transport/index.js";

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
  return transport.request("list_personas");
}

/**
 * @param {PersonaInput} input
 * @returns {Promise<Persona>}
 */
export function createPersona(input) {
  return transport.request("create_persona", { input });
}

/**
 * @param {number} id
 * @param {PersonaInput} input
 * @returns {Promise<Persona>}
 */
export function updatePersona(id, input) {
  return transport.request("update_persona", { id, input });
}
