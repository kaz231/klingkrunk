import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/svelte";
import { tick } from "svelte";
import { PR_STATE, type PrPollStatusPayload } from "$lib/features/tasks";

type TauriEventHandler = (event: {
  event: string;
  id: number;
  payload: unknown;
}) => void;

const { invokeMock, listenMock, listeners, resetTauriMocks, emitTauriEvent } =
  vi.hoisted(() => {
    const listenerMap = new Map<string, Set<TauriEventHandler>>();
    const invoker =
      vi.fn<
        (cmd: string, args?: Record<string, unknown>) => Promise<unknown>
      >();
    const listener = vi.fn(
      async (eventName: string, handler: TauriEventHandler) => {
        let handlers = listenerMap.get(eventName);
        if (!handlers) {
          handlers = new Set();
          listenerMap.set(eventName, handlers);
        }
        handlers.add(handler);
        return () => {
          handlers.delete(handler);
        };
      },
    );

    return {
      invokeMock: invoker,
      listenMock: listener,
      listeners: listenerMap,
      resetTauriMocks() {
        listenerMap.clear();
        invoker.mockReset();
        listener.mockClear();
      },
      emitTauriEvent(eventName: string, payload: unknown) {
        const handlers = listenerMap.get(eventName);
        if (!handlers) return;
        for (const handler of Array.from(handlers)) {
          handler({ event: eventName, id: 1, payload });
        }
      },
    };
  });

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: listenMock,
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(async () => null),
  save: vi.fn(async () => null),
}));

import App from "./App.svelte";

interface TestTask {
  id: number;
  project_id: number;
  project_name: string;
  issue_key: string;
  issue_summary: string;
  issue_description: string;
  issue_provider: string;
  issue_status: string;
  issue_url?: string | null;
  worktree_name?: string;
  worktree_path: string;
  pr_url: string | null;
  archived_at: string | null;
  has_in_progress_step: boolean;
  updated_at: string;
  [key: string]: unknown;
}

interface TestStep {
  id: number;
  task_id: number;
  step_key: string;
  step_type: string;
  title: string;
  subtitle: string;
  status: string;
  logs: string;
  started_at: string;
  completed_at: string | null;
  config_json: string | null;
  [key: string]: unknown;
}

interface SetupDefaultInvokeOptions {
  tasks?: TestTask[];
  projects?: Record<string, unknown>[];
  orchestrators?: Record<string, unknown>[];
  workflows?: Record<string, unknown>[];
  issueSpecs?: Record<string, unknown>[];
  stepsByTask?: Record<number, TestStep[]>;
  prPollStatus?: PrPollStatusPayload;
}

function makeTask(overrides: Partial<TestTask> = {}): TestTask {
  return {
    id: 1,
    project_id: 10,
    project_name: "KlingKrunk",
    issue_key: "SF-101",
    issue_summary: "Prevent git info storm",
    issue_description: "Details",
    issue_provider: "github",
    issue_status: "In Progress",
    worktree_path: "/tmp/wt-1",
    pr_url: "https://github.com/org/repo/pull/101",
    archived_at: null,
    has_in_progress_step: true,
    updated_at: "2026-11-28T10:00:00Z",
    ...overrides,
  };
}

function makeStep(overrides: Partial<TestStep> = {}): TestStep {
  return {
    id: 11,
    task_id: 1,
    step_key: "workflow_step_1",
    step_type: "agent_run",
    title: "Implement feature",
    subtitle: "Running agent",
    status: "in_progress",
    logs: "initial\n",
    started_at: "2026-11-28T10:00:00Z",
    completed_at: null,
    config_json: null,
    ...overrides,
  };
}

function setupDefaultInvoke({
  tasks = [makeTask()],
  projects = [],
  orchestrators = [],
  workflows = [],
  issueSpecs = [],
  stepsByTask = { 1: [makeStep()] },
  prPollStatus = {
    status: "idle",
    completed: 0,
    total: 0,
    lastPolledAtMs: null,
    rateLimitedUntilMs: null,
  },
}: SetupDefaultInvokeOptions = {}): void {
  invokeMock.mockImplementation(async (cmd, args) => {
    switch (cmd) {
      case "list_tasks":
        return tasks;
      case "list_projects":
        return projects;
      case "list_orchestrators":
        return orchestrators;
      case "list_project_workflows":
        return workflows;
      case "list_project_local_branches":
      case "list_project_remote_branches":
      case "list_project_pr_templates":
      case "list_project_github_workflows":
      case "list_project_archived_tasks":
        return [];
      case "get_project_pull_status":
        return {
          has_uncommitted_changes: false,
          uncommitted_files: [],
          behind_count: 0,
          sync_error_kind: null,
          sync_error: null,
        };
      case "list_issue_specs":
        return issueSpecs;
      case "detect_coding_agents":
        return [
          { id: "claude", name: "Claude Code", path: "/usr/local/bin/claude" },
        ];
      case "list_task_steps":
        return stepsByTask[args?.taskId as number] ?? [];
      case "list_task_telemetry":
        return [];
      case "get_task_blackboard":
        return null;
      case "get_git_info":
        return { is_repo: true, branch: "feat/sf-101", is_detached: false };
      case "detect_project_technologies":
        return [];
      case "get_atlassian_connector_status":
        return { status: "disconnected" };
      case "list_github_accounts":
        return [];
      case "list_slack_accounts":
        return [];
      case "get_pr_poll_status":
        return prPollStatus;
      case "get_tracked_pr_statuses":
        return [];
      case "get_task_pr_details":
        return {
          state: "open",
          number: 101,
          title: "Fix storm",
          url: "https://github.com/org/repo/pull/101",
          checks_status: "passed",
          checks: [],
          review_status: "none",
          approvals_count: 0,
          reviews: [],
          comments_count: 0,
          comments: [],
        };
      default:
        return null;
    }
  });
}

function installManualRaf() {
  let nextId = 1;
  const queue = new Map<number, FrameRequestCallback>();
  const rafSpy = vi
    .spyOn(window, "requestAnimationFrame")
    .mockImplementation((cb) => {
      const id = nextId;
      nextId += 1;
      queue.set(id, cb);
      return id;
    });
  const cafSpy = vi
    .spyOn(window, "cancelAnimationFrame")
    .mockImplementation((id) => {
      queue.delete(id);
    });

  return {
    rafSpy,
    cafSpy,
    pendingCount: () => queue.size,
    async flushAll() {
      let guard = 0;
      while (queue.size > 0 && guard < 20) {
        guard += 1;
        const batch = Array.from(queue.entries());
        queue.clear();
        for (const [, cb] of batch) {
          cb(16 * guard);
        }
        await tick();
      }
    },
  };
}

async function flushMicrotasks(rounds = 8): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
    await tick();
  }
}

