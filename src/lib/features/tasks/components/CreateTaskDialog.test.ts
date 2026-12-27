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
  within,
} from "@testing-library/svelte";
import { tick, type ComponentProps } from "svelte";
import type {
  GithubAccountStatus,
  LlmModelInfo,
} from "$lib/features/connectors";
import type { Project } from "$lib/features/projects";

const apiMocks = vi.hoisted(() => ({
  listProjectWorkflows: vi.fn(),
  detectProjectGithubRepo: vi.fn(),
  fetchProjectOrigin: vi.fn(),
  getGitInfo: vi.fn(),
  listProjectLocalBranches: vi.fn(),
  listProjectRemoteBranches: vi.fn(),
  searchAtlassianIssues: vi.fn(),
  getAtlassianIssue: vi.fn(),
  searchGithubIssues: vi.fn(),
  getGithubIssue: vi.fn(),
  generateBranchTitle: vi.fn(),
  createTask: vi.fn(),
}));

vi.mock("$lib/features/workflows", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("$lib/features/workflows")>();
  return {
    ...actual,
    listProjectWorkflows: apiMocks.listProjectWorkflows,
  };
});

vi.mock("$lib/features/projects", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("$lib/features/projects")>();
  return {
    ...actual,
    detectProjectGithubRepo: apiMocks.detectProjectGithubRepo,
    fetchProjectOrigin: apiMocks.fetchProjectOrigin,
    getGitInfo: apiMocks.getGitInfo,
    listProjectLocalBranches: apiMocks.listProjectLocalBranches,
    listProjectRemoteBranches: apiMocks.listProjectRemoteBranches,
  };
});

vi.mock("$lib/features/connectors", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("$lib/features/connectors")>();
  return {
    ...actual,
    searchAtlassianIssues: apiMocks.searchAtlassianIssues,
    getAtlassianIssue: apiMocks.getAtlassianIssue,
    searchGithubIssues: apiMocks.searchGithubIssues,
    getGithubIssue: apiMocks.getGithubIssue,
    generateBranchTitle: apiMocks.generateBranchTitle,
  };
});

vi.mock("../api.js", () => ({
  createTask: apiMocks.createTask,
}));

import CreateTaskDialog, {
  type CreateTaskDialogPrefill,
} from "./CreateTaskDialog.svelte";

function createDeferred<T = unknown>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushUi(rounds = 4) {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
    await tick();
  }
}

beforeAll(() => {
  if (typeof HTMLDialogElement !== "undefined") {
    HTMLDialogElement.prototype.showModal ??= function showModal() {
      this.open = true;
    };
    HTMLDialogElement.prototype.close ??= function close() {
      this.open = false;
      this.dispatchEvent(new Event("close"));
    };
  }
});

