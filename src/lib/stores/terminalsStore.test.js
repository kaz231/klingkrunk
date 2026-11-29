import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createTerminalsStore,
  DEFAULT_TAB_ID,
} from "./terminalsStore.svelte.js";

describe("terminalsStore", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("opens terminal tabs, guards archived/worktree-less tasks, and selects/closes tabs", () => {
    let seq = 0;
    vi.spyOn(crypto, "randomUUID").mockImplementation(() => `tab-${++seq}`);

    const store = createTerminalsStore();
    expect(store.getActiveTabId(null)).toBeNull();
    expect(store.getTaskTabs(null)).toEqual([]);
    expect(store.getActiveTabId(1)).toBe(DEFAULT_TAB_ID);

    store.openTerminalTab(null);
    store.openTerminalTab({
      id: 1,
      archived_at: "2026-01-01",
      worktree_path: "/wt/1",
    });
    store.openTerminalTab({ id: 1, archived_at: null, worktree_path: "" });
    expect(store.tabs).toEqual([]);

    const task1 = { id: 1, archived_at: null, worktree_path: "/wt/1" };
    const task2 = { id: 2, archived_at: null, worktree_path: "/wt/2" };
    store.openTerminalTab(task1);
    store.openTerminalTab(task1, {
      title: "Tests",
      initialCommand: "pnpm test",
    });
    store.openTerminalTab(task2);

    expect(store.getTaskTabs(1).map((t) => t.id)).toEqual(["tab-1", "tab-2"]);
    expect(store.getActiveTabId(1)).toBe("tab-2");
    expect(store.getActiveTabId(2)).toBe("tab-3");

    store.selectTab(1, "tab-1");
    expect(store.getActiveTabId(1)).toBe("tab-1");

    // Closing non-active tab keeps active tab
    store.closeTab("tab-2");
    expect(store.getActiveTabId(1)).toBe("tab-1");

    // Closing last active tab falls back to DEFAULT_TAB_ID while leaving task2 untouched
    store.closeTab("tab-1");
    expect(store.getTaskTabs(1)).toEqual([]);
    expect(store.getActiveTabId(1)).toBe(DEFAULT_TAB_ID);
    expect(store.getTaskTabs(2).map((t) => t.id)).toEqual(["tab-3"]);

    // Closing unknown tab is a no-op
    store.closeTab("missing");
    expect(store.tabs).toHaveLength(1);
  });

  it("escapes single quotes when resuming a Claude session", () => {
    vi.spyOn(crypto, "randomUUID").mockReturnValue("resume-1");
    const store = createTerminalsStore();
    const task = { id: 7, archived_at: null, worktree_path: "/wt/7" };

    store.resumeAgentSession(task, null, { claude_session_id: "   " });
    store.resumeAgentSession(task, null, { claude_session_id: 12345 });
    store.resumeAgentSession(task, null, { claude_session_id: {} });
    store.resumeAgentSession(task, null, { claude_session_id: true });
    expect(store.tabs).toEqual([]);

    store.resumeAgentSession(task, null, {
      claude_session_id: "abc'def",
    });
    expect(store.tabs).toEqual([
      {
        id: "resume-1",
        taskId: 7,
        title: "Claude Session",
        cwd: "/wt/7",
        initialCommand: "claude --resume 'abc'\\''def'",
      },
    ]);
    expect(store.getActiveTabId(7)).toBe("resume-1");
  });

  it("attaches agent terminals idempotently and clears task tabs", () => {
    const store = createTerminalsStore();
    const task = { id: 10, archived_at: null, worktree_path: "/wt/10" };

    store.handleTaskAgentTerminal(
      { task_id: 10, terminal_id: "term-a", title: "" },
      task,
    );
    store.handleTaskAgentTerminal(
      { task_id: 10, terminal_id: "term-a", title: "Ignored" },
      task,
    );

    expect(store.tabs).toEqual([
      {
        id: "term-a",
        taskId: 10,
        title: "Claude Code",
        cwd: "/wt/10",
        attach: true,
      },
    ]);
    expect(store.getActiveTabId(10)).toBe("term-a");

    store.clearTaskTabs(10, { resetActive: true });
    expect(store.getTaskTabs(10)).toEqual([]);
    expect(store.getActiveTabId(10)).toBe(DEFAULT_TAB_ID);
  });
});
