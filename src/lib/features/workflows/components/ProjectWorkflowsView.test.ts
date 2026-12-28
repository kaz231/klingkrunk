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
  listProjectBlackboardExamples: vi.fn(),
  listProjectPrTemplates: vi.fn(),
  listProjectGithubWorkflows: vi.fn(),
  listProjectRemoteBranches: vi.fn(),
  detectProjectTechnologies: vi.fn(),
  listLlmModels: vi.fn(),
}));

vi.mock("../api.js", () => ({
  listProjectWorkflows: apiMocks.listProjectWorkflows,
  createProjectWorkflow: apiMocks.createProjectWorkflow,
  updateProjectWorkflow: apiMocks.updateProjectWorkflow,
  deleteProjectWorkflow: apiMocks.deleteProjectWorkflow,
  detectCodingAgents: apiMocks.detectCodingAgents,
  listCodingAgentModels: apiMocks.listCodingAgentModels,
  listProjectBlackboardExamples: apiMocks.listProjectBlackboardExamples,
}));

vi.mock("$lib/features/projects", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("$lib/features/projects")>();
  return {
    ...actual,
    listProjectPrTemplates: apiMocks.listProjectPrTemplates,
    listProjectGithubWorkflows: apiMocks.listProjectGithubWorkflows,
    listProjectRemoteBranches: apiMocks.listProjectRemoteBranches,
    detectProjectTechnologies: apiMocks.detectProjectTechnologies,
  };
});

vi.mock("$lib/features/connectors", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("$lib/features/connectors")>();
  return {
    ...actual,
    listLlmModels: apiMocks.listLlmModels,
  };
});

import type { Project, ProjectTechnologies } from "$lib/features/projects";
import type {
  CreateProjectWorkflowParams,
  UpdateProjectWorkflowParams,
} from "../api.js";
import type {
  Workflow,
  WorkflowEdgeInput,
  WorkflowLoopGroupInput,
  WorkflowNode,
  WorkflowNodeInput,
} from "../types.js";
import ProjectWorkflowsView from "./ProjectWorkflowsView.svelte";
import WorkflowListSidebar from "./WorkflowListSidebar.svelte";

function createDeferred<T = unknown>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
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

async function clickNode(wrapper: Element) {
  const btn = wrapper.querySelector('[role="button"][tabindex="0"]') ?? wrapper;
  await fireEvent.click(btn);
  await flushUi();
}

async function openWorktreeDrawer() {
  await clickNode(screen.getByTestId("workflow-worktree-node"));
}

async function openStepDrawer(index: number) {
  const nodes = screen.getAllByTestId("workflow-step-node");
  await clickNode(nodes[index]);
}

async function addMainStep(stepType: string) {
  await fireEvent.click(screen.getByTestId("workflow-add-node-main"));
  await flushUi();
  await fireEvent.click(screen.getByTestId(`add-node-option-step:${stepType}`));
  await fireEvent.click(screen.getByTestId("confirm-add-workflow-node"));
  await flushUi();
}

async function addElementToStep(stepIndex: number, optionId: string) {
  const addBtns = screen.getAllByTestId("workflow-add-node-step");
  await fireEvent.click(addBtns[stepIndex]);
  await flushUi();
  await fireEvent.click(screen.getByTestId(`add-node-option-${optionId}`));
  await fireEvent.click(screen.getByTestId("confirm-add-workflow-node"));
  await flushUi();
}

async function addReviewSubStep(stepType: string) {
  await fireEvent.click(screen.getByTestId("workflow-add-node-review"));
  await flushUi();
  await fireEvent.click(screen.getByTestId(`add-node-option-step:${stepType}`));
  await fireEvent.click(screen.getByTestId("confirm-add-workflow-node"));
  await flushUi();
}

async function addConflictSubStep(stepType: string) {
  await fireEvent.click(screen.getByTestId("workflow-add-node-conflict"));
  await flushUi();
  await fireEvent.click(screen.getByTestId(`add-node-option-step:${stepType}`));
  await fireEvent.click(screen.getByTestId("confirm-add-workflow-node"));
  await flushUi();
}

const baseProject: Project = {
  id: 1,
  name: "KlingKrunk",
  path: "/tmp/klingkrunk",
  github_connector_id: "gh-1",
  slack_connector_id: "sl-1",
  created_at: "",
  updated_at: "",
};

const sampleWorkflow: Workflow = {
  id: 10,
  project_id: 1,
  name: "CI Pipeline",
  is_default: true,
  branch_template: "feat/{key}-{title}",
  base_branch: "main",
  created_at: "",
  updated_at: "",
  nodes: [
    {
      id: 100,
      workflow_id: 10,
      node_key: "start",
      node_type: "start",
      label: null,
      command: "",
      loop_group_key: null,
      start_config: {},
      end_config: null,
      config: null,
      github_config: null,
      commit_push_config: null,
      create_pr_config: null,
      js_script_config: null,
      js_install_config: null,
      makefile_config: null,
      slack_notification: null,
    },
    {
      id: 101,
      workflow_id: 10,
      node_key: "step_1",
      node_type: "script",
      label: "Run tests",
      command: "pnpm test",
      loop_group_key: null,
      start_config: null,
      end_config: null,
      config: null,
      github_config: null,
      commit_push_config: null,
      create_pr_config: null,
      js_script_config: null,
      js_install_config: null,
      makefile_config: null,
      slack_notification: null,
    },
    {
      id: 102,
      workflow_id: 10,
      node_key: "end",
      node_type: "end",
      label: null,
      command: "",
      loop_group_key: null,
      start_config: null,
      end_config: {},
      config: null,
      github_config: null,
      commit_push_config: null,
      create_pr_config: null,
      js_script_config: null,
      js_install_config: null,
      makefile_config: null,
      slack_notification: null,
    },
  ],
  edges: [
    {
      id: 1,
      workflow_id: 10,
      source_node_key: "start",
      event: "completed",
      target_node_key: "step_1",
      edge_order: 1,
    },
    {
      id: 2,
      workflow_id: 10,
      source_node_key: "step_1",
      event: "completed",
      target_node_key: "end",
      edge_order: 2,
    },
  ],
  loop_groups: [],
};

