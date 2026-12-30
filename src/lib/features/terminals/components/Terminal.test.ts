import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/svelte";
import { tick } from "svelte";
import type { TerminalKeyEventLike } from "../terminalKeys.js";

interface MockTerminalInstance {
  cols: number;
  rows: number;
  loadAddon: ReturnType<typeof vi.fn>;
  open: ReturnType<typeof vi.fn>;
  write: ReturnType<typeof vi.fn>;
  writeln: ReturnType<typeof vi.fn>;
  focus: ReturnType<typeof vi.fn>;
  dispose: ReturnType<typeof vi.fn>;
  onData: ReturnType<typeof vi.fn>;
  onResize: ReturnType<typeof vi.fn>;
  attachCustomKeyEventHandler: ReturnType<typeof vi.fn>;
  _onResizeCb?: (size: { cols: number; rows: number }) => void;
  _customKeyEventHandler?: (event: TerminalKeyEventLike) => boolean;
}

interface MockFitAddonInstance {
  fit: ReturnType<typeof vi.fn>;
}

const { invokeMock, listenMock, terminals, fitAddons, resetMocks } = vi.hoisted(
  () => {
    const termInstances: MockTerminalInstance[] = [];
    const fitInstances: MockFitAddonInstance[] = [];
    return {
      invokeMock: vi.fn(),
      listenMock: vi.fn(),
      terminals: termInstances,
      fitAddons: fitInstances,
      resetMocks() {
        termInstances.length = 0;
        fitInstances.length = 0;
        invokeMock.mockReset();
        listenMock.mockReset();
      },
    };
  },
);

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: listenMock,
}));

vi.mock("@xterm/xterm", () => {
  class MockTerminal implements MockTerminalInstance {
    cols = 80;
    rows = 24;
    loadAddon = vi.fn();
    open = vi.fn();
    write = vi.fn();
    writeln = vi.fn();
    focus = vi.fn();
    dispose = vi.fn();
    onData = vi.fn(() => ({ dispose: vi.fn() }));
    _onResizeCb?: (size: { cols: number; rows: number }) => void;
    _customKeyEventHandler?: (event: TerminalKeyEventLike) => boolean;
    onResize = vi.fn((cb: (size: { cols: number; rows: number }) => void) => {
      this._onResizeCb = cb;
      return { dispose: vi.fn() };
    });
    attachCustomKeyEventHandler = vi.fn(
      (cb: (event: TerminalKeyEventLike) => boolean) => {
        this._customKeyEventHandler = cb;
      },
    );
    constructor() {
      terminals.push(this);
    }
  }
  return { Terminal: MockTerminal };
});

vi.mock("@xterm/addon-fit", () => {
  class MockFitAddon implements MockFitAddonInstance {
    fit = vi.fn();
    constructor() {
      fitAddons.push(this);
    }
  }
  return { FitAddon: MockFitAddon };
});

import Terminal from "./Terminal.svelte";
import { SOFT_BREAK_SEQUENCE } from "../terminalKeys.js";

function createDeferred<T = unknown>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks(rounds = 12): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

interface MockResizeObserverInstance {
  cb: ResizeObserverCallback;
  observe: ReturnType<typeof vi.fn>;
  unobserve: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  trigger: () => void;
}

let observers: MockResizeObserverInstance[] = [];
let mockWidth = 800;
let mockHeight = 600;
let origWidthDesc: PropertyDescriptor | undefined;
let origHeightDesc: PropertyDescriptor | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  resetMocks();
  observers = [];
  mockWidth = 800;
  mockHeight = 600;

  class MockResizeObserver implements MockResizeObserverInstance {
    cb: ResizeObserverCallback;
    observe = vi.fn();
    unobserve = vi.fn();
    disconnect = vi.fn();
    constructor(cb: ResizeObserverCallback) {
      this.cb = cb;
      observers.push(this);
    }
    trigger() {
      this.cb([], this as unknown as ResizeObserver);
    }
  }
  vi.stubGlobal("ResizeObserver", MockResizeObserver);

  origWidthDesc = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "clientWidth",
  );
  origHeightDesc = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    "clientHeight",
  );
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get: () => mockWidth,
  });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get: () => mockHeight,
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  if (origWidthDesc) {
    Object.defineProperty(HTMLElement.prototype, "clientWidth", origWidthDesc);
  }
  if (origHeightDesc) {
    Object.defineProperty(
      HTMLElement.prototype,
      "clientHeight",
      origHeightDesc,
    );
  }
  vi.restoreAllMocks();
});

