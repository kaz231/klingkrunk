import { describe, expect, it, vi } from "vitest";
import {
  createTerminalKeyEventHandler,
  isShiftOnlyEnter,
  SOFT_BREAK_SEQUENCE,
  type TerminalKeyEventLike,
} from "./terminalKeys.js";

function createKeyEvent(overrides: Partial<TerminalKeyEventLike> = {}) {
  const preventDefault = vi.fn<() => void>();
  return {
    type: "keydown",
    key: "Enter",
    shiftKey: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    isComposing: false,
    ...overrides,
    preventDefault,
  };
}

describe("terminalKeys", () => {
  it("matches only non-composing Shift+Enter without other modifiers", () => {
    expect(isShiftOnlyEnter(createKeyEvent({ shiftKey: true }))).toBe(true);

    const nonMatchingCases = [
      null,
      undefined,
      createKeyEvent(),
      createKeyEvent({ ctrlKey: true }),
      createKeyEvent({ altKey: true }),
      createKeyEvent({ metaKey: true }),
      createKeyEvent({ shiftKey: true, ctrlKey: true }),
      createKeyEvent({ shiftKey: true, altKey: true }),
      createKeyEvent({ shiftKey: true, metaKey: true }),
      createKeyEvent({ shiftKey: true, key: "a" }),
      createKeyEvent({ shiftKey: true, isComposing: true }),
    ];

    for (const event of nonMatchingCases) {
      expect(isShiftOnlyEnter(event)).toBe(false);
    }
  });

  it("handles Shift+Enter keydown, suppresses keypress, and passes through keyup", () => {
    const onSoftBreak = vi.fn();
    const handler = createTerminalKeyEventHandler(onSoftBreak);

    const keydownEvent = createKeyEvent({ shiftKey: true });
    expect(handler(keydownEvent)).toBe(false);
    expect(keydownEvent.preventDefault).toHaveBeenCalledTimes(1);
    expect(onSoftBreak).toHaveBeenCalledTimes(1);
    expect(onSoftBreak).toHaveBeenCalledWith(SOFT_BREAK_SEQUENCE);

    const keypressEvent = createKeyEvent({ type: "keypress", shiftKey: true });
    expect(handler(keypressEvent)).toBe(false);
    expect(keypressEvent.preventDefault).toHaveBeenCalledTimes(1);
    expect(onSoftBreak).toHaveBeenCalledTimes(1);

    const keyupEvent = createKeyEvent({ type: "keyup", shiftKey: true });
    expect(handler(keyupEvent)).toBe(true);
    expect(keyupEvent.preventDefault).not.toHaveBeenCalled();
    expect(onSoftBreak).toHaveBeenCalledTimes(1);
  });

  it("passes through plain Enter and other modifier combinations unchanged", () => {
    const onSoftBreak = vi.fn();
    const handler = createTerminalKeyEventHandler(onSoftBreak);

    const passthroughEvents = [
      createKeyEvent(),
      createKeyEvent({ ctrlKey: true }),
      createKeyEvent({ altKey: true }),
      createKeyEvent({ metaKey: true }),
      createKeyEvent({ shiftKey: true, ctrlKey: true }),
      createKeyEvent({ shiftKey: true, altKey: true }),
      createKeyEvent({ shiftKey: true, metaKey: true }),
    ];

    for (const event of passthroughEvents) {
      expect(handler(event)).toBe(true);
      expect(event.preventDefault).not.toHaveBeenCalled();
    }
    expect(onSoftBreak).not.toHaveBeenCalled();
  });
});