function toSavedWorkflow(
  id: number,
  projectId: number,
  input: {
    name: string;
    isDefault: boolean;
    branchTemplate: string;
    baseBranch?: string | null;
    nodes: WorkflowNodeInput[];
    edges: WorkflowEdgeInput[];
    loopGroups: WorkflowLoopGroupInput[];
  },
): Workflow {
  return {
    id,
    project_id: projectId,
    name: input.name,
    is_default: input.isDefault,
    branch_template: input.branchTemplate,
    base_branch: input.baseBranch ?? null,
    updated_at: "",
    created_at: "",
    nodes: input.nodes.map((n, idx) => ({
      id: 200 + idx,
      workflow_id: id,
      node_key: n.node_key,
      node_type: n.node_type as WorkflowNode["node_type"],
      label: n.label ?? null,
      command: n.command ?? "",
      loop_group_key: n.loop_group_key ?? null,
      start_config: n.start_config ?? null,
      end_config: n.end_config ?? null,
      config: n.config ?? null,
      github_config: n.github_config ?? null,
      commit_push_config: n.commit_push_config ?? null,
      create_pr_config: n.create_pr_config ?? null,
      update_pr_description_config: n.update_pr_description_config ?? null,
      js_script_config: n.js_script_config ?? null,
      js_install_config: n.js_install_config ?? null,
      makefile_config: n.makefile_config ?? null,
      slack_notification: n.slack_notification ?? null,
      issue_update: n.issue_update ?? null,
      retry_limit: n.retry_limit ?? null,
    })),
    edges: input.edges.map((e, idx) => ({
      id: 300 + idx,
      workflow_id: id,
      source_node_key: e.source_node_key,
      event: e.event,
      target_node_key: e.target_node_key,
      edge_order: idx + 1,
    })),
    loop_groups: input.loopGroups.map((g, idx) => ({
      id: 400 + idx,
      workflow_id: id,
      group_key: g.group_key,
      label: g.label ?? null,
      iteration_limit: g.iteration_limit,
      entry_node_key: g.entry_node_key,
    })),
  };
}

