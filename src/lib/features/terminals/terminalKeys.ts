export const SOFT_BREAK_SEQUENCE = "\x1b\r";

export interface TerminalKeyEventLike {
  type?: string;
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  isComposing: boolean;
  preventDefault?: () => void;
}

/**
 * Returns true when the keyboard event represents Shift+Enter with no other
 * modifier keys active and no active IME composition.
 */
export function isShiftOnlyEnter(
  event:
    | Pick<
        TerminalKeyEventLike,
        "key" | "shiftKey" | "ctrlKey" | "altKey" | "metaKey" | "isComposing"
      >
    | null
    | undefined,
): boolean {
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
 */
export function createTerminalKeyEventHandler(
  onSoftBreak: (sequence: string) => void,
): (event: TerminalKeyEventLike) => boolean {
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
