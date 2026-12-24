// @ts-check

export const PERSONAS_PANEL_MODE = Object.freeze({
  LIST: "list",
  CREATE: "create",
  EDIT: "edit",
});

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
