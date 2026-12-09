import { PROJECT_TAB_KIND } from "../projectPageHelpers.js";

export const DEFAULT_TAB_ID = "overview";

/**
 * Create a reactive store managing per-task and per-project terminal tabs,
 * per-project issue spec tabs, active tab selection, Claude agent terminal attachment,
 * and session resume commands.
 */
export function createTerminalsStore() {
  let tabs = $state([]);
  let issueTabs = $state([]);
  let projectTabOrder = $state({});
  let activeTabByTask = $state({});
  let activeTabByProject = $state({});

  function appendProjectTabOrder(projectId, tabId) {
    const existing = projectTabOrder[projectId] ?? [];
    projectTabOrder = {
      ...projectTabOrder,
      [projectId]: [...existing, tabId],
    };
  }

  function removeFromProjectTabOrder(projectId, tabId) {
    const existing = projectTabOrder[projectId] ?? [];
    const nextOrder = existing.filter((id) => id !== tabId);
    projectTabOrder = {
      ...projectTabOrder,
      [projectId]: nextOrder,
    };
    return nextOrder;
  }

  function getTaskTabs(taskId) {
    return taskId ? tabs.filter((t) => t.taskId === taskId) : [];
  }

  function getActiveTabId(taskId) {
    return taskId ? (activeTabByTask[taskId] ?? DEFAULT_TAB_ID) : null;
  }

  function getProjectTabs(projectId) {
    return projectId ? tabs.filter((t) => t.projectId === projectId) : [];
  }

  function getProjectIssueTabs(projectId) {
    return projectId ? issueTabs.filter((t) => t.projectId === projectId) : [];
  }

  function getProjectAllTabs(projectId) {
    if (!projectId) return [];
    const terminalItems = getProjectTabs(projectId).map((t) => ({
      ...t,
      kind: PROJECT_TAB_KIND.TERMINAL,
    }));
    const issueItems = getProjectIssueTabs(projectId);
    const byId = Object.create(null);
    for (const item of [...terminalItems, ...issueItems]) {
      byId[item.id] = item;
    }
    const orderedIds = projectTabOrder[projectId] ?? [];
    const ordered = [];
    for (const id of orderedIds) {
      const item = byId[id];
      if (item) {
        ordered.push(item);
        delete byId[id];
      }
    }
    for (const item of Object.values(byId)) {
      ordered.push(item);
    }
    return ordered;
  }

  function getProjectActiveTabId(projectId) {
    return projectId ? (activeTabByProject[projectId] ?? DEFAULT_TAB_ID) : null;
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

  function openProjectTerminalTab(project, options = {}) {
    const cwd = typeof project?.path === "string" ? project.path.trim() : "";
    if (!project || !project.id || !cwd) return;
    const { title = "zsh", initialCommand = null } = options;
    const id = crypto.randomUUID();
    tabs = [
      ...tabs,
      {
        id,
        projectId: project.id,
        title,
        cwd,
        initialCommand,
      },
    ];
    appendProjectTabOrder(project.id, id);
    activeTabByProject = {
      ...activeTabByProject,
      [project.id]: id,
    };
  }

  function openProjectIssueTab(project, spec) {
    if (!project || !project.id || !spec || !spec.id) return null;
    const id = crypto.randomUUID();
    const title =
      typeof spec.title === "string" && spec.title.trim()
        ? spec.title.trim()
        : "Issue Spec";
    const tab = {
      id,
      projectId: project.id,
      specId: spec.id,
      title,
      kind: PROJECT_TAB_KIND.ISSUE_SPEC,
    };
    issueTabs = [...issueTabs, tab];
    appendProjectTabOrder(project.id, id);
    activeTabByProject = {
      ...activeTabByProject,
      [project.id]: id,
    };
    return tab;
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

  function selectProjectTab(projectId, tabId) {
    if (!projectId) return;
    activeTabByProject = {
      ...activeTabByProject,
      [projectId]: tabId,
    };
  }

  function closeTab(tabId) {
    const target = tabs.find((t) => t.id === tabId);
    if (target) {
      if (target.projectId != null) {
        tabs = tabs.filter((t) => t.id !== tabId);
        const remainingOrder = removeFromProjectTabOrder(
          target.projectId,
          tabId,
        );

        if (activeTabByProject[target.projectId] === tabId) {
          const nextTabId =
            remainingOrder[remainingOrder.length - 1] ?? DEFAULT_TAB_ID;
          activeTabByProject = {
            ...activeTabByProject,
            [target.projectId]: nextTabId,
          };
        }
        return;
      }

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
      return;
    }

    const issueTarget = issueTabs.find((t) => t.id === tabId);
    if (!issueTarget) return;
    issueTabs = issueTabs.filter((t) => t.id !== tabId);
    const remainingOrder = removeFromProjectTabOrder(
      issueTarget.projectId,
      tabId,
    );

    if (activeTabByProject[issueTarget.projectId] === tabId) {
      const nextTabId =
        remainingOrder[remainingOrder.length - 1] ?? DEFAULT_TAB_ID;
      activeTabByProject = {
        ...activeTabByProject,
        [issueTarget.projectId]: nextTabId,
      };
    }
  }

  function removeProjectIssueTabsForSpec(specId) {
    if (specId == null) return;
    const matchingIds = issueTabs
      .filter((t) => t.specId === specId)
      .map((t) => t.id);
    for (const id of matchingIds) {
      closeTab(id);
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

  function clearProjectTabs(projectId, { resetActive = false } = {}) {
    tabs = tabs.filter((t) => t.projectId !== projectId);
    issueTabs = issueTabs.filter((t) => t.projectId !== projectId);
    if (projectId != null && projectTabOrder[projectId]) {
      const nextOrder = { ...projectTabOrder };
      delete nextOrder[projectId];
      projectTabOrder = nextOrder;
    }
    if (
      resetActive &&
      activeTabByProject[projectId] &&
      activeTabByProject[projectId] !== DEFAULT_TAB_ID
    ) {
      activeTabByProject = {
        ...activeTabByProject,
        [projectId]: DEFAULT_TAB_ID,
      };
    }
  }

  return {
    get tabs() {
      return tabs;
    },
    get issueTabs() {
      return issueTabs;
    },
    get activeTabByTask() {
      return activeTabByTask;
    },
    get activeTabByProject() {
      return activeTabByProject;
    },
    getTaskTabs,
    getActiveTabId,
    getProjectTabs,
    getProjectIssueTabs,
    getProjectAllTabs,
    getProjectActiveTabId,
    openTerminalTab,
    openProjectTerminalTab,
    openProjectIssueTab,
    resumeAgentSession,
    selectTab,
    selectProjectTab,
    closeTab,
    removeProjectIssueTabsForSpec,
    handleTaskAgentTerminal,
    clearTaskTabs,
    clearProjectTabs,
  };
}
