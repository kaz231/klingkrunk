import { tick } from "svelte";

export interface InsertAtCursorOptions {
  fallbackSeparator?: string;
}

export interface InsertAtCursorElement {
  selectionStart?: number | null;
  selectionEnd?: number | null;
  focus?: () => void;
  setSelectionRange?: (start: number, end: number) => void;
}

export type InsertAtCursorTarget =
  HTMLElement | InsertAtCursorElement | string | null | undefined;

/**
 * Inserts `token` at the current selection/caret of `target` (element or DOM id),
 * or appends with `fallbackSeparator` if `target` is null or lacks numeric `selectionStart`.
 * Calls `onUpdate(next)` synchronously before awaiting `tick()` so Svelte updates the DOM
 * value prior to `focus()` + `setSelectionRange(nextCursor, nextCursor)`.
 */
export async function insertAtCursor(
  target: InsertAtCursorTarget,
  currentValue: string | null | undefined,
  token: string,
  onUpdateOrOptions?: ((next: string) => void) | InsertAtCursorOptions,
  maybeOptions: InsertAtCursorOptions = {},
): Promise<string> {
  const onUpdate =
    typeof onUpdateOrOptions === "function" ? onUpdateOrOptions : undefined;
  const options =
    typeof onUpdateOrOptions === "function"
      ? maybeOptions
      : (onUpdateOrOptions ?? {});

  const el: InsertAtCursorElement | HTMLElement | null | undefined =
    typeof target === "string" ? document.getElementById(target) : target;
  const current = currentValue ?? "";
  const rawStart = el && "selectionStart" in el ? el.selectionStart : undefined;
  const hasSelection =
    typeof rawStart === "number" && Number.isFinite(rawStart);

  let next: string;
  let nextCursor: number | null = null;

  if (hasSelection && el && "selectionStart" in el) {
    const start = rawStart;
    const rawEnd = el.selectionEnd;
    const end =
      typeof rawEnd === "number" && Number.isFinite(rawEnd) ? rawEnd : start;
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

  if (hasSelection && nextCursor !== null && el) {
    await tick();
    el.focus?.();
    if ("setSelectionRange" in el) {
      el.setSelectionRange?.(nextCursor, nextCursor);
    }
  }

  return next;
}