beforeAll(() => {
  Element.prototype.getAnimations ??= () => [];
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
  apiMocks.listProjectWorkflows.mockResolvedValue([sampleWorkflow]);
  apiMocks.createProjectWorkflow.mockImplementation(
    async (args: CreateProjectWorkflowParams) =>
      toSavedWorkflow(99, args.projectId, args),
  );
  apiMocks.updateProjectWorkflow.mockImplementation(
    async (args: UpdateProjectWorkflowParams) =>
      toSavedWorkflow(args.workflowId, 1, args),
  );
  apiMocks.deleteProjectWorkflow.mockResolvedValue(undefined);
  apiMocks.listProjectBlackboardExamples.mockResolvedValue({});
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
  apiMocks.listProjectGithubWorkflows.mockResolvedValue([
    {
      name: "CI",
      filename: "ci.yml",
      relative_path: ".github/workflows/ci.yml",
    },
    {
      name: "Deploy",
      filename: "deploy.yaml",
      relative_path: ".github/workflows/deploy.yaml",
    },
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
  it("renders loading state, empty auto-draft canvas, error state, header git badge, and onBack", async () => {
    const deferred = createDeferred<Workflow[]>();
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
    expect(screen.getByTestId("workflow-canvas-loading")).toBeTruthy();

    deferred.resolve([]);
    await flushUi();

    expect(screen.getByText("Saved Workflows (0)")).toBeTruthy();
    expect(screen.getByText("Unsaved draft")).toBeTruthy();
    expect(
      (screen.getByLabelText("Workflow Name") as HTMLInputElement).value,
    ).toBe("Default Workflow");
    expect(
      (screen.getByLabelText("Default for this project") as HTMLInputElement)
        .checked,
    ).toBe(true);
    expect(screen.getByTestId("workflow-flow-canvas")).toBeTruthy();
    expect(screen.getByTestId("workflow-worktree-node")).toBeTruthy();
    expect(screen.getByTestId("workflow-add-node-main")).toBeTruthy();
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
    expect(
      (screen.getByLabelText("Workflow Name") as HTMLInputElement).value,
    ).toBe("Other Workflow");
  });

  it("shows error banner, canvas error state, and empty-list message when initial listProjectWorkflows rejects", async () => {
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
    expect(screen.getByTestId("workflow-canvas-error")).toBeTruthy();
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

    expect(
      (screen.getByLabelText("Workflow Name") as HTMLInputElement).value,
    ).toBe("CI Pipeline");
    expect(screen.queryByText(/no cli|no llm|no tmpl|no tech/)).toBeNull();
    await fireEvent.click(screen.getByTestId("workflow-add-node-main"));
    await flushUi();
    expect(screen.queryByTestId("add-node-option-step:js_install")).toBeNull();
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it("supports workflow selection, SideDrawer worktree config, unsaved edit persistence on drawer close, and CRUD", async () => {
    const secondWf: Workflow = {
      id: 11,
      project_id: 1,
      name: "Release",
      is_default: false,
      branch_template: "release/{key}",
      base_branch: "legacy-base",
      nodes: [],
      edges: [],
      loop_groups: [],
      updated_at: "",
      created_at: "",
    };
    apiMocks.listProjectWorkflows.mockResolvedValue([sampleWorkflow, secondWf]);

    render(ProjectWorkflowsView, {
      props: { project: baseProject, gitInfo: null, onBack: vi.fn() },
    });
    await flushUi();

    expect(screen.getByText("Saved Workflows (2)")).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: /Release/ }));
    expect(
      (screen.getByLabelText("Workflow Name") as HTMLInputElement).value,
    ).toBe("Release");

    await openWorktreeDrawer();
    expect(
      screen.getByRole("option", { name: "legacy-base (not in remote refs)" }),
    ).toBeTruthy();

    // Update branch template, close drawer, verify unsaved edit persists on node and on reopen
    await fireEvent.input(screen.getByLabelText("Branch Naming Template"), {
      target: { value: "release/{key}-rc" },
    });
    await fireEvent.click(
      screen.getByRole("button", { name: "Close configuration drawer" }),
    );
    await flushUi();
    expect(screen.getByTestId("workflow-worktree-node").textContent).toContain(
      "release/{key}-rc",
    );
    await openWorktreeDrawer();
    expect(
      (screen.getByLabelText("Branch Naming Template") as HTMLInputElement)
        .value,
    ).toBe("release/{key}-rc");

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
        branchTemplate: "release/{key}-rc",
        baseBranch: "legacy-base",
      }),
    );
    expect(screen.getByText("Workflow saved.")).toBeTruthy();

    // Start new workflow, use branch placeholder, add script step via dialog, and create
    await fireEvent.click(screen.getByRole("button", { name: /New Workflow/ }));
    expect(
      (screen.getByLabelText("Workflow Name") as HTMLInputElement).value,
    ).toBe("");
    expect(
      (screen.getByLabelText("Default for this project") as HTMLInputElement)
        .checked,
    ).toBe(false);
    await fireEvent.input(screen.getByLabelText("Workflow Name"), {
      target: { value: "Hotfix" },
    });
    await openWorktreeDrawer();
    await fireEvent.click(screen.getByTestId("add-context-button"));
    await flushUi();
    await fireEvent.click(screen.getByTestId("blackboard-leaf-task.key"));
    await fireEvent.click(screen.getByTestId("blackboard-add-confirm"));
    await flushUi();
    expect(
      (screen.getByLabelText("Branch Naming Template") as HTMLInputElement)
        .value,
    ).toBe("{key}-{title} {task.key}");

    await addMainStep("script");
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
        nodes: expect.arrayContaining([
          expect.objectContaining({
            node_type: "script",
            command: "echo hotfix",
          }),
        ]),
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

  it("edits all 7 step types via Dialog & SideDrawer, attaches Slack node, reorders/removes steps, and validates Save", async () => {
    apiMocks.listProjectWorkflows.mockResolvedValue([]);

    render(ProjectWorkflowsView, {
      props: {
        project: { ...baseProject, github_connector_id: null },
        gitInfo: null,
        onBack: vi.fn(),
      },
    });
    await flushUi();

    const saveBtn = screen.getByRole("button", {
      name: "Create Workflow",
    }) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(false);
    await fireEvent.input(screen.getByLabelText("Workflow Name"), {
      target: { value: "  " },
    });
    expect(saveBtn.disabled).toBe(true);
    await fireEvent.input(screen.getByLabelText("Workflow Name"), {
      target: { value: "Full Pipeline" },
    });
    expect(saveBtn.disabled).toBe(false);

    // 1. Add AI Agent Step + test prompt blackboard placeholder insertion
    await addMainStep("ai_agent");
    expect(saveBtn.disabled).toBe(true);
    const promptTextarea = screen.getByLabelText(
      "Prompt",
    ) as HTMLTextAreaElement;
    await fireEvent.input(promptTextarea, { target: { value: "Fix " } });
    await fireEvent.click(screen.getByTestId("add-context-button"));
    await flushUi();
    await fireEvent.click(
      screen.getByTestId("blackboard-leaf-task.description"),
    );
    await fireEvent.click(screen.getByTestId("blackboard-add-confirm"));
    await flushUi();
    expect(promptTextarea.value).toBe("Fix {task.description}");
    expect(saveBtn.disabled).toBe(false);

    // 2. Add GitHub MCP Step + switch tool + test number input
    await addMainStep("github_mcp");
    expect(
      screen.getAllByText("No GitHub account assigned to project").length,
    ).toBeGreaterThan(0);
    await fireEvent.change(screen.getByLabelText("GitHub MCP Tool"), {
      target: { value: "pull_request_review_write" },
    });
    const prNumInput = screen.getByLabelText(
      "Pull Request #",
    ) as HTMLInputElement;
    await fireEvent.input(prNumInput, { target: { value: "42" } });
    expect(prNumInput.value).toBe("42");

    // 3. Add Commit & Push Step + toggle {ai_summary} + blackboard placeholder
    await addMainStep("commit_push");
    const cpMsgInput = screen.getByLabelText(
      "Commit Message Format",
    ) as HTMLInputElement;
    await fireEvent.input(cpMsgInput, { target: { value: "chore:" } });
    await fireEvent.click(screen.getByTestId("add-context-commit-message"));
    await flushUi();
    await fireEvent.click(screen.getByTestId("blackboard-leaf-task.key"));
    await fireEvent.click(screen.getByTestId("blackboard-add-confirm"));
    await flushUi();
    expect(cpMsgInput.value).toBe("chore: {task.key}");
    expect(
      screen.getByText(/AI summary generation will be skipped/),
    ).toBeTruthy();

    // 4. Add Create Pull Request Step + switch to custom template + blackboard placeholder
    await addMainStep("create_pull_request");
    await fireEvent.change(screen.getByLabelText("PR Template"), {
      target: { value: "" },
    });
    const customPrEl = screen.getByLabelText(
      "Custom PR Description Template",
    ) as HTMLTextAreaElement;
    await fireEvent.input(customPrEl, { target: { value: "   " } });
    expect(saveBtn.disabled).toBe(true);
    await fireEvent.input(customPrEl, { target: { value: "Body" } });
    await fireEvent.click(screen.getByTestId("add-context-pr-template"));
    await flushUi();
    await fireEvent.click(screen.getByTestId("blackboard-leaf-task.title"));
    await fireEvent.click(screen.getByTestId("blackboard-add-confirm"));
    await flushUi();
    expect(customPrEl.value).toBe("Body {task.title}");
    expect(saveBtn.disabled).toBe(false);

    // 5. Add JS Install & JS Script steps + CWD switch
    await addMainStep("js_install");
    await addMainStep("js_script");
    expect(screen.getAllByText("pnpm run test").length).toBeGreaterThan(0);
    await fireEvent.change(screen.getByLabelText(/Working Directory/), {
      target: { value: "apps/web" },
    });
    expect(screen.getAllByText("npm run dev").length).toBeGreaterThan(0);

    // 6. Attach Slack notification to step 0 via its plus-button Dialog
    await addElementToStep(0, "attach:slack_notification");
    expect(screen.getByTestId("workflow-slack-node")).toBeTruthy();
    expect(saveBtn.disabled).toBe(true);
    await fireEvent.input(screen.getByLabelText("Channel ID"), {
      target: { value: "C999" },
    });
    const slackMsg = screen.getByLabelText(
      "Message Template",
    ) as HTMLTextAreaElement;
    await fireEvent.input(slackMsg, { target: { value: "Done " } });
    await fireEvent.click(screen.getByTestId("add-context-button"));
    await flushUi();
    await fireEvent.click(
      screen.getByTestId("blackboard-leaf-workflow.pr_url"),
    );
    await fireEvent.click(screen.getByTestId("blackboard-add-confirm"));
    await flushUi();
    expect(slackMsg.value).toBe("Done {workflow.pr_url}");
    expect(saveBtn.disabled).toBe(false);

    // 7. Reorder and remove steps via SideDrawer
    await openStepDrawer(0);
    expect(
      (
        screen.getByRole("button", {
          name: "Move step up",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    await fireEvent.click(
      screen.getByRole("button", { name: "Move step down" }),
    );
    await flushUi();
    await openStepDrawer(0);
    await fireEvent.click(screen.getByRole("button", { name: "Remove step" }));
    await flushUi();

    await fireEvent.click(saveBtn);
    await flushUi();
    expect(apiMocks.createProjectWorkflow).toHaveBeenCalledTimes(1);
    const savedNodes = apiMocks.createProjectWorkflow.mock.calls[0][0]
      .nodes as WorkflowNodeInput[];
    expect(savedNodes.some((s) => s.node_type === "create_pull_request")).toBe(
      true,
    );
    expect(savedNodes.some((s) => s.node_type === "js_script")).toBe(true);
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

    const saveBtn = screen.getByRole("button", {
      name: "Save Changes",
    }) as HTMLButtonElement;
    await fireEvent.click(saveBtn);
    await flushUi();
    expect(screen.getByText(/Invalid JSON args/)).toBeTruthy();
    expect(saveBtn.disabled).toBe(false);

    const delBtn = screen.getByRole("button", {
      name: "Delete Workflow",
    }) as HTMLButtonElement;
    await fireEvent.click(delBtn);
    await flushUi();
    expect(screen.getByText(/Delete failed/)).toBeTruthy();
    expect(delBtn.disabled).toBe(false);
  });

  it("exercises Claude controls, undetected agent warnings, Reset to default, and Slack node removal", async () => {
    apiMocks.listProjectWorkflows.mockResolvedValueOnce([
      {
        id: 20,
        project_id: 1,
        name: "Loaded Complex",
        is_default: false,
        branch_template: "{key}",
        base_branch: null,
        updated_at: "",
        created_at: "",
        nodes: [
          {
            id: 200,
            workflow_id: 20,
            node_key: "start",
            node_type: "start",
            label: null,
            command: "",
            loop_group_key: null,
            start_config: {},
            end_config: null,
            config: null,
            github_config: null,
            commit_push_config: null,
            create_pr_config: null,
            js_script_config: null,
            js_install_config: null,
            slack_notification: null,
          },
          {
            id: 201,
            workflow_id: 20,
            node_key: "step_1",
            node_type: "ai_agent",
            label: "Agent",
            command: "",
            loop_group_key: null,
            start_config: null,
            end_config: null,
            config: {
              agent: "codex",
              model: null,
              effort: null,
              permission_mode: "default",
              interactive: false,
              prompt: "Run {key}",
            },
            github_config: null,
            commit_push_config: null,
            create_pr_config: null,
            js_script_config: null,
            js_install_config: null,
            slack_notification: {
              channel_id: "C1",
              message_template: "Hi",
            },
          },
          {
            id: 202,
            workflow_id: 20,
            node_key: "step_2",
            node_type: "commit_push",
            label: "Commit",
            command: "",
            loop_group_key: null,
            start_config: null,
            end_config: null,
            config: null,
            github_config: null,
            commit_push_config: {
              message_template: "{issue_key}: {ai_summary}",
              summary_prompt: "Custom prompt",
              agent: "claude",
              model: "sonnet",
              effort: "high",
            },
            create_pr_config: null,
            js_script_config: null,
            js_install_config: null,
            slack_notification: null,
          },
          {
            id: 203,
            workflow_id: 20,
            node_key: "step_3",
            node_type: "create_pull_request",
            label: "PR",
            command: "",
            loop_group_key: null,
            start_config: null,
            end_config: null,
            config: null,
            github_config: null,
            commit_push_config: null,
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
            js_script_config: null,
            js_install_config: null,
            slack_notification: null,
          },
          {
            id: 204,
            workflow_id: 20,
            node_key: "end",
            node_type: "end",
            label: null,
            command: "",
            loop_group_key: null,
            start_config: null,
            end_config: {},
            config: null,
            github_config: null,
            commit_push_config: null,
            create_pr_config: null,
            js_script_config: null,
            js_install_config: null,
            slack_notification: null,
          },
        ],
        edges: [
          {
            id: 1,
            workflow_id: 20,
            source_node_key: "start",
            event: "completed",
            target_node_key: "step_1",
            edge_order: 1,
          },
          {
            id: 2,
            workflow_id: 20,
            source_node_key: "step_1",
            event: "completed",
            target_node_key: "step_2",
            edge_order: 2,
          },
          {
            id: 3,
            workflow_id: 20,
            source_node_key: "step_2",
            event: "completed",
            target_node_key: "step_3",
            edge_order: 3,
          },
          {
            id: 4,
            workflow_id: 20,
            source_node_key: "step_3",
            event: "completed",
            target_node_key: "end",
            edge_order: 4,
          },
        ],
        loop_groups: [],
      },
    ]);

    render(ProjectWorkflowsView, {
      props: { project: baseProject, gitInfo: null, onBack: vi.fn() },
    });
    await flushUi();

    expect(screen.getByText("Not detected on this machine")).toBeTruthy();
    expect(screen.getByTestId("workflow-slack-node")).toBeTruthy();

    // Open AI Agent node -> switch to claude to reveal Permissions
    await openStepDrawer(0);
    await fireEvent.change(screen.getByLabelText("Coding Agent"), {
      target: { value: "claude" },
    });
    expect(screen.getByLabelText("Permissions")).toBeTruthy();

    // Open Commit & Push node -> Reset to default
    await openStepDrawer(1);
    await fireEvent.click(
      screen.getByRole("button", { name: "Reset to default" }),
    );
    expect(
      (screen.getByLabelText("AI Summary Prompt") as HTMLTextAreaElement).value,
    ).toContain("conventional commit summary");

    // Open Create PR node -> verify model warning and Reset to default
    await openStepDrawer(2);
    expect(
      screen.getByText(/Model not downloaded yet\. Download it in Settings/),
    ).toBeTruthy();
    await fireEvent.click(
      screen.getByRole("button", { name: "Reset to default" }),
    );
    expect(
      (screen.getByLabelText("PR Generation Prompt") as HTMLTextAreaElement)
        .value,
    ).toContain("pull request title");

    // Click Slack node -> Remove
    await clickNode(screen.getByTestId("workflow-slack-node"));
    await fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await flushUi();
    expect(screen.queryByTestId("workflow-slack-node")).toBeNull();
  });

  it("prevents ABA P1->P2->P1 stale race from overwriting fresh P1 state", async () => {
    const p1ListSlow = createDeferred<Workflow[]>();
    const p1TechSlow = createDeferred<ProjectTechnologies | null>();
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
    expect(
      (screen.getByLabelText("Workflow Name") as HTMLInputElement).value,
    ).toBe("P2 Workflow");

    // Switch P2 -> P1 (fresh fast resolution)
    apiMocks.listProjectWorkflows.mockResolvedValueOnce(p1FreshList);
    await rerender({
      project: baseProject,
      gitInfo: null,
      onBack: vi.fn(),
    });
    await flushUi();
    expect(
      (screen.getByLabelText("Workflow Name") as HTMLInputElement).value,
    ).toBe("P1 Fresh Workflow");

    // Now resolve the initial stale P1 requests late
    p1ListSlow.resolve([
      { ...sampleWorkflow, id: 101, project_id: 1, name: "P1 Ancient Stale" },
    ]);
    p1TechSlow.resolve({
      javascript: {
        detected: true,
        primary_package_manager: "npm",
        packages: [],
        install_targets: [{ cwd: ".", name: "root", package_manager: "npm" }],
      },
    });
    await flushUi();

    expect(
      (screen.getByLabelText("Workflow Name") as HTMLInputElement).value,
    ).toBe("P1 Fresh Workflow");
    expect(screen.queryByText("P1 Ancient Stale")).toBeNull();
    await fireEvent.click(screen.getByTestId("workflow-add-node-main"));
    await flushUi();
    expect(
      screen.getByTestId("add-node-option-step:js_install").textContent,
    ).toContain("Install pnpm dependencies");
  });

  it("clears workflows, savedBanner, and tech options immediately on P1->P2 switch and on P2 fetch error", async () => {
    const p1Rendered = render(ProjectWorkflowsView, {
      props: { project: baseProject, gitInfo: null, onBack: vi.fn() },
    });
    await flushUi();

    await fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await flushUi();
    expect(screen.getByText("Workflow saved.")).toBeTruthy();

    const p2ListDeferred = createDeferred<Workflow[]>();
    const p2TechDeferred = createDeferred<ProjectTechnologies | null>();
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

    expect(screen.queryByText("Workflow saved.")).toBeNull();
    expect(screen.queryByText("CI Pipeline")).toBeNull();
    expect(
      (screen.getByLabelText("Workflow Name") as HTMLInputElement).value,
    ).toBe("");

    p2ListDeferred.reject(new Error("P2 DB error"));
    p2TechDeferred.resolve(null);
    await flushUi();

    expect(screen.getByText(/P2 DB error/)).toBeTruthy();
    expect(screen.getByText("No workflows configured yet.")).toBeTruthy();
    expect(screen.queryByText("Workflow saved.")).toBeNull();
    expect(screen.queryByText("CI Pipeline")).toBeNull();
    expect(
      (screen.getByLabelText("Workflow Name") as HTMLInputElement).value,
    ).toBe("");
  });

  it("discards in-flight handleSave and handleDelete results when switching projects", async () => {
    const p1SaveDeferred = createDeferred();
    apiMocks.updateProjectWorkflow.mockReturnValueOnce(p1SaveDeferred.promise);

    const { rerender } = render(ProjectWorkflowsView, {
      props: { project: baseProject, gitInfo: null, onBack: vi.fn() },
    });
    await flushUi();

    await fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    apiMocks.listProjectWorkflows.mockResolvedValueOnce([
      { ...sampleWorkflow, id: 22, project_id: 2, name: "P2 WF" },
    ]);
    await rerender({
      project: { ...baseProject, id: 2, name: "Project 2", path: "/tmp/p2" },
      gitInfo: null,
      onBack: vi.fn(),
    });
    await flushUi();
    expect(
      (screen.getByLabelText("Workflow Name") as HTMLInputElement).value,
    ).toBe("P2 WF");

    const callsAfterSwitch = apiMocks.listProjectWorkflows.mock.calls.length;
    p1SaveDeferred.resolve({ id: 10, name: "CI Pipeline" });
    await flushUi();

    expect(screen.queryByText("Workflow saved.")).toBeNull();
    expect(
      (screen.getByLabelText("Workflow Name") as HTMLInputElement).value,
    ).toBe("P2 WF");
    expect(apiMocks.listProjectWorkflows).toHaveBeenCalledTimes(
      callsAfterSwitch,
    );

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
    expect(
      (screen.getByLabelText("Workflow Name") as HTMLInputElement).value,
    ).toBe("P3 WF");
    expect(
      (
        screen.getByRole("button", {
          name: "Delete Workflow",
        }) as HTMLButtonElement
      ).disabled,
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

    await fireEvent.click(releaseBtn);
    expect(
      (screen.getByLabelText("Workflow Name") as HTMLInputElement).value,
    ).toBe("CI Pipeline");

    saveDeferred.resolve({ ...sampleWorkflow, name: "CI Pipeline" });
    await waitFor(() => {
      expect(screen.getByText("Workflow saved.")).toBeTruthy();
    });
    expect(newWfBtn.hasAttribute("disabled")).toBe(false);
    expect(
      screen.getByRole("button", { name: /Release/ }).hasAttribute("disabled"),
    ).toBe(false);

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
    const nameInput = screen.getByLabelText(
      "Workflow Name",
    ) as HTMLInputElement;
    await fireEvent.input(nameInput, { target: { value: "Unsaved Draft" } });
    expect(nameInput.value).toBe("Unsaved Draft");

    const fetchCallsBefore = apiMocks.listProjectWorkflows.mock.calls.length;

    await rerender({
      project: { ...baseProject, github_connector_id: "gh-2" },
      gitInfo: null,
      onBack: vi.fn(),
    });
    await flushUi();

    expect(
      (screen.getByLabelText("Workflow Name") as HTMLInputElement).value,
    ).toBe("Unsaved Draft");
    expect(apiMocks.listProjectWorkflows).toHaveBeenCalledTimes(
      fetchCallsBefore,
    );

    apiMocks.listProjectWorkflows.mockResolvedValueOnce([
      { ...sampleWorkflow, id: 55, project_id: 2, name: "Project 2 WF" },
    ]);
    await rerender({
      project: { ...baseProject, id: 2, name: "Other", path: "/tmp/other" },
      gitInfo: null,
      onBack: vi.fn(),
    });
    await flushUi();

    expect(
      (screen.getByLabelText("Workflow Name") as HTMLInputElement).value,
    ).toBe("Project 2 WF");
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
      nodes: [],
      edges: [],
      loop_groups: [],
    });

    render(ProjectWorkflowsView, {
      props: { project: baseProject, gitInfo: null, onBack: vi.fn() },
    });
    await flushUi();

    await fireEvent.input(screen.getByLabelText("Workflow Name"), {
      target: { value: "Antigravity Flow" },
    });
    await addMainStep("ai_agent");

    const agentSelect = screen.getByLabelText("Coding Agent");
    await fireEvent.change(agentSelect, { target: { value: "antigravity" } });
    await flushUi();

    expect(apiMocks.listCodingAgentModels).toHaveBeenCalledWith("antigravity");
    expect(screen.queryByLabelText("Effort")).toBeNull();
    expect(
      screen.getByLabelText("Run in sandbox (terminal restrictions enabled)"),
    ).toBeTruthy();

    await fireEvent.change(screen.getByLabelText("Model"), {
      target: { value: "gemini-4-neon-high" },
    });
    await fireEvent.change(screen.getByLabelText("Permissions"), {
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
        nodes: expect.arrayContaining([
          expect.objectContaining({
            node_type: "ai_agent",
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
        ]),
      }),
    );
  });

  it("supports Codex agent with Codex models, Codex effort levels, permissions, and sandbox toggle", async () => {
    apiMocks.detectCodingAgents.mockResolvedValue([
      { id: "claude", name: "Claude Code", path: "/usr/local/bin/claude" },
      { id: "codex", name: "Codex", path: "/opt/homebrew/bin/codex" },
    ]);
    apiMocks.listProjectWorkflows.mockResolvedValue([]);
    apiMocks.createProjectWorkflow.mockResolvedValue({
      ...sampleWorkflow,
      id: 100,
      name: "Codex Flow",
      nodes: [],
      edges: [],
      loop_groups: [],
    });

    render(ProjectWorkflowsView, {
      props: { project: baseProject, gitInfo: null, onBack: vi.fn() },
    });
    await flushUi();

    await fireEvent.input(screen.getByLabelText("Workflow Name"), {
      target: { value: "Codex Flow" },
    });
    await addMainStep("ai_agent");

    const agentSelect = screen.getByLabelText("Coding Agent");
    await fireEvent.change(agentSelect, { target: { value: "codex" } });
    await flushUi();

    const modelSelect = screen.getByLabelText("Model") as HTMLSelectElement;
    expect(Array.from(modelSelect.options).map((o) => o.value)).toEqual([
      "",
      "gpt-6.2-sol",
      "gpt-6.2-astra",
      "gpt-6.1-terra",
      "gpt-6.1-sol",
      "gpt-6-astra",
      "gpt-6-luna",
    ]);

    const effortSelect = screen.getByLabelText("Effort") as HTMLSelectElement;
    expect(
      Array.from(effortSelect.options).map((o) => ({
        value: o.value,
        label: o.textContent,
      })),
    ).toEqual([
      { value: "", label: "Default" },
      { value: "low", label: "Light" },
      { value: "medium", label: "medium" },
      { value: "high", label: "high" },
      { value: "xhigh", label: "Extra High" },
      { value: "max", label: "max" },
      { value: "ultra", label: "ultra" },
    ]);

    expect(
      screen.getByLabelText("Run in sandbox (terminal restrictions enabled)"),
    ).toBeTruthy();

    await fireEvent.change(modelSelect, { target: { value: "gpt-6.2-sol" } });
    await fireEvent.change(effortSelect, { target: { value: "xhigh" } });
    await fireEvent.change(screen.getByLabelText("Permissions"), {
      target: { value: "plan" },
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
        name: "Codex Flow",
        nodes: expect.arrayContaining([
          expect.objectContaining({
            node_type: "ai_agent",
            config: {
              agent: "codex",
              model: "gpt-6.2-sol",
              effort: "xhigh",
              permission_mode: "plan",
              sandbox: true,
              interactive: false,
              prompt: "Implement {key}",
            },
          }),
        ]),
      }),
    );
  });

  it("allows adding review sub-workflows on create_pull_request steps only and excludes create_pull_request inside review sub-workflow", async () => {
    apiMocks.listProjectWorkflows.mockResolvedValue([]);
    apiMocks.createProjectWorkflow.mockResolvedValue({
      ...sampleWorkflow,
      id: 101,
      name: "PR Review Flow",
      nodes: [],
      edges: [],
      loop_groups: [],
    });

    render(ProjectWorkflowsView, {
      props: { project: baseProject, gitInfo: null, onBack: vi.fn() },
    });
    await flushUi();

    await fireEvent.input(screen.getByLabelText("Workflow Name"), {
      target: { value: "PR Review Flow" },
    });

    // Add a github_mcp step: its add dialog must NOT offer review_sub_workflow
    await addMainStep("github_mcp");
    await fireEvent.click(screen.getAllByTestId("workflow-add-node-step")[0]);
    await flushUi();
    expect(
      screen.queryByTestId("add-node-option-attach:review_sub_workflow"),
    ).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await flushUi();

    // Add a create_pull_request step: its add dialog MUST offer review_sub_workflow
    await addMainStep("create_pull_request");
    await addElementToStep(1, "attach:review_sub_workflow");
    expect(screen.getByTestId("workflow-review-trigger-node")).toBeTruthy();

    // Open review branch add dialog: must NOT offer create_pull_request
    await fireEvent.click(screen.getByTestId("workflow-add-node-review"));
    await flushUi();
    expect(
      screen.queryByTestId("add-node-option-step:create_pull_request"),
    ).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await flushUi();

    // Add a Script step inside the review sub-workflow
    await addReviewSubStep("script");
    expect(screen.getByTestId("workflow-review-step-node")).toBeTruthy();
    await fireEvent.input(screen.getByLabelText("Command"), {
      target: { value: "pnpm test" },
    });

    await fireEvent.click(
      screen.getByRole("button", { name: "Create Workflow" }),
    );
    await flushUi();

    expect(apiMocks.createProjectWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "PR Review Flow",
        nodes: expect.arrayContaining([
          expect.objectContaining({
            node_key: "step_1",
            node_type: "github_mcp",
          }),
          expect.objectContaining({
            node_key: "step_2",
            node_type: "create_pull_request",
          }),
          expect.objectContaining({
            node_key: "step_2_review_1",
            node_type: "script",
            command: "pnpm test",
          }),
        ]),
        edges: expect.arrayContaining([
          {
            source_node_key: "step_2",
            event: "code_review_assigned",
            target_node_key: "step_2_review_1",
          },
        ]),
      }),
    );
  });

  it("supports adding multiple manual sub-workflows on a PR step, enforces non-empty names when multiple exist, and saves", async () => {
    apiMocks.listProjectWorkflows.mockResolvedValueOnce([]);
    apiMocks.createProjectWorkflow.mockResolvedValueOnce({
      id: 88,
      name: "Manual PR Flow",
      is_default: true,
      branch_template: "{key}-{title}",
      base_branch: null,
      nodes: [],
      edges: [],
      loop_groups: [],
      updated_at: "",
      created_at: "",
    });

    render(ProjectWorkflowsView, {
      props: { project: baseProject, gitInfo: null, onBack: vi.fn() },
    });
    await flushUi();

    await fireEvent.input(screen.getByLabelText("Workflow Name"), {
      target: { value: "Manual PR Flow" },
    });

    await addMainStep("create_pull_request");
    await addElementToStep(0, "attach:manual_sub_workflow");

    expect(screen.getAllByTestId("workflow-manual-trigger-node")).toHaveLength(
      1,
    );
    const createBtn = screen.getByRole("button", {
      name: "Create Workflow",
    }) as HTMLButtonElement;
    // Single manual sub-workflow without a name is allowed
    expect(createBtn.disabled).toBe(false);
    expect(screen.queryByTestId("workflow-validation-error")).toBeNull();

    // Add a step inside the first manual sub-workflow
    await fireEvent.click(screen.getByTestId("workflow-add-node-manual"));
    await flushUi();
    expect(
      screen.queryByTestId("add-node-option-step:create_pull_request"),
    ).toBeNull();
    await fireEvent.click(screen.getByTestId("add-node-option-step:ai_agent"));
    await fireEvent.click(screen.getByTestId("confirm-add-workflow-node"));
    await flushUi();
    expect(screen.getByTestId("workflow-manual-step-node")).toBeTruthy();
    await fireEvent.input(screen.getByLabelText("Prompt"), {
      target: { value: "Handle user request: {prompt}" },
    });

    // Add a second manual sub-workflow -> empty names now block saving and show validation errors
    await addElementToStep(0, "attach:manual_sub_workflow");
    expect(screen.getAllByTestId("workflow-manual-trigger-node")).toHaveLength(
      2,
    );
    expect(createBtn.disabled).toBe(true);
    expect(screen.getByTestId("workflow-validation-error")).toBeTruthy();
    expect(screen.getByTestId("manual-sub-workflow-name-error")).toBeTruthy();

    // Name the second manual sub-workflow (currently selected)
    await fireEvent.input(
      screen.getByTestId("manual-sub-workflow-name-input"),
      {
        target: { value: "Add Tests" },
      },
    );
    // Still blocked because first manual sub-workflow name is empty
    expect(createBtn.disabled).toBe(true);
    expect(screen.getByTestId("workflow-validation-error")).toBeTruthy();

    // Select first manual sub-workflow and name it
    const triggerNodes = screen.getAllByTestId("workflow-manual-trigger-node");
    await clickNode(triggerNodes[0]);
    expect(
      (screen.getByTestId("manual-sub-workflow-name-input") as HTMLInputElement)
        .value,
    ).toBe("");
    await fireEvent.input(
      screen.getByTestId("manual-sub-workflow-name-input"),
      {
        target: { value: "Fix Lint" },
      },
    );
    await flushUi();

    // Validation error clears and save succeeds
    expect(screen.queryByTestId("workflow-validation-error")).toBeNull();
    expect(createBtn.disabled).toBe(false);

    await fireEvent.click(createBtn);
    await flushUi();

    expect(apiMocks.createProjectWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Manual PR Flow",
        nodes: expect.arrayContaining([
          expect.objectContaining({
            node_key: "step_1",
            node_type: "create_pull_request",
          }),
        ]),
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

    await fireEvent.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("menuitem", { name: "Duplicate" })).toBeTruthy();

    await fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(trigger);

    await fireEvent.click(trigger);
    expect(screen.getByRole("menu")).toBeTruthy();
    await fireEvent.click(document.body);
    expect(screen.queryByRole("menu")).toBeNull();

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
      nodes: [
        expect.objectContaining({ node_key: "start", node_type: "start" }),
        expect.objectContaining({
          node_key: "step_1",
          node_type: "script",
          label: "Run tests",
          command: "pnpm test",
        }),
        expect.objectContaining({ node_key: "end", node_type: "end" }),
      ],
      edges: [
        {
          source_node_key: "start",
          event: "completed",
          target_node_key: "step_1",
        },
        {
          source_node_key: "step_1",
          event: "completed",
          target_node_key: "end",
        },
      ],
      loopGroups: [],
    });
    expect(screen.getByText("Saved Workflows (2)")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /CI Pipeline - Copy/ }),
    ).toBeTruthy();
    expect(
      (screen.getByLabelText("Workflow Name") as HTMLInputElement).value,
    ).toBe("CI Pipeline - Copy");
    expect(
      (screen.getByLabelText("Default for this project") as HTMLInputElement)
        .checked,
    ).toBe(false);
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

    const trigger = screen.getByTestId(
      "workflow-actions-trigger",
    ) as HTMLButtonElement;

    await fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await flushUi();
    expect(trigger.disabled).toBe(true);
    saveDeferred.resolve(sampleWorkflow);
    await flushUi();
    await flushUi();
    expect(trigger.disabled).toBe(false);

    await fireEvent.click(
      screen.getByRole("button", { name: "Delete Workflow" }),
    );
    await flushUi();
    expect(trigger.disabled).toBe(true);
    deleteDeferred.reject(new Error("Delete failed"));
    await flushUi();
    expect(trigger.disabled).toBe(false);

    await fireEvent.click(trigger);
    await fireEvent.click(screen.getByRole("menuitem", { name: "Duplicate" }));
    await flushUi();

    expect(trigger.disabled).toBe(true);
    expect(
      (
        screen.getByRole("button", {
          name: "Save Changes",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(
      (
        screen.getByRole("button", {
          name: "Delete Workflow",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(
      (
        screen.getByRole("button", {
          name: /New Workflow/,
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);

    dupDeferred.reject(new Error("Duplicate failed"));
    await flushUi();

    expect(screen.getByTestId("workflow-error-banner").textContent).toContain(
      "Duplicate failed",
    );
    expect(trigger.disabled).toBe(false);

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
    const sidebarTrigger = screen.getByTestId(
      "workflow-actions-trigger",
    ) as HTMLButtonElement;
    await fireEvent.click(sidebarTrigger);
    const dupItem = screen.getByRole("menuitem", {
      name: "Duplicate",
    }) as HTMLButtonElement;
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

  it("allows selecting a discovered Makefile and target in a Go project and saving", async () => {
    apiMocks.detectProjectTechnologies.mockResolvedValueOnce({
      javascript: null,
      go: {
        detected: true,
        makefiles: [
          {
            cwd: ".",
            filename: "Makefile",
            targets: ["build", "test"],
          },
          {
            cwd: "services/api",
            filename: "makefile",
            targets: ["lint", "run"],
          },
        ],
      },
    });
    apiMocks.listProjectWorkflows.mockResolvedValueOnce([]);

    render(ProjectWorkflowsView, {
      props: { project: baseProject, gitInfo: null, onBack: vi.fn() },
    });
    await flushUi();

    await fireEvent.input(screen.getByLabelText("Workflow Name"), {
      target: { value: "Go CI" },
    });

    await fireEvent.click(screen.getByTestId("workflow-add-node-main"));
    await flushUi();
    expect(screen.queryByTestId("add-node-option-step:js_script")).toBeNull();
    const mkOption = screen.getByTestId("add-node-option-step:makefile");
    expect(mkOption.textContent).toContain("Run Makefile target");
    await fireEvent.click(mkOption);
    await fireEvent.click(screen.getByTestId("confirm-add-workflow-node"));
    await flushUi();

    const drawer = screen.getByTestId("workflow-config-drawer");
    const makefileSelect = drawer.querySelector(
      'select[id^="wf-mk-path-"]',
    ) as HTMLSelectElement;
    const targetSelect = drawer.querySelector(
      'select[id^="wf-mk-target-"]',
    ) as HTMLSelectElement;
    const argsInput = drawer.querySelector(
      'input[id^="wf-mk-args-"]',
    ) as HTMLInputElement;

    expect(makefileSelect.value).toBe("Makefile");
    expect(targetSelect.value).toBe("build");

    await fireEvent.change(makefileSelect, {
      target: { value: "services/api/makefile" },
    });
    await flushUi();
    expect(targetSelect.value).toBe("lint");

    await fireEvent.change(targetSelect, { target: { value: "run" } });
    await fireEvent.input(argsInput, { target: { value: "PORT=8080" } });
    await flushUi();
    expect(drawer.textContent).toContain("make -f makefile run PORT=8080");
    expect(drawer.textContent).toContain("services/api");

    await fireEvent.click(
      screen.getByRole("button", { name: "Create Workflow" }),
    );
    await flushUi();

    expect(apiMocks.createProjectWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Go CI",
        nodes: expect.arrayContaining([
          expect.objectContaining({
            node_type: "makefile",
            makefile_config: {
              makefile_path: "services/api/makefile",
              target: "run",
              args: "PORT=8080",
            },
          }),
        ]),
      }),
    );
  });

  it("configures, saves, and removes conflict_sub_workflow only on create_pull_request steps", async () => {
    let savedWorkflow: Workflow | null = null;
    apiMocks.listProjectWorkflows.mockImplementation(async () =>
      savedWorkflow ? [savedWorkflow] : [],
    );
    apiMocks.createProjectWorkflow.mockImplementationOnce(
      async (input: CreateProjectWorkflowParams) => {
        savedWorkflow = toSavedWorkflow(95, input.projectId, input);
        return savedWorkflow;
      },
    );
    apiMocks.updateProjectWorkflow.mockImplementationOnce(
      async (input: UpdateProjectWorkflowParams) => {
        savedWorkflow = toSavedWorkflow(input.workflowId, 1, input);
        return savedWorkflow;
      },
    );

    render(ProjectWorkflowsView, {
      props: { project: baseProject, gitInfo: null, onBack: vi.fn() },
    });
    await flushUi();

    await fireEvent.input(screen.getByLabelText("Workflow Name"), {
      target: { value: "PR Conflict Flow" },
    });

    // github_mcp must NOT offer conflict_sub_workflow
    await addMainStep("github_mcp");
    await fireEvent.click(screen.getAllByTestId("workflow-add-node-step")[0]);
    await flushUi();
    expect(
      screen.queryByTestId("add-node-option-attach:conflict_sub_workflow"),
    ).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await flushUi();

    // create_pull_request MUST offer conflict_sub_workflow
    await addMainStep("create_pull_request");
    await addElementToStep(1, "attach:conflict_sub_workflow");
    expect(screen.getByTestId("workflow-conflict-trigger-node")).toBeTruthy();

    // Conflict branch add dialog must NOT allow nested create_pull_request
    await fireEvent.click(screen.getByTestId("workflow-add-node-conflict"));
    await flushUi();
    expect(
      screen.queryByTestId("add-node-option-step:create_pull_request"),
    ).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await flushUi();

    // Add AI Agent step inside the conflict sub-workflow
    await addConflictSubStep("ai_agent");
    expect(screen.getByTestId("workflow-conflict-step-node")).toBeTruthy();
    expect(screen.getByTestId("add-context-button")).toBeTruthy();
    await fireEvent.input(screen.getByLabelText("Prompt"), {
      target: { value: "Resolve conflicts against base.\n{conflict_context}" },
    });

    // Save workflow with conflict_sub_workflow
    await fireEvent.click(
      screen.getByRole("button", { name: "Create Workflow" }),
    );
    await flushUi();

    expect(apiMocks.createProjectWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "PR Conflict Flow",
        nodes: expect.arrayContaining([
          expect.objectContaining({
            node_key: "step_1",
            node_type: "github_mcp",
          }),
          expect.objectContaining({
            node_key: "step_2",
            node_type: "create_pull_request",
          }),
          expect.objectContaining({
            node_key: "step_2_conflict_1",
            node_type: "ai_agent",
            config: expect.objectContaining({
              prompt: "Resolve conflicts against base.\n{conflict_context}",
            }),
          }),
        ]),
        edges: expect.arrayContaining([
          {
            source_node_key: "step_2",
            event: "pr_conflict",
            target_node_key: "step_2_conflict_1",
          },
        ]),
      }),
    );

    // Removing the conflict sub-workflow clears the trigger and step nodes and updates cleanly
    await clickNode(screen.getByTestId("workflow-conflict-trigger-node"));
    await fireEvent.click(
      screen.getByRole("button", { name: "Remove Sub-Workflow" }),
    );
    await flushUi();
    expect(screen.queryByTestId("workflow-conflict-trigger-node")).toBeNull();
    expect(screen.queryByTestId("workflow-conflict-step-node")).toBeNull();

    await fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await flushUi();
    expect(apiMocks.updateProjectWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        workflowId: 95,
        edges: expect.not.arrayContaining([
          expect.objectContaining({ event: "pr_conflict" }),
        ]),
      }),
    );
  });

  it("configures watched workflows, auto-retry, saves, and removes action_failure_sub_workflow on create_pull_request steps", async () => {
    let savedWorkflow: Workflow | null = null;
    apiMocks.listProjectWorkflows.mockImplementation(async () =>
      savedWorkflow ? [savedWorkflow] : [],
    );
    apiMocks.createProjectWorkflow.mockImplementationOnce(
      async (args: CreateProjectWorkflowParams) => {
        savedWorkflow = toSavedWorkflow(96, args.projectId, args);
        return savedWorkflow;
      },
    );
    apiMocks.updateProjectWorkflow.mockImplementationOnce(
      async (args: UpdateProjectWorkflowParams) => {
        savedWorkflow = toSavedWorkflow(args.workflowId, 1, args);
        return savedWorkflow;
      },
    );

    render(ProjectWorkflowsView, {
      props: { project: baseProject, gitInfo: null, onBack: vi.fn() },
    });
    await flushUi();

    await fireEvent.input(screen.getByLabelText("Workflow Name"), {
      target: { value: "PR Action Failure Flow" },
    });

    await addMainStep("create_pull_request");
    await addElementToStep(0, "attach:action_failure_sub_workflow");
    expect(
      screen.getByTestId("workflow-action-failure-trigger-node"),
    ).toBeTruthy();

    const ciCheckbox = screen.getByRole("checkbox", {
      name: /CI/i,
    }) as HTMLInputElement;
    expect(ciCheckbox.checked).toBe(false);
    await fireEvent.click(ciCheckbox);
    await flushUi();

    const autoRetry = screen.getByTestId("action-failure-auto-retry-toggle");
    expect(autoRetry.getAttribute("aria-checked")).toBe("false");
    await fireEvent.click(autoRetry);
    await flushUi();

    await fireEvent.click(
      screen.getByTestId("workflow-add-node-action-failure"),
    );
    await flushUi();
    await fireEvent.click(screen.getByTestId("add-node-option-step:ai_agent"));
    await fireEvent.click(screen.getByTestId("confirm-add-workflow-node"));
    await flushUi();

    await fireEvent.input(screen.getByLabelText("Prompt"), {
      target: {
        value:
          "Fix {steps.pr_action_failure_event.workflow} ({steps.pr_action_failure_event.status}): {steps.pr_action_failure_event.logs}",
      },
    });

    await fireEvent.click(
      screen.getByRole("button", { name: "Create Workflow" }),
    );
    await flushUi();

    expect(apiMocks.createProjectWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "PR Action Failure Flow",
        nodes: expect.arrayContaining([
          expect.objectContaining({
            node_key: "step_1",
            node_type: "create_pull_request",
          }),
          expect.objectContaining({
            node_key: "step_1_action_failure_1",
            node_type: "ai_agent",
            config: expect.objectContaining({
              prompt:
                "Fix {steps.pr_action_failure_event.workflow} ({steps.pr_action_failure_event.status}): {steps.pr_action_failure_event.logs}",
            }),
          }),
        ]),
        edges: expect.arrayContaining([
          {
            source_node_key: "step_1",
            event: "pr_action_failed",
            target_node_key: "step_1_action_failure_1",
          },
        ]),
      }),
    );

    await clickNode(screen.getByTestId("workflow-action-failure-trigger-node"));
    await fireEvent.click(
      screen.getByRole("button", { name: "Remove Sub-Workflow" }),
    );
    await flushUi();
    expect(
      screen.queryByTestId("workflow-action-failure-trigger-node"),
    ).toBeNull();

    await fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    await flushUi();
    expect(apiMocks.updateProjectWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        workflowId: 96,
        edges: expect.not.arrayContaining([
          expect.objectContaining({ event: "pr_action_failed" }),
        ]),
      }),
    );
  });
});
