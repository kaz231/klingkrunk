export const DEFAULT_TAB_ID = "overview";

/**
 * Create a reactive store managing per-task terminal tabs, active tab selection,
 * Claude agent terminal attachment, and session resume commands.
 */
export function createTerminalsStore() {
  let tabs = $state([]);
  let activeTabByTask = $state({});

  function getTaskTabs(taskId) {
    return taskId ? tabs.filter((t) => t.taskId === taskId) : [];
  }

  function getActiveTabId(taskId) {
    return taskId ? (activeTabByTask[taskId] ?? DEFAULT_TAB_ID) : null;
  }

  function openTerminalTab(task, options = {}) {
    if (!task || task.archived_at || !task.worktree_path) return;
    const { title = "zsh", initialCommand = null } = options;
    const id = crypto.randomUUID();
    tabs = [
      ...tabs,
      {
        id,
        taskId: task.id,
        title,
        cwd: task.worktree_path,
        initialCommand,
      },
    ];
    activeTabByTask = {
      ...activeTabByTask,
      [task.id]: id,
    };
  }

  function resumeAgentSession(task, _step, telemetry) {
    const sessionId =
      typeof telemetry?.claude_session_id === "string"
        ? telemetry.claude_session_id.trim()
        : "";
    if (!task || task.archived_at || !task.worktree_path || !sessionId) return;
    const escapedId = `'${sessionId.replace(/'/g, "'\\''")}'`;
    openTerminalTab(task, {
      title: "Claude Session",
      initialCommand: `claude --resume ${escapedId}`,
    });
  }

  function selectTab(taskId, tabId) {
    activeTabByTask = {
      ...activeTabByTask,
      [taskId]: tabId,
    };
  }

  function closeTab(tabId) {
    const target = tabs.find((t) => t.id === tabId);
    if (!target) return;

    const remainingForTask = tabs.filter(
      (t) => t.taskId === target.taskId && t.id !== tabId,
    );
    tabs = tabs.filter((t) => t.id !== tabId);

    if (activeTabByTask[target.taskId] === tabId) {
      const nextTab = remainingForTask[remainingForTask.length - 1] ?? null;
      activeTabByTask = {
        ...activeTabByTask,
        [target.taskId]: nextTab ? nextTab.id : DEFAULT_TAB_ID,
      };
    }
  }

  function handleTaskAgentTerminal(payload, task = null) {
    const { task_id, terminal_id, title } = payload;
    if (!tabs.some((t) => t.id === terminal_id)) {
      tabs = [
        ...tabs,
        {
          id: terminal_id,
          taskId: task_id,
          title: title || "Claude Code",
          cwd: task?.worktree_path ?? null,
          attach: true,
        },
      ];
    }
    activeTabByTask = {
      ...activeTabByTask,
      [task_id]: terminal_id,
    };
  }

  function clearTaskTabs(taskId, { resetActive = false } = {}) {
    tabs = tabs.filter((t) => t.taskId !== taskId);
    if (
      resetActive &&
      activeTabByTask[taskId] &&
      activeTabByTask[taskId] !== DEFAULT_TAB_ID
    ) {
      activeTabByTask = {
        ...activeTabByTask,
        [taskId]: DEFAULT_TAB_ID,
      };
    }
  }

  return {
    get tabs() {
      return tabs;
    },
    get activeTabByTask() {
      return activeTabByTask;
    },
    getTaskTabs,
    getActiveTabId,
    openTerminalTab,
    resumeAgentSession,
    selectTab,
    closeTab,
    handleTaskAgentTerminal,
    clearTaskTabs,
  };
}
