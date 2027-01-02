import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PENDING_SPEC_TASK_STATUS,
  resolvePendingSpecTaskStatus,
  type IssueDraftProgressEvent,
  type onIssueDraftProgress as OnIssueDraftProgressFn,
} from "$lib/features/issue-specs";
import type { TaskAgentTerminalEvent } from "$lib/features/tasks";
import {
  DEFAULT_TAB_ID,
  PROJECT_ISSUES_TAB_ID,
  PROJECT_TAB_KIND,
} from "../types.js";
import { createTerminalsStore } from "./terminalsStore.svelte.js";

describe("terminalsStore", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("opens terminal tabs, guards archived/worktree-less tasks, and selects/closes tabs", () => {
    let seq = 0;
    vi.spyOn(crypto, "randomUUID").mockImplementation(
      () =>
        `tab-${++seq}` as `${string}-${string}-${string}-${string}-${string}`,
    );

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
    vi.spyOn(crypto, "randomUUID").mockReturnValue(
      "resume-1" as `${string}-${string}-${string}-${string}-${string}`,
    );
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

  it("resumes Antigravity sessions with agy, escapes quotes, and falls back to Claude when agent is missing or invalid", () => {
    let seq = 0;
    vi.spyOn(crypto, "randomUUID").mockImplementation(
      () =>
        `resume-${++seq}` as `${string}-${string}-${string}-${string}-${string}`,
    );
    const store = createTerminalsStore();
    const task = { id: 8, archived_at: null, worktree_path: "/wt/8" };
    const antigravityStep = {
      config_json: JSON.stringify({ agent: "antigravity" }),
    };

    // Empty / non-string session IDs are ignored for Antigravity too
    store.resumeAgentSession(task, antigravityStep, {
      claude_session_id: "   ",
    });
    store.resumeAgentSession(task, antigravityStep, {
      claude_session_id: null,
    });
    expect(store.tabs).toEqual([]);

    store.resumeAgentSession(task, antigravityStep, {
      claude_session_id: "conv'agy'1",
    });
    store.resumeAgentSession(
      task,
      { config_json: "{invalid" },
      { claude_session_id: "sess-fallback" },
    );
    store.resumeAgentSession(
      task,
      { config_json: JSON.stringify({ agent: "unknown" }) },
      { claude_session_id: "sess-invalid-agent" },
    );

    expect(store.tabs).toEqual([
      {
        id: "resume-1",
        taskId: 8,
        title: "Antigravity Session",
        cwd: "/wt/8",
        initialCommand: "agy --conversation 'conv'\\''agy'\\''1'",
      },
      {
        id: "resume-2",
        taskId: 8,
        title: "Claude Session",
        cwd: "/wt/8",
        initialCommand: "claude --resume 'sess-fallback'",
      },
      {
        id: "resume-3",
        taskId: 8,
        title: "Claude Session",
        cwd: "/wt/8",
        initialCommand: "claude --resume 'sess-invalid-agent'",
      },
    ]);
    expect(store.getActiveTabId(8)).toBe("resume-3");
  });

  it("attaches agent terminals idempotently and clears task tabs", () => {
    const store = createTerminalsStore();
    const task = { id: 10, archived_at: null, worktree_path: "/wt/10" };

    store.handleTaskAgentTerminal(
      {
        task_id: 10,
        terminal_id: "term-a",
        title: "",
      } as TaskAgentTerminalEvent,
      task,
    );
    store.handleTaskAgentTerminal(
      {
        task_id: 10,
        terminal_id: "term-a",
        title: "Ignored",
      } as TaskAgentTerminalEvent,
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

  it("opens, selects, closes, and clears project terminal tabs independently from task tabs", () => {
    let seq = 0;
    vi.spyOn(crypto, "randomUUID").mockImplementation(
      () =>
        `tab-${++seq}` as `${string}-${string}-${string}-${string}-${string}`,
    );

    const store = createTerminalsStore();
    expect(store.getProjectActiveTabId(null)).toBeNull();
    expect(store.getProjectTabs(null)).toEqual([]);
    expect(store.getProjectActiveTabId(1)).toBe(DEFAULT_TAB_ID);

    // Guards invalid or path-less projects
    store.openProjectTerminalTab(null);
    store.openProjectTerminalTab({ id: null, path: "/proj/1" });
    store.openProjectTerminalTab({ id: 1, path: "" });
    store.openProjectTerminalTab({ id: 1, path: "   " });
    expect(store.tabs).toEqual([]);

    // Same numeric id (1) for task and project must stay isolated
    const task1 = { id: 1, archived_at: null, worktree_path: "/wt/1" };
    const project1 = { id: 1, path: " /Users/dev/Projects/alpha " };
    const project2 = { id: 2, path: "/Users/dev/Projects/beta" };

    store.openTerminalTab(task1);
    store.openProjectTerminalTab(project1);
    store.openProjectTerminalTab(project1, { title: "Server" });
    store.openProjectTerminalTab(project2);

    expect(store.getTaskTabs(1).map((t) => t.id)).toEqual(["tab-1"]);
    expect(store.getActiveTabId(1)).toBe("tab-1");

    expect(store.getProjectTabs(1)).toEqual([
      {
        id: "tab-2",
        projectId: 1,
        title: "zsh",
        cwd: "/Users/dev/Projects/alpha",
        initialCommand: null,
      },
      {
        id: "tab-3",
        projectId: 1,
        title: "Server",
        cwd: "/Users/dev/Projects/alpha",
        initialCommand: null,
      },
    ]);
    expect(store.getProjectActiveTabId(1)).toBe("tab-3");
    expect(store.getProjectActiveTabId(2)).toBe("tab-4");

    // Switching project tab to Overview or another tab keeps sessions alive
    store.selectProjectTab(1, DEFAULT_TAB_ID);
    expect(store.getProjectActiveTabId(1)).toBe(DEFAULT_TAB_ID);
    expect(store.getProjectTabs(1)).toHaveLength(2);

    // Closing non-active project tab keeps Overview active
    store.selectProjectTab(1, "tab-3");
    store.closeTab("tab-2");
    expect(store.getProjectActiveTabId(1)).toBe("tab-3");

    // Opening another tab and closing active tab falls back to previous tab
    store.openProjectTerminalTab(project1);
    expect(store.getProjectActiveTabId(1)).toBe("tab-5");
    store.closeTab("tab-5");
    expect(store.getProjectActiveTabId(1)).toBe("tab-3");

    // Closing last active project tab falls back to Overview without affecting task1 or project2
    store.closeTab("tab-3");
    expect(store.getProjectTabs(1)).toEqual([]);
    expect(store.getProjectActiveTabId(1)).toBe(DEFAULT_TAB_ID);
    expect(store.getTaskTabs(1).map((t) => t.id)).toEqual(["tab-1"]);
    expect(store.getProjectTabs(2).map((t) => t.id)).toEqual(["tab-4"]);

    // clearProjectTabs removes only that project's tabs and resets active tab
    store.clearProjectTabs(2, { resetActive: true });
    expect(store.getProjectTabs(2)).toEqual([]);
    expect(store.getProjectActiveTabId(2)).toBe(DEFAULT_TAB_ID);
    expect(store.getTaskTabs(1).map((t) => t.id)).toEqual(["tab-1"]);
  });

  it("opens, orders, selects, closes, and clears project issue spec tabs alongside terminal tabs", () => {
    let seq = 0;
    vi.spyOn(crypto, "randomUUID").mockImplementation(
      () =>
        `tab-${++seq}` as `${string}-${string}-${string}-${string}-${string}`,
    );

    const store = createTerminalsStore();
    const project1 = { id: 1, path: "/Users/dev/Projects/alpha" };
    const project2 = { id: 2, path: "/Users/dev/Projects/beta" };
    const specA = { id: 11, project_id: 1, title: "Bug Spec" };
    const specB = { id: 12, project_id: 1, title: "Feature Spec" };
    const specC = { id: 13, project_id: 2, title: "Beta Spec" };

    // Guards invalid project or spec
    expect(store.openProjectIssueTab(null, specA)).toBeNull();
    expect(store.openProjectIssueTab(project1, null)).toBeNull();
    expect(store.getProjectIssueTabs(1)).toEqual([]);

    // Open interleaved terminal and issue tabs (including duplicate spec tab)
    store.openProjectTerminalTab(project1);
    const issue1 = store.openProjectIssueTab(project1, specA)!;
    store.openProjectTerminalTab(project1, { title: "Server" });
    const issue2 = store.openProjectIssueTab(project1, specB)!;
    const issue3 = store.openProjectIssueTab(project1, specA)!;
    store.openProjectIssueTab(project2, specC);

    expect(issue1).toEqual({
      id: "tab-2",
      projectId: 1,
      specId: 11,
      title: "Bug Spec",
      kind: PROJECT_TAB_KIND.ISSUE_SPEC,
    });
    expect(store.getProjectActiveTabId(1)).toBe(issue3.id);
    expect(store.getProjectIssueTabs(1).map((t) => t.id)).toEqual([
      "tab-2",
      "tab-4",
      "tab-5",
    ]);
    // Terminal tabs list stays isolated for TerminalViewport
    expect(store.getProjectTabs(1).map((t) => t.id)).toEqual([
      "tab-1",
      "tab-3",
    ]);
    // Unified tab bar order keeps exact interleaved creation order
    expect(
      store.getProjectAllTabs(1).map((t) => ({ id: t.id, kind: t.kind })),
    ).toEqual([
      { id: "tab-1", kind: PROJECT_TAB_KIND.TERMINAL },
      { id: "tab-2", kind: PROJECT_TAB_KIND.ISSUE_SPEC },
      { id: "tab-3", kind: PROJECT_TAB_KIND.TERMINAL },
      { id: "tab-4", kind: PROJECT_TAB_KIND.ISSUE_SPEC },
      { id: "tab-5", kind: PROJECT_TAB_KIND.ISSUE_SPEC },
    ]);

    // Closing active issue tab falls back to previous remaining tab (issue2)
    store.closeTab(issue3.id);
    expect(store.getProjectActiveTabId(1)).toBe(issue2.id);

    // Removing all issue tabs for specA removes issue1 while leaving issue2 and project2 untouched
    store.removeProjectIssueTabsForSpec(specA.id);
    expect(store.getProjectIssueTabs(1).map((t) => t.id)).toEqual(["tab-4"]);
    expect(store.getProjectIssueTabs(2).map((t) => t.id)).toEqual(["tab-6"]);

    // Closing remaining terminal tab when active falls back to issue2 instead of Overview
    store.selectProjectTab(1, "tab-3");
    store.closeTab("tab-3");
    expect(store.getProjectActiveTabId(1)).toBe(issue2.id);

    // Closing remaining terminal and issue tab returns to Overview
    store.closeTab("tab-1");
    expect(store.getProjectActiveTabId(1)).toBe(issue2.id);
    store.closeTab(issue2.id);
    expect(store.getProjectAllTabs(1)).toEqual([]);
    expect(store.getProjectActiveTabId(1)).toBe(DEFAULT_TAB_ID);

    // clearProjectTabs removes project2 issue tabs too
    store.clearProjectTabs(2, { resetActive: true });
    expect(store.getProjectIssueTabs(2)).toEqual([]);
    expect(store.getProjectActiveTabId(2)).toBe(DEFAULT_TAB_ID);
  });

  it("tracks issue spec tab draft lifecycle, streams progress, cancels generation, and redirects on issue creation", async () => {
    let seq = 0;
    vi.spyOn(crypto, "randomUUID").mockImplementation(
      () =>
        `id-${++seq}` as `${string}-${string}-${string}-${string}-${string}`,
    );

    const progressHandlerRef: {
      current: ((payload: IssueDraftProgressEvent) => void) | null;
    } = { current: null };
    let resolveDraft!: (draft: { title: string; description: string }) => void;
    const generateIssueDraft = vi.fn(
      () =>
        new Promise<{ title: string; description: string }>((resolve) => {
          resolveDraft = resolve;
        }),
    );
    const cancelIssueDraft = vi.fn().mockResolvedValue(true);
    const createIssueForSpec = vi.fn().mockResolvedValue({
      hosting: "github",
      projectId: 1,
      key: "#42",
      title: "Fix login",
      url: "https://github.com/acme/alpha/issues/42",
    });
    const onIssueDraftProgress = vi.fn<typeof OnIssueDraftProgressFn>((cb) => {
      progressHandlerRef.current = (payload) =>
        cb(payload, {
          event: "issue-draft-progress",
          payload,
        });
      return () => {
        progressHandlerRef.current = null;
      };
    });

    const projectGithub = {
      id: 1,
      name: "alpha",
      path: "/Users/dev/alpha",
      issue_source: "github",
    };
    const projectJira = {
      id: 2,
      name: "beta",
      path: "/Users/dev/beta",
      issue_source: "jira",
    };
    const specGh = { id: 11, project_id: 1, title: "Bug Spec" };
    const specJira = { id: 12, project_id: 2, title: "Story Spec" };

    const store = createTerminalsStore({
      getProjectById: (id) =>
        id === 1 ? projectGithub : id === 2 ? projectJira : null,
      deps: {
        generateIssueDraft,
        cancelIssueDraft,
        createIssueForSpec,
        onIssueDraftProgress,
      },
    });

    const ghTab = store.openProjectIssueTab(projectGithub, specGh, {
      initialDescription: "## Note context\nFix login redirect",
    })!;
    expect(store.getIssueTabDraft(ghTab.id)?.userDescription).toBe(
      "## Note context\nFix login redirect",
    );
    const jiraTab = store.openProjectIssueTab(projectJira, specJira)!;
    expect(store.getIssueTabDraft(jiraTab.id)?.userDescription).toBe("");

    // Initial state is describing
    expect(resolvePendingSpecTaskStatus(store.getIssueTabDraft(ghTab.id))).toBe(
      PENDING_SPEC_TASK_STATUS.DESCRIBING,
    );

    store.updateIssueTabDraft(ghTab.id, { userDescription: "Fix login bug" });
    expect(store.getIssueTabDraft(ghTab.id)?.userDescription).toBe(
      "Fix login bug",
    );

    // Generate draft -> generating status + streamed progress
    const onIssueCreated = vi.fn();
    const genPromise = store.generateIssueTabDraft({
      tabId: ghTab.id,
      spec: specGh,
      onIssueCreated,
    });
    expect(resolvePendingSpecTaskStatus(store.getIssueTabDraft(ghTab.id))).toBe(
      PENDING_SPEC_TASK_STATUS.GENERATING,
    );

    const activeReqId = store.getIssueTabDraft(ghTab.id)!.activeRequestId!;
    progressHandlerRef.current?.({
      request_id: activeReqId,
      message: "Analyzing codebase...",
      kind: "info",
    } as IssueDraftProgressEvent);
    expect(store.getIssueTabDraft(ghTab.id)?.progressLog).toHaveLength(1);

    resolveDraft({ title: "Draft: Fix login", description: "Details" });
    await genPromise;
    expect(resolvePendingSpecTaskStatus(store.getIssueTabDraft(ghTab.id))).toBe(
      PENDING_SPEC_TASK_STATUS.WAITING_FOR_APPROVAL,
    );

    // Regenerating -> regenerating status, then cancel returns to waiting_for_approval
    const regenPromise = store.generateIssueTabDraft({
      tabId: ghTab.id,
      spec: specGh,
      isRegenerate: true,
    });
    expect(resolvePendingSpecTaskStatus(store.getIssueTabDraft(ghTab.id))).toBe(
      PENDING_SPEC_TASK_STATUS.REGENERATING,
    );
    const regenReqId = store.getIssueTabDraft(ghTab.id)?.activeRequestId;

    await store.cancelIssueTabGeneration(ghTab.id);
    expect(cancelIssueDraft).toHaveBeenCalledWith(regenReqId);
    resolveDraft({ title: "Late", description: "Late" });
    await regenPromise;
    expect(store.getIssueTabDraft(ghTab.id)?.draftTitle).toBe(
      "Draft: Fix login",
    );
    expect(resolvePendingSpecTaskStatus(store.getIssueTabDraft(ghTab.id))).toBe(
      PENDING_SPEC_TASK_STATUS.WAITING_FOR_APPROVAL,
    );

    // Approve & create on GitHub project -> removes tab/draft and redirects to Issues tab
    await store.approveIssueTabDraft({
      tabId: ghTab.id,
      spec: specGh,
      onIssueCreated,
    });
    expect(onIssueCreated).toHaveBeenCalledTimes(1);
    expect(store.getIssueTabDraft(ghTab.id)).toBeNull();
    expect(store.getProjectIssueTabs(1)).toEqual([]);
    expect(store.getProjectActiveTabId(1)).toBe(PROJECT_ISSUES_TAB_ID);
    expect(store.getProjectIssuesRefresh(1)).toEqual({
      seq: 1,
      createdIssues: [
        {
          hosting: "github",
          projectId: 1,
          key: "#42",
          title: "Fix login",
          url: "https://github.com/acme/alpha/issues/42",
        },
      ],
    });

    // Direct generate & create on Jira project -> removes tab/draft, redirects to Issues tab,
    // and does not send a spurious cancel_issue_draft call after generation has already completed
    cancelIssueDraft.mockClear();
    store.updateIssueTabDraft(jiraTab.id, {
      userDescription: "Add audit log",
      reviewDraftFirst: false,
    });
    const directPromise = store.generateIssueTabDraft({
      tabId: jiraTab.id,
      spec: specJira,
      onIssueCreated,
    });
    resolveDraft({ title: "Add audit log", description: "AC" });
    await directPromise;

    expect(onIssueCreated).toHaveBeenCalledTimes(2);
    expect(cancelIssueDraft).not.toHaveBeenCalled();
    expect(store.getIssueTabDraft(jiraTab.id)).toBeNull();
    expect(store.getProjectActiveTabId(2)).toBe(PROJECT_ISSUES_TAB_ID);
    expect(store.getProjectIssuesRefresh(2)).toEqual({
      seq: 1,
      createdIssues: [
        {
          hosting: "github",
          projectId: 1,
          key: "#42",
          title: "Fix login",
          url: "https://github.com/acme/alpha/issues/42",
        },
      ],
    });

    store.clearIndexedProjectCreatedIssues(2, ["#42"]);
    expect(store.getProjectIssuesRefresh(2)).toEqual({
      seq: 1,
      createdIssues: [],
    });

    store.clearProjectTabs(1, { resetActive: true });
    expect(store.getProjectIssuesRefresh(1)).toBeNull();

    store.destroy();
    expect(progressHandlerRef.current).toBeNull();
  });

  it("opens, reuses, orders, switches, closes, and clears project new spec tabs", () => {
    let seq = 0;
    vi.spyOn(crypto, "randomUUID").mockImplementation(
      () =>
        `tab-${++seq}` as `${string}-${string}-${string}-${string}-${string}`,
    );

    const store = createTerminalsStore();
    const project1 = { id: 1, path: "/Users/dev/Projects/alpha" };
    const project2 = { id: 2, path: "/Users/dev/Projects/beta" };

    expect(store.openProjectNewSpecTab(null)).toBeNull();
    expect(store.openProjectNewSpecTab({ id: null })).toBeNull();
    expect(store.getProjectNewSpecTabs(null)).toEqual([]);
    expect(store.getProjectNewSpecTabs(1)).toEqual([]);

    store.openProjectTerminalTab(project1);
    const newSpecTab = store.openProjectNewSpecTab(project1)!;
    expect(newSpecTab).toEqual({
      id: "tab-2",
      projectId: 1,
      title: "New Spec",
      kind: PROJECT_TAB_KIND.NEW_ISSUE_SPEC,
    });
    expect(store.getProjectActiveTabId(1)).toBe("tab-2");
    expect(store.getProjectNewSpecTabs(1)).toEqual([newSpecTab]);

    // Switching away and calling openProjectNewSpecTab again reuses and focuses existing tab
    store.selectProjectTab(1, DEFAULT_TAB_ID);
    expect(store.getProjectActiveTabId(1)).toBe(DEFAULT_TAB_ID);
    const reusedTab = store.openProjectNewSpecTab(project1);
    expect(reusedTab).toEqual(newSpecTab);
    expect(store.getProjectNewSpecTabs(1)).toHaveLength(1);
    expect(store.getProjectActiveTabId(1)).toBe("tab-2");

    // Independent per project and ordered in getProjectAllTabs
    const project2NewSpec = store.openProjectNewSpecTab(project2)!;
    expect(project2NewSpec.id).toBe("tab-3");
    expect(
      store.getProjectAllTabs(1).map((t) => ({ id: t.id, kind: t.kind })),
    ).toEqual([
      { id: "tab-1", kind: PROJECT_TAB_KIND.TERMINAL },
      { id: "tab-2", kind: PROJECT_TAB_KIND.NEW_ISSUE_SPEC },
    ]);

    // Closing active new spec tab falls back to previous tab (terminal tab-1)
    store.closeTab("tab-2");
    expect(store.getProjectNewSpecTabs(1)).toEqual([]);
    expect(store.getProjectActiveTabId(1)).toBe("tab-1");

    // Reopening after close creates a fresh tab
    const reopenedTab = store.openProjectNewSpecTab(project1)!;
    expect(reopenedTab.id).toBe("tab-4");
    expect(store.getProjectActiveTabId(1)).toBe("tab-4");

    // Closing remaining terminal then new spec falls back to DEFAULT_TAB_ID
    store.closeTab("tab-1");
    store.closeTab("tab-4");
    expect(store.getProjectAllTabs(1)).toEqual([]);
    expect(store.getProjectActiveTabId(1)).toBe(DEFAULT_TAB_ID);

    // clearProjectTabs removes project2 new spec tabs
    store.clearProjectTabs(2, { resetActive: true });
    expect(store.getProjectNewSpecTabs(2)).toEqual([]);
    expect(store.getProjectActiveTabId(2)).toBe(DEFAULT_TAB_ID);
  });

  it("opens, regenerates, discards, and saves refined issue edit tabs without duplicating tabs", async () => {
    let seq = 0;
    vi.spyOn(crypto, "randomUUID").mockImplementation(
      () =>
        `refine-tab-${++seq}` as `${string}-${string}-${string}-${string}-${string}`,
    );

    const refineIssueDraft = vi.fn().mockResolvedValue({
      needs_refinement: true,
      title: "Regenerated GH title",
      description: "Regenerated GH body",
    });
    const updateIssueForSpec = vi.fn().mockResolvedValue({
      hosting: "github",
      projectId: 1,
      key: "#42",
      number: 42,
      repo: "acme/web",
      url: "https://github.com/acme/web/issues/42",
      title: "Final GH title",
    });
    const onIssueUpdated = vi.fn();

    const project = { id: 1, issue_source: "github" };
    const spec = {
      id: 9,
      project_id: 1,
      title: "GH Spec",
      issue_hosting: "github" as const,
      split_subtasks: true,
    };
    const editIssue = {
      key: "#42",
      number: 42,
      repo: "acme/web",
      url: "https://github.com/acme/web/issues/42",
      hosting: "github" as const,
      currentTitle: "Old GH title",
      currentDescription: "Old GH body",
    };

    const store = createTerminalsStore({
      getProjectById: () => project,
      onIssueUpdated,
      deps: {
        refineIssueDraft,
        updateIssueForSpec,
        onIssueDraftProgress: () => () => {},
      },
    });

    const tab = store.openProjectRefineIssueTab(project, spec, editIssue, {
      needs_refinement: true,
      title: "Initial refined title",
      description: "Initial refined body",
    })!;
    expect(tab.title).toBe("Refine #42");
    expect(store.getProjectActiveTabId(1)).toBe("refine-tab-1");
    expect(store.getIssueTabDraft(tab.id)?.draftTitle).toBe(
      "Initial refined title",
    );

    // Reopening refine for the same issue reuses the existing tab
    const reopened = store.openProjectRefineIssueTab(project, spec, editIssue, {
      needs_refinement: true,
      title: "Second refined title",
      description: "Second refined body",
    })!;
    expect(reopened.id).toBe(tab.id);
    expect(store.getProjectIssueTabs(1)).toHaveLength(1);
    expect(store.getIssueTabDraft(tab.id)?.draftTitle).toBe(
      "Second refined title",
    );

    // Regenerate with feedback calls refineIssueDraft
    store.updateIssueTabDraft(tab.id, { regenFeedback: "Add edge cases" });
    await store.generateIssueTabDraft({
      tabId: tab.id,
      spec,
      isRegenerate: true,
    });
    expect(refineIssueDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        specId: 9,
        issueKey: "#42",
        currentTitle: "Old GH title",
        currentDescription: "Old GH body",
        previousDraft: {
          title: "Second refined title",
          description: "Second refined body",
        },
        feedback: "Add edge cases",
      }),
    );
    expect(store.getIssueTabDraft(tab.id)?.draftTitle).toBe(
      "Regenerated GH title",
    );
    expect(store.getIssueTabDraft(tab.id)?.regenFeedback).toBe("");

    // Save changes updates existing issue, closes tab, redirects to Issues tab, fires onIssueUpdated
    store.updateIssueTabDraft(tab.id, { draftTitle: "Final GH title" });
    await store.approveIssueTabDraft({ tabId: tab.id, spec, project });
    expect(updateIssueForSpec).toHaveBeenCalledWith({
      spec,
      editIssue,
      title: "Final GH title",
      description: "Regenerated GH body",
    });
    expect(onIssueUpdated).toHaveBeenCalledTimes(1);
    expect(store.getProjectIssueTabs(1)).toEqual([]);
    expect(store.getProjectActiveTabId(1)).toBe(PROJECT_ISSUES_TAB_ID);
    expect(store.getProjectIssuesRefresh(1)).toBeNull();

    // Discard in edit mode closes tab and returns to Issues tab
    const tab2 = store.openProjectRefineIssueTab(project, spec, editIssue, {
      needs_refinement: true,
      title: "Draft 2",
      description: "Body 2",
    })!;
    store.discardIssueTabDraft(tab2.id);
    expect(store.getProjectIssueTabs(1)).toEqual([]);
    expect(store.getProjectActiveTabId(1)).toBe(PROJECT_ISSUES_TAB_ID);

    store.destroy();
  });
});
