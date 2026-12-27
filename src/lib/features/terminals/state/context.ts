import { getContext, setContext } from "svelte";
import type { TerminalsStore } from "./terminalsStore.svelte.js";

export const TERMINALS_CONTEXT_KEY = Symbol("klingkrunk-terminals");

/**
 * Provide the shared terminals store to descendant components via Svelte context.
 */
export function setTerminalsContext<T extends TerminalsStore = TerminalsStore>(
  terminalsStore: T,
): T {
  return setContext(TERMINALS_CONTEXT_KEY, terminalsStore);
}

/**
 * Read the shared terminals store from Svelte context, if present.
 */
export function getTerminalsContext(): TerminalsStore | undefined {
  return getContext<TerminalsStore | undefined>(TERMINALS_CONTEXT_KEY);
}
