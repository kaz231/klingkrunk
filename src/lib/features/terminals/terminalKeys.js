export const SOFT_BREAK_SEQUENCE = "\x1b\r";

/**
 * Returns true when the keyboard event represents Shift+Enter with no other
 * modifier keys active and no active IME composition.
 *
 * @param {Pick<KeyboardEvent, "key" | "shiftKey" | "ctrlKey" | "altKey" | "metaKey" | "isComposing"> | null | undefined} event
 * @returns {boolean}
 */
export function isShiftOnlyEnter(event) {
  return Boolean(
    event &&
    event.key === "Enter" &&
    event.shiftKey &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.metaKey &&
    !event.isComposing,
  );
}

/**
 * Creates an xterm.js custom key event handler that intercepts Shift+Enter
 * keydown events as a soft break while leaving plain Enter and other modifier
 * combinations unchanged.
 *
 * @param {(sequence: string) => void} onSoftBreak
 * @returns {(event: KeyboardEvent) => boolean}
 */
export function createTerminalKeyEventHandler(onSoftBreak) {
  return (event) => {
    if (!isShiftOnlyEnter(event)) {
      return true;
    }
    if (event.type === "keypress") {
      event.preventDefault?.();
      return false;
    }
    if (event.type !== "keydown") {
      return true;
    }
    event.preventDefault?.();
    onSoftBreak(SOFT_BREAK_SEQUENCE);
    return false;
  };
}
