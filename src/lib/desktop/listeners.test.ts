import { afterEach, describe, expect, it, vi } from "vitest";
import { mountDesktopListeners } from "./listeners.js";

describe("desktop/listeners.ts", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  it("intercepts http/https link clicks, invokes openExternal, and ignores non-http or modified clicks", async () => {
    const openExternal = vi.fn().mockResolvedValue(undefined);
    const shortcutTarget = new window.EventTarget();
    const cleanup = mountDesktopListeners({
      isMac: true,
      openExternal,
      doc: document,
      shortcutTarget,
    });

    const httpsLink = document.createElement("a");
    httpsLink.setAttribute("href", "https://github.com/acme/repo");
    const span = document.createElement("span");
    httpsLink.appendChild(span);
    document.body.appendChild(httpsLink);

    const clickEvent = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      button: 0,
    });
    span.dispatchEvent(clickEvent);
    expect(clickEvent.defaultPrevented).toBe(true);
    expect(openExternal).toHaveBeenCalledWith("https://github.com/acme/repo");

    const relativeLink = document.createElement("a");
    relativeLink.setAttribute("href", "#file-src%2Fmain.js");
    document.body.appendChild(relativeLink);
    const relEvent = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      button: 0,
    });
    relativeLink.dispatchEvent(relEvent);
    expect(relEvent.defaultPrevented).toBe(false);
    expect(openExternal).toHaveBeenCalledTimes(1);

    const rightClick = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      button: 2,
    });
    httpsLink.dispatchEvent(rightClick);
    expect(rightClick.defaultPrevented).toBe(false);
    expect(openExternal).toHaveBeenCalledTimes(1);

    cleanup();

    const afterTeardown = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      button: 0,
    });
    httpsLink.dispatchEvent(afterTeardown);
    expect(afterTeardown.defaultPrevented).toBe(false);
    expect(openExternal).toHaveBeenCalledTimes(1);
  });

  it("wires project search shortcut with platform modifier and cleans up idempotently", () => {
    const onProjectSearch = vi.fn();
    const shortcutTarget = new window.EventTarget();
    const addDocSpy = vi.spyOn(document, "addEventListener");
    const removeDocSpy = vi.spyOn(document, "removeEventListener");
    const addTargetSpy = vi.spyOn(shortcutTarget, "addEventListener");
    const removeTargetSpy = vi.spyOn(shortcutTarget, "removeEventListener");

    const cleanup = mountDesktopListeners({
      isMac: true,
      onProjectSearch,
      openExternal: vi.fn(),
      doc: document,
      shortcutTarget,
    });

    expect(addDocSpy).toHaveBeenCalledTimes(1);
    expect(addTargetSpy).toHaveBeenCalledTimes(1);

    shortcutTarget.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "k",
        metaKey: true,
        cancelable: true,
      }),
    );
    expect(onProjectSearch).toHaveBeenCalledTimes(1);

    cleanup();
    cleanup();
    expect(removeDocSpy).toHaveBeenCalledTimes(1);
    expect(removeTargetSpy).toHaveBeenCalledTimes(1);

    shortcutTarget.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "k",
        metaKey: true,
        cancelable: true,
      }),
    );
    expect(onProjectSearch).toHaveBeenCalledTimes(1);
  });

  it("logs external link open failures without throwing", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const openExternal = vi
      .fn()
      .mockRejectedValueOnce(new Error("Browser failed"));
    const cleanup = mountDesktopListeners({
      openExternal,
      doc: document,
      shortcutTarget: new window.EventTarget(),
    });

    const link = document.createElement("a");
    link.setAttribute("href", "http://localhost:3000");
    document.body.appendChild(link);
    link.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }),
    );

    await Promise.resolve();
    await Promise.resolve();
    expect(errorSpy).toHaveBeenCalledWith(
      "Failed to open external URL",
      expect.objectContaining({
        url: "http://localhost:3000",
        origin_error: "Browser failed",
        stack_trace: expect.any(String),
      }),
    );
    cleanup();
  });
});