describe("Terminal.svelte race & resize fixes", () => {
  it("immediately unlistens if unmounted while first listen(terminal-output) is pending", async () => {
    const deferredOut = createDeferred();
    const unlistenOutSpy = vi.fn();
    listenMock.mockReturnValueOnce(deferredOut.promise);

    const { unmount } = render(Terminal, {
      props: { id: "term-1", cwd: "/tmp/wt", active: true },
    });

    expect(listenMock).toHaveBeenCalledTimes(1);
    unmount();

    deferredOut.resolve(unlistenOutSpy);
    await flushMicrotasks();

    expect(unlistenOutSpy).toHaveBeenCalledTimes(1);
    expect(listenMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("immediately unlistens both listeners if unmounted while second listen(terminal-exit) is pending", async () => {
    const deferredOut = createDeferred();
    const deferredExit = createDeferred();
    const unlistenOutSpy = vi.fn();
    const unlistenExitSpy = vi.fn();

    listenMock
      .mockReturnValueOnce(deferredOut.promise)
      .mockReturnValueOnce(deferredExit.promise);

    const { unmount } = render(Terminal, {
      props: { id: "term-2", cwd: "/tmp/wt", active: true },
    });

    deferredOut.resolve(unlistenOutSpy);
    await flushMicrotasks();
    expect(listenMock).toHaveBeenCalledTimes(2);

    unmount();
    expect(unlistenOutSpy).toHaveBeenCalledTimes(1);

    deferredExit.resolve(unlistenExitSpy);
    await flushMicrotasks();

    expect(unlistenExitSpy).toHaveBeenCalledTimes(1);
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("closes spawned PTY if unmounted while spawn_terminal is pending", async () => {
    const unlistenOutSpy = vi.fn();
    const unlistenExitSpy = vi.fn();
    const deferredSpawn = createDeferred();

    listenMock
      .mockResolvedValueOnce(unlistenOutSpy)
      .mockResolvedValueOnce(unlistenExitSpy);
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "spawn_terminal") return deferredSpawn.promise;
      return Promise.resolve(null);
    });

    const { unmount } = render(Terminal, {
      props: { id: "term-3", cwd: "/tmp/wt", active: true },
    });
    await flushMicrotasks();

    expect(invokeMock).toHaveBeenCalledWith(
      "spawn_terminal",
      expect.objectContaining({ id: "term-3" }),
    );

    unmount();
    expect(unlistenOutSpy).toHaveBeenCalledTimes(1);
    expect(unlistenExitSpy).toHaveBeenCalledTimes(1);

    deferredSpawn.resolve(null);
    await flushMicrotasks();

    expect(invokeMock).toHaveBeenCalledWith("close_terminal", {
      id: "term-3",
    });
  });

  it("does not throw on term.focus() if unmounted while write_terminal or resize_terminal is pending", async () => {
    const unlistenOutSpy = vi.fn();
    const unlistenExitSpy = vi.fn();
    const deferredWrite = createDeferred();

    listenMock
      .mockResolvedValueOnce(unlistenOutSpy)
      .mockResolvedValueOnce(unlistenExitSpy);
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "spawn_terminal") return Promise.resolve(null);
      if (cmd === "write_terminal") return deferredWrite.promise;
      return Promise.resolve(null);
    });

    const { unmount } = render(Terminal, {
      props: {
        id: "term-4",
        cwd: "/tmp/wt",
        active: true,
        initialCommand: "echo hi",
      },
    });
    await flushMicrotasks();

    expect(invokeMock).toHaveBeenCalledWith("write_terminal", {
      id: "term-4",
      data: "echo hi\n",
    });

    const termInstance = terminals[0];
    unmount();
    deferredWrite.resolve(null);
    await flushMicrotasks();

    expect(termInstance.focus).not.toHaveBeenCalled();
    expect(termInstance.writeln).not.toHaveBeenCalled();

    // Also test attach + pending resize_terminal.
    const deferredResize = createDeferred();
    listenMock.mockResolvedValueOnce(vi.fn()).mockResolvedValueOnce(vi.fn());
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "attach_terminal") return Promise.resolve([]);
      if (cmd === "resize_terminal") return deferredResize.promise;
      return Promise.resolve(null);
    });

    const second = render(Terminal, {
      props: { id: "term-5", active: true, attach: true },
    });
    await flushMicrotasks();

    const term2 = terminals[1];
    second.unmount();
    deferredResize.resolve(null);
    await flushMicrotasks();

    expect(term2.focus).not.toHaveBeenCalled();
    expect(term2.writeln).not.toHaveBeenCalled();
  });

  it("debounces ResizeObserver bursts to 50ms and cancels pending resizes when inactive or unmounted", async () => {
    listenMock.mockResolvedValue(vi.fn());
    invokeMock.mockResolvedValue(null);

    const { rerender, unmount } = render(Terminal, {
      props: { id: "term-resize", cwd: "/tmp/wt", active: true },
    });
    await flushMicrotasks();

    const fitAddon = fitAddons[0];
    const observer = observers[0];
    fitAddon.fit.mockClear();

    // Trigger 5 resize events 10ms apart.
    for (let i = 0; i < 5; i += 1) {
      observer.trigger();
      await vi.advanceTimersByTimeAsync(10);
    }
    // 10ms after the 5th trigger -> still < 50ms since last trigger.
    expect(fitAddon.fit).toHaveBeenCalledTimes(0);

    await vi.advanceTimersByTimeAsync(40);
    expect(fitAddon.fit).toHaveBeenCalledTimes(1);

    // Trigger resize, then deactivate tab before 50ms -> cancelled.
    fitAddon.fit.mockClear();
    observer.trigger();
    await rerender({ id: "term-resize", cwd: "/tmp/wt", active: false });
    await tick();
    await vi.advanceTimersByTimeAsync(200);
    expect(fitAddon.fit).toHaveBeenCalledTimes(0);

    // Re-activate tab -> rAF runs syncSize + focus.
    const termInstance = terminals[0];
    termInstance.focus.mockClear();
    await rerender({ id: "term-resize", cwd: "/tmp/wt", active: true });
    await tick();
    await vi.advanceTimersByTimeAsync(20);
    expect(fitAddon.fit).toHaveBeenCalledTimes(1);
    expect(termInstance.focus).toHaveBeenCalledTimes(1);

    // Switching false -> true -> false before rAF fires cancels the rAF.
    fitAddon.fit.mockClear();
    termInstance.focus.mockClear();
    await rerender({ id: "term-resize", cwd: "/tmp/wt", active: false });
    await tick();
    await rerender({ id: "term-resize", cwd: "/tmp/wt", active: true });
    await tick();
    await rerender({ id: "term-resize", cwd: "/tmp/wt", active: false });
    await tick();
    await vi.advanceTimersByTimeAsync(50);
    expect(fitAddon.fit).toHaveBeenCalledTimes(0);
    expect(termInstance.focus).toHaveBeenCalledTimes(0);

    // Re-activate, trigger resize, then unmount before 50ms -> cancelled.
    await rerender({ id: "term-resize", cwd: "/tmp/wt", active: true });
    await tick();
    await vi.advanceTimersByTimeAsync(20);
    fitAddon.fit.mockClear();

    observer.trigger();
    unmount();
    await vi.advanceTimersByTimeAsync(200);
    expect(fitAddon.fit).toHaveBeenCalledTimes(0);
    expect(observer.disconnect).toHaveBeenCalledTimes(1);
  });
});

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

