// @ts-check
import { transport } from "../transport/index.js";

/**
 * @param {{ id: string, cwd?: string | null, cols: number, rows: number }} params
 * @returns {Promise<void>}
 */
export function spawnTerminal({ id, cwd = null, cols, rows }) {
  return transport.request("spawn_terminal", { id, cwd, cols, rows });
}

/**
 * @param {string} id
 * @returns {Promise<number[]>}
 */
export function attachTerminal(id) {
  return transport.request("attach_terminal", { id });
}

/**
 * @param {string} id
 * @param {string} data
 * @returns {Promise<void>}
 */
export function writeTerminal(id, data) {
  return transport.request("write_terminal", { id, data });
}

/**
 * @param {string} id
 * @param {number} cols
 * @param {number} rows
 * @returns {Promise<void>}
 */
export function resizeTerminal(id, cols, rows) {
  return transport.request("resize_terminal", { id, cols, rows });
}

/**
 * @param {string} id
 * @returns {Promise<void>}
 */
export function closeTerminal(id) {
  return transport.request("close_terminal", { id });
}
