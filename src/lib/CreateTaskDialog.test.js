import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { tick } from "svelte";

const apiMocks = vi.hoisted(() => ({
  listProjectWorkflows: vi.fn(),
  detectProjectGithubRepo: vi.fn(),
  fetchProjectOrigin: vi.fn(),
  getGitInfo: vi.fn(),
  listProjectRemoteBranches: vi.fn(),
  searchAtlassianIssues: vi.fn(),
  getAtlassianIssue: vi.fn(),
  searchGithubIssues: vi.fn(),
  getGithubIssue: vi.fn(),
  generateBranchTitle: vi.fn(),
  createTask: vi.fn(),
}));

vi.mock("./api/workflows.js", () => ({
  listProjectWorkflows: apiMocks.listProjectWorkflows,
}));

vi.mock("./api/projects.js", () => ({
  detectProjectGithubRepo: apiMocks.detectProjectGithubRepo,
  fetchProjectOrigin: apiMocks.fetchProjectOrigin,
  getGitInfo: apiMocks.getGitInfo,
  listProjectRemoteBranches: apiMocks.listProjectRemoteBranches,
}));

vi.mock("./api/connectors.js", () => ({
  searchAtlassianIssues: apiMocks.searchAtlassianIssues,
  getAtlassianIssue: apiMocks.getAtlassianIssue,
  searchGithubIssues: apiMocks.searchGithubIssues,
  getGithubIssue: apiMocks.getGithubIssue,
}));

vi.mock("./api/llm.js", () => ({
  generateBranchTitle: apiMocks.generateBranchTitle,
}));

vi.mock("./api/tasks.js", () => ({
  createTask: apiMocks.createTask,
}));

import CreateTaskDialog from "./CreateTaskDialog.svelte";

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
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

const defaultProjects = [
  {
    id: 1,
    name: "Alpha",
    path: "/tmp/Alpha",
    issue_source: "jira",
    github_connector_id: "gh-1",
  },
  {
    id: 2,
    name: "Beta",
    path: "/tmp/Beta",
    issue_source: "github",
    github_connector_id: null,
  },
];