beforeEach(() => {
  vi.clearAllMocks();
  apiMocks.listProjectWorkflows.mockResolvedValue([]);
  apiMocks.detectProjectGithubRepo.mockResolvedValue(null);
  apiMocks.fetchProjectOrigin.mockResolvedValue(null);
  apiMocks.getGitInfo.mockResolvedValue({
    is_repo: true,
    branch: "main",
    is_detached: false,
  });
  apiMocks.listProjectLocalBranches.mockResolvedValue(["main"]);
  apiMocks.listProjectRemoteBranches.mockResolvedValue(["main"]);
  apiMocks.searchAtlassianIssues.mockResolvedValue([]);
  apiMocks.getAtlassianIssue.mockResolvedValue(null);
  apiMocks.searchGithubIssues.mockResolvedValue([]);
  apiMocks.getGithubIssue.mockResolvedValue(null);
  apiMocks.generateBranchTitle.mockResolvedValue("ai-slug");
  apiMocks.createTask.mockResolvedValue({ id: 999 });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const defaultProjects: Project[] = [
  {
    id: 1,
    name: "Alpha",
    path: "/tmp/Alpha",
    issue_source: "jira",
    github_connector_id: "gh-1",
    slack_connector_id: null,
    updated_at: "2026-12-01T00:00:00Z",
    created_at: "2026-12-01T00:00:00Z",
  },
  {
    id: 2,
    name: "Beta",
    path: "/tmp/Beta",
    issue_source: "github",
    github_connector_id: null,
    slack_connector_id: null,
    updated_at: "2026-12-01T00:00:00Z",
    created_at: "2026-12-01T00:00:00Z",
  },
];

type CreateTaskDialogProps = ComponentProps<typeof CreateTaskDialog>;

function baseProps(
  overrides: Partial<CreateTaskDialogProps> = {},
): CreateTaskDialogProps {
  return {
    open: true,
    projects: defaultProjects,
    connectorStatus: { status: "connected" },
    githubAccounts: [
      { id: "gh-1", status: "connected", account_name: "acc1" },
      { id: "gh-2", status: "connected", account_name: "acc2" },
    ] as unknown as GithubAccountStatus[],
    llmModels: [{ id: "m1", status: "installed" }] as unknown as LlmModelInfo[],
    onOpenConnectors: vi.fn(),
    onOpenLlmSettings: vi.fn(),
    onAddProject: vi.fn(),
    onCreated: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
}

function makeTestWorkflow(overrides: {
  id: number;
  name: string;
  is_default: boolean;
  branch_template: string;
  base_branch?: string | null;
  steps?: Array<{ id: number; label: string; command: string }>;
}) {
  const steps = overrides.steps ?? [];
  const nodes = [
    {
      id: 1,
      workflow_id: overrides.id,
      node_key: "start",
      node_type: "start",
      label: null,
      command: "",
      loop_group_key: null,
      start_config: {},
      end_config: null,
    },
    ...steps.map((s, idx) => ({
      id: s.id,
      workflow_id: overrides.id,
      node_key: `step_${idx + 1}`,
      node_type: "script",
      label: s.label,
      command: s.command,
      loop_group_key: null,
      start_config: null,
      end_config: null,
    })),
    {
      id: 999,
      workflow_id: overrides.id,
      node_key: "end",
      node_type: "end",
      label: null,
      command: "",
      loop_group_key: null,
      start_config: null,
      end_config: {},
    },
  ];
  const edges = [];
  let prev = "start";
  for (let i = 0; i < steps.length; i += 1) {
    const key = `step_${i + 1}`;
    edges.push({
      id: i + 1,
      workflow_id: overrides.id,
      source_node_key: prev,
      event: "completed",
      target_node_key: key,
      edge_order: i + 1,
    });
    prev = key;
  }
  edges.push({
    id: steps.length + 1,
    workflow_id: overrides.id,
    source_node_key: prev,
    event: "completed",
    target_node_key: "end",
    edge_order: steps.length + 1,
  });
  return {
    id: overrides.id,
    project_id: 1,
    name: overrides.name,
    is_default: overrides.is_default,
    branch_template: overrides.branch_template,
    base_branch: overrides.base_branch ?? null,
    nodes,
    edges,
    loop_groups: [],
    updated_at: "",
    created_at: "",
  };
}

describe("CreateTaskDialog", () => {
  it("completes full 2-step Jira wizard including inline + Add project and creates task", async () => {
    const wf = makeTestWorkflow({
      id: 10,
      name: "Default Flow",
      is_default: true,
      branch_template: "feat/{key}-{title}",
      base_branch: "main",
      steps: [{ id: 1, label: "Build", command: "pnpm build" }],
    });
    apiMocks.listProjectWorkflows.mockResolvedValue([wf]);
    apiMocks.searchAtlassianIssues.mockResolvedValue([
      {
        key: "SF-42",
        summary: "Add tests",
        status: "To Do",
        issue_type: "Task",
      },
    ]);
    apiMocks.getAtlassianIssue.mockResolvedValue({
      key: "SF-42",
      summary: "Add tests",
      status: "In Progress",
      priority: "High",
      issue_type: "Task",
      assignee: "ada",
      description: "Full description",
      url: "https://jira.example/SF-42",
    });

    const addedProject: Project = {
      id: 3,
      name: "Gamma",
      path: "/tmp/Gamma",
      issue_source: "jira",
      github_connector_id: null,
      slack_connector_id: null,
      updated_at: "2026-12-01T00:00:00Z",
      created_at: "2026-12-01T00:00:00Z",
    };
    let rerenderFn:
      ((props: Partial<CreateTaskDialogProps>) => Promise<void>) | null = null;
    const onAddProject = vi.fn(async () => {
      await rerenderFn?.(
        baseProps({
          projects: [...defaultProjects, addedProject],
          onAddProject,
          onCreated,
          onClose,
        }),
      );
      return addedProject;
    });
    const onCreated = vi.fn();
    const onClose = vi.fn();

    const { rerender } = render(CreateTaskDialog, {
      props: baseProps({ onAddProject, onCreated, onClose }),
    });
    rerenderFn = rerender;
    await flushUi();

    expect(
      screen.getByRole("heading", { name: "New Task — Select Task" }),
    ).toBeTruthy();

    // Add project inline -> projects updates before return, selecting Gamma
    await fireEvent.click(
      screen.getByRole("button", { name: "+ Add project" }),
    );
    await flushUi();
    expect(onAddProject).toHaveBeenCalledTimes(1);
    expect(apiMocks.searchAtlassianIssues).toHaveBeenCalledWith(
      "assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC",
      25,
    );

    const nextBtn = screen.getByRole("button", { name: "Next" });
    expect(nextBtn.hasAttribute("disabled")).toBe(true);

    // Step 1 -> Step 2 (Select Workflow) after selecting issue
    await fireEvent.click(screen.getByRole("button", { name: /SF-42/ }));
    expect(nextBtn.hasAttribute("disabled")).toBe(false);
    await fireEvent.click(nextBtn);
    await flushUi();

    expect(
      screen.getByRole("heading", { name: "New Task — Select Workflow" }),
    ).toBeTruthy();
    expect(screen.getByLabelText("Workflow")).toBeTruthy();
    expect(screen.getByText("Worktree (main)")).toBeTruthy();
    expect(screen.getByText("Build")).toBeTruthy();

    const branchInput = screen.getByLabelText(
      /Branch & Worktree Name/,
    ) as HTMLInputElement;
    expect(branchInput.value).toBe("feat/SF-42-add-tests");
    expect(
      screen.getByText("~/.sfapp/worktrees/Gamma/feat-SF-42-add-tests"),
    ).toBeTruthy();

    await fireEvent.click(screen.getByRole("button", { name: "Create Task" }));
    await flushUi();

    expect(apiMocks.createTask).toHaveBeenCalledWith({
      projectId: 3,
      issueProvider: "jira",
      issueRepo: null,
      issueKey: "SF-42",
      issueSummary: "Add tests",
      issueStatus: "In Progress",
      issuePriority: "High",
      issueType: "Task",
      issueAssignee: "ada",
      issueDescription: "Full description",
      issueUrl: "https://jira.example/SF-42",
      worktreeName: "feat/SF-42-add-tests",
      additionalContext: null,
      workflowId: 10,
      baseBranch: "main",
    });
    expect(onCreated).toHaveBeenCalledWith({ id: 999 });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("guards against stale project switches, provider search races, and clears AI spinner on manual edit", async () => {
    const p1Wf = createDeferred();
    const p1Repo = createDeferred();
    apiMocks.listProjectWorkflows
      .mockReturnValueOnce(p1Wf.promise)
      .mockResolvedValueOnce([
        {
          id: 20,
          name: "AI Flow",
          is_default: true,
          branch_template: "fix/{key}-{ai-title}",
          steps: [],
        },
      ]);
    apiMocks.detectProjectGithubRepo
      .mockReturnValueOnce(p1Repo.promise)
      .mockResolvedValueOnce(["org", "beta"]);

    const jiraDeferred = createDeferred();
    apiMocks.searchAtlassianIssues.mockReturnValue(jiraDeferred.promise);
    const ghDeferred = createDeferred();
    apiMocks.searchGithubIssues.mockReturnValueOnce(ghDeferred.promise);
    const aiDeferred = createDeferred();
    apiMocks.generateBranchTitle.mockReturnValue(aiDeferred.promise);

    render(CreateTaskDialog, { props: baseProps() });
    await flushUi();

    // Rapid switch Alpha (jira) -> Beta (github) on Step 1 before Alpha fetches resolve
    const projectSelect = screen.getByLabelText("Project");
    await fireEvent.change(projectSelect, { target: { value: "2" } });
    await flushUi();

    // Late Alpha resolutions must be ignored
    p1Wf.resolve([
      { id: 99, name: "Stale Alpha Flow", is_default: true, steps: [] },
    ]);
    p1Repo.resolve(["stale", "alpha"]);
    await flushUi();

    expect(screen.queryByRole("button", { name: "Atlassian Jira" })).toBeNull();
    expect(screen.queryByRole("button", { name: "GitHub Issues" })).toBeNull();
    expect(screen.getByTestId("issue-source-display").textContent).toContain(
      "GitHub Issues",
    );

    // Resolve GitHub search
    ghDeferred.resolve([
      {
        key: "#7",
        number: 7,
        summary: "Fix race",
        status: "open",
      },
    ]);
    await flushUi();
    expect(screen.getByText("#7")).toBeTruthy();

    // Late Jira results must not overwrite GitHub list
    jiraDeferred.resolve([{ key: "OLD-1", summary: "Late Jira" }]);
    await flushUi();
    expect(screen.queryByText("OLD-1")).toBeNull();
    expect(screen.getByText("#7")).toBeTruthy();

    // Step 2: AI Flow selected (not stale Alpha), {ai-title} spinner starts, manual edit cancels spinner immediately & ignores late slug
    await fireEvent.click(screen.getByRole("button", { name: /#7/ }));
    await fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await flushUi();

    expect(screen.queryByText(/Stale Alpha Flow/)).toBeNull();
    expect((screen.getByLabelText("Workflow") as HTMLSelectElement).value).toBe(
      "20",
    );
    expect(screen.getByText("Generating AI branch title...")).toBeTruthy();
    const branchInput = screen.getByLabelText(
      /Branch & Worktree Name/,
    ) as HTMLInputElement;
    await fireEvent.input(branchInput, {
      target: { value: "custom/my-branch" },
    });
    await flushUi();

    expect(screen.queryByText("Generating AI branch title...")).toBeNull();
    aiDeferred.resolve("late-ai-slug");
    await flushUi();
    expect(branchInput.value).toBe("custom/my-branch");
  });

  it("prevents double-submit, surfaces create errors, and handles settings link callbacks", async () => {
    const taskCreateDeferred = createDeferred();
    apiMocks.listProjectWorkflows.mockResolvedValue([
      {
        id: 11,
        name: "AI Flow",
        is_default: true,
        branch_template: "{key}-{ai-title}",
        steps: [],
      },
    ]);
    apiMocks.searchAtlassianIssues.mockResolvedValue([
      { key: "SF-1", summary: "Issue 1" },
    ]);
    apiMocks.createTask.mockReturnValueOnce(taskCreateDeferred.promise);

    const onOpenLlmSettings = vi.fn();
    const onOpenConnectors = vi.fn();
    const onClose = vi.fn();

    const { rerender } = render(CreateTaskDialog, {
      props: baseProps({
        llmModels: [],
        onOpenLlmSettings,
        onOpenConnectors,
        onClose,
      }),
    });
    await flushUi();

    await fireEvent.click(screen.getByRole("button", { name: /SF-1/ }));
    await fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await flushUi();

    // Open LLMs button does not close dialog
    await fireEvent.click(screen.getByRole("button", { name: "Open LLMs" }));
    expect(onOpenLlmSettings).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    // Double-click Create Task -> only 1 IPC call
    const createBtn = screen.getByRole("button", { name: "Create Task" });
    await fireEvent.click(createBtn);
    await fireEvent.click(createBtn);
    await flushUi();
    expect(apiMocks.createTask).toHaveBeenCalledTimes(1);

    taskCreateDeferred.reject(new Error("branch exists"));
    await flushUi();
    expect(screen.getByText(/branch exists/)).toBeTruthy();

    // Disconnected connector CTA on Step 1 calls onClose + onOpenConnectors
    await rerender(
      baseProps({
        connectorStatus: { status: "disconnected" },
        githubAccounts: [],
        onOpenConnectors,
        onClose,
      }),
    );
    await flushUi();
    await fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await flushUi();
    await fireEvent.click(
      screen.getByRole("button", { name: "Open Connector Settings" }),
    );
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onOpenConnectors).toHaveBeenCalledTimes(1);
  });

  it("calls generateBranchTitle once on Step 2 when issue detail resolves non-null on {ai-title} and resets creating on programmatic close", async () => {
    apiMocks.listProjectWorkflows.mockResolvedValue([
      {
        id: 30,
        name: "AI Flow",
        is_default: true,
        branch_template: "feat/{key}-{ai-title}",
        steps: [],
      },
    ]);
    apiMocks.searchAtlassianIssues.mockResolvedValue([
      { key: "SF-50", summary: "Cache bug" },
    ]);
    apiMocks.getAtlassianIssue.mockResolvedValue({
      key: "SF-50",
      summary: "Cache bug",
      description: "Full detail triggers onDetailCached",
    });
    apiMocks.generateBranchTitle.mockResolvedValue("fix-cache-loop");

    const createDeferredPending = createDeferred();
    apiMocks.createTask.mockReturnValueOnce(createDeferredPending.promise);

    const { rerender } = render(CreateTaskDialog, {
      props: baseProps(),
    });
    await flushUi();

    await fireEvent.click(screen.getByRole("button", { name: /SF-50/ }));
    await flushUi();
    // AI title generation must wait until Step 2
    expect(apiMocks.generateBranchTitle).not.toHaveBeenCalled();

    await fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await flushUi();

    expect(apiMocks.getAtlassianIssue).toHaveBeenCalledTimes(1);
    expect(apiMocks.generateBranchTitle).toHaveBeenCalledTimes(1);
    expect(apiMocks.generateBranchTitle).toHaveBeenCalledWith(
      "Cache bug",
      "Full detail triggers onDetailCached",
    );
    const branchInput = screen.getByLabelText(
      /Branch & Worktree Name/,
    ) as HTMLInputElement;
    expect(branchInput.value).toBe("feat/SF-50-fix-cache-loop");

    // Start createTask, programmatically close (open: false) mid-flight, then reopen
    await fireEvent.click(screen.getByRole("button", { name: "Create Task" }));
    await flushUi();
    expect(
      screen.getByRole("button", { name: "Creating Task..." }),
    ).toBeTruthy();

    await rerender(baseProps({ open: false }));
    await flushUi();
    await rerender(baseProps({ open: true }));
    await flushUi();

    // Reopened dialog must not be stuck in creating state on Step 1 or Step 2
    expect(screen.getByLabelText("Project").hasAttribute("disabled")).toBe(
      false,
    );
    await fireEvent.click(screen.getByRole("button", { name: /SF-50/ }));
    await fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await flushUi();

    expect(
      screen.queryByRole("button", { name: "Creating Task..." }),
    ).toBeNull();
    expect(screen.getByRole("button", { name: "Create Task" })).toBeTruthy();
  });

  it("blocks closing via Close/Cancel/Escape while creating is in progress and delivers onCreated on completion", async () => {
    apiMocks.listProjectWorkflows.mockResolvedValue([
      {
        id: 10,
        name: "Default Flow",
        is_default: true,
        branch_template: "feat/{key}-{title}",
        steps: [],
      },
    ]);
    apiMocks.searchAtlassianIssues.mockResolvedValue([
      { key: "SF-88", summary: "Protect close race" },
    ]);

    const createDeferredPending = createDeferred();
    apiMocks.createTask.mockReturnValueOnce(createDeferredPending.promise);

    const onCreated = vi.fn();
    const onClose = vi.fn();

    render(CreateTaskDialog, {
      props: baseProps({ onCreated, onClose }),
    });
    await flushUi();

    await fireEvent.click(screen.getByRole("button", { name: /SF-88/ }));
    await fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await flushUi();

    await fireEvent.click(screen.getByRole("button", { name: "Create Task" }));
    await flushUi();

    const closeBtn = screen.getByRole("button", { name: "Close dialog" });
    const cancelBtn = screen.getByRole("button", { name: "Cancel" });
    const backBtn = screen.getByRole("button", { name: "Back" });
    expect(closeBtn.hasAttribute("disabled")).toBe(true);
    expect(cancelBtn.hasAttribute("disabled")).toBe(true);
    expect(backBtn.hasAttribute("disabled")).toBe(true);

    // Attempting close/cancel/Escape while creating must not close or drop dialogEpoch
    const dialog = screen.getByRole("dialog");
    expect(dialog.getAttribute("closedby")).toBe("none");
    await fireEvent.click(closeBtn);
    await fireEvent.click(cancelBtn);
    await fireEvent(dialog, new Event("cancel", { cancelable: true }));
    await fireEvent(dialog, new Event("close"));
    await flushUi();

    expect(onClose).not.toHaveBeenCalled();

    createDeferredPending.resolve({ id: 8801, issue_key: "SF-88" });
    await flushUi();

    expect(onCreated).toHaveBeenCalledTimes(1);
    expect(onCreated).toHaveBeenCalledWith({ id: 8801, issue_key: "SF-88" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps Advanced collapsed by default, submits Additional context, and clears it on reset", async () => {
    apiMocks.searchAtlassianIssues.mockResolvedValue([
      { key: "SF-90", summary: "Additional context test" },
    ]);

    const { rerender } = render(CreateTaskDialog, {
      props: baseProps(),
    });
    await flushUi();

    await fireEvent.click(screen.getByRole("button", { name: /SF-90/ }));
    await fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await flushUi();

    const advancedToggle = screen.getByRole("button", { name: "Advanced" });
    expect(advancedToggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByLabelText(/Additional context/i)).toBeNull();

    await fireEvent.click(advancedToggle);
    expect(advancedToggle.getAttribute("aria-expanded")).toBe("true");
    const contextTextarea = screen.getByLabelText(
      /Additional context/i,
    ) as HTMLTextAreaElement;
    await fireEvent.input(contextTextarea, {
      target: { value: "  Keep backwards compatibility  " },
    });
    expect(contextTextarea.value).toBe("  Keep backwards compatibility  ");

    // Cancel/close resets Advanced state and clears Additional context when reopened
    await fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await flushUi();
    await rerender(baseProps({ open: false }));
    await flushUi();
    await rerender(baseProps({ open: true }));
    await flushUi();

    await fireEvent.click(screen.getByRole("button", { name: /SF-90/ }));
    await fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await flushUi();

    const reopenedToggle = screen.getByRole("button", { name: "Advanced" });
    expect(reopenedToggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByLabelText(/Additional context/i)).toBeNull();

    await fireEvent.click(reopenedToggle);
    const clearedTextarea = screen.getByLabelText(
      /Additional context/i,
    ) as HTMLTextAreaElement;
    expect(clearedTextarea.value).toBe("");

    await fireEvent.input(clearedTextarea, {
      target: { value: "Focus on retry backoff" },
    });
    await fireEvent.click(screen.getByRole("button", { name: "Create Task" }));
    await flushUi();

    expect(apiMocks.createTask).toHaveBeenCalledWith(
      expect.objectContaining({
        issueKey: "SF-90",
        additionalContext: "Focus on retry backoff",
      }),
    );
  });

  it("filters Step 1 to the selected project issue source, updates on project change, and keeps disconnected source active", async () => {
    apiMocks.detectProjectGithubRepo.mockResolvedValue(["acme", "beta"]);
    apiMocks.searchAtlassianIssues.mockResolvedValue([
      { key: "JIRA-1", summary: "Jira issue" },
    ]);
    apiMocks.searchGithubIssues.mockResolvedValue([
      { key: "#12", number: 12, summary: "GitHub issue" },
    ]);

    // 1) Jira project with Atlassian disconnected & GitHub connected -> stays on Jira prompt
    const { rerender } = render(CreateTaskDialog, {
      props: baseProps({
        connectorStatus: { status: "disconnected" },
      }),
    });
    await flushUi();

    expect(screen.getByTestId("issue-source-display").textContent).toContain(
      "Atlassian Jira",
    );
    expect(screen.queryByText(/GitHub Issues/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Atlassian Jira" })).toBeNull();
    expect(screen.queryByRole("button", { name: "GitHub Issues" })).toBeNull();
    expect(screen.getByText("Atlassian MCP v2 is not connected")).toBeTruthy();
    expect(apiMocks.searchGithubIssues).not.toHaveBeenCalled();

    // 2) Switch to GitHub project (Beta) when GitHub is disconnected & Atlassian is connected -> stays on GitHub prompt
    await rerender(
      baseProps({
        connectorStatus: { status: "disconnected" },
        githubAccounts: [],
      }),
    );
    await flushUi();
    await fireEvent.change(screen.getByLabelText("Project"), {
      target: { value: "2" },
    });
    await rerender(
      baseProps({
        connectorStatus: { status: "connected" },
        githubAccounts: [],
      }),
    );
    await flushUi();

    expect(screen.getByTestId("issue-source-display").textContent).toContain(
      "GitHub Issues",
    );
    expect(screen.queryByText(/Atlassian Jira/)).toBeNull();
    expect(screen.getByText("No GitHub account connected")).toBeTruthy();
    expect(apiMocks.searchAtlassianIssues).not.toHaveBeenCalled();

    // 3) Connect both connectors -> Beta loads GitHub issues; switching back to Alpha resets & loads Jira issues
    await rerender(baseProps());
    await flushUi();
    expect(screen.getByText("#12")).toBeTruthy();
    expect(screen.queryByText("JIRA-1")).toBeNull();

    await fireEvent.change(screen.getByLabelText("Project"), {
      target: { value: "1" },
    });
    await flushUi();

    expect(screen.getByTestId("issue-source-display").textContent).toContain(
      "Atlassian Jira",
    );
    expect(screen.getByText("JIRA-1")).toBeTruthy();
    expect(screen.queryByText("#12")).toBeNull();
  });

  it("shows empty project notice on Step 1 and updates branch template & AI title when changing workflow on Step 2", async () => {
    apiMocks.listProjectWorkflows.mockResolvedValue([
      makeTestWorkflow({
        id: 1,
        name: "Default Flow",
        is_default: true,
        branch_template: "feat/{key}-{title}",
        base_branch: "main",
        steps: [{ id: 10, label: "Lint", command: "pnpm lint" }],
      }),
      makeTestWorkflow({
        id: 2,
        name: "AI Fix Flow",
        is_default: false,
        branch_template: "fix/{key}-{ai-title}",
        base_branch: "develop",
        steps: [{ id: 20, label: "Test", command: "pnpm test" }],
      }),
      makeTestWorkflow({
        id: 3,
        name: "Chore Flow",
        is_default: false,
        branch_template: "chore/{key}-{title}",
        steps: [],
      }),
    ]);
    apiMocks.searchAtlassianIssues.mockResolvedValue([
      { key: "SF-10", summary: "Build UI" },
    ]);
    apiMocks.getAtlassianIssue.mockResolvedValue({
      key: "SF-10",
      summary: "Build UI",
      description: "Two step redesign",
    });
    apiMocks.generateBranchTitle.mockResolvedValue("redesign-wizard");

    const { rerender } = render(CreateTaskDialog, {
      props: baseProps({ projects: [] }),
    });
    await flushUi();

    expect(screen.getByText(/No projects added yet\./)).toBeTruthy();
    expect(screen.queryByTestId("issue-source-display")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Next" }).hasAttribute("disabled"),
    ).toBe(true);

    await rerender(baseProps());
    await flushUi();

    await fireEvent.click(screen.getByRole("button", { name: /SF-10/ }));
    await fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await flushUi();

    const workflowSelect = screen.getByLabelText(
      "Workflow",
    ) as HTMLSelectElement;
    const branchInput = screen.getByLabelText(
      /Branch & Worktree Name/,
    ) as HTMLInputElement;
    expect(workflowSelect.value).toBe("1");
    expect(branchInput.value).toBe("feat/SF-10-build-ui");
    expect(apiMocks.generateBranchTitle).not.toHaveBeenCalled();

    // Manually edit branch, then switch workflow -> template overrides & updates branch
    await fireEvent.input(branchInput, { target: { value: "custom/branch" } });
    await fireEvent.change(workflowSelect, { target: { value: "3" } });
    await flushUi();
    expect(branchInput.value).toBe("chore/SF-10-build-ui");

    // Switch to {ai-title} workflow -> runs AI title generation on Step 2
    await fireEvent.change(workflowSelect, { target: { value: "2" } });
    await flushUi();
    expect(apiMocks.generateBranchTitle).toHaveBeenCalledTimes(1);
    expect(branchInput.value).toBe("fix/SF-10-redesign-wizard");
    expect(screen.getByText("Worktree (main)")).toBeTruthy();

    // Empty branch disables Create Task
    await fireEvent.input(branchInput, { target: { value: "   " } });
    expect(
      screen
        .getByRole("button", { name: "Create Task" })
        .hasAttribute("disabled"),
    ).toBe(true);
  });

  it("opens directly at Step 2 with prefilled GitHub issue, loads workflows, supports edit/switch/submit without returning to Step 1, and resets on close", async () => {
    apiMocks.listProjectWorkflows.mockResolvedValue([
      makeTestWorkflow({
        id: 11,
        name: "Default Feature",
        is_default: true,
        branch_template: "feat/{key}-{title}",
        base_branch: "main",
        steps: [{ id: 1, label: "Test", command: "pnpm test" }],
      }),
      makeTestWorkflow({
        id: 12,
        name: "Bugfix Flow",
        is_default: false,
        branch_template: "fix/{key}-{title}",
        base_branch: "main",
        steps: [],
      }),
    ]);
    apiMocks.detectProjectGithubRepo.mockResolvedValue(["acme", "beta"]);
    apiMocks.getGithubIssue.mockResolvedValue({
      key: "#101",
      number: 101,
      repo: "acme/beta",
      summary: "Fix empty form crash",
      status: "open",
      labels: ["bug"],
      description: "Full GitHub issue body",
      url: "https://github.com/acme/beta/issues/101",
    });

    const onCreated = vi.fn();
    const onClose = vi.fn();

    const prefill: CreateTaskDialogPrefill = {
      projectId: 2,
      issueProvider: "github",
      stepIndex: 1,
      issue: {
        key: "#101",
        number: 101,
        repo: "acme/beta",
        summary: "Fix empty form crash",
        status: "open",
        url: "https://github.com/acme/beta/issues/101",
      },
    };

    // Even if project 2 has issue_source: "jira", prefill preserves GitHub hosting for the created issue
    const projectsWithJiraDefault: Project[] = [
      defaultProjects[0],
      { ...defaultProjects[1], issue_source: "jira" },
    ];

    const { rerender } = render(CreateTaskDialog, {
      props: baseProps({
        projects: projectsWithJiraDefault,
        prefill,
        onCreated,
        onClose,
      }),
    });
    await flushUi();

    expect(
      screen.getByRole("heading", { name: "New Task — Select Workflow" }),
    ).toBeTruthy();
    expect(screen.getByText("#101")).toBeTruthy();
    expect(screen.getByText("Fix empty form crash")).toBeTruthy();
    expect(screen.getByText("github")).toBeTruthy();
    expect(apiMocks.listProjectWorkflows).toHaveBeenCalledWith(2);
    expect(apiMocks.searchGithubIssues).not.toHaveBeenCalled();

    const workflowSelect = screen.getByLabelText(
      "Workflow",
    ) as HTMLSelectElement;
    const branchInput = screen.getByLabelText(
      /Branch & Worktree Name/,
    ) as HTMLInputElement;
    expect(workflowSelect.value).toBe("11");
    expect(branchInput.value).toBe("feat/gh-101-fix-empty-form-crash");

    // Switch workflow -> updates branch from new template
    await fireEvent.change(workflowSelect, { target: { value: "12" } });
    await flushUi();
    expect(branchInput.value).toBe("fix/gh-101-fix-empty-form-crash");

    // Edit branch manually and submit without going back to Step 1
    await fireEvent.input(branchInput, {
      target: { value: "fix/gh-101-custom-name" },
    });
    await fireEvent.click(screen.getByRole("button", { name: "Create Task" }));
    await flushUi();

    expect(apiMocks.createTask).toHaveBeenCalledWith({
      projectId: 2,
      issueProvider: "github",
      issueRepo: "acme/beta",
      issueKey: "#101",
      issueSummary: "Fix empty form crash",
      issueStatus: "open",
      issuePriority: null,
      issueType: null,
      issueAssignee: null,
      issueDescription: "Full GitHub issue body",
      issueUrl: "https://github.com/acme/beta/issues/101",
      worktreeName: "fix/gh-101-custom-name",
      additionalContext: null,
      workflowId: 12,
      baseBranch: "main",
    });
    expect(onCreated).toHaveBeenCalledWith({ id: 999 });
    expect(onClose).toHaveBeenCalledTimes(1);

    // Reopen normally without prefill -> resets and starts at Step 1
    await rerender(
      baseProps({
        open: false,
        projects: projectsWithJiraDefault,
        prefill: null,
        onCreated,
        onClose,
      }),
    );
    await flushUi();
    await rerender(
      baseProps({
        open: true,
        projects: projectsWithJiraDefault,
        prefill: null,
        onCreated,
        onClose,
      }),
    );
    await flushUi();

    expect(
      screen.getByRole("heading", { name: "New Task — Select Task" }),
    ).toBeTruthy();
    expect((screen.getByLabelText("Project") as HTMLSelectElement).value).toBe(
      "1",
    );
  });

  it("resets preselected Step 2 state when cancelled via Cancel button", async () => {
    apiMocks.listProjectWorkflows.mockResolvedValue([
      {
        id: 11,
        name: "Default Feature",
        is_default: true,
        branch_template: "feat/{key}-{title}",
        steps: [],
      },
    ]);

    const onClose = vi.fn();
    const { rerender } = render(CreateTaskDialog, {
      props: baseProps({
        prefill: {
          projectId: 2,
          issueProvider: "github",
          stepIndex: 1,
          issue: {
            key: "#202",
            number: 202,
            repo: "acme/beta",
            summary: "Cancelled issue",
            status: "open",
            url: "https://github.com/acme/beta/issues/202",
          },
        },
        onClose,
      }),
    });
    await flushUi();

    expect(
      screen.getByRole("heading", { name: "New Task — Select Workflow" }),
    ).toBeTruthy();

    await fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await flushUi();
    expect(onClose).toHaveBeenCalledTimes(1);

    await rerender(baseProps({ open: false, prefill: null, onClose }));
    await flushUi();
    await rerender(baseProps({ open: true, prefill: null, onClose }));
    await flushUi();

    expect(
      screen.getByRole("heading", { name: "New Task — Select Task" }),
    ).toBeTruthy();
  });

  it("preserves the prefilled GitHub issue repo when it differs from the project's detected git remote", async () => {
    apiMocks.listProjectWorkflows.mockResolvedValue([
      {
        id: 11,
        name: "Default Feature",
        is_default: true,
        branch_template: "feat/{key}-{title}",
        steps: [],
      },
    ]);
    apiMocks.detectProjectGithubRepo.mockResolvedValue(["acme", "beta"]);
    apiMocks.getGithubIssue.mockResolvedValue({
      key: "#303",
      number: 303,
      repo: "other-org/external-tracker",
      summary: "Tracked in external repo",
      status: "open",
      labels: [],
      description: "Body from external repo",
      url: "https://github.com/other-org/external-tracker/issues/303",
    });

    const onCreated = vi.fn();
    const onClose = vi.fn();

    render(CreateTaskDialog, {
      props: baseProps({
        prefill: {
          projectId: 2,
          issueProvider: "github",
          stepIndex: 1,
          issue: {
            key: "#303",
            number: 303,
            repo: "other-org/external-tracker",
            summary: "Tracked in external repo",
            status: "open",
            url: "https://github.com/other-org/external-tracker/issues/303",
          },
        },
        onCreated,
        onClose,
      }),
    });
    await flushUi();

    await fireEvent.click(screen.getByRole("button", { name: "Create Task" }));
    await flushUi();

    expect(apiMocks.getGithubIssue).toHaveBeenCalledWith(
      expect.objectContaining({
        owner: "other-org",
        repo: "external-tracker",
        issueNumber: 303,
      }),
    );
    expect(apiMocks.createTask).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: 2,
        issueProvider: "github",
        issueRepo: "other-org/external-tracker",
        issueKey: "#303",
      }),
    );
  });

  it("defaults base branch to current local branch, loads local and origin/ branches on selector click, and handles load errors", async () => {
    const fetchOrder: string[] = [];
    const fetchDeferred = createDeferred();
    apiMocks.fetchProjectOrigin.mockImplementation((projectId: number) => {
      fetchOrder.push(`fetch:${projectId}`);
      if (projectId === 1) return fetchDeferred.promise;
      return Promise.reject(new Error("remote unreachable"));
    });
    apiMocks.listProjectLocalBranches.mockImplementation(
      async (projectId: number) => {
        fetchOrder.push(`local:${projectId}`);
        return projectId === 1
          ? ["main", "feature/current"]
          : ["feature/local", "main"];
      },
    );
    apiMocks.listProjectRemoteBranches.mockImplementation(
      async (projectId: number) => {
        fetchOrder.push(`remote:${projectId}`);
        return projectId === 1 ? ["main", "develop"] : [];
      },
    );
    apiMocks.getGitInfo.mockImplementation(async (path: string) => ({
      is_repo: true,
      branch: path === "/tmp/Alpha" ? "feature/current" : "feature/local",
      is_detached: false,
    }));
    apiMocks.listProjectWorkflows.mockResolvedValue([
      {
        id: 1,
        name: "Default Flow",
        is_default: true,
        branch_template: "feat/{key}-{title}",
        base_branch: "ignored-workflow-base",
        steps: [],
      },
    ]);
    apiMocks.searchAtlassianIssues.mockResolvedValue([
      { key: "SF-200", summary: "Branch selector test" },
    ]);
    apiMocks.searchGithubIssues.mockResolvedValue([
      { key: "#200", number: 200, summary: "Fallback local test" },
    ]);
    apiMocks.detectProjectGithubRepo.mockResolvedValue(["acme", "beta"]);

    render(CreateTaskDialog, { props: baseProps() });
    await flushUi();

    // Does not load branches eagerly before clicking the selector
    expect(apiMocks.getGitInfo).toHaveBeenCalledWith("/tmp/Alpha");
    expect(apiMocks.fetchProjectOrigin).not.toHaveBeenCalled();
    expect(apiMocks.listProjectLocalBranches).not.toHaveBeenCalled();
    expect(apiMocks.listProjectRemoteBranches).not.toHaveBeenCalled();

    await fireEvent.click(screen.getByRole("button", { name: /SF-200/ }));
    await fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await flushUi();

    // Defaults to current local branch and displays it in the workflow badge
    const selectorTrigger = screen.getByTestId("task-base-branch-trigger");
    expect(selectorTrigger.textContent).toContain("feature/current");
    expect(screen.getByText("Worktree (feature/current)")).toBeTruthy();

    // Clicking selector starts loading branches and shows loading indicator
    await fireEvent.click(selectorTrigger);
    await flushUi(1);
    expect(
      screen.getByTestId("task-base-branch-loading").textContent,
    ).toContain("Loading branches...");
    expect(apiMocks.listProjectLocalBranches).toHaveBeenCalledWith(1);
    expect(apiMocks.fetchProjectOrigin).toHaveBeenCalledWith(1);
    expect(apiMocks.listProjectRemoteBranches).not.toHaveBeenCalled();

    fetchDeferred.resolve(null);
    await flushUi();
    expect(fetchOrder).toEqual(["local:1", "fetch:1", "remote:1"]);
    expect(screen.queryByTestId("task-base-branch-loading")).toBeNull();
    expect(screen.getByRole("option", { name: "origin/develop" })).toBeTruthy();

    // Switch project -> clears previous branches and handles fetch error on click
    await fireEvent.click(screen.getByRole("button", { name: "Back" }));
    await fireEvent.change(screen.getByLabelText("Project"), {
      target: { value: "2" },
    });
    await flushUi();
    expect(apiMocks.getGitInfo).toHaveBeenCalledWith("/tmp/Beta");

    await fireEvent.click(screen.getByRole("button", { name: /#200/ }));
    await fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await flushUi();

    expect(
      screen.getByTestId("task-base-branch-trigger").textContent,
    ).toContain("feature/local");

    await fireEvent.click(screen.getByTestId("task-base-branch-trigger"));
    await flushUi();

    expect(screen.getByTestId("task-base-branch-error").textContent).toContain(
      "Failed to fetch origin branches: remote unreachable",
    );
    // Local branches are still selectable even when origin fetch fails
    expect(screen.getByRole("option", { name: "feature/local" })).toBeTruthy();

    await fireEvent.click(screen.getByRole("button", { name: "Create Task" }));
    await flushUi();
    expect(apiMocks.createTask).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: 2,
        baseBranch: "feature/local",
      }),
    );
  });

  it("filters local and origin/ branches, preserves selection across workflow switches, handles detached HEAD and backend validation errors", async () => {
    apiMocks.listProjectWorkflows.mockResolvedValue([
      {
        id: 1,
        name: "Default Flow",
        is_default: true,
        branch_template: "feat/{key}-{title}",
        base_branch: "main",
        steps: [],
      },
      {
        id: 2,
        name: "Develop Flow",
        is_default: false,
        branch_template: "fix/{key}-{title}",
        base_branch: "develop",
        steps: [],
      },
    ]);
    apiMocks.getGitInfo.mockResolvedValue({
      is_repo: true,
      branch: "feature/current",
      is_detached: false,
    });
    apiMocks.listProjectLocalBranches.mockResolvedValue([
      "feature/current",
      "main",
    ]);
    apiMocks.listProjectRemoteBranches.mockResolvedValue([
      "feature/current",
      "develop",
      "release/v9",
    ]);
    apiMocks.searchAtlassianIssues.mockResolvedValue([
      { key: "SF-300", summary: "Branch selector filter flow" },
    ]);

    const { rerender } = render(CreateTaskDialog, { props: baseProps() });
    await flushUi();

    await fireEvent.click(screen.getByRole("button", { name: /SF-300/ }));
    await fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await flushUi();

    await fireEvent.click(screen.getByTestId("task-base-branch-trigger"));
    await flushUi();

    const searchInput = screen.getByTestId("task-base-branch-search");
    await fireEvent.input(searchInput, { target: { value: "origin/dev" } });
    const filtered = within(
      screen.getByTestId("task-base-branch-panel"),
    ).getAllByRole("option");
    expect(filtered.map((el) => el.getAttribute("data-value"))).toEqual([
      "origin/develop",
    ]);

    await fireEvent.click(filtered[0]);
    expect(
      screen.getByTestId("task-base-branch-trigger").textContent,
    ).toContain("origin/develop");
    expect(screen.getByText("Worktree (origin/develop)")).toBeTruthy();

    // Switching workflows keeps the selected base branch
    await fireEvent.change(screen.getByLabelText("Workflow"), {
      target: { value: "2" },
    });
    await flushUi();
    expect(
      screen.getByTestId("task-base-branch-trigger").textContent,
    ).toContain("origin/develop");
    expect(screen.getByText("Worktree (origin/develop)")).toBeTruthy();

    // Backend validation error is displayed when createTask rejects
    apiMocks.createTask.mockRejectedValueOnce(
      new Error("Remote branch 'origin/develop' does not exist"),
    );
    await fireEvent.click(screen.getByRole("button", { name: "Create Task" }));
    await flushUi();
    expect(screen.getByRole("alert").textContent).toContain(
      "Remote branch 'origin/develop' does not exist",
    );

    // Retry succeeds and submits baseBranch: "origin/develop"
    await fireEvent.click(screen.getByRole("button", { name: "Create Task" }));
    await flushUi();
    expect(apiMocks.createTask).toHaveBeenLastCalledWith(
      expect.objectContaining({
        workflowId: 2,
        baseBranch: "origin/develop",
      }),
    );

    // Detached HEAD defaults to empty baseBranch (null on submit) until user selects a branch
    apiMocks.getGitInfo.mockResolvedValue({
      is_repo: true,
      branch: "abc1234",
      is_detached: true,
    });
    await rerender(baseProps({ open: false }));
    await flushUi();
    await rerender(baseProps({ open: true }));
    await flushUi();

    await fireEvent.click(screen.getByRole("button", { name: /SF-300/ }));
    await fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await flushUi();

    expect(
      screen.getByTestId("task-base-branch-trigger").textContent,
    ).toContain("Current HEAD (select branch...)");
    expect(screen.getByText("Worktree")).toBeTruthy();

    await fireEvent.click(screen.getByRole("button", { name: "Create Task" }));
    await flushUi();
    expect(apiMocks.createTask).toHaveBeenLastCalledWith(
      expect.objectContaining({
        baseBranch: null,
      }),
    );
  });
});
