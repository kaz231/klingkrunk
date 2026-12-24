// @ts-check
import { PROJECT_TAB_KIND } from "../../shared/state/appViews.js";

export const DEFAULT_TAB_ID = "overview";
export const PROJECT_ISSUES_TAB_ID = "issues";

export { PROJECT_TAB_KIND };

/**
 * @typedef {Object} SpawnTerminalParams
 * @property {string} id
 * @property {string | null} [cwd]
 * @property {number} cols
 * @property {number} rows
 */