function baseProps(overrides = {}) {
  return {
    open: true,
    projects: defaultProjects,
    connectorStatus: { status: "connected" },
    githubAccounts: [
      { id: "gh-1", status: "connected", account_name: "acc1" },
      { id: "gh-2", status: "connected", account_name: "acc2" },
    ],
    llmModels: [{ id: "m1", status: "installed" }],
    onOpenConnectors: vi.fn(),
    onOpenLlmSettings: vi.fn(),
    onAddProject: vi.fn(),
    onCreated: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
}

describe("CreateTaskDialog", () => {
  it("completes full 2-step Jira wizard including inline + Add project and creates task", async () => {
    const wf = {
      id: 10,
      name: "Default Flow",
      is_default: true,
      branch_template: "feat/{key}-{title}",
      base_branch: "main",
      steps: [{ id: 1, label: "Build", command: "pnpm build" }],
    };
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

    const addedProject = { id: 3, name: "Gamma", path: "/tmp/Gamma" };
    let rerenderFn = null;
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

    const branchInput = screen.getByLabelText(/Branch & Worktree Name/);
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
      useOrigin: false,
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
    expect(screen.getByLabelText("Workflow").value).toBe("20");
    expect(screen.getByText("Generating AI branch title...")).toBeTruthy();
    const branchInput = screen.getByLabelText(/Branch & Worktree Name/);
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
    const branchInput = screen.getByLabelText(/Branch & Worktree Name/);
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
    const contextTextarea = screen.getByLabelText(/Additional context/i);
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
    const clearedTextarea = screen.getByLabelText(/Additional context/i);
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
      {
        id: 1,
        name: "Default Flow",
        is_default: true,
        branch_template: "feat/{key}-{title}",
        base_branch: "main",
        steps: [{ id: 10, label: "Lint", command: "pnpm lint" }],
      },
      {
        id: 2,
        name: "AI Fix Flow",
        is_default: false,
        branch_template: "fix/{key}-{ai-title}",
        base_branch: "develop",
        steps: [{ id: 20, label: "Test", command: "pnpm test" }],
      },
      {
        id: 3,
        name: "Chore Flow",
        is_default: false,
        branch_template: "chore/{key}-{title}",
        steps: [],
      },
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

    const workflowSelect = screen.getByLabelText("Workflow");
    const branchInput = screen.getByLabelText(/Branch & Worktree Name/);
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
    expect(screen.getByText("Worktree (develop)")).toBeTruthy();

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
      {
        id: 11,
        name: "Default Feature",
        is_default: true,
        branch_template: "feat/{key}-{title}",
        base_branch: "main",
        steps: [{ id: 1, label: "Test", command: "pnpm test" }],
      },
      {
        id: 12,
        name: "Bugfix Flow",
        is_default: false,
        branch_template: "fix/{key}-{title}",
        base_branch: "main",
        steps: [],
      },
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

    const prefill = {
      projectId: 2,
      issueProvider: "github",
      stepIndex: 1,
      issue: {
        key: "#101",
        number: 101,
        repo: "acme/beta",
        summary: "Fix empty form crash",
        status: "open",
        labels: ["bug"],
        url: "https://github.com/acme/beta/issues/101",
      },
    };

    // Even if project 2 has issue_source: "jira", prefill preserves GitHub hosting for the created issue
    const projectsWithJiraDefault = [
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

    const workflowSelect = screen.getByLabelText("Workflow");
    const branchInput = screen.getByLabelText(/Branch & Worktree Name/);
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
      useOrigin: false,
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
    expect(screen.getByLabelText("Project").value).toBe("1");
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
            labels: [],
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
            labels: [],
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

  it("fetches origin on open/project change, checks remote branches after fetch, and handles fetch failures gracefully", async () => {
    const fetchOrder = [];
    const fetchDeferred = createDeferred();
    apiMocks.fetchProjectOrigin.mockImplementation((projectId) => {
      fetchOrder.push(`fetch:${projectId}`);
      if (projectId === 1) return fetchDeferred.promise;
      return Promise.reject(new Error("remote unreachable"));
    });
    apiMocks.listProjectRemoteBranches.mockImplementation(async (projectId) => {
      fetchOrder.push(`branches:${projectId}`);
      return projectId === 1 ? ["main", "develop"] : [];
    });
    apiMocks.getGitInfo.mockImplementation(async (path) => ({
      is_repo: true,
      branch: path === "/tmp/Alpha" ? "main" : "feature/local",
      is_detached: false,
    }));
    apiMocks.searchAtlassianIssues.mockResolvedValue([
      { key: "SF-200", summary: "Origin fetch test" },
    ]);
    apiMocks.searchGithubIssues.mockResolvedValue([
      { key: "#200", number: 200, summary: "Fallback local test" },
    ]);
    apiMocks.detectProjectGithubRepo.mockResolvedValue(["acme", "beta"]);

    render(CreateTaskDialog, { props: baseProps() });
    await flushUi();

    expect(apiMocks.fetchProjectOrigin).toHaveBeenCalledWith(1);
    expect(apiMocks.getGitInfo).toHaveBeenCalledWith("/tmp/Alpha");
    // Remote branches must wait until git fetch finishes
    expect(apiMocks.listProjectRemoteBranches).not.toHaveBeenCalled();

    fetchDeferred.resolve(null);
    await flushUi();
    expect(fetchOrder).toEqual(["fetch:1", "branches:1"]);

    // Switch project -> runs git fetch for project 2, handles failure gracefully, allows local creation
    await fireEvent.change(screen.getByLabelText("Project"), {
      target: { value: "2" },
    });
    await flushUi();

    expect(apiMocks.fetchProjectOrigin).toHaveBeenCalledWith(2);
    expect(apiMocks.getGitInfo).toHaveBeenCalledWith("/tmp/Beta");
    expect(fetchOrder).toEqual([
      "fetch:1",
      "branches:1",
      "fetch:2",
      "branches:2",
    ]);

    await fireEvent.click(screen.getByRole("button", { name: /#200/ }));
    await fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await flushUi();

    const originCheckbox = screen.getByRole("checkbox", {
      name: /Base worktree on origin\/feature\/local/,
    });
    expect(originCheckbox.checked).toBe(false);
    expect(originCheckbox.hasAttribute("disabled")).toBe(true);

    // Tooltip explains why origin is unavailable
    await fireEvent.mouseEnter(
      screen.getByTestId("task-origin-tooltip-wrapper"),
    );
    const tooltip = screen.getByRole("tooltip");
    expect(tooltip.textContent).toContain("origin/feature/local");
    expect(tooltip.textContent).toContain("git fetch failed");

    // User can still create the worktree from the local copy
    await fireEvent.click(screen.getByRole("button", { name: "Create Task" }));
    await flushUi();
    expect(apiMocks.createTask).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: 2,
        useOrigin: false,
      }),
    );
  });

  it("handles workflow base_branch, opt-in origin checkbox, missing refs, and detached HEAD states", async () => {
    apiMocks.listProjectWorkflows.mockResolvedValue([
      {
        id: 1,
        name: "No Base Flow",
        is_default: true,
        branch_template: "feat/{key}-{title}",
        base_branch: null,
        steps: [],
      },
      {
        id: 2,
        name: "Develop Flow",
        is_default: false,
        branch_template: "feat/{key}-{title}",
        base_branch: "origin/develop",
        steps: [],
      },
      {
        id: 3,
        name: "Missing Remote Flow",
        is_default: false,
        branch_template: "feat/{key}-{title}",
        base_branch: "release/v9",
        steps: [],
      },
    ]);
    apiMocks.getGitInfo.mockResolvedValue({
      is_repo: true,
      branch: "feature/current",
      is_detached: false,
    });
    apiMocks.listProjectRemoteBranches.mockResolvedValue([
      "feature/current",
      "develop",
    ]);
    apiMocks.searchAtlassianIssues.mockResolvedValue([
      { key: "SF-300", summary: "Origin checkbox flow" },
    ]);

    const { rerender } = render(CreateTaskDialog, { props: baseProps() });
    await flushUi();

    await fireEvent.click(screen.getByRole("button", { name: /SF-300/ }));
    await fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await flushUi();

    // 1. Default workflow has no base_branch -> uses current local branch (origin/feature/current), unchecked by default
    let checkbox = screen.getByRole("checkbox", {
      name: /Base worktree on origin\/feature\/current/,
    });
    expect(checkbox.checked).toBe(false);
    expect(checkbox.hasAttribute("disabled")).toBe(false);

    // 2. Workflow with base_branch "origin/develop" does not duplicate origin/ prefix
    await fireEvent.change(screen.getByLabelText("Workflow"), {
      target: { value: "2" },
    });
    await flushUi();
    checkbox = screen.getByRole("checkbox", {
      name: /Base worktree on origin\/develop/,
    });
    expect(checkbox.checked).toBe(false);
    expect(checkbox.hasAttribute("disabled")).toBe(false);

    // Opt in
    await fireEvent.click(checkbox);
    expect(checkbox.checked).toBe(true);

    // 3. Switching to workflow with missing remote branch disables and unchecks checkbox and shows tooltip
    await fireEvent.change(screen.getByLabelText("Workflow"), {
      target: { value: "3" },
    });
    await flushUi();
    checkbox = screen.getByRole("checkbox", {
      name: /Base worktree on origin\/release\/v9/,
    });
    expect(checkbox.checked).toBe(false);
    expect(checkbox.hasAttribute("disabled")).toBe(true);

    await fireEvent.mouseEnter(
      screen.getByTestId("task-origin-tooltip-wrapper"),
    );
    expect(screen.getByRole("tooltip").textContent).toContain(
      "origin/release/v9 does not exist on origin",
    );
    await fireEvent.mouseLeave(
      screen.getByTestId("task-origin-tooltip-wrapper"),
    );

    // 4. Switch back to Develop Flow, check opt-in, and submit with useOrigin: true
    await fireEvent.change(screen.getByLabelText("Workflow"), {
      target: { value: "2" },
    });
    await flushUi();
    checkbox = screen.getByRole("checkbox", {
      name: /Base worktree on origin\/develop/,
    });
    await fireEvent.click(checkbox);
    expect(checkbox.checked).toBe(true);

    await fireEvent.click(screen.getByRole("button", { name: "Create Task" }));
    await flushUi();

    expect(apiMocks.createTask).toHaveBeenCalledWith(
      expect.objectContaining({
        workflowId: 2,
        useOrigin: true,
      }),
    );

    // 5. Detached HEAD: disabled when base_branch is empty, enabled when workflow base_branch exists on origin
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

    // Workflow 1 has empty base_branch -> disabled on detached HEAD
    checkbox = screen.getByRole("checkbox", {
      name: /Base worktree on origin/,
    });
    expect(checkbox.checked).toBe(false);
    expect(checkbox.hasAttribute("disabled")).toBe(true);

    await fireEvent.mouseEnter(
      screen.getByTestId("task-origin-tooltip-wrapper"),
    );
    expect(screen.getByRole("tooltip").textContent.toLowerCase()).toContain(
      "detached",
    );

    // Workflow 2 has base_branch "origin/develop" which exists on origin -> enabled even on detached HEAD
    await fireEvent.change(screen.getByLabelText("Workflow"), {
      target: { value: "2" },
    });
    await flushUi();
    checkbox = screen.getByRole("checkbox", {
      name: /Base worktree on origin\/develop/,
    });
    expect(checkbox.checked).toBe(false);
    expect(checkbox.hasAttribute("disabled")).toBe(false);
  });
});
