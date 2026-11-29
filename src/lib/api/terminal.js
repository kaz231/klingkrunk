// @ts-check
import { invoke } from "@tauri-apps/api/core";

/**
 * @param {{ id: string, cwd?: string | null, cols: number, rows: number }} params
 * @returns {Promise<void>}
 */
export function spawnTerminal({ id, cwd = null, cols, rows }) {
  return invoke("spawn_terminal", { id, cwd, cols, rows });
}

/**
 * @param {string} id
 * @returns {Promise<number[]>}
 */
export function attachTerminal(id) {
  return invoke("attach_terminal", { id });
}

/**
 * @param {string} id
 * @param {string} data
 * @returns {Promise<void>}
 */
export function writeTerminal(id, data) {
  return invoke("write_terminal", { id, data });
}

/**
 * @param {string} id
 * @param {number} cols
 * @param {number} rows
 * @returns {Promise<void>}
 */
export function resizeTerminal(id, cols, rows) {
  return invoke("resize_terminal", { id, cols, rows });
}

/**
 * @param {string} id
 * @returns {Promise<void>}
 */
export function closeTerminal(id) {
  return invoke("close_terminal", { id });
}
