import {
  buildRefineIssueDraftParams,
  cancelIssueDraft,
  createInitialEditDraftState,
  createIssueForSpec,
  createSpecTabDraftState,
  generateIssueDraft,
  makeDraftRequestId,
  normalizeDraftSubtasks,
  onIssueDraftProgress,
  refineIssueDraft,
  updateIssueForSpec,
  validateDraftForApproval,
} from "$lib/features/issue-specs";
import {
  isGithubHosting,
  isJiraHosting,
  normalizeIssueSource,
} from "$lib/shared/utils/issueHosting.js";
import { buildResumeSessionLaunch } from "$lib/features/tasks";
import {
  DEFAULT_TAB_ID,
  PROJECT_ISSUES_TAB_ID,
  PROJECT_TAB_KIND,
} from "../types.js";

export { DEFAULT_TAB_ID };

/**
 * Create a reactive store managing per-task and per-project terminal tabs,
 * per-project issue spec tabs and their preserved draft state, active tab
 * selection, Claude agent terminal attachment, and session resume commands.
 *
 * @param {{
 *   getProjectById?: (projectId: number) => ({ id: number, issue_source?: string | null } | null | undefined),
 *   onIssueCreated?: (created: unknown) => void,
 *   onIssueUpdated?: (updated: unknown) => void,
 *   deps?: {
 *     generateIssueDraft?: typeof generateIssueDraft,
 *     refineIssueDraft?: typeof refineIssueDraft,
 *     cancelIssueDraft?: typeof cancelIssueDraft,
 *     onIssueDraftProgress?: typeof onIssueDraftProgress,
 *     createIssueForSpec?: typeof createIssueForSpec,
 *     updateIssueForSpec?: typeof updateIssueForSpec,
 *   },
 * }} [options]
 */