describe("Terminal.svelte Shift+Enter soft break", () => {
  it("registers attachCustomKeyEventHandler and sends soft break on Shift+Enter when PTY is active", async () => {
    listenMock.mockResolvedValue(vi.fn());
    invokeMock.mockResolvedValue(null);

    render(Terminal, {
      props: { id: "term-soft-break", cwd: "/tmp/wt", active: true },
    });
    await flushMicrotasks();

    const termInstance = terminals[0];
    expect(termInstance.attachCustomKeyEventHandler).toHaveBeenCalledTimes(1);
    const handler = termInstance._customKeyEventHandler!;
    expect(typeof handler).toBe("function");

    invokeMock.mockClear();
    const keydownEvent = createKeyEvent({ shiftKey: true });
    expect(handler(keydownEvent)).toBe(false);
    expect(keydownEvent.preventDefault).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledWith("write_terminal", {
      id: "term-soft-break",
      data: SOFT_BREAK_SEQUENCE,
    });

    // Follow-up keypress is suppressed without double-writing; keyup passes through.
    invokeMock.mockClear();
    const keypressEvent = createKeyEvent({ type: "keypress", shiftKey: true });
    expect(handler(keypressEvent)).toBe(false);
    expect(keypressEvent.preventDefault).toHaveBeenCalledTimes(1);
    expect(invokeMock).not.toHaveBeenCalled();

    const keyupEvent = createKeyEvent({ type: "keyup", shiftKey: true });
    expect(handler(keyupEvent)).toBe(true);
    expect(keyupEvent.preventDefault).not.toHaveBeenCalled();
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("logs a warning when writeTerminal rejects for Shift+Enter", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const writeErr = new Error("pty write failed");
    listenMock.mockResolvedValue(vi.fn());
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "write_terminal") return Promise.reject(writeErr);
      return Promise.resolve(null);
    });

    render(Terminal, {
      props: { id: "term-warn", cwd: "/tmp/wt", active: true },
    });
    await flushMicrotasks();

    const handler = terminals[0]._customKeyEventHandler!;
    const event = createKeyEvent({ shiftKey: true });
    expect(handler(event)).toBe(false);

    await flushMicrotasks();
    expect(warnSpy).toHaveBeenCalledWith(
      "Failed to write soft break to terminal",
      expect.objectContaining({
        terminal_id: "term-warn",
        origin_error: expect.objectContaining({
          name: "TransportError",
          kind: "command",
          code: "command_failed",
          message: "pty write failed",
          source: "tauri",
          target: "write_terminal",
        }),
      }),
    );
  });

  it("keeps plain Enter and other modifier combinations unchanged", async () => {
    listenMock.mockResolvedValue(vi.fn());
    invokeMock.mockResolvedValue(null);

    render(Terminal, {
      props: { id: "term-modifiers", cwd: "/tmp/wt", active: true },
    });
    await flushMicrotasks();

    const handler = terminals[0]._customKeyEventHandler!;
    invokeMock.mockClear();

    const passthroughCases = [
      createKeyEvent(), // plain Enter
      createKeyEvent({ ctrlKey: true }), // Ctrl+Enter
      createKeyEvent({ altKey: true }), // Alt+Enter
      createKeyEvent({ metaKey: true }), // Meta+Enter
      createKeyEvent({ shiftKey: true, ctrlKey: true }), // Shift+Ctrl+Enter
      createKeyEvent({ shiftKey: true, altKey: true }), // Shift+Alt+Enter
      createKeyEvent({ shiftKey: true, metaKey: true }), // Shift+Meta+Enter
      createKeyEvent({ shiftKey: true, key: "A" }), // Shift+A
      createKeyEvent({ shiftKey: true, isComposing: true }), // IME composing
    ];

    for (const event of passthroughCases) {
      expect(handler(event)).toBe(true);
      expect(event.preventDefault).not.toHaveBeenCalled();
    }
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("ignores Shift+Enter writes when PTY is inactive (before spawn and after exit)", async () => {
    const deferredSpawn = createDeferred();
    let exitCallback: ((event: { payload: null }) => void) | null = null;
    listenMock.mockImplementation(
      (eventName: string, cb: (event: { payload: null }) => void) => {
        if (eventName.startsWith("terminal-exit-")) {
          exitCallback = cb;
        }
        return Promise.resolve(vi.fn());
      },
    );
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "spawn_terminal") return deferredSpawn.promise;
      return Promise.resolve(null);
    });

    render(Terminal, {
      props: { id: "term-inactive", cwd: "/tmp/wt", active: true },
    });
    await flushMicrotasks();

    const handler = terminals[0]._customKeyEventHandler!;

    // Before spawn resolves, ptyActive is false.
    const beforeSpawnEvent = createKeyEvent({ shiftKey: true });
    expect(handler(beforeSpawnEvent)).toBe(false);
    expect(beforeSpawnEvent.preventDefault).toHaveBeenCalledTimes(1);
    expect(invokeMock).not.toHaveBeenCalledWith(
      "write_terminal",
      expect.anything(),
    );

    // Spawn completes -> ptyActive becomes true.
    deferredSpawn.resolve(null);
    await flushMicrotasks();

    const activeEvent = createKeyEvent({ shiftKey: true });
    expect(handler(activeEvent)).toBe(false);
    expect(invokeMock).toHaveBeenCalledWith("write_terminal", {
      id: "term-inactive",
      data: SOFT_BREAK_SEQUENCE,
    });

    // PTY exits -> ptyActive becomes false again.
    invokeMock.mockClear();
    exitCallback!({ payload: null });

    const afterExitEvent = createKeyEvent({ shiftKey: true });
    expect(handler(afterExitEvent)).toBe(false);
    expect(afterExitEvent.preventDefault).toHaveBeenCalledTimes(1);
    expect(invokeMock).not.toHaveBeenCalledWith(
      "write_terminal",
      expect.anything(),
    );
  });
});