beforeAll(() => {
  Element.prototype.getAnimations ??= () => [];
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
    this.dispatchEvent(new Event("close"));
  };
  window.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

beforeEach(() => {
  resetTauriMocks();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("App.svelte performance & timer guards", () => {
  it("calls get_git_info at most once for the selected task across 60 streamed task-step-log, task-step-updated, and pr-updated events", async () => {
    const raf = installManualRaf();
    const task = makeTask();
    const step = makeStep();
    setupDefaultInvoke({ tasks: [task], stepsByTask: { [task.id]: [step] } });

    render(App);

    await waitFor(() => {
      expect(screen.getByText("Implement feature")).toBeTruthy();
      expect(
        invokeMock.mock.calls.some(([cmd]) => cmd === "get_task_pr_details"),
      ).toBe(true);
      expect(listeners.has("task-step-log")).toBe(true);
    });

    const getTaskGitInfoCalls = () =>
      invokeMock.mock.calls.filter(
        ([cmd, args]) =>
          cmd === "get_git_info" && args?.path === task.worktree_path,
      ).length;

    expect(getTaskGitInfoCalls()).toBe(1);

    for (let i = 0; i < 60; i += 1) {
      emitTauriEvent("task-step-log", {
        task_id: task.id,
        step_key: step.step_key,
        chunk: `log-line-${i}\n`,
      });
    }
    await raf.flushAll();

    emitTauriEvent("pr-updated", {
      task_id: task.id,
      pr_state: "open",
      draft: false,
      merged: false,
    });
    emitTauriEvent("task-step-updated", {
      task_id: task.id,
      step: {
        ...step,
        status: "completed",
        logs: `${step.logs}completed\n`,
      },
    });
    await flushMicrotasks();

    expect(getTaskGitInfoCalls()).toBeLessThanOrEqual(1);
    expect(getTaskGitInfoCalls()).toBe(1);
  });

  it("coalesces task-step-log chunks into one rAF flush and flushes synchronously before task-step-updated", async () => {
    const raf = installManualRaf();
    const task = makeTask({ pr_url: null });
    const step = makeStep();
    setupDefaultInvoke({ tasks: [task], stepsByTask: { [task.id]: [step] } });

    const { container } = render(App);

    await waitFor(() => {
      expect(screen.getByText("Implement feature")).toBeTruthy();
      expect(listeners.has("task-step-log")).toBe(true);
    });

    await fireEvent.click(screen.getByText("Implement feature"));
    await raf.flushAll();

    const pre = () => container.querySelector("aside pre");
    expect(pre()?.textContent).toContain("initial");

    const rafCallsBeforeBatch = raf.rafSpy.mock.calls.length;
    for (let i = 0; i < 50; i += 1) {
      emitTauriEvent("task-step-log", {
        task_id: task.id,
        step_key: step.step_key,
        chunk: `chunk-${i}\n`,
      });
    }
    await tick();

    // All 50 chunks share a single scheduled rAF and haven't mutated the DOM yet.
    expect(raf.rafSpy.mock.calls.length - rafCallsBeforeBatch).toBe(1);
    expect(pre()?.textContent).not.toContain("chunk-49");

    await raf.flushAll();
    expect(pre()?.textContent).toContain("chunk-0");
    expect(pre()?.textContent).toContain("chunk-49");

    // Emit trailing chunks without flushing rAF, then immediately complete with empty logs.
    emitTauriEvent("task-step-log", {
      task_id: task.id,
      step_key: step.step_key,
      chunk: "tail-1\n",
    });
    emitTauriEvent("task-step-log", {
      task_id: task.id,
      step_key: step.step_key,
      chunk: "tail-2\n",
    });
    expect(raf.pendingCount()).toBeGreaterThan(0);

    const cancelCountBefore = raf.cafSpy.mock.calls.length;
    emitTauriEvent("task-step-updated", {
      task_id: task.id,
      step: {
        ...step,
        status: "completed",
        logs: "",
      },
    });
    await tick();

    expect(raf.cafSpy.mock.calls.length).toBeGreaterThan(cancelCountBefore);
    expect(pre()?.textContent).toContain("tail-1");
    expect(pre()?.textContent).toContain("tail-2");

    // Flushing any remaining sidebar scroll rAFs does not duplicate tail-2.
    await raf.flushAll();
    expect(pre()?.textContent?.match(/tail-2/g)?.length).toBe(1);
  });

  it("runs the 1s footerNow interval only while prPollStatus is rate_limited and cleans up on exit and unmount", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);

    const oneSecondIntervals: number[] = [];
    const clearedIds: Array<number | undefined> = [];
    const origSetInterval = window.setInterval.bind(window);
    const origClearInterval = window.clearInterval.bind(window);

    vi.spyOn(window, "setInterval").mockImplementation(((
      fn: TimerHandler,
      delay?: number,
      ...args: unknown[]
    ) => {
      const id = origSetInterval(fn, delay, ...args);
      if (delay === 1_000) {
        oneSecondIntervals.push(id);
      }
      return id;
    }) as typeof window.setInterval);
    vi.spyOn(window, "clearInterval").mockImplementation((id) => {
      clearedIds.push(id);
      return origClearInterval(id);
    });

    setupDefaultInvoke({
      tasks: [],
      projects: [],
      stepsByTask: {},
      prPollStatus: {
        status: "idle",
        completed: 0,
        total: 2,
        lastPolledAtMs: null,
        rateLimitedUntilMs: null,
      },
    });

    const { unmount } = render(App);
    await flushMicrotasks();

    expect(screen.getByText("GitHub: Idle")).toBeTruthy();
    expect(oneSecondIntervals).toHaveLength(0);

    emitTauriEvent("pr-poll-status", {
      status: "polling",
      completed: 1,
      total: 2,
      lastPolledAtMs: null,
      rateLimitedUntilMs: null,
    });
    await flushMicrotasks();
    expect(oneSecondIntervals).toHaveLength(0);

    emitTauriEvent("pr-poll-status", {
      status: "rate_limited",
      completed: 0,
      total: 2,
      lastPolledAtMs: null,
      rateLimitedUntilMs: 1_010_000,
    });
    await flushMicrotasks();

    expect(oneSecondIntervals).toHaveLength(1);
    expect(screen.getByText(/retry in 10s/)).toBeTruthy();

    await vi.advanceTimersByTimeAsync(3_000);
    await tick();
    expect(screen.getByText(/retry in 7s/)).toBeTruthy();

    // Consecutive rate_limited updates do not recreate the 1s interval.
    emitTauriEvent("pr-poll-status", {
      status: "rate_limited",
      completed: 0,
      total: 2,
      lastPolledAtMs: null,
      rateLimitedUntilMs: 1_012_000,
    });
    await flushMicrotasks();
    expect(oneSecondIntervals).toHaveLength(1);

    // Leaving rate_limited clears the interval immediately.
    emitTauriEvent("pr-poll-status", {
      status: "idle",
      completed: 2,
      total: 2,
      lastPolledAtMs: 1_003_000,
      rateLimitedUntilMs: null,
    });
    await flushMicrotasks();

    expect(clearedIds).toContain(oneSecondIntervals[0]);
    expect(screen.getByText("GitHub: Idle")).toBeTruthy();

    // Re-entering rate_limited and unmounting cleans up the new 1s interval.
    emitTauriEvent("pr-poll-status", {
      status: "rate_limited",
      completed: 0,
      total: 2,
      lastPolledAtMs: 1_003_000,
      rateLimitedUntilMs: 1_020_000,
    });
    await flushMicrotasks();
    expect(oneSecondIntervals).toHaveLength(2);

    unmount();
    expect(clearedIds).toContain(oneSecondIntervals[1]);
  });

  it("closes step-scoped logs/review sidebar when switching tasks while preserving pr sidebar", async () => {
    const task1 = makeTask({
      id: 1,
      issue_key: "SF-101",
      issue_summary: "First task",
      pr_url: "https://github.com/acme/klingkrunk/pull/10",
    });
    const task2 = makeTask({
      id: 2,
      issue_key: "SF-202",
      issue_summary: "Second task",
      pr_url: "https://github.com/acme/klingkrunk/pull/20",
    });
    setupDefaultInvoke({
      tasks: [task1, task2],
      stepsByTask: {
        1: [
          makeStep({
            task_id: 1,
            step_key: "workflow_step_1",
            title: "Step 1",
          }),
        ],
        2: [
          makeStep({
            task_id: 2,
            step_key: "workflow_step_2",
            title: "Step 2",
          }),
        ],
      },
    });

    render(App);
    await waitFor(() => {
      expect(screen.getByText("Step 1")).toBeTruthy();
    });

    // Open logs sidebar for Task 1, then switch to Task 2 -> logs drawer closes
    await fireEvent.click(screen.getByText("Step 1"));
    const logsAside = screen.getByLabelText("Execution log stream");
    expect(logsAside.hasAttribute("data-closed")).toBe(false);

    await fireEvent.click(screen.getByRole("button", { name: /SF-202/ }));
    await flushMicrotasks();
    expect(logsAside.hasAttribute("data-closed")).toBe(true);

    // Open PR sidebar on Task 2, then switch back to Task 1 -> PR drawer stays open
    emitTauriEvent("open-task-pr", { taskId: 2 });
    const prAside = await screen.findByLabelText("Pull request details");
    expect(prAside.hasAttribute("data-closed")).toBe(false);

    await fireEvent.click(screen.getByRole("button", { name: /SF-101/ }));
    await flushMicrotasks();
    expect(prAside.hasAttribute("data-closed")).toBe(false);
  });

  it("guards sidebar view switching from Issue Specs when active work exists and cancels active draft on confirm", async () => {
    const spec = {
      id: 1,
      title: "Backend Story",
      project_id: 10,
      project_name: "KlingKrunk",
      project_path: "/tmp/klingkrunk",
      issue_hosting: "jira",
      jira_project_key: "ENG",
      jira_issue_type: "Story",
      github_repo: null,
      labels: [],
      title_spec: "Imperative",
      description_spec: "AC",
      agent_id: "claude",
      agent_model: null,
      agent_effort: null,
    };

    setupDefaultInvoke({
      tasks: [makeTask()],
      issueSpecs: [spec],
    });

    const baseImpl = invokeMock.getMockImplementation();
    let resolveDraft: ((value: unknown) => void) | undefined;
    invokeMock.mockImplementation(async (cmd, args) => {
      if (cmd === "generate_issue_draft") {
        return new Promise((resolve) => {
          resolveDraft = resolve;
        });
      }
      if (cmd === "cancel_issue_draft") {
        return true;
      }
      return baseImpl?.(cmd, args);
    });

    render(App);
    await waitFor(() => {
      expect(screen.getByText("Implement feature")).toBeTruthy();
    });

    // Navigate to Issue Specs
    await fireEvent.click(screen.getByRole("button", { name: /^Issue Specs/ }));
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: "Issue Specs" }),
      ).toBeTruthy();
    });

    // Clean state -> immediate switch to Projects and back
    await fireEvent.click(screen.getByTestId("projects-see-all"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      screen.getByRole("heading", { level: 1, name: "Projects" }),
    ).toBeTruthy();

    await fireEvent.click(screen.getByRole("button", { name: /^Issue Specs/ }));
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: "Issue Specs" }),
      ).toBeTruthy();
    });

    // Start draft generation
    await fireEvent.input(screen.getByLabelText("Describe the task"), {
      target: { value: "Protect API endpoints" },
    });
    await fireEvent.click(
      screen.getByRole("button", { name: "Generate Draft" }),
    );
    const generateCall = invokeMock.mock.calls.find(
      ([cmd]) => cmd === "generate_issue_draft",
    );
    expect(generateCall).toBeTruthy();
    const requestId = generateCall?.[1]?.requestId;

    // Switching sidebar view opens confirmation dialog; Cancel stays on Issue Specs
    await fireEvent.click(screen.getByTestId("projects-see-all"));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toBeTruthy();
    await fireEvent.click(
      within(dialog).getByRole("button", { name: "Cancel" }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByLabelText("Describe the task")).toBeNull();
    expect(screen.getByText("Generating issue draft...")).toBeTruthy();
    expect(
      invokeMock.mock.calls.some(([cmd]) => cmd === "cancel_issue_draft"),
    ).toBe(false);

    // Switching to another view (or task) and confirming cancels generation and navigates
    await fireEvent.click(screen.getByTestId("projects-see-all"));
    const confirmDialog = screen.getByRole("dialog");
    expect(confirmDialog).toBeTruthy();
    await fireEvent.click(
      within(confirmDialog).getByRole("button", { name: "Discard & Leave" }),
    );

    await waitFor(() => {
      expect(
        invokeMock.mock.calls.some(
          ([cmd, args]) =>
            cmd === "cancel_issue_draft" && args?.requestId === requestId,
        ),
      ).toBe(true);
      expect(
        screen.getByRole("heading", { level: 1, name: "Projects" }),
      ).toBeTruthy();
    });

    resolveDraft?.({ title: "Late", description: "Late" });
  });

  it("shows a deduplicated error toast when github-mcp-credentials-expired arrives and opens GithubReconnectDialog on Reconnect", async () => {
    setupDefaultInvoke();
    invokeMock.mockImplementation(async (cmd) => {
      switch (cmd) {
        case "list_tasks":
          return [];
        case "list_projects":
          return [];
        case "list_issue_specs":
          return [];
        case "get_atlassian_connector_status":
          return { status: "disconnected", sites: [] };
        case "list_github_accounts":
          return [];
        case "list_slack_accounts":
          return [];
        case "get_pr_poll_status":
          return {
            status: "idle",
            completed: 0,
            total: 0,
            lastPolledAtMs: null,
            rateLimitedUntilMs: null,
          };
        case "get_tracked_pr_statuses":
          return [];
        case "start_github_device_flow":
          return {
            device_code: "dev-app-1",
            user_code: "APPX-1234",
            verification_uri: "https://github.com/login/device",
            expires_in: 900,
            interval: 10,
            client_id: "cid-1",
          };
        default:
          return null;
      }
    });

    render(App);
    await waitFor(() => {
      expect(listeners.has("github-mcp-credentials-expired")).toBe(true);
    });

    emitTauriEvent("github-mcp-credentials-expired", {
      connectorId: "gh-1",
      accountName: "@octocat",
      error: "401 Unauthorized",
    });
    emitTauriEvent("github-mcp-credentials-expired", {
      connectorId: "gh-1",
      accountName: "@octocat",
      error: "401 Unauthorized again",
    });

    await waitFor(() => {
      const toasts = screen.getAllByRole("status");
      expect(toasts).toHaveLength(1);
      expect(toasts[0].getAttribute("data-variant")).toBe("error");
      expect(toasts[0].textContent).toContain("GitHub MCP credentials expired");
    });

    await fireEvent.click(screen.getByRole("button", { name: "Reconnect" }));

    await waitFor(() => {
      expect(screen.queryByRole("status")).toBeNull();
      const dialog = screen.getByRole("dialog", {
        name: "Reconnect GitHub MCP",
      });
      expect(dialog).toBeTruthy();
      expect(within(dialog).getByText("APPX-1234")).toBeTruthy();
    });

    // Further expired events while dialog is open do not re-trigger the toast
    emitTauriEvent("github-mcp-credentials-expired", {
      connectorId: "gh-1",
      accountName: "@octocat",
      error: "401 Unauthorized",
    });
    await tick();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("blocks code review for merged PRs and archived tasks and auto-closes PrCodeReviewView when PR merges or task archives", async () => {
    const openTask = makeTask({
      id: 1,
      issue_key: "SF-101",
      issue_summary: "Open PR task",
      pr_url: "https://github.com/org/repo/pull/101",
      archived_at: null,
    });
    const archivedTask = makeTask({
      id: 2,
      issue_key: "SF-102",
      issue_summary: "Archived PR task",
      pr_url: "https://github.com/org/repo/pull/102",
      archived_at: "2026-12-09T12:00:00Z",
    });
    const mergedTask = makeTask({
      id: 3,
      issue_key: "SF-103",
      issue_summary: "Merged PR task",
      pr_url: "https://github.com/org/repo/pull/103",
      archived_at: null,
    });

    const prStateByUrl: Record<string, string> = {
      [openTask.pr_url as string]: PR_STATE.OPEN,
      [archivedTask.pr_url as string]: PR_STATE.OPEN,
      [mergedTask.pr_url as string]: PR_STATE.MERGED,
    };

    setupDefaultInvoke({
      tasks: [openTask, archivedTask, mergedTask],
      stepsByTask: {
        1: [makeStep({ id: 11, task_id: 1 })],
        2: [makeStep({ id: 21, task_id: 2 })],
        3: [makeStep({ id: 31, task_id: 3 })],
      },
    });
    const baseImpl = invokeMock.getMockImplementation();
    invokeMock.mockImplementation(async (cmd, args) => {
      if (cmd === "get_task_pr_details") {
        const prUrl = String(args?.prUrl ?? "");
        return {
          state: prStateByUrl[prUrl] ?? "open",
          number: 101,
          title: "PR title",
          url: prUrl,
          head_ref: "feat/sf-101",
          base_ref: "main",
          checks_status: "passed",
          checks: [],
          review_status: "none",
          approvals_count: 0,
          reviews: [],
          comments_count: 0,
          comments: [],
        };
      }
      if (cmd === "get_task_pr_diff") {
        return [
          "diff --git a/src/demo.js b/src/demo.js",
          "index 1111111..2222222 100644",
          "--- a/src/demo.js",
          "+++ b/src/demo.js",
          "@@ -1 +1 @@",
          "-old",
          "+new",
        ].join("\n");
      }
      if (cmd === "archive_task") {
        return {
          ...openTask,
          archived_at: "2026-12-09T12:30:00Z",
        };
      }
      return baseImpl?.(cmd, args);
    });

    render(App);

    await waitFor(() => {
      expect(screen.getByText("Open PR task")).toBeTruthy();
      expect(listeners.has("pr-updated")).toBe(true);
    });

    // open-task-workflow switches to target task without opening PR drawer
    emitTauriEvent("open-task-workflow", { taskId: mergedTask.id });
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: "Merged PR task" }),
      ).toBeTruthy();
    });
    expect(screen.queryByLabelText("Pull request details")).toBeNull();

    // Open PR drawer via backend open-task-pr event for active open PR
    emitTauriEvent("open-task-pr", { taskId: openTask.id });
    await waitFor(() => {
      expect(screen.getByTestId("pr-code-review-button")).toBeTruthy();
    });

    // Open fullscreen code review
    await fireEvent.click(screen.getByTestId("pr-code-review-button"));
    await waitFor(() => {
      expect(
        (screen.getByTestId("pr-code-review-view") as HTMLDialogElement).open,
      ).toBe(true);
      expect(screen.getByTestId("code-review-file-tree")).toBeTruthy();
    });

    // When pr-updated marks the PR as merged, PrCodeReviewView closes automatically and the button hides
    prStateByUrl[openTask.pr_url as string] = PR_STATE.MERGED;
    emitTauriEvent("pr-updated", {
      task_id: openTask.id,
      pr_state: PR_STATE.MERGED,
      draft: false,
      merged: true,
    });
    await waitFor(() => {
      expect(
        (screen.getByTestId("pr-code-review-view") as HTMLDialogElement).open,
      ).toBe(false);
      expect(screen.queryByTestId("pr-code-review-button")).toBeNull();
    });

    // Reopen PR for an open task, then archive it -> auto-closes PrCodeReviewView and hides button
    prStateByUrl[openTask.pr_url as string] = PR_STATE.OPEN;
    emitTauriEvent("pr-updated", {
      task_id: openTask.id,
      pr_state: PR_STATE.OPEN,
      draft: false,
      merged: false,
    });
    await waitFor(() => {
      expect(screen.getByTestId("pr-code-review-button")).toBeTruthy();
    });

    await fireEvent.click(screen.getByTestId("pr-code-review-button"));
    await waitFor(() => {
      expect(
        (screen.getByTestId("pr-code-review-view") as HTMLDialogElement).open,
      ).toBe(true);
    });

    await fireEvent.click(screen.getByTestId("task-actions-trigger"));
    await fireEvent.click(screen.getByRole("menuitem", { name: "Archive" }));
    await waitFor(() => {
      expect(
        (screen.getByTestId("pr-code-review-view") as HTMLDialogElement).open,
      ).toBe(false);
      expect(screen.queryByTestId("pr-code-review-button")).toBeNull();
    });

    // Selecting merged PR task hides code review button in PR drawer
    emitTauriEvent("open-task-pr", { taskId: mergedTask.id });
    await waitFor(() => {
      expect(screen.getByText("Merged")).toBeTruthy();
    });
    expect(screen.queryByTestId("pr-code-review-button")).toBeNull();

    // Selecting archived task hides code review button in PR drawer
    emitTauriEvent("open-task-pr", { taskId: archivedTask.id });
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: "Archived PR task" }),
      ).toBeTruthy();
    });
    expect(screen.queryByTestId("pr-code-review-button")).toBeNull();
  });

  it("navigates to ProjectPage when clicking project link in TaskHeader", async () => {
    const project = {
      id: 10,
      name: "KlingKrunk",
      path: "/Users/dev/Projects/klingkrunk",
      github_connector_id: null,
      slack_connector_id: null,
      issue_source: "jira",
      updated_at: "2026-11-28T10:00:00Z",
    };
    const task = makeTask({
      project_id: project.id,
      project_name: project.name,
    });
    setupDefaultInvoke({
      tasks: [task],
      projects: [project],
      stepsByTask: { [task.id]: [makeStep()] },
    });

    render(App);

    const projectBtn = await screen.findByRole("button", {
      name: "KlingKrunk",
    });
    await fireEvent.click(projectBtn);

    const projectPage = await screen.findByTestId("project-page");
    expect(
      within(projectPage).getByTestId("project-page-name").textContent?.trim(),
    ).toBe("KlingKrunk");
    expect(
      within(projectPage).getByTestId("project-page-path").textContent?.trim(),
    ).toBe(project.path);
  });

  it("falls back to Projects list via resolveProjectNav when target project does not exist", async () => {
    const existingProject = {
      id: 10,
      name: "ExistingRepo",
      path: "/Users/dev/Projects/existing-repo",
      github_connector_id: null,
      slack_connector_id: null,
      issue_source: "jira",
      updated_at: "2026-11-28T10:00:00Z",
    };
    const task = makeTask({
      project_id: 999,
      project_name: "MissingProject",
    });
    setupDefaultInvoke({
      tasks: [task],
      projects: [existingProject],
      stepsByTask: { [task.id]: [makeStep()] },
    });

    render(App);

    const projectBtn = await screen.findByRole("button", {
      name: "MissingProject",
    });
    await fireEvent.click(projectBtn);

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: "Projects" }),
      ).toBeTruthy();
    });
    expect(screen.queryByTestId("project-page")).toBeNull();
    expect(
      within(screen.getByRole("main")).getByRole("button", {
        name: "ExistingRepo",
      }),
    ).toBeTruthy();
  });

  it("restores selected task and project subviews when navigating sidebar back and forward history", async () => {
    const project = {
      id: 10,
      name: "KlingKrunk",
      path: "/Users/dev/Projects/klingkrunk",
      github_connector_id: null,
      slack_connector_id: null,
      issue_source: "jira",
      updated_at: "2026-11-28T10:00:00Z",
    };
    const task1 = makeTask({
      id: 1,
      project_id: project.id,
      project_name: project.name,
      issue_key: "SF-101",
      issue_summary: "First task summary",
    });
    const task2 = makeTask({
      id: 2,
      project_id: project.id,
      project_name: project.name,
      issue_key: "SF-102",
      issue_summary: "Second task summary",
      worktree_path: "/tmp/wt-2",
      pr_url: null,
    });
    setupDefaultInvoke({
      tasks: [task1, task2],
      projects: [project],
      stepsByTask: {
        1: [makeStep({ id: 11, task_id: 1 })],
        2: [makeStep({ id: 21, task_id: 2 })],
      },
    });

    render(App);

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: "First task summary" }),
      ).toBeTruthy();
    });

    const backBtn = screen.getByRole("button", {
      name: "Go back",
    }) as HTMLButtonElement;
    const forwardBtn = screen.getByRole("button", {
      name: "Go forward",
    }) as HTMLButtonElement;
    expect(backBtn.disabled).toBe(true);
    expect(forwardBtn.disabled).toBe(true);

    // Task 1 -> Task 2
    await fireEvent.click(
      await screen.findByTitle("SF-102: Second task summary"),
    );
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: "Second task summary" }),
      ).toBeTruthy();
    });
    expect(backBtn.disabled).toBe(false);
    expect(forwardBtn.disabled).toBe(true);

    // Task 2 -> ProjectPage detail subview
    await fireEvent.click(screen.getByTitle("Open KlingKrunk project"));
    await waitFor(() => {
      expect(screen.getByTestId("project-page")).toBeTruthy();
    });

    // ProjectPage -> Issue Specs
    await fireEvent.click(screen.getByRole("button", { name: /^Issue Specs/ }));
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: "Issue Specs" }),
      ).toBeTruthy();
    });

    // Back -> restores ProjectPage
    await fireEvent.click(backBtn);
    await waitFor(() => {
      expect(screen.getByTestId("project-page")).toBeTruthy();
    });
    expect(forwardBtn.disabled).toBe(false);

    // Back -> restores Task 2
    await fireEvent.click(backBtn);
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: "Second task summary" }),
      ).toBeTruthy();
    });

    // Back -> restores Task 1
    await fireEvent.click(backBtn);
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: "First task summary" }),
      ).toBeTruthy();
    });
    expect(backBtn.disabled).toBe(true);
    expect(forwardBtn.disabled).toBe(false);

    // Forward -> restores Task 2
    await fireEvent.click(forwardBtn);
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: "Second task summary" }),
      ).toBeTruthy();
    });
    expect(backBtn.disabled).toBe(false);
    expect(forwardBtn.disabled).toBe(false);

    // New navigation clears forward stack
    await fireEvent.click(screen.getByTestId("projects-see-all"));
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: "Projects" }),
      ).toBeTruthy();
    });
    expect(backBtn.disabled).toBe(false);
    expect(forwardBtn.disabled).toBe(true);
  });

  it("opens ProjectPage when clicking a recent project or adding a project from the sidebar", async () => {
    const project = {
      id: 10,
      name: "KlingKrunk",
      path: "/Users/dev/Projects/klingkrunk",
      created_at: "2026-11-20T10:00:00Z",
      updated_at: "2026-11-20T10:00:00Z",
    };
    const addedProject = {
      id: 20,
      name: "new-repo",
      path: "/Users/dev/Projects/new-repo",
      created_at: "2026-11-29T10:00:00Z",
      updated_at: "2026-11-29T10:00:00Z",
    };

    setupDefaultInvoke({
      tasks: [makeTask()],
      projects: [project],
    });
    const baseImpl = invokeMock.getMockImplementation();
    invokeMock.mockImplementation(async (cmd, args) => {
      if (cmd === "add_project") {
        return addedProject;
      }
      return baseImpl?.(cmd, args);
    });
    const { open } = await import("@tauri-apps/plugin-dialog");
    vi.mocked(open).mockResolvedValueOnce("/Users/dev/Projects/new-repo");

    render(App);

    const sidebarProject = await screen.findByTestId("sidebar-project-item");
    expect(sidebarProject.textContent?.trim()).toBe("KlingKrunk");

    await fireEvent.click(sidebarProject);
    await waitFor(() => {
      expect(screen.getByTestId("project-page")).toBeTruthy();
      expect(
        screen.getByRole("heading", { level: 1, name: "KlingKrunk" }),
      ).toBeTruthy();
    });

    await fireEvent.click(screen.getByRole("button", { name: "Add project" }));
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: "new-repo" }),
      ).toBeTruthy();
    });
  });

  it("runs beforeNavigate guard when clicking sidebar Back from Issue Specs with active work", async () => {
    const spec = {
      id: 1,
      title: "Backend Story",
      project_id: 10,
      project_name: "KlingKrunk",
      project_path: "/tmp/klingkrunk",
      issue_hosting: "jira",
      jira_project_key: "ENG",
      jira_issue_type: "Story",
      github_repo: null,
      labels: [],
      title_spec: "Imperative",
      description_spec: "AC",
      agent_id: "claude",
      agent_model: null,
      agent_effort: null,
    };

    setupDefaultInvoke({
      tasks: [makeTask()],
      issueSpecs: [spec],
    });

    const baseImpl = invokeMock.getMockImplementation();
    let resolveDraft: ((value: unknown) => void) | undefined;
    invokeMock.mockImplementation(async (cmd, args) => {
      if (cmd === "generate_issue_draft") {
        return new Promise((resolve) => {
          resolveDraft = resolve;
        });
      }
      if (cmd === "cancel_issue_draft") {
        return true;
      }
      return baseImpl?.(cmd, args);
    });

    render(App);
    await waitFor(() => {
      expect(screen.getByText("Implement feature")).toBeTruthy();
    });

    const backBtn = screen.getByRole("button", {
      name: "Go back",
    }) as HTMLButtonElement;
    const forwardBtn = screen.getByRole("button", {
      name: "Go forward",
    }) as HTMLButtonElement;

    // Task -> Projects -> Issue Specs
    await fireEvent.click(screen.getByTestId("projects-see-all"));
    expect(
      screen.getByRole("heading", { level: 1, name: "Projects" }),
    ).toBeTruthy();

    await fireEvent.click(screen.getByRole("button", { name: /^Issue Specs/ }));
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: "Issue Specs" }),
      ).toBeTruthy();
    });

    // Start draft generation so beforeNavigate guard is active
    await fireEvent.input(screen.getByLabelText("Describe the task"), {
      target: { value: "Guard back navigation" },
    });
    await fireEvent.click(
      screen.getByRole("button", { name: "Generate Draft" }),
    );

    // Clicking sidebar Back triggers guard; Cancel keeps user on Issue Specs
    await fireEvent.click(backBtn);
    const dialog = screen.getByRole("dialog");
    await fireEvent.click(
      within(dialog).getByRole("button", { name: "Cancel" }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByLabelText("Describe the task")).toBeNull();
    expect(screen.getByText("Generating issue draft...")).toBeTruthy();
    expect(backBtn.disabled).toBe(false);
    expect(forwardBtn.disabled).toBe(true);

    // Clicking sidebar Back and confirming navigates back to Projects and enables Forward
    await fireEvent.click(backBtn);
    const confirmDialog = screen.getByRole("dialog");
    await fireEvent.click(
      within(confirmDialog).getByRole("button", { name: "Discard & Leave" }),
    );

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 1, name: "Projects" }),
      ).toBeTruthy();
    });
    expect(backBtn.disabled).toBe(false);
    expect(forwardBtn.disabled).toBe(false);

    resolveDraft?.({ title: "Late", description: "Late" });
  });

  it("opens selected project detail from title bar search and records history", async () => {
    const projectA = {
      id: 10,
      name: "KlingKrunk",
      path: "/tmp/klingkrunk",
      issue_source: "jira",
      created_at: "2026-11-28T10:00:00Z",
    };
    const projectB = {
      id: 20,
      name: "Billing Service",
      path: "/tmp/billing-service",
      issue_source: "github",
      created_at: "2026-11-28T10:00:00Z",
    };

    setupDefaultInvoke({
      tasks: [makeTask()],
      projects: [projectA, projectB],
    });

    render(App);

    await waitFor(() => {
      expect(
        screen.getByRole("heading", {
          level: 1,
          name: "Prevent git info storm",
        }),
      ).toBeTruthy();
    });

    const searchInput = screen.getByTestId("project-search-input");
    await fireEvent.focus(searchInput);
    await fireEvent.input(searchInput, { target: { value: "billing" } });

    const option = await screen.findByRole("option", {
      name: /Billing Service/,
    });
    await fireEvent.click(option);

    await waitFor(() => {
      expect(screen.getByTestId("project-page")).toBeTruthy();
      expect(
        screen.getByRole("heading", { level: 1, name: "Billing Service" }),
      ).toBeTruthy();
    });

    const backBtn = screen.getByRole("button", {
      name: "Go back",
    }) as HTMLButtonElement;
    expect(backBtn.disabled).toBe(false);
    await fireEvent.click(backBtn);

    await waitFor(() => {
      expect(
        screen.getByRole("heading", {
          level: 1,
          name: "Prevent git info storm",
        }),
      ).toBeTruthy();
    });
  });

  it("preserves spec tab draft state across navigation, updates TitleBar pending spec tasks menu, and redirects after issue creation", async () => {
    const projectA = {
      id: 10,
      name: "KlingKrunk",
      path: "/tmp/klingkrunk",
      issue_source: "github",
      created_at: "2026-11-28T10:00:00Z",
    };
    const projectB = {
      id: 20,
      name: "Billing Service",
      path: "/tmp/billing-service",
      issue_source: "jira",
      created_at: "2026-11-28T10:00:00Z",
    };
    const specA = {
      id: 1,
      title: "GitHub Bug Spec",
      project_id: 10,
      project_name: "KlingKrunk",
      project_path: "/tmp/klingkrunk",
      issue_hosting: "github",
      jira_project_key: null,
      jira_issue_type: null,
      github_repo: "acme/klingkrunk",
      labels: ["bug"],
      title_spec: "Prefix [Bug]",
      description_spec: "Repro",
      agent_id: "claude",
      agent_model: null,
      agent_effort: null,
    };

    setupDefaultInvoke({
      tasks: [makeTask()],
      projects: [projectA, projectB],
      issueSpecs: [specA],
    });

    const baseImpl = invokeMock.getMockImplementation();
    let resolveDraft: ((value: unknown) => void) | undefined;
    invokeMock.mockImplementation(async (cmd, args) => {
      if (cmd === "list_github_accounts") {
        return [{ id: "gh-1", status: "connected", account_name: "octocat" }];
      }
      if (cmd === "detect_project_github_repo") {
        return ["acme", "klingkrunk"];
      }
      if (cmd === "search_github_issues") {
        return [];
      }
      if (cmd === "generate_issue_draft") {
        return new Promise((resolve) => {
          resolveDraft = resolve;
        });
      }
      if (cmd === "create_github_issue") {
        return {
          number: 105,
          key: "#105",
          repo: "acme/klingkrunk",
          title: args?.title,
          url: "https://github.com/acme/klingkrunk/issues/105",
        };
      }
      return baseImpl?.(cmd, args);
    });

    render(App);
    await waitFor(() => {
      expect(
        screen.getByRole("heading", {
          level: 1,
          name: "Prevent git info storm",
        }),
      ).toBeTruthy();
    });

    // Empty pending spec tasks initially
    const pendingTrigger = screen.getByTestId("pending-spec-tasks-trigger");
    await fireEvent.click(pendingTrigger);
    expect(screen.getByTestId("pending-spec-tasks-empty")).toBeTruthy();
    await fireEvent.click(pendingTrigger);

    // Open KlingKrunk project and open a GitHub Bug Spec tab
    await fireEvent.click(
      within(screen.getByLabelText("Projects")).getByRole("button", {
        name: "KlingKrunk",
      }),
    );
    const projectPage = await screen.findByTestId("project-page");
    await fireEvent.click(
      within(projectPage).getByTestId("project-new-tab-trigger"),
    );
    await fireEvent.click(screen.getByRole("menuitem", { name: /Issue/ }));
    await fireEvent.click(
      screen.getByRole("menuitem", { name: "GitHub Bug Spec" }),
    );

    const specPanel = screen.getByTestId("project-issue-spec-panel");
    await fireEvent.input(
      within(specPanel).getByLabelText("Describe the task"),
      {
        target: { value: "Fix titlebar overflow" },
      },
    );
    await fireEvent.click(
      within(specPanel).getByRole("button", { name: "Generate Draft" }),
    );

    // Navigate away to TaskView while generating
    await fireEvent.click(screen.getByRole("button", { name: /SF-101/ }));
    await waitFor(() => {
      expect(
        screen.getByRole("heading", {
          level: 1,
          name: "Prevent git info storm",
        }),
      ).toBeTruthy();
    });

    // TitleBar shows Generating status
    await fireEvent.click(pendingTrigger);
    let items = screen.getAllByTestId("pending-spec-task-item");
    expect(items).toHaveLength(1);
    expect(items[0].textContent).toContain("Generating");

    // Draft resolves while still on TaskView -> status updates to Waiting for approval
    resolveDraft?.({
      title: "Draft: Fix titlebar overflow",
      description: "## Details",
    });
    await flushMicrotasks();

    items = screen.getAllByTestId("pending-spec-task-item");
    expect(items[0].textContent).toContain("Waiting for approval");

    // Click item in TitleBar -> navigates to KlingKrunk and selects the spec tab with draft intact
    await fireEvent.click(items[0]);
    await waitFor(() => {
      expect(screen.getByTestId("project-issue-spec-panel")).toBeTruthy();
      expect(screen.getByTestId("draft-title").textContent?.trim()).toBe(
        "Draft: Fix titlebar overflow",
      );
    });

    // Approve & create issue -> removes pending task and redirects to Issues tab
    await fireEvent.click(
      screen.getByRole("button", { name: "Approve & Create Issue" }),
    );
    await waitFor(() => {
      expect(screen.getByTestId("project-issues-panel")).toBeTruthy();
      expect(screen.queryByTestId("pending-spec-tasks-count")).toBeNull();
    });
  });

  it("saves base JQL in Jira project settings, loads Jira issues, and prefills CreateTaskDialog on Run Workflow", async () => {
    const project = {
      id: 10,
      name: "KlingKrunk",
      path: "/tmp/klingkrunk",
      issue_source: "jira",
      jira_jql: null,
      created_at: "2026-11-28T10:00:00Z",
    };
    const jiraIssues = [
      {
        key: "SF-202",
        summary: "Configure Jira base JQL",
        status: "To Do",
        priority: "High",
        issue_type: "Story",
        assignee: "Ada Lovelace",
        updated: "2026-12-01T10:00:00Z",
        url: "https://acme.atlassian.net/browse/SF-202",
      },
    ];

    setupDefaultInvoke({
      tasks: [],
      projects: [project],
    });

    const baseImpl = invokeMock.getMockImplementation();
    invokeMock.mockImplementation(async (cmd, args) => {
      if (cmd === "get_atlassian_connector_status") {
        return {
          id: "atlassian-mcp-v2",
          provider: "atlassian",
          status: "connected",
          tenant_id: "cloud-1",
          sites: [
            { id: "cloud-1", name: "Acme", url: "https://acme.atlassian.net" },
          ],
        };
      }
      if (cmd === "set_project_jira_jql") {
        return {
          ...project,
          jira_jql: args?.jiraJql ?? null,
        };
      }
      if (cmd === "search_atlassian_issues") {
        return jiraIssues;
      }
      if (cmd === "list_project_workflows") {
        return [];
      }
      return baseImpl?.(cmd, args);
    });

    render(App);

    const projectBtn = await screen.findByRole("button", {
      name: "KlingKrunk",
    });
    await fireEvent.click(projectBtn);

    const projectPage = await screen.findByTestId("project-page");
    await fireEvent.click(
      within(projectPage).getByRole("tab", { name: "Settings" }),
    );
    const jqlInput = within(projectPage).getByTestId(
      "project-settings-jira-jql",
    );
    await fireEvent.input(jqlInput, {
      target: { value: "project = SF ORDER BY updated DESC" },
    });
    await fireEvent.click(
      within(projectPage).getByTestId("project-settings-jira-jql-save"),
    );

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("set_project_jira_jql", {
        projectId: 10,
        jiraJql: "project = SF ORDER BY updated DESC",
      });
    });

    await fireEvent.click(
      within(projectPage).getByRole("tab", { name: "Issues" }),
    );

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("search_atlassian_issues", {
        query: "project = SF ORDER BY updated DESC",
        maxResults: 50,
      });
    });

    const row = await within(projectPage).findByTestId("project-issue-item");
    expect(row.getAttribute("data-issue-key")).toBe("SF-202");

    await fireEvent.click(
      within(row).getByRole("button", { name: "Run Workflow" }),
    );

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("SF-202")).toBeTruthy();
    expect(within(dialog).getByText("Configure Jira base JQL")).toBeTruthy();
    expect(within(dialog).getByText("jira")).toBeTruthy();
  });

  it("opens RightSidebar in JIRA mode when clicking the timeline start node and handles missing description/url", async () => {
    const richTask = makeTask({
      id: 1,
      issue_provider: "jira",
      issue_key: "SF-218",
      issue_summary: "Add start node to execution timeline",
      issue_description: "Full markdown description for task 218",
      issue_url: "https://acme.atlassian.net/browse/SF-218",
    });
    const emptyDetailsTask = makeTask({
      id: 2,
      issue_provider: "jira",
      issue_key: "SF-219",
      issue_summary: "Task without cached description or URL",
      issue_description: "",
      issue_url: null,
      worktree_name: "feat/SF-219",
      worktree_path: "/tmp/wt/2",
    });
    setupDefaultInvoke({
      tasks: [richTask, emptyDetailsTask],
      stepsByTask: {
        1: [makeStep()],
        2: [makeStep({ task_id: 2 })],
      },
    });

    render(App);

    const startBtn = await screen.findByTestId("timeline-start-button");
    await fireEvent.click(startBtn);

    const drawer = await screen.findByRole("complementary", {
      name: "Jira description",
    });
    expect(within(drawer).getByText("Jira Issue · SF-218")).toBeTruthy();
    expect(
      within(drawer).getByText("Add start node to execution timeline"),
    ).toBeTruthy();
    expect(
      within(drawer).getByText("Full markdown description for task 218"),
    ).toBeTruthy();
    const openLink = within(drawer).getByRole("link", { name: /Open/ });
    expect(openLink.getAttribute("href")).toBe(
      "https://acme.atlassian.net/browse/SF-218",
    );

    // Close drawer, switch to task without description/url, and reopen via start node
    await fireEvent.click(
      within(drawer).getByRole("button", { name: "Close sidebar" }),
    );
    await fireEvent.click(screen.getByText("SF-219"));

    await waitFor(() => {
      expect(
        screen.getByRole("heading", {
          level: 1,
          name: "Task without cached description or URL",
        }),
      ).toBeTruthy();
    });

    await fireEvent.click(screen.getByTestId("timeline-start-button"));
    const secondDrawer = await screen.findByRole("complementary", {
      name: "Jira description",
    });
    expect(within(secondDrawer).getByText("Jira Issue · SF-219")).toBeTruthy();
    expect(
      within(secondDrawer).getByText(/No description cached/),
    ).toBeTruthy();
    expect(
      within(secondDrawer).queryByRole("link", { name: /Open/ }),
    ).toBeNull();
  });

  it("mounts global desktop shortcut and external link listeners once and cleans them up on unmount", async () => {
    const task = makeTask({
      id: 1,
      issue_url: "https://github.com/org/repo/pull/101",
    });
    setupDefaultInvoke({ tasks: [task] });

    const { unmount } = render(App);

    const searchInput = await screen.findByTestId("project-search-input");
    const shortcutHint = screen.getByTestId("project-search-shortcut");
    const shortcutKey =
      shortcutHint.textContent?.trim() === "⌘K"
        ? { key: "k", metaKey: true }
        : { key: "k", ctrlKey: true };

    await fireEvent.keyDown(window, shortcutKey);
    expect(document.activeElement).toBe(searchInput);

    const issueLink = await screen.findByRole("link", {
      name: /SF-101/,
    });
    await fireEvent.click(issueLink);
    expect(invokeMock).toHaveBeenCalledWith("open_external_url", {
      url: "https://github.com/org/repo/pull/101",
    });

    unmount();

    const invokeCountBeforeUnmountCheck = invokeMock.mock.calls.length;
    const orphanLink = document.createElement("a");
    orphanLink.setAttribute("href", "https://example.com/after-unmount");
    document.body.appendChild(orphanLink);
    const clickAfterUnmount = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      button: 0,
    });
    orphanLink.dispatchEvent(clickAfterUnmount);
    expect(clickAfterUnmount.defaultPrevented).toBe(false);
    expect(invokeMock.mock.calls.length).toBe(invokeCountBeforeUnmountCheck);
    orphanLink.remove();

    const keyAfterUnmount = new KeyboardEvent("keydown", {
      ...shortcutKey,
      cancelable: true,
    });
    window.dispatchEvent(keyAfterUnmount);
    expect(keyAfterUnmount.defaultPrevented).toBe(false);
  });

  it("registers each feature subscription once across view switches and cleans up on unmount and remount (HMR)", async () => {
    const project = {
      id: 10,
      name: "KlingKrunk",
      path: "/tmp/klingkrunk",
      issue_source: "github",
      github_connector_id: null,
      slack_connector_id: null,
      updated_at: "2026-11-28T10:00:00Z",
      created_at: "2026-11-28T10:00:00Z",
    };
    const orchestrator = {
      id: 42,
      project_id: 10,
      project_name: "KlingKrunk",
      project_path: "/tmp/klingkrunk",
      workflow_id: 1,
      workflow_name: "Default",
      agent_id: "claude",
      agent_model: "sonnet",
      issue_provider: "github",
      issue_repo: "org/repo",
      parent_issue_key: "#200",
      parent_issue_summary: "Parent Feature",
      parent_issue_status: "open",
      parent_issue_priority: null,
      parent_issue_type: null,
      parent_issue_assignee: null,
      parent_issue_description: "",
      parent_issue_url: null,
      status: "running",
      error: null,
      archived_at: null,
      subtasks: [],
      updated_at: "2026-11-28T10:00:00Z",
      created_at: "2026-11-28T10:00:00Z",
    };
    const task = makeTask();
    setupDefaultInvoke({
      tasks: [task],
      projects: [project],
      orchestrators: [orchestrator],
    });

    const featureEvents = [
      "task-step-log",
      "task-step-updated",
      "task-agent-terminal",
      "task-telemetry-updated",
      "task-pr-updated",
      "pr-updated",
      "open-task-pr",
      "open-task-workflow",
      "pr-poll-status",
      "task-created",
      "orchestrator-updated",
    ];

    const firstRender = render(App);
    await waitFor(() => {
      for (const evt of featureEvents) {
        expect(listeners.get(evt)?.size).toBe(1);
      }
    });

    // Switch through Projects -> Project Detail -> Workflows -> Orchestrator -> Task
    await fireEvent.click(screen.getByTestId("projects-see-all"));
    expect(
      await screen.findByRole("heading", { level: 1, name: "Projects" }),
    ).toBeTruthy();

    await fireEvent.click(screen.getByTestId("sidebar-project-item"));
    await fireEvent.click(
      await screen.findByRole("button", { name: /Workflows/i }),
    );
    await fireEvent.click(screen.getByTestId("sidebar-orchestrator-item"));
    expect(await screen.findByTestId("orchestrator-header")).toBeTruthy();

    await fireEvent.click(screen.getByRole("button", { name: /SF-101/i }));
    await flushMicrotasks();

    // Every feature subscription remains singly registered across view switches
    for (const evt of featureEvents) {
      expect(listeners.get(evt)?.size).toBe(1);
    }

    // Unmount (e.g., HMR teardown) removes every registered listener
    firstRender.unmount();
    await flushMicrotasks();
    for (const evt of featureEvents) {
      expect(listeners.get(evt)?.size ?? 0).toBe(0);
    }

    // Remount (HMR reload) re-subscribes once per channel and tears down cleanly again
    const secondRender = render(App);
    await waitFor(() => {
      for (const evt of featureEvents) {
        expect(listeners.get(evt)?.size).toBe(1);
      }
    });

    secondRender.unmount();
    await flushMicrotasks();
    for (const evt of featureEvents) {
      expect(listeners.get(evt)?.size ?? 0).toBe(0);
    }
  });

  it("propagates tasksStore.tasks to ProjectIssuesList and opens an active workflow task via Open Workflow while keeping Run Workflow for unmatched issues", async () => {
    const project = {
      id: 10,
      name: "KlingKrunk",
      path: "/tmp/klingkrunk",
      issue_source: "github",
      github_connector_id: "gh-1",
      created_at: "2026-11-28T10:00:00Z",
    };
    const runningTask = makeTask({
      id: 322,
      project_id: 10,
      project_name: "KlingKrunk",
      issue_provider: "github",
      issue_repo: "acme/klingkrunk",
      issue_key: "#42",
      issue_summary: "Active running workflow issue",
      has_in_progress_step: true,
      archived_at: null,
    });
    setupDefaultInvoke({
      tasks: [runningTask],
      projects: [project],
      stepsByTask: {
        322: [makeStep({ task_id: 322, status: "in_progress" })],
      },
    });

    const baseImpl = invokeMock.getMockImplementation();
    invokeMock.mockImplementation(async (cmd, args) => {
      if (cmd === "list_github_accounts") {
        return [{ id: "gh-1", status: "connected", account_name: "octocat" }];
      }
      if (cmd === "detect_project_github_repo") {
        return ["acme", "klingkrunk"];
      }
      if (cmd === "search_github_issues") {
        return [
          {
            key: "#42",
            number: 42,
            repo: "acme/klingkrunk",
            summary: "Active running workflow issue",
            status: "In progress",
            assignee: "octocat",
            labels: [],
            url: "https://github.com/acme/klingkrunk/issues/42",
          },
          {
            key: "#43",
            number: 43,
            repo: "acme/klingkrunk",
            summary: "Unstarted issue",
            status: "open",
            assignee: null,
            labels: [],
            url: "https://github.com/acme/klingkrunk/issues/43",
          },
        ];
      }
      return baseImpl?.(cmd, args);
    });

    render(App);

    const projectBtn = await screen.findByRole("button", {
      name: "KlingKrunk",
    });
    await fireEvent.click(projectBtn);

    const projectPage = await screen.findByTestId("project-page");
    await fireEvent.click(
      within(projectPage).getByRole("tab", { name: "Issues" }),
    );

    const rows =
      await within(projectPage).findAllByTestId("project-issue-item");
    expect(rows).toHaveLength(2);

    const openBtn = within(rows[0]).getByRole("button", {
      name: "Open Workflow",
    });
    expect(openBtn).toBeTruthy();
    expect(
      within(rows[0]).queryByRole("button", { name: "Run Workflow" }),
    ).toBeNull();
    expect(
      within(rows[1]).getByRole("button", { name: "Run Workflow" }),
    ).toBeTruthy();

    await fireEvent.click(openBtn);
    await waitFor(() => {
      expect(
        screen.getByRole("heading", {
          level: 1,
          name: "Active running workflow issue",
        }),
      ).toBeTruthy();
    });
  });
});
