import { tick } from "svelte";

/**
 * Inserts `token` at the current selection/caret of `target` (element or DOM id),
 * or appends with `fallbackSeparator` if `target` is null or lacks numeric `selectionStart`.
 * Calls `onUpdate(next)` synchronously before awaiting `tick()` so Svelte updates the DOM
 * value prior to `focus()` + `setSelectionRange(nextCursor, nextCursor)`.
 *
 * @param {HTMLInputElement | HTMLTextAreaElement | string | null | undefined} target
 * @param {string | null | undefined} currentValue
 * @param {string} token
 * @param {((next: string) => void) | { fallbackSeparator?: string }} [onUpdateOrOptions]
 * @param {{ fallbackSeparator?: string }} [maybeOptions]
 * @returns {Promise<string>}
 */
export async function insertAtCursor(
  target,
  currentValue,
  token,
  onUpdateOrOptions,
  maybeOptions = {},
) {
  const onUpdate =
    typeof onUpdateOrOptions === "function" ? onUpdateOrOptions : undefined;
  const options =
    typeof onUpdateOrOptions === "function"
      ? maybeOptions
      : (onUpdateOrOptions ?? {});

  const el =
    typeof target === "string" ? document.getElementById(target) : target;
  const current = currentValue ?? "";
  const hasSelection = el != null && Number.isFinite(el.selectionStart);

  let next;
  let nextCursor = null;

  if (hasSelection) {
    const start = el.selectionStart;
    const end = Number.isFinite(el.selectionEnd) ? el.selectionEnd : start;
    next = current.slice(0, start) + token + current.slice(end);
    nextCursor = start + token.length;
  } else {
    const sep = options.fallbackSeparator ?? " ";
    if (!current) {
      next = token;
    } else if (
      (sep === " " && (current.endsWith(" ") || current.endsWith("\n"))) ||
      (sep === "\n" && current.endsWith("\n"))
    ) {
      next = `${current}${token}`;
    } else {
      next = `${current}${sep}${token}`;
    }
  }

  onUpdate?.(next);

  if (hasSelection && nextCursor !== null) {
    await tick();
    el.focus?.();
    el.setSelectionRange?.(nextCursor, nextCursor);
  }

  return next;
}
