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
} from "@testing-library/svelte";
import { tick } from "svelte";

const apiMocks = vi.hoisted(() => ({
  listProjectWorkflows: vi.fn(),
  createProjectWorkflow: vi.fn(),
  updateProjectWorkflow: vi.fn(),
  deleteProjectWorkflow: vi.fn(),
  detectCodingAgents: vi.fn(),
  listCodingAgentModels: vi.fn(),
  listProjectPrTemplates: vi.fn(),
  listProjectRemoteBranches: vi.fn(),
  detectProjectTechnologies: vi.fn(),
  listLlmModels: vi.fn(),
}));

vi.mock("./api/workflows.js", () => ({
  listProjectWorkflows: apiMocks.listProjectWorkflows,
  createProjectWorkflow: apiMocks.createProjectWorkflow,
  updateProjectWorkflow: apiMocks.updateProjectWorkflow,
  deleteProjectWorkflow: apiMocks.deleteProjectWorkflow,
  detectCodingAgents: apiMocks.detectCodingAgents,
  listCodingAgentModels: apiMocks.listCodingAgentModels,
}));

vi.mock("./api/projects.js", () => ({
  listProjectPrTemplates: apiMocks.listProjectPrTemplates,
  listProjectRemoteBranches: apiMocks.listProjectRemoteBranches,
  detectProjectTechnologies: apiMocks.detectProjectTechnologies,
}));

vi.mock("./api/llm.js", () => ({
  listLlmModels: apiMocks.listLlmModels,
}));

import ProjectWorkflowsView from "./ProjectWorkflowsView.svelte";
import WorkflowListSidebar from "./workflows/WorkflowListSidebar.svelte";

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushUi() {
  await Promise.resolve();
  await Promise.resolve();
  await tick();
}

const baseProject = {
  id: 1,
  name: "KlingKrunk",
  path: "/tmp/klingkrunk",
  github_connector_id: "gh-1",
  slack_connector_id: "sl-1",
};

const sampleWorkflow = {
  id: 10,
  project_id: 1,
  name: "CI Pipeline",
  is_default: true,
  branch_template: "feat/{key}-{title}",
  base_branch: "main",
  steps: [
    {
      id: 101,
      workflow_id: 10,
      step_order: 1,
      step_type: "script",
      label: "Run tests",
      command: "pnpm test",
      config: null,
      github_config: null,
      commit_push_config: null,
      create_pr_config: null,
      js_script_config: null,
      js_install_config: null,
      slack_notification: null,
    },
  ],
};

beforeAll(() => {
  Element.prototype.getAnimations ??= () => [];
});