export function createTerminalsStore(options = {}) {
  const {
    getProjectById = undefined,
    resolveIssueCreatedRedirectTabId: resolveRedirectTabIdFn = undefined,
    onIssueCreated: defaultOnIssueCreated = undefined,
    onIssueUpdated: defaultOnIssueUpdated = undefined,
    deps = {},
  } = options;
  const resolveRedirectTabId =
    resolveRedirectTabIdFn ??
    ((project) => {
      if (!project || typeof project !== "object") {
        return DEFAULT_TAB_ID;
      }
      const source = normalizeIssueSource(project.issue_source);
      return isGithubHosting(source) || isJiraHosting(source)
        ? PROJECT_ISSUES_TAB_ID
        : DEFAULT_TAB_ID;
    });
  const generateDraftFn = deps.generateIssueDraft ?? generateIssueDraft;
  const refineDraftFn = deps.refineIssueDraft ?? refineIssueDraft;
  const cancelDraftFn = deps.cancelIssueDraft ?? cancelIssueDraft;
  const listenDraftProgressFn =
    deps.onIssueDraftProgress ?? onIssueDraftProgress;
  const createIssueFn = deps.createIssueForSpec ?? createIssueForSpec;
  const updateIssueFn = deps.updateIssueForSpec ?? updateIssueForSpec;

  let tabs = $state([]);
  let issueTabs = $state([]);
  let newSpecTabs = $state([]);
  let issueTabDrafts = $state({});
  let projectTabOrder = $state({});
  let activeTabByTask = $state({});
  let activeTabByProject = $state({});
  let issuesRefreshByProject = $state({});
  let unlistenDraftProgress = null;
  let disposed = false;

  function ensureDraftProgressListener() {
    if (disposed || unlistenDraftProgress) return;
    unlistenDraftProgress = listenDraftProgressFn((payload) => {
      if (disposed || !payload?.request_id) return;
      for (const [tabId, draftState] of Object.entries(issueTabDrafts)) {
        if (draftState?.activeRequestId === payload.request_id) {
          updateIssueTabDraft(tabId, {
            progressLog: [...draftState.progressLog.slice(-49), payload],
          });
          break;
        }
      }
    });
  }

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

  function getProjectNewSpecTabs(projectId) {
    return projectId
      ? newSpecTabs.filter((t) => t.projectId === projectId)
      : [];
  }

  function getProjectAllTabs(projectId) {
    if (!projectId) return [];
    const terminalItems = getProjectTabs(projectId).map((t) => ({
      ...t,
      kind: PROJECT_TAB_KIND.TERMINAL,
    }));
    const issueItems = getProjectIssueTabs(projectId);
    const newSpecItems = getProjectNewSpecTabs(projectId);
    const byId = Object.create(null);
    for (const item of [...terminalItems, ...issueItems, ...newSpecItems]) {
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

  function getProjectIssuesRefresh(projectId) {
    return projectId ? (issuesRefreshByProject[projectId] ?? null) : null;
  }

  function recordProjectIssuesRefresh(projectId, createdIssue = null) {
    if (projectId == null) return;
    const prev = issuesRefreshByProject[projectId];
    const prevIssues = Array.isArray(prev?.createdIssues)
      ? prev.createdIssues
      : [];
    const createdKey =
      typeof createdIssue?.key === "string"
        ? createdIssue.key.trim().toLowerCase()
        : "";
    const nextIssues = createdIssue
      ? [
          ...prevIssues.filter((it) => {
            const k =
              typeof it?.key === "string" ? it.key.trim().toLowerCase() : "";
            return !createdKey || k !== createdKey;
          }),
          createdIssue,
        ]
      : prevIssues;
    issuesRefreshByProject = {
      ...issuesRefreshByProject,
      [projectId]: {
        seq: (prev?.seq ?? 0) + 1,
        createdIssues: nextIssues,
      },
    };
  }

  function clearIndexedProjectCreatedIssues(projectId, indexedKeys) {
    if (
      projectId == null ||
      !Array.isArray(indexedKeys) ||
      indexedKeys.length === 0
    ) {
      return;
    }
    const prev = issuesRefreshByProject[projectId];
    if (
      !prev ||
      !Array.isArray(prev.createdIssues) ||
      prev.createdIssues.length === 0
    ) {
      return;
    }
    const indexedList = indexedKeys
      .map((k) => (typeof k === "string" ? k.trim().toLowerCase() : ""))
      .filter(Boolean);
    if (indexedList.length === 0) return;
    const remaining = prev.createdIssues.filter((it) => {
      const k = typeof it?.key === "string" ? it.key.trim().toLowerCase() : "";
      return !k || !indexedList.includes(k);
    });
    if (remaining.length === prev.createdIssues.length) return;
    issuesRefreshByProject = {
      ...issuesRefreshByProject,
      [projectId]: {
        ...prev,
        createdIssues: remaining,
      },
    };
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

  function openProjectIssueTab(project, spec, options = {}) {
    if (!project || !project.id || !spec || !spec.id) return null;
    const id = crypto.randomUUID();
    const title =
      typeof spec.title === "string" && spec.title.trim()
        ? spec.title.trim()
        : "Issue Spec";
    const initialDescription =
      typeof options?.initialDescription === "string"
        ? options.initialDescription
        : "";
    const tab = {
      id,
      projectId: project.id,
      specId: spec.id,
      title,
      kind: PROJECT_TAB_KIND.ISSUE_SPEC,
    };
    issueTabs = [...issueTabs, tab];
    issueTabDrafts = {
      ...issueTabDrafts,
      [id]: createSpecTabDraftState({
        userDescription: initialDescription,
      }),
    };
    appendProjectTabOrder(project.id, id);
    activeTabByProject = {
      ...activeTabByProject,
      [project.id]: id,
    };
    return tab;
  }

  function openProjectRefineIssueTab(project, spec, editIssue, refinedDraft) {
    if (!project?.id || !spec?.id || !editIssue?.key || !refinedDraft) {
      return null;
    }
    const title = `Refine ${editIssue.key}`;
    const nextDraftState = createInitialEditDraftState(editIssue, refinedDraft);

    const existing = issueTabs.find(
      (t) =>
        t.projectId === project.id &&
        t.editIssue?.key &&
        t.editIssue.key === editIssue.key,
    );
    if (existing) {
      const updatedTab = {
        ...existing,
        specId: spec.id,
        title,
        editIssue,
      };
      issueTabs = issueTabs.map((t) => (t.id === existing.id ? updatedTab : t));
      issueTabDrafts = {
        ...issueTabDrafts,
        [existing.id]: {
          ...nextDraftState,
          epoch: (issueTabDrafts[existing.id]?.epoch ?? 0) + 1,
        },
      };
      activeTabByProject = {
        ...activeTabByProject,
        [project.id]: existing.id,
      };
      return updatedTab;
    }

    const id = crypto.randomUUID();
    const tab = {
      id,
      projectId: project.id,
      specId: spec.id,
      title,
      kind: PROJECT_TAB_KIND.ISSUE_SPEC,
      editIssue,
    };
    issueTabs = [...issueTabs, tab];
    issueTabDrafts = {
      ...issueTabDrafts,
      [id]: nextDraftState,
    };
    appendProjectTabOrder(project.id, id);
    activeTabByProject = {
      ...activeTabByProject,
      [project.id]: id,
    };
    return tab;
  }

  function openProjectNewSpecTab(project) {
    if (!project || !project.id) return null;
    const existing = newSpecTabs.find((t) => t.projectId === project.id);
    if (existing) {
      activeTabByProject = {
        ...activeTabByProject,
        [project.id]: existing.id,
      };
      return existing;
    }
    const id = crypto.randomUUID();
    const tab = {
      id,
      projectId: project.id,
      title: "New Spec",
      kind: PROJECT_TAB_KIND.NEW_ISSUE_SPEC,
    };
    newSpecTabs = [...newSpecTabs, tab];
    appendProjectTabOrder(project.id, id);
    activeTabByProject = {
      ...activeTabByProject,
      [project.id]: id,
    };
    return tab;
  }

  function getIssueTabDraft(tabId) {
    return tabId ? (issueTabDrafts[tabId] ?? null) : null;
  }

  function updateIssueTabDraft(tabId, patch) {
    if (!tabId || !patch || !issueTabDrafts[tabId]) return;
    issueTabDrafts = {
      ...issueTabDrafts,
      [tabId]: {
        ...issueTabDrafts[tabId],
        ...patch,
      },
    };
  }

  function discardIssueTabDraft(tabId) {
    const draftState = tabId ? issueTabDrafts[tabId] : null;
    if (draftState?.editIssue) {
      const tab = issueTabs.find((t) => t.id === tabId);
      const targetProjectId = tab?.projectId ?? null;
      const resolvedProject =
        targetProjectId != null ? getProjectById?.(targetProjectId) : null;
      const redirectTabId = resolveRedirectTabId(resolvedProject);
      closeTab(tabId);
      if (targetProjectId != null) {
        selectProjectTab(targetProjectId, redirectTabId);
      }
      return;
    }
    updateIssueTabDraft(tabId, {
      draft: null,
      draftTitle: "",
      draftDescription: "",
      draftSubtasks: [],
      regenFeedback: "",
      errorMsg: "",
    });
  }

  async function cancelIssueTabGeneration(tabId) {
    const draftState = tabId ? issueTabDrafts[tabId] : null;
    if (!draftState) return;
    const nextEpoch = (draftState.epoch ?? 0) + 1;
    const reqId = draftState.activeRequestId;
    updateIssueTabDraft(tabId, {
      epoch: nextEpoch,
      generating: false,
      activeRequestId: null,
    });
    if (!reqId) return;
    try {
      await cancelDraftFn(reqId);
    } catch {
      // Ignore cancellation errors
    }
  }

  async function submitIssueTabToHosting({
    tabId,
    spec,
    project = null,
    title,
    description,
    subtasks = [],
    mcpBlockedReason = null,
    onIssueCreated = undefined,
    onIssueUpdated = undefined,
  }) {
    if (mcpBlockedReason) {
      throw new Error(mcpBlockedReason);
    }
    const draftState = tabId ? issueTabDrafts[tabId] : null;
    if (!draftState || !spec) return null;
    const epoch = draftState.epoch ?? 0;
    const editIssue = draftState.editIssue ?? null;
    updateIssueTabDraft(tabId, { creating: true, errorMsg: "" });
    try {
      const outcome = editIssue
        ? await updateIssueFn({
            spec,
            editIssue,
            title,
            description,
          })
        : await createIssueFn({
            spec,
            title,
            description,
            subtasks,
          });
      const latest = issueTabDrafts[tabId];
      if (disposed || !latest || latest.epoch !== epoch) return null;

      const tab = issueTabs.find((t) => t.id === tabId);
      const targetProjectId =
        tab?.projectId ?? spec.project_id ?? project?.id ?? null;
      const resolvedProject =
        (targetProjectId != null ? getProjectById?.(targetProjectId) : null) ??
        project;
      const redirectTabId = resolveRedirectTabId(resolvedProject);

      closeTab(tabId);
      if (targetProjectId != null) {
        selectProjectTab(targetProjectId, redirectTabId);
        if (!editIssue && redirectTabId === PROJECT_ISSUES_TAB_ID) {
          recordProjectIssuesRefresh(targetProjectId, outcome);
        }
      }
      if (editIssue) {
        (onIssueUpdated ?? defaultOnIssueUpdated)?.(outcome);
      } else {
        (onIssueCreated ?? defaultOnIssueCreated)?.(outcome);
      }
      return outcome;
    } finally {
      const latest = issueTabDrafts[tabId];
      if (!disposed && latest && latest.epoch === epoch) {
        updateIssueTabDraft(tabId, { creating: false });
      }
    }
  }

  async function generateIssueTabDraft({
    tabId,
    spec,
    project = null,
    isRegenerate = false,
    mcpBlockedReason = null,
    onIssueCreated = undefined,
    onIssueUpdated = undefined,
  }) {
    const draftState = tabId ? issueTabDrafts[tabId] : null;
    if (!draftState || !spec) return;
    const editIssue = draftState.editIssue ?? null;
    if (!editIssue && !draftState.userDescription.trim()) {
      updateIssueTabDraft(tabId, {
        errorMsg: "Please describe the task before generating.",
      });
      return;
    }

    ensureDraftProgressListener();
    const epoch = draftState.epoch ?? 0;
    const reqId = makeDraftRequestId();
    updateIssueTabDraft(tabId, {
      activeRequestId: reqId,
      generating: true,
      errorMsg: "",
      progressLog: [],
    });

    try {
      if (editIssue) {
        const result = await refineDraftFn(
          buildRefineIssueDraftParams({
            requestId: reqId,
            specId: spec.id,
            editIssue,
            draftTitle: draftState.draftTitle,
            draftDescription: draftState.draftDescription,
            regenFeedback: draftState.regenFeedback,
          }),
        );
        const latest = issueTabDrafts[tabId];
        if (disposed || !latest || latest.epoch !== epoch) return;

        updateIssueTabDraft(tabId, {
          activeRequestId: null,
          draft: result,
          draftTitle: result.title,
          draftDescription: result.description,
          draftSubtasks: [],
          regenFeedback: "",
        });
        return;
      }

      const result = await generateDraftFn({
        requestId: reqId,
        specId: spec.id,
        userDescription: draftState.userDescription.trim(),
        previousDraft: isRegenerate
          ? {
              title: draftState.draftTitle,
              description: draftState.draftDescription,
              ...(Array.isArray(draftState.draftSubtasks) &&
              draftState.draftSubtasks.length > 0
                ? { subtasks: draftState.draftSubtasks }
                : {}),
              ...(Array.isArray(draftState.draft?.files) &&
              draftState.draft.files.length > 0
                ? { files: draftState.draft.files }
                : {}),
            }
          : null,
        feedback: isRegenerate ? draftState.regenFeedback.trim() || null : null,
      });
      const latest = issueTabDrafts[tabId];
      if (disposed || !latest || latest.epoch !== epoch) return;

      updateIssueTabDraft(tabId, { activeRequestId: null });

      const nextSubtasks = normalizeDraftSubtasks(result.subtasks);

      if (latest.reviewDraftFirst || isRegenerate) {
        updateIssueTabDraft(tabId, {
          draft: result,
          draftTitle: result.title,
          draftDescription: result.description,
          draftSubtasks: nextSubtasks,
          regenFeedback: "",
        });
      } else {
        await submitIssueTabToHosting({
          tabId,
          spec,
          project,
          title: result.title,
          description: result.description,
          subtasks: nextSubtasks,
          mcpBlockedReason,
          onIssueCreated,
          onIssueUpdated,
        });
      }
    } catch (err) {
      const latest = issueTabDrafts[tabId];
      if (!disposed && latest && latest.epoch === epoch) {
        updateIssueTabDraft(tabId, { errorMsg: String(err) });
      }
    } finally {
      const latest = issueTabDrafts[tabId];
      if (!disposed && latest && latest.epoch === epoch) {
        updateIssueTabDraft(tabId, {
          generating: false,
          activeRequestId: null,
        });
      }
    }
  }

  async function approveIssueTabDraft({
    tabId,
    spec,
    project = null,
    mcpBlockedReason = null,
    onIssueCreated = undefined,
    onIssueUpdated = undefined,
  }) {
    const draftState = tabId ? issueTabDrafts[tabId] : null;
    if (!draftState || !spec) return;
    const isEditMode = Boolean(draftState.editIssue);
    const subtasks = isEditMode
      ? []
      : normalizeDraftSubtasks(draftState.draftSubtasks);
    const validationError = validateDraftForApproval({
      spec,
      draftTitle: draftState.draftTitle,
      draftSubtasks: subtasks,
      isEditMode,
    });
    if (validationError) {
      updateIssueTabDraft(tabId, { errorMsg: validationError });
      return;
    }
    const epoch = draftState.epoch ?? 0;
    try {
      await submitIssueTabToHosting({
        tabId,
        spec,
        project,
        title: draftState.draftTitle.trim(),
        description: draftState.draftDescription,
        subtasks,
        mcpBlockedReason,
        onIssueCreated,
        onIssueUpdated,
      });
    } catch (err) {
      const latest = issueTabDrafts[tabId];
      if (!disposed && latest && latest.epoch === epoch) {
        updateIssueTabDraft(tabId, { errorMsg: String(err) });
      }
    }
  }

  function resumeAgentSession(task, step, telemetry) {
    if (!task || task.archived_at || !task.worktree_path) return;
    const launch = buildResumeSessionLaunch(step, telemetry);
    if (!launch) return;
    openTerminalTab(task, launch);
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

  function closeProjectTabAndFallback(projectId, tabId) {
    const remainingOrder = removeFromProjectTabOrder(projectId, tabId);
    if (activeTabByProject[projectId] === tabId) {
      const nextTabId =
        remainingOrder[remainingOrder.length - 1] ?? DEFAULT_TAB_ID;
      activeTabByProject = {
        ...activeTabByProject,
        [projectId]: nextTabId,
      };
    }
  }

  function closeTab(tabId) {
    const target = tabs.find((t) => t.id === tabId);
    if (target) {
      if (target.projectId != null) {
        tabs = tabs.filter((t) => t.id !== tabId);
        closeProjectTabAndFallback(target.projectId, tabId);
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
    if (issueTarget) {
      void cancelIssueTabGeneration(tabId);
      if (tabId in issueTabDrafts) {
        const nextDrafts = { ...issueTabDrafts };
        delete nextDrafts[tabId];
        issueTabDrafts = nextDrafts;
      }
      issueTabs = issueTabs.filter((t) => t.id !== tabId);
      closeProjectTabAndFallback(issueTarget.projectId, tabId);
      return;
    }

    const newSpecTarget = newSpecTabs.find((t) => t.id === tabId);
    if (!newSpecTarget) return;
    newSpecTabs = newSpecTabs.filter((t) => t.id !== tabId);
    closeProjectTabAndFallback(newSpecTarget.projectId, tabId);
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
    const matchingIssueTabs = issueTabs.filter(
      (t) => t.projectId === projectId,
    );
    if (matchingIssueTabs.length > 0) {
      const nextDrafts = { ...issueTabDrafts };
      for (const tab of matchingIssueTabs) {
        void cancelIssueTabGeneration(tab.id);
        delete nextDrafts[tab.id];
      }
      issueTabDrafts = nextDrafts;
    }
    issueTabs = issueTabs.filter((t) => t.projectId !== projectId);
    newSpecTabs = newSpecTabs.filter((t) => t.projectId !== projectId);
    if (projectId != null && projectTabOrder[projectId]) {
      const nextOrder = { ...projectTabOrder };
      delete nextOrder[projectId];
      projectTabOrder = nextOrder;
    }
    if (projectId != null && issuesRefreshByProject[projectId]) {
      const nextRefresh = { ...issuesRefreshByProject };
      delete nextRefresh[projectId];
      issuesRefreshByProject = nextRefresh;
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

  function destroy() {
    disposed = true;
    unlistenDraftProgress?.();
    unlistenDraftProgress = null;
  }

  return {
    get tabs() {
      return tabs;
    },
    get issueTabs() {
      return issueTabs;
    },
    get newSpecTabs() {
      return newSpecTabs;
    },
    get issueTabDrafts() {
      return issueTabDrafts;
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
    getProjectNewSpecTabs,
    getProjectAllTabs,
    getProjectActiveTabId,
    getProjectIssuesRefresh,
    clearIndexedProjectCreatedIssues,
    getIssueTabDraft,
    updateIssueTabDraft,
    discardIssueTabDraft,
    cancelIssueTabGeneration,
    generateIssueTabDraft,
    approveIssueTabDraft,
    openTerminalTab,
    openProjectTerminalTab,
    openProjectIssueTab,
    openProjectRefineIssueTab,
    openProjectNewSpecTab,
    resumeAgentSession,
    selectTab,
    selectProjectTab,
    closeTab,
    removeProjectIssueTabsForSpec,
    handleTaskAgentTerminal,
    clearTaskTabs,
    clearProjectTabs,
    destroy,
  };
}
