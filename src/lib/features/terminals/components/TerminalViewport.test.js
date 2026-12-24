import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/svelte";

const { invokeMock, listenMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(async () => {}),
  listenMock: vi.fn(async () => () => {}),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: listenMock,
}));

vi.mock("@xterm/xterm", () => {
  class MockTerminal {
    constructor() {
      this.cols = 80;
      this.rows = 24;
      this.loadAddon = vi.fn();
      this.open = vi.fn();
      this.write = vi.fn();
      this.writeln = vi.fn();
      this.focus = vi.fn();
      this.dispose = vi.fn();
      this.onData = vi.fn(() => ({ dispose: vi.fn() }));
      this.onResize = vi.fn(() => ({ dispose: vi.fn() }));
      this.attachCustomKeyEventHandler = vi.fn();
    }
  }
  return { Terminal: MockTerminal };
});

vi.mock("@xterm/addon-fit", () => {
  class MockFitAddon {
    constructor() {
      this.fit = vi.fn();
    }
  }
  return { FitAddon: MockFitAddon };
});

import TerminalViewport from "./TerminalViewport.svelte";
import { createTerminalsStore } from "../state/terminalsStore.svelte.js";
import { DEFAULT_TAB_ID } from "../types.js";
import { TERMINALS_CONTEXT_KEY } from "../state/context.js";

const task1 = {
  id: 1,
  archived_at: null,
  worktree_path: "/tmp/wt-1",
};

const project1 = {
  id: 10,
  name: "klingkrunk",
  path: "/tmp/project-10",
};

describe("TerminalViewport.svelte", () => {
  beforeEach(() => {
    window.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    invokeMock.mockClear();
    listenMock.mockClear();
  });

  afterEach(() => {
    cleanup();
  });

  it("activates only the matching task or project terminal panel and hides the viewport on overview", async () => {
    const terminalsStore = createTerminalsStore();
    terminalsStore.openTerminalTab(task1);
    terminalsStore.openProjectTerminalTab(project1);

    const { rerender } = render(TerminalViewport, {
      props: { activeTaskId: task1.id, activeProjectId: null },
      context: new Map([[TERMINALS_CONTEXT_KEY, terminalsStore]]),
    });

    let panels = screen.getAllByTestId("terminal-panel");
    expect(panels).toHaveLength(2);
    expect(panels[0].getAttribute("data-active")).toBe("true");
    expect(panels[1].getAttribute("data-active")).toBe("false");
    expect(panels[0].parentElement.classList.contains("hidden")).toBe(false);

    await rerender({ activeTaskId: null, activeProjectId: project1.id });
    panels = screen.getAllByTestId("terminal-panel");
    expect(panels[0].getAttribute("data-active")).toBe("false");
    expect(panels[1].getAttribute("data-active")).toBe("true");
    expect(panels[0].parentElement.classList.contains("hidden")).toBe(false);

    terminalsStore.selectProjectTab(project1.id, DEFAULT_TAB_ID);
    await rerender({ activeTaskId: null, activeProjectId: project1.id });
    panels = screen.getAllByTestId("terminal-panel");
    expect(panels[0].parentElement.classList.contains("hidden")).toBe(true);

    terminalsStore.selectProjectTab(project1.id, "archived");
    await rerender({ activeTaskId: null, activeProjectId: project1.id });
    panels = screen.getAllByTestId("terminal-panel");
    expect(panels[0].parentElement.classList.contains("hidden")).toBe(true);
    expect(panels[1].getAttribute("data-active")).toBe("false");
  });
});
