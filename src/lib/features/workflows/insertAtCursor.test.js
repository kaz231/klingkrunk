import { afterEach, describe, expect, it, vi } from "vitest";
import { insertAtCursor } from "./insertAtCursor.js";

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("insertAtCursor", () => {
  it("replaces a non-collapsed selection and restores focus + caret after tick", async () => {
    const textarea = document.createElement("textarea");
    textarea.value = "Hello world";
    textarea.selectionStart = 6;
    textarea.selectionEnd = 11;
    const focusSpy = vi.spyOn(textarea, "focus");
    const rangeSpy = vi.spyOn(textarea, "setSelectionRange");
    const onUpdate = vi.fn();

    const promise = insertAtCursor(textarea, "Hello world", "{key}", onUpdate);
    expect(onUpdate).toHaveBeenCalledWith("Hello {key}");
    // Focus and selection range happen after await tick(), not synchronously
    expect(focusSpy).not.toHaveBeenCalled();
    expect(rangeSpy).not.toHaveBeenCalled();

    const result = await promise;
    expect(result).toBe("Hello {key}");
    expect(focusSpy).toHaveBeenCalledTimes(1);
    expect(rangeSpy).toHaveBeenCalledWith(11, 11);
  });

  it("inserts at collapsed caret at start, middle, and end", async () => {
    const input = document.createElement("input");
    input.type = "text";
    input.value = "feat/-fix";
    input.selectionStart = 5;
    input.selectionEnd = 5;
    const rangeSpy = vi.spyOn(input, "setSelectionRange");

    const mid = await insertAtCursor(input, "feat/-fix", "{key}");
    expect(mid).toBe("feat/{key}-fix");
    expect(rangeSpy).toHaveBeenLastCalledWith(10, 10);

    input.selectionStart = 0;
    input.selectionEnd = 0;
    expect(await insertAtCursor(input, "", "{key}")).toBe("{key}");
    expect(rangeSpy).toHaveBeenLastCalledWith(5, 5);

    input.value = "abc";
    input.selectionStart = 3;
    input.selectionEnd = 3;
    expect(await insertAtCursor(input, "abc", "{title}")).toBe("abc{title}");
    expect(rangeSpy).toHaveBeenLastCalledWith(10, 10);
  });

  it("accepts a DOM element id string and handles missing selectionEnd", async () => {
    const textarea = document.createElement("textarea");
    textarea.id = "cursor-target";
    document.body.appendChild(textarea);

    const mockEl = {
      selectionStart: 2,
      selectionEnd: undefined,
      focus: vi.fn(),
      setSelectionRange: vi.fn(),
    };
    const next = await insertAtCursor(mockEl, "abcd", "{key}");
    expect(next).toBe("ab{key}cd");
    expect(mockEl.focus).toHaveBeenCalledTimes(1);
    expect(mockEl.setSelectionRange).toHaveBeenCalledWith(7, 7);

    textarea.value = "hi";
    textarea.selectionStart = 2;
    textarea.selectionEnd = 2;
    expect(await insertAtCursor("cursor-target", "hi", "{url}")).toBe(
      "hi{url}",
    );
  });

  it("falls back to separator appending when target is null or lacks numeric selectionStart", async () => {
    expect(await insertAtCursor(null, "", "{key}")).toBe("{key}");
    expect(await insertAtCursor(null, "Hello", "{key}")).toBe("Hello {key}");
    expect(await insertAtCursor(null, "Hello ", "{key}")).toBe("Hello {key}");
    expect(await insertAtCursor(null, "Hello\n", "{key}")).toBe("Hello\n{key}");

    const div = document.createElement("div");
    expect(
      await insertAtCursor(div, "## Summary", "{summary}", {
        fallbackSeparator: "\n",
      }),
    ).toBe("## Summary\n{summary}");

    const numInput = document.createElement("input");
    numInput.type = "number";
    const onUpdate = vi.fn();
    expect(
      await insertAtCursor(numInput, "prefix", "{token}", onUpdate, {
        fallbackSeparator: " ",
      }),
    ).toBe("prefix {token}");
    expect(onUpdate).toHaveBeenCalledWith("prefix {token}");
  });

  it("rejects NaN selectionStart/End and avoids doubling trailing newline on fallbackSeparator '\\n'", async () => {
    const nanStartEl = {
      selectionStart: NaN,
      selectionEnd: NaN,
      focus: vi.fn(),
      setSelectionRange: vi.fn(),
    };
    expect(await insertAtCursor(nanStartEl, "Hello", "{key}")).toBe(
      "Hello {key}",
    );
    expect(nanStartEl.focus).not.toHaveBeenCalled();
    expect(nanStartEl.setSelectionRange).not.toHaveBeenCalled();

    const nanEndEl = {
      selectionStart: 2,
      selectionEnd: NaN,
      focus: vi.fn(),
      setSelectionRange: vi.fn(),
    };
    expect(await insertAtCursor(nanEndEl, "abcd", "{key}")).toBe("ab{key}cd");
    expect(nanEndEl.setSelectionRange).toHaveBeenCalledWith(7, 7);

    expect(
      await insertAtCursor(null, "## Summary\n", "{summary}", undefined, {
        fallbackSeparator: "\n",
      }),
    ).toBe("## Summary\n{summary}");
  });
});