beforeEach(() => {
  apiMocks.listProjectWorkflows.mockResolvedValue([sampleWorkflow]);
  apiMocks.createProjectWorkflow.mockImplementation(async (args) => ({
    id: 99,
    project_id: args.projectId,
    name: args.name,
    is_default: args.isDefault,
    branch_template: args.branchTemplate,
    base_branch: args.baseBranch,
    steps: [],
  }));
  apiMocks.updateProjectWorkflow.mockImplementation(async (args) => ({
    id: args.workflowId,
    project_id: 1,
    name: args.name,
    is_default: args.isDefault,
    branch_template: args.branchTemplate,
    base_branch: args.baseBranch,
    steps: [],
  }));
  apiMocks.deleteProjectWorkflow.mockResolvedValue(undefined);
  apiMocks.detectCodingAgents.mockResolvedValue([
    { id: "claude", name: "Claude Code", path: "/usr/local/bin/claude" },
  ]);
  apiMocks.listLlmModels.mockResolvedValue([
    { id: "qwen3-4b-instruct-2507", name: "Qwen 3 4B", status: "installed" },
    { id: "llama-3-8b", name: "Llama 3 8B", status: "not_installed" },
  ]);
  apiMocks.listProjectPrTemplates.mockResolvedValue([
    { name: "Default", relative_path: ".github/pull_request_template.md" },
  ]);
  apiMocks.listProjectRemoteBranches.mockResolvedValue(["main", "develop"]);
  apiMocks.detectProjectTechnologies.mockResolvedValue({
    javascript: {
      detected: true,
      primary_package_manager: "pnpm",
      packages: [
        {
          cwd: ".",
          name: "root",
          package_manager: "pnpm",
          scripts: [
            { name: "test", command: "vitest run" },
            { name: "build", command: "vite build" },
          ],
        },
        {
          cwd: "apps/web",
          name: "web",
          package_manager: "npm",
          scripts: [{ name: "dev", command: "vite" }],
        },
      ],
      install_targets: [
        { cwd: ".", name: "root", package_manager: "pnpm" },
        { cwd: "apps/web", name: "web", package_manager: "npm" },
      ],
    },
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("ProjectWorkflowsView", () => {
  it("renders loading state, empty auto-draft mode, error state, header git badge, and onBack", async () => {
    const deferred = createDeferred();
    apiMocks.listProjectWorkflows.mockReturnValueOnce(deferred.promise);
    const onBack = vi.fn();

    const { rerender } = render(ProjectWorkflowsView, {
      props: {
        project: baseProject,
        gitInfo: { is_repo: true, branch: "feat/test", is_detached: false },
        onBack,
      },
    });

    expect(screen.getByText("KlingKrunk — Workflows")).toBeTruthy();
    expect(screen.getByText("/tmp/klingkrunk")).toBeTruthy();
    expect(screen.getByText("feat/test")).toBeTruthy();
    expect(screen.getByText("Loading workflows...")).toBeTruthy();

    deferred.resolve([]);
    await flushUi();

    expect(screen.getByText("Saved Workflows (0)")).toBeTruthy();
    expect(screen.getByText("Unsaved draft")).toBeTruthy();
    expect(screen.getByLabelText("Workflow Name").value).toBe(
      "Default Workflow",
    );
    expect(screen.getByLabelText("Default for this project").checked).toBe(
      true,
    );
    expect(
      screen.getByRole("button", { name: "Create Workflow" }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Delete Workflow" }),
    ).toBeNull();

    await fireEvent.click(screen.getByRole("button", { name: /Projects/ }));
    expect(onBack).toHaveBeenCalledTimes(1);

    // Rerendering with a new project switches workflows cleanly
    apiMocks.listProjectWorkflows.mockResolvedValueOnce([
      { ...sampleWorkflow, id: 22, project_id: 2, name: "Other Workflow" },
    ]);
    await rerender({
      project: { ...baseProject, id: 2, name: "Other", path: "/tmp/other" },
      gitInfo: null,
      onBack,
    });
    await flushUi();
    expect(screen.getByText("Other — Workflows")).toBeTruthy();
    expect(screen.getByLabelText("Workflow Name").value).toBe("Other Workflow");
  });

  it("shows error banner and empty-list message when initial listProjectWorkflows rejects", async () => {
    apiMocks.listProjectWorkflows.mockRejectedValueOnce(
      new Error("DB offline"),
    );

    render(ProjectWorkflowsView, {
      props: { project: baseProject, gitInfo: null, onBack: vi.fn() },
    });

    await waitFor(() => {
      expect(screen.getByText(/DB offline/)).toBeTruthy();
    });
    expect(screen.getByText("No workflows configured yet.")).toBeTruthy();
  });

  it("handles secondary fetch failures gracefully without setting errorMsg", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    apiMocks.detectCodingAgents.mockRejectedValueOnce(new Error("no cli"));
    apiMocks.listLlmModels.mockRejectedValueOnce(new Error("no llm"));
    apiMocks.listProjectPrTemplates.mockRejectedValueOnce(new Error("no tmpl"));
    apiMocks.listProjectRemoteBranches.mockRejectedValueOnce(
      new Error("no branches"),
    );
    apiMocks.detectProjectTechnologies.mockRejectedValueOnce(
      new Error("no tech"),
    );

    render(ProjectWorkflowsView, {
      props: { project: baseProject, gitInfo: null, onBack: vi.fn() },
    });
    await flushUi();

    expect(screen.getByLabelText("Workflow Name").value).toBe("CI Pipeline");
    expect(screen.queryByText(/no cli|no llm|no tmpl|no tech/)).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Install .* dependencies/ }),
    ).toBeNull();
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it("supports workflow selection, base branch fallback option, branch placeholders, and create/update/delete CRUD", async () => {
    const secondWf = {
      id: 11,
      project_id: 1,
      name: "Release",
      is_default: false,
      branch_template: "release/{key}",
      base_branch: "legacy-base",
      steps: [],
    };
    apiMocks.listProjectWorkflows.mockResolvedValue([sampleWorkflow, secondWf]);

    render(ProjectWorkflowsView, {
      props: { project: baseProject, gitInfo: null, onBack: vi.fn() },
    });
    await flushUi();

    expect(screen.getByText("Saved Workflows (2)")).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: /Release/ }));
    expect(screen.getByLabelText("Workflow Name").value).toBe("Release");
    expect(
      screen.getByRole("option", { name: "legacy-base (not in remote refs)" }),
    ).toBeTruthy();

    // Update existing workflow
    await fireEvent.input(screen.getByLabelText("Workflow Name"), {
      target: { value: "Release v2" },
    });
    await fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await flushUi();
    expect(apiMocks.updateProjectWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        workflowId: 11,
        name: "Release v2",
        baseBranch: "legacy-base",
      }),
    );
    expect(screen.getByText("Workflow saved.")).toBeTruthy();

    // Start new workflow, use branch placeholder, add script step, and create
    await fireEvent.click(screen.getByRole("button", { name: /New Workflow/ }));
    expect(screen.getByLabelText("Workflow Name").value).toBe("");
    expect(screen.getByLabelText("Default for this project").checked).toBe(
      false,
    );
    await fireEvent.input(screen.getByLabelText("Workflow Name"), {
      target: { value: "Hotfix" },
    });
    await fireEvent.click(screen.getByRole("button", { name: "{ai-title}" }));
    expect(screen.getByLabelText("Branch Naming Template").value).toBe(
      "{key}-{title}-{ai-title}",
    );
    await fireEvent.click(
      screen.getByRole("button", { name: /Add Script Step/ }),
    );
    await fireEvent.input(screen.getByLabelText("Command"), {
      target: { value: "echo hotfix" },
    });
    await fireEvent.click(
      screen.getByRole("button", { name: "Create Workflow" }),
    );
    await flushUi();
    expect(apiMocks.createProjectWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: 1,
        name: "Hotfix",
        steps: [
          expect.objectContaining({
            step_type: "script",
            command: "echo hotfix",
          }),
        ],
      }),
    );

    // Delete workflow
    await fireEvent.click(screen.getByRole("button", { name: /CI Pipeline/ }));
    await fireEvent.click(
      screen.getByRole("button", { name: "Delete Workflow" }),
    );
    await flushUi();
    expect(apiMocks.deleteProjectWorkflow).toHaveBeenCalledWith(10);
  });

  it("edits all 7 step types, toggles Slack sidekick, inserts placeholders, reorders/removes steps, and validates Save", async () => {
    apiMocks.listProjectWorkflows.mockResolvedValue([]);

    render(ProjectWorkflowsView, {
      props: {
        project: { ...baseProject, github_connector_id: null },
        gitInfo: null,
        onBack: vi.fn(),
      },
    });
    await flushUi();

    const saveBtn = screen.getByRole("button", { name: "Create Workflow" });
    expect(saveBtn.disabled).toBe(false);
    await fireEvent.input(screen.getByLabelText("Workflow Name"), {
      target: { value: "  " },
    });
    expect(saveBtn.disabled).toBe(true);
    await fireEvent.input(screen.getByLabelText("Workflow Name"), {
      target: { value: "Full Pipeline" },
    });
    expect(saveBtn.disabled).toBe(false);

    // 1. Add AI Agent Step + test prompt placeholder insertion
    await fireEvent.click(
      screen.getByRole("button", { name: /Add AI Agent Step/ }),
    );
    expect(saveBtn.disabled).toBe(true); // prompt empty
    const promptTextarea = screen.getByLabelText("Prompt");
    await fireEvent.input(promptTextarea, { target: { value: "Fix " } });
    promptTextarea.selectionStart = 4;
    promptTextarea.selectionEnd = 4;
    await fireEvent.click(
      screen.getByRole("button", { name: "{description}" }),
    );
    await flushUi();
    expect(promptTextarea.value).toBe("Fix {description}");
    expect(saveBtn.disabled).toBe(false);

    // 2. Add GitHub MCP Step + switch tool + test number input
    await fireEvent.click(
      screen.getByRole("button", { name: /Add GitHub MCP Step/ }),
    );
    expect(
      screen.getByText("No GitHub account assigned to project"),
    ).toBeTruthy();
    await fireEvent.change(screen.getByLabelText("GitHub MCP Tool"), {
      target: { value: "pull_request_review_write" },
    });
    const prNumInput = screen.getByLabelText("Pull Request #");
    await fireEvent.input(prNumInput, { target: { value: "42" } });
    expect(prNumInput.value).toBe("42");

    // 3. Add Commit & Push Step + toggle {ai_summary} + placeholder
    await fireEvent.click(
      screen.getByRole("button", { name: /Add Commit & Push Step/ }),
    );
    const cpMsgInput = screen.getByLabelText("Commit Message Format");
    await fireEvent.input(cpMsgInput, { target: { value: "chore:" } });
    cpMsgInput.selectionStart = 6;
    cpMsgInput.selectionEnd = 6;
    await fireEvent.click(screen.getByRole("button", { name: "{issue_key}" }));
    await flushUi();
    expect(cpMsgInput.value).toBe("chore:{issue_key}");
    expect(
      screen.getByText(/AI summary generation will be skipped/),
    ).toBeTruthy();

    // 4. Add Create Pull Request Step + switch to custom template + insert placeholder
    await fireEvent.click(
      screen.getByRole("button", { name: /Add Create Pull Request Step/ }),
    );
    await fireEvent.change(screen.getByLabelText("PR Template"), {
      target: { value: "" },
    });
    const customPrEl = screen.getByLabelText("Custom PR Description Template");
    await fireEvent.input(customPrEl, { target: { value: "   " } });
    expect(saveBtn.disabled).toBe(true);
    await fireEvent.input(customPrEl, { target: { value: "Body" } });
    customPrEl.selectionStart = 4;
    customPrEl.selectionEnd = 4;
    await fireEvent.click(screen.getByRole("button", { name: "{summary}" }));
    await flushUi();
    expect(customPrEl.value).toBe("Body{summary}");
    expect(saveBtn.disabled).toBe(false);

    // 5. Add JS Install & JS Script steps + CWD switch
    await fireEvent.click(
      screen.getByRole("button", { name: /Install pnpm dependencies/ }),
    );
    await fireEvent.click(
      screen.getByRole("button", { name: /Run pnpm script/ }),
    );
    expect(screen.getByText("pnpm run test")).toBeTruthy();
    const cwdSelects = screen.getAllByLabelText(/Working Directory/);
    await fireEvent.change(cwdSelects[1], { target: { value: "apps/web" } });
    expect(screen.getByText("npm run dev")).toBeTruthy();

    // 6. Toggle Slack sidekick on step 0 + insert placeholder + validate channelId
    const slackBtns = screen.getAllByRole("button", {
      name: /Add Slack Notification Side-kick/,
    });
    await fireEvent.click(slackBtns[0]);
    expect(saveBtn.disabled).toBe(true);
    await fireEvent.input(screen.getByLabelText("Channel ID"), {
      target: { value: "C999" },
    });
    const slackMsg = screen.getByLabelText("Message Template");
    await fireEvent.input(slackMsg, { target: { value: "Done " } });
    slackMsg.selectionStart = 5;
    slackMsg.selectionEnd = 5;
    await fireEvent.click(screen.getByRole("button", { name: "{pr_url}" }));
    await flushUi();
    expect(slackMsg.value).toBe("Done {pr_url}");
    expect(saveBtn.disabled).toBe(false);

    // 7. Reorder and remove steps
    const upButtons = screen.getAllByRole("button", { name: "Move step up" });
    const downButtons = screen.getAllByRole("button", {
      name: "Move step down",
    });
    expect(upButtons[0].disabled).toBe(true);
    expect(downButtons[downButtons.length - 1].disabled).toBe(true);
    await fireEvent.click(downButtons[0]);
    await fireEvent.click(
      screen.getAllByRole("button", { name: "Remove step" })[0],
    );

    await fireEvent.click(saveBtn);
    await flushUi();
    expect(apiMocks.createProjectWorkflow).toHaveBeenCalledTimes(1);
    const savedSteps = apiMocks.createProjectWorkflow.mock.calls[0][0].steps;
    expect(savedSteps.some((s) => s.step_type === "create_pull_request")).toBe(
      true,
    );
    expect(savedSteps.some((s) => s.step_type === "js_script")).toBe(true);
  });

  it("displays error banner and resets saving/deleting flags when mutations fail", async () => {
    apiMocks.updateProjectWorkflow.mockRejectedValueOnce(
      new Error("Invalid JSON args"),
    );
    apiMocks.deleteProjectWorkflow.mockRejectedValueOnce(
      new Error("Delete failed"),
    );

    render(ProjectWorkflowsView, {
      props: { project: baseProject, gitInfo: null, onBack: vi.fn() },
    });
    await flushUi();

    const saveBtn = screen.getByRole("button", { name: "Save Changes" });
    await fireEvent.click(saveBtn);
    await flushUi();
    expect(screen.getByText(/Invalid JSON args/)).toBeTruthy();
    expect(saveBtn.disabled).toBe(false);

    const delBtn = screen.getByRole("button", { name: "Delete Workflow" });
    await fireEvent.click(delBtn);
    await flushUi();
    expect(screen.getByText(/Delete failed/)).toBeTruthy();
    expect(delBtn.disabled).toBe(false);
  });

  it("exercises Claude controls, undetected agent warnings, Reset to default, and Slack removal", async () => {
    apiMocks.listProjectWorkflows.mockResolvedValueOnce([
      {
        id: 20,
        project_id: 1,
        name: "Loaded Complex",
        is_default: false,
        branch_template: "{key}",
        base_branch: null,
        steps: [
          {
            id: 201,
            workflow_id: 20,
            step_order: 1,
            step_type: "ai_agent",
            label: "Agent",
            command: "",
            config: {
              agent: "codex",
              model: null,
              effort: null,
              permission_mode: "default",
              interactive: false,
              prompt: "Run {key}",
            },
            slack_notification: {
              channel_id: "C1",
              message_template: "Hi",
            },
          },
          {
            id: 202,
            workflow_id: 20,
            step_order: 2,
            step_type: "commit_push",
            label: "Commit",
            command: "",
            commit_push_config: {
              message_template: "{issue_key}: {ai_summary}",
              summary_prompt: "Custom prompt",
              agent: "claude",
              model: "sonnet",
              effort: "high",
            },
          },
          {
            id: 203,
            workflow_id: 20,
            step_order: 3,
            step_type: "create_pull_request",
            label: "PR",
            command: "",
            create_pr_config: {
              template_path: null,
              custom_template: "Custom body",
              prompt: "Custom PR prompt",
              agent: "local",
              model: "llama-3-8b",
              effort: null,
              base_branch: "main",
              draft: true,
            },
          },
        ],
      },
    ]);

    render(ProjectWorkflowsView, {
      props: { project: baseProject, gitInfo: null, onBack: vi.fn() },
    });
    await flushUi();

    expect(screen.getByText("Not detected on this machine")).toBeTruthy();
    expect(
      screen.getByText(/Model not downloaded yet\. Download it in Settings/),
    ).toBeTruthy();

    // Switch AI agent to claude to reveal Model/Effort/Permissions & interactive checkbox
    await fireEvent.change(screen.getByLabelText("Coding Agent"), {
      target: { value: "claude" },
    });
    expect(screen.getByLabelText("Permissions")).toBeTruthy();

    // Reset commit summary prompt & PR prompt to default
    const resetBtns = screen.getAllByRole("button", {
      name: "Reset to default",
    });
    await fireEvent.click(resetBtns[0]);
    expect(screen.getByLabelText("AI Summary Prompt").value).toContain(
      "conventional commit summary",
    );
    await fireEvent.click(resetBtns[1]);
    expect(screen.getByLabelText("PR Generation Prompt").value).toContain(
      "pull request title",
    );

    // Remove Slack sidekick
    await fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(screen.queryByLabelText("Channel ID")).toBeNull();
  });

  it("prevents ABA P1->P2->P1 stale race from overwriting fresh P1 state", async () => {
    const p1ListSlow = createDeferred();
    const p1TechSlow = createDeferred();
    const p1FreshList = [
      { ...sampleWorkflow, id: 102, project_id: 1, name: "P1 Fresh Workflow" },
    ];
    const p2List = [
      { ...sampleWorkflow, id: 201, project_id: 2, name: "P2 Workflow" },
    ];

    apiMocks.listProjectWorkflows.mockReturnValueOnce(p1ListSlow.promise);
    apiMocks.detectProjectTechnologies.mockReturnValueOnce(p1TechSlow.promise);

    const { rerender } = render(ProjectWorkflowsView, {
      props: { project: baseProject, gitInfo: null, onBack: vi.fn() },
    });

    // Switch P1 -> P2
    apiMocks.listProjectWorkflows.mockResolvedValueOnce(p2List);
    apiMocks.detectProjectTechnologies.mockResolvedValueOnce(null);
    await rerender({
      project: { ...baseProject, id: 2, name: "Project 2", path: "/tmp/p2" },
      gitInfo: null,
      onBack: vi.fn(),
    });
    await flushUi();
    expect(screen.getByLabelText("Workflow Name").value).toBe("P2 Workflow");

    // Switch P2 -> P1 (fresh fast resolution)
    apiMocks.listProjectWorkflows.mockResolvedValueOnce(p1FreshList);
    await rerender({
      project: baseProject,
      gitInfo: null,
      onBack: vi.fn(),
    });
    await flushUi();
    expect(screen.getByLabelText("Workflow Name").value).toBe(
      "P1 Fresh Workflow",
    );
    expect(
      screen.getByRole("button", { name: /Install pnpm dependencies/ }),
    ).toBeTruthy();

    // Now resolve the initial stale P1 requests late
    p1ListSlow.resolve([
      { ...sampleWorkflow, id: 101, project_id: 1, name: "P1 Ancient Stale" },
    ]);
    p1TechSlow.resolve({
      javascript: {
        detected: true,
        primary_package_manager: "npm",
        packages: [],
        install_targets: [{ cwd: ".", package_manager: "npm" }],
      },
    });
    await flushUi();

    expect(screen.getByLabelText("Workflow Name").value).toBe(
      "P1 Fresh Workflow",
    );
    expect(screen.queryByText("P1 Ancient Stale")).toBeNull();
    expect(
      screen.getByRole("button", { name: /Install pnpm dependencies/ }),
    ).toBeTruthy();
  });

  it("clears workflows, savedBanner, and jsAddButtons immediately on P1->P2 switch and on P2 fetch error", async () => {
    const p1Rendered = render(ProjectWorkflowsView, {
      props: { project: baseProject, gitInfo: null, onBack: vi.fn() },
    });
    await flushUi();

    // Save on P1 so savedBanner appears and verify pnpm JS button is shown
    await fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await flushUi();
    expect(screen.getByText("Workflow saved.")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /Install pnpm dependencies/ }),
    ).toBeTruthy();

    // Switch to P2 with pending list + pending tech context
    const p2ListDeferred = createDeferred();
    const p2TechDeferred = createDeferred();
    apiMocks.listProjectWorkflows.mockReturnValueOnce(p2ListDeferred.promise);
    apiMocks.detectProjectTechnologies.mockReturnValueOnce(
      p2TechDeferred.promise,
    );

    const p2Project = {
      ...baseProject,
      id: 2,
      name: "Project 2",
      path: "/tmp/p2",
    };
    await p1Rendered.rerender({
      project: p2Project,
      gitInfo: null,
      onBack: vi.fn(),
    });
    await tick();

    // Immediately cleared while P2 is still pending
    expect(screen.queryByText("Workflow saved.")).toBeNull();
    expect(screen.queryByText("CI Pipeline")).toBeNull();
    expect(screen.getByLabelText("Workflow Name").value).toBe("");
    expect(
      screen.queryByRole("button", { name: /Install pnpm dependencies/ }),
    ).toBeNull();

    // Reject P2 workflow fetch -> error shown, P1 state stays cleared
    p2ListDeferred.reject(new Error("P2 DB error"));
    p2TechDeferred.resolve(null);
    await flushUi();

    expect(screen.getByText(/P2 DB error/)).toBeTruthy();
    expect(screen.getByText("No workflows configured yet.")).toBeTruthy();
    expect(screen.queryByText("Workflow saved.")).toBeNull();
    expect(screen.queryByText("CI Pipeline")).toBeNull();
    expect(screen.getByLabelText("Workflow Name").value).toBe("");
  });

  it("discards in-flight handleSave and handleDelete results when switching projects", async () => {
    const p1SaveDeferred = createDeferred();
    apiMocks.updateProjectWorkflow.mockReturnValueOnce(p1SaveDeferred.promise);

    const { rerender } = render(ProjectWorkflowsView, {
      props: { project: baseProject, gitInfo: null, onBack: vi.fn() },
    });
    await flushUi();

    await fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    // Switch to P2 while P1 save is in-flight
    apiMocks.listProjectWorkflows.mockResolvedValueOnce([
      { ...sampleWorkflow, id: 22, project_id: 2, name: "P2 WF" },
    ]);
    await rerender({
      project: { ...baseProject, id: 2, name: "Project 2", path: "/tmp/p2" },
      gitInfo: null,
      onBack: vi.fn(),
    });
    await flushUi();
    expect(screen.getByLabelText("Workflow Name").value).toBe("P2 WF");

    const callsAfterSwitch = apiMocks.listProjectWorkflows.mock.calls.length;
    p1SaveDeferred.resolve({ id: 10, name: "CI Pipeline" });
    await flushUi();

    expect(screen.queryByText("Workflow saved.")).toBeNull();
    expect(screen.getByLabelText("Workflow Name").value).toBe("P2 WF");
    expect(apiMocks.listProjectWorkflows).toHaveBeenCalledTimes(
      callsAfterSwitch,
    );

    // Also guard in-flight handleDelete across project switch
    const p2DeleteDeferred = createDeferred();
    apiMocks.deleteProjectWorkflow.mockReturnValueOnce(
      p2DeleteDeferred.promise,
    );
    await fireEvent.click(
      screen.getByRole("button", { name: "Delete Workflow" }),
    );

    apiMocks.listProjectWorkflows.mockResolvedValueOnce([
      { ...sampleWorkflow, id: 33, project_id: 3, name: "P3 WF" },
    ]);
    await rerender({
      project: { ...baseProject, id: 3, name: "Project 3", path: "/tmp/p3" },
      gitInfo: null,
      onBack: vi.fn(),
    });
    await flushUi();

    p2DeleteDeferred.reject(new Error("Stale delete error"));
    await flushUi();
    expect(screen.queryByText(/Stale delete error/)).toBeNull();
    expect(screen.getByLabelText("Workflow Name").value).toBe("P3 WF");
    expect(
      screen.getByRole("button", { name: "Delete Workflow" }).disabled,
    ).toBe(false);
  });

  it("renders WorkflowListSidebar safely when draftName is undefined or null", () => {
    const { rerender } = render(WorkflowListSidebar, {
      props: {
        workflows: [],
        selectedId: "new",
        loading: false,
        draftName: undefined,
        onSelect: vi.fn(),
      },
    });
    expect(screen.getByText("New Workflow")).toBeTruthy();

    rerender({
      workflows: [],
      selectedId: "new",
      loading: false,
      draftName: null,
      onSelect: vi.fn(),
    });
    expect(screen.getByText("New Workflow")).toBeTruthy();
  });

  it("blocks workflow selection and New Workflow while saving or deleting is in-flight and ignores late global context after unmount", async () => {
    const secondWf = {
      ...sampleWorkflow,
      id: 11,
      name: "Release",
      is_default: false,
    };
    apiMocks.listProjectWorkflows.mockResolvedValue([sampleWorkflow, secondWf]);

    const saveDeferred = createDeferred();
    apiMocks.updateProjectWorkflow.mockReturnValueOnce(saveDeferred.promise);

    render(ProjectWorkflowsView, {
      props: { project: baseProject, gitInfo: null, onBack: vi.fn() },
    });
    await flushUi();

    const saveBtn = screen.getByRole("button", { name: "Save Changes" });
    await fireEvent.click(saveBtn);
    await flushUi();

    const newWfBtn = screen.getByRole("button", { name: /New Workflow/ });
    const releaseBtn = screen.getByRole("button", { name: /Release/ });
    const deleteBtn = screen.getByRole("button", { name: "Delete Workflow" });

    expect(newWfBtn.hasAttribute("disabled")).toBe(true);
    expect(releaseBtn.hasAttribute("disabled")).toBe(true);
    expect(deleteBtn.hasAttribute("disabled")).toBe(true);

    // Clicking Release while saving is in-flight must not switch the form
    await fireEvent.click(releaseBtn);
    expect(screen.getByLabelText("Workflow Name").value).toBe("CI Pipeline");

    saveDeferred.resolve({ ...sampleWorkflow, name: "CI Pipeline" });
    await waitFor(() => {
      expect(screen.getByText("Workflow saved.")).toBeTruthy();
    });
    expect(newWfBtn.hasAttribute("disabled")).toBe(false);
    expect(
      screen.getByRole("button", { name: /Release/ }).hasAttribute("disabled"),
    ).toBe(false);

    // Unmount while loadGlobalWorkflowContext and deleteProjectWorkflow are in-flight
    cleanup();
    const agentsDef = createDeferred();
    const modelsDef = createDeferred();
    const deleteDef = createDeferred();
    apiMocks.detectCodingAgents.mockReturnValueOnce(agentsDef.promise);
    apiMocks.listLlmModels.mockReturnValueOnce(modelsDef.promise);
    apiMocks.deleteProjectWorkflow.mockReturnValueOnce(deleteDef.promise);

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { unmount } = render(ProjectWorkflowsView, {
      props: { project: baseProject, gitInfo: null, onBack: vi.fn() },
    });
    await flushUi();

    await fireEvent.click(
      screen.getByRole("button", { name: "Delete Workflow" }),
    );
    unmount();

    agentsDef.resolve([{ id: "claude", name: "Claude Code" }]);
    modelsDef.resolve([{ id: "m1", status: "installed" }]);
    deleteDef.resolve(undefined);
    await flushUi();
    expect(warnSpy).not.toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it("preserves unsaved workflow draft when project prop reference updates with the same id", async () => {
    apiMocks.listProjectWorkflows.mockResolvedValue([sampleWorkflow]);

    const { rerender } = render(ProjectWorkflowsView, {
      props: { project: baseProject, gitInfo: null, onBack: vi.fn() },
    });
    await flushUi();

    await fireEvent.click(screen.getByRole("button", { name: /New Workflow/ }));
    const nameInput = screen.getByLabelText("Workflow Name");
    await fireEvent.input(nameInput, { target: { value: "Unsaved Draft" } });
    expect(nameInput.value).toBe("Unsaved Draft");

    const fetchCallsBefore = apiMocks.listProjectWorkflows.mock.calls.length;

    // Rerender with a new object reference for the same project id
    await rerender({
      project: { ...baseProject, github_connector_id: "gh-2" },
      gitInfo: null,
      onBack: vi.fn(),
    });
    await flushUi();

    expect(screen.getByLabelText("Workflow Name").value).toBe("Unsaved Draft");
    expect(apiMocks.listProjectWorkflows).toHaveBeenCalledTimes(
      fetchCallsBefore,
    );

    // Rerender with a different project id DOES reset and load the new project's workflows
    apiMocks.listProjectWorkflows.mockResolvedValueOnce([
      { ...sampleWorkflow, id: 55, project_id: 2, name: "Project 2 WF" },
    ]);
    await rerender({
      project: { ...baseProject, id: 2, name: "Other", path: "/tmp/other" },
      gitInfo: null,
      onBack: vi.fn(),
    });
    await flushUi();

    expect(screen.getByLabelText("Workflow Name").value).toBe("Project 2 WF");
  });

  it("supports Antigravity agent with dynamic models, agent-specific modes, sandbox toggle, and no effort selector", async () => {
    apiMocks.detectCodingAgents.mockResolvedValue([
      { id: "claude", name: "Claude Code", path: "/usr/local/bin/claude" },
      { id: "antigravity", name: "Antigravity", path: "/opt/homebrew/bin/agy" },
    ]);
    apiMocks.listCodingAgentModels.mockResolvedValue([
      { id: "gemini-4-neon-high", label: "Gemini 4 Neon (High)" },
      { id: "gemini-4-neon-medium", label: "Gemini 4 Neon (Medium)" },
    ]);
    apiMocks.listProjectWorkflows.mockResolvedValue([]);
    apiMocks.createProjectWorkflow.mockResolvedValue({
      ...sampleWorkflow,
      id: 99,
      name: "Antigravity Flow",
      steps: [],
    });

    render(ProjectWorkflowsView, {
      props: { project: baseProject, gitInfo: null, onBack: vi.fn() },
    });
    await flushUi();

    await fireEvent.input(screen.getByLabelText("Workflow Name"), {
      target: { value: "Antigravity Flow" },
    });
    await fireEvent.click(
      screen.getByRole("button", { name: /Add AI Agent Step/ }),
    );
    await flushUi();

    const agentSelect = screen.getByLabelText("Coding Agent");
    await fireEvent.change(agentSelect, { target: { value: "antigravity" } });
    await flushUi();

    expect(apiMocks.listCodingAgentModels).toHaveBeenCalledWith("antigravity");
    expect(screen.queryByLabelText("Effort")).toBeNull();
    expect(
      screen.getByLabelText("Run in sandbox (terminal restrictions enabled)"),
    ).toBeTruthy();

    const modelSelect = screen.getByLabelText("Model");
    await fireEvent.change(modelSelect, {
      target: { value: "gemini-4-neon-high" },
    });

    const permSelect = screen.getByLabelText("Permissions");
    await fireEvent.change(permSelect, {
      target: { value: "accept-edits" },
    });

    await fireEvent.click(
      screen.getByLabelText("Run in sandbox (terminal restrictions enabled)"),
    );
    await fireEvent.input(screen.getByLabelText("Prompt"), {
      target: { value: "Implement {key}" },
    });

    await fireEvent.click(
      screen.getByRole("button", { name: "Create Workflow" }),
    );
    await flushUi();

    expect(apiMocks.createProjectWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Antigravity Flow",
        steps: [
          expect.objectContaining({
            step_type: "ai_agent",
            config: {
              agent: "antigravity",
              model: "gemini-4-neon-high",
              effort: null,
              permission_mode: "accept-edits",
              sandbox: true,
              interactive: false,
              prompt: "Implement {key}",
            },
          }),
        ],
      }),
    );
  });

  it("allows defining and saving a review sub-workflow on create_pull_request steps but not github_mcp steps", async () => {
    apiMocks.listProjectWorkflows.mockResolvedValue([]);
    apiMocks.createProjectWorkflow.mockResolvedValue({
      ...sampleWorkflow,
      id: 101,
      name: "PR Review Flow",
      steps: [],
    });

    render(ProjectWorkflowsView, {
      props: { project: baseProject, gitInfo: null, onBack: vi.fn() },
    });
    await flushUi();

    await fireEvent.input(screen.getByLabelText("Workflow Name"), {
      target: { value: "PR Review Flow" },
    });

    // Add a github_mcp step: must NOT show sub-workflow editor.
    await fireEvent.click(
      screen.getByRole("button", { name: /Add GitHub MCP Step/ }),
    );
    expect(screen.queryByTestId("review-sub-workflow-editor")).toBeNull();

    // Add a create_pull_request step: MUST show sub-workflow editor.
    await fireEvent.click(
      screen.getByRole("button", { name: /Add Create Pull Request Step/ }),
    );
    expect(screen.getByTestId("review-sub-workflow-editor")).toBeTruthy();

    // Add a Script step inside the review sub-workflow.
    await fireEvent.click(screen.getByTestId("add-sub-workflow-step-script"));
    const subCard = screen.getByTestId("sub-workflow-step-card");
    const cmdInput = subCard.querySelector("input[id^='wf-step-cmd-']");
    await fireEvent.input(cmdInput, { target: { value: "pnpm test" } });

    await fireEvent.click(
      screen.getByRole("button", { name: "Create Workflow" }),
    );
    await flushUi();

    expect(apiMocks.createProjectWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "PR Review Flow",
        steps: [
          expect.objectContaining({ step_type: "github_mcp" }),
          expect.objectContaining({
            step_type: "create_pull_request",
            create_pr_config: expect.objectContaining({
              review_sub_workflow: [
                expect.objectContaining({
                  step_type: "script",
                  command: "pnpm test",
                }),
              ],
            }),
          }),
        ],
      }),
    );
  });

  it("opens and closes workflow item actions menu via Escape, outside click, and Duplicate selection", async () => {
    const duplicatedWorkflow = {
      ...sampleWorkflow,
      id: 99,
      name: "CI Pipeline - Copy",
      is_default: false,
    };
    apiMocks.listProjectWorkflows
      .mockResolvedValueOnce([sampleWorkflow])
      .mockResolvedValueOnce([sampleWorkflow, duplicatedWorkflow]);
    apiMocks.createProjectWorkflow.mockResolvedValueOnce(duplicatedWorkflow);

    render(ProjectWorkflowsView, {
      props: { project: baseProject, gitInfo: null, onBack: vi.fn() },
    });
    await flushUi();

    const trigger = screen.getByTestId("workflow-actions-trigger");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("menu")).toBeNull();

    // Open menu and close via Escape
    await fireEvent.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("menuitem", { name: "Duplicate" })).toBeTruthy();

    await fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(trigger);

    // Open menu and close via outside click
    await fireEvent.click(trigger);
    expect(screen.getByRole("menu")).toBeTruthy();
    await fireEvent.click(document.body);
    expect(screen.queryByRole("menu")).toBeNull();

    // Open menu and select Duplicate
    await fireEvent.click(trigger);
    await fireEvent.click(screen.getByRole("menuitem", { name: "Duplicate" }));
    expect(screen.queryByRole("menu")).toBeNull();
    await flushUi();

    expect(apiMocks.createProjectWorkflow).toHaveBeenCalledWith({
      projectId: 1,
      name: "CI Pipeline - Copy",
      isDefault: false,
      branchTemplate: "feat/{key}-{title}",
      baseBranch: "main",
      steps: [
        {
          step_type: "script",
          label: "Run tests",
          command: "pnpm test",
          config: null,
          github_config: null,
          commit_push_config: null,
          create_pr_config: null,
          js_script_config: null,
          js_install_config: null,
          slack_notification: null,
          issue_update: null,
        },
      ],
    });
    expect(screen.getByText("Saved Workflows (2)")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /CI Pipeline - Copy/ }),
    ).toBeTruthy();
    expect(screen.getByLabelText("Workflow Name").value).toBe(
      "CI Pipeline - Copy",
    );
    expect(screen.getByLabelText("Default for this project").checked).toBe(
      false,
    );
  });

  it("disables three-dots trigger and Duplicate option while save, delete, or duplicate runs and shows error on duplicate failure", async () => {
    const saveDeferred = createDeferred();
    const deleteDeferred = createDeferred();
    const dupDeferred = createDeferred();
    apiMocks.updateProjectWorkflow.mockReturnValueOnce(saveDeferred.promise);
    apiMocks.deleteProjectWorkflow.mockReturnValueOnce(deleteDeferred.promise);
    apiMocks.createProjectWorkflow.mockReturnValueOnce(dupDeferred.promise);

    render(ProjectWorkflowsView, {
      props: { project: baseProject, gitInfo: null, onBack: vi.fn() },
    });
    await flushUi();

    const trigger = screen.getByTestId("workflow-actions-trigger");

    // While saving is in-flight, three-dots trigger is disabled
    await fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await flushUi();
    expect(trigger.disabled).toBe(true);
    saveDeferred.resolve(sampleWorkflow);
    await flushUi();
    await flushUi();
    expect(trigger.disabled).toBe(false);

    // While deleting is in-flight, three-dots trigger is disabled
    await fireEvent.click(
      screen.getByRole("button", { name: "Delete Workflow" }),
    );
    await flushUi();
    expect(trigger.disabled).toBe(true);
    deleteDeferred.reject(new Error("Delete failed"));
    await flushUi();
    expect(trigger.disabled).toBe(false);

    // While duplicating is in-flight, trigger and action buttons are disabled
    await fireEvent.click(trigger);
    await fireEvent.click(screen.getByRole("menuitem", { name: "Duplicate" }));
    await flushUi();

    expect(trigger.disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Save Changes" }).disabled).toBe(
      true,
    );
    expect(
      screen.getByRole("button", { name: "Delete Workflow" }).disabled,
    ).toBe(true);
    expect(screen.getByRole("button", { name: /New Workflow/ }).disabled).toBe(
      true,
    );

    // Reject duplication -> error shown in workflow-error-banner and buttons re-enabled
    dupDeferred.reject(new Error("Duplicate failed"));
    await flushUi();

    expect(screen.getByTestId("workflow-error-banner").textContent).toContain(
      "Duplicate failed",
    );
    expect(trigger.disabled).toBe(false);

    // Also verify WorkflowListSidebar disables Duplicate menuitem when disabled becomes true while open
    cleanup();
    const onDuplicate = vi.fn();
    const { rerender } = render(WorkflowListSidebar, {
      props: {
        workflows: [sampleWorkflow],
        selectedId: sampleWorkflow.id,
        loading: false,
        draftName: "",
        disabled: false,
        onSelect: vi.fn(),
        onDuplicate,
      },
    });
    const sidebarTrigger = screen.getByTestId("workflow-actions-trigger");
    await fireEvent.click(sidebarTrigger);
    const dupItem = screen.getByRole("menuitem", { name: "Duplicate" });
    expect(dupItem.disabled).toBe(false);

    await rerender({
      workflows: [sampleWorkflow],
      selectedId: sampleWorkflow.id,
      loading: false,
      draftName: "",
      disabled: true,
      onSelect: vi.fn(),
      onDuplicate,
    });
    expect(sidebarTrigger.disabled).toBe(true);
    expect(dupItem.disabled).toBe(true);
    await fireEvent.click(dupItem);
    expect(onDuplicate).not.toHaveBeenCalled();
  });
});
