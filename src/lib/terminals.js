import { getContext, setContext } from "svelte";

export const TERMINALS_CONTEXT_KEY = Symbol("klingkrunk-terminals");

/**
 * Provide the shared terminals store to descendant components via Svelte context.
 *
 * @template T
 * @param {T} terminalsStore
 * @returns {T}
 */
export function setTerminalsContext(terminalsStore) {
  return setContext(TERMINALS_CONTEXT_KEY, terminalsStore);
}

/**
 * Read the shared terminals store from Svelte context, if present.
 *
 * @returns {ReturnType<typeof import("./stores/terminalsStore.svelte.js").createTerminalsStore> | undefined}
 */
export function getTerminalsContext() {
  return getContext(TERMINALS_CONTEXT_KEY);
}
