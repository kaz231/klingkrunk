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

vi.mock("$lib/features/projects", () => ({
  listProjectPrTemplates: apiMocks.listProjectPrTemplates,
  listProjectGithubWorkflows: apiMocks.listProjectGithubWorkflows,
  listProjectRemoteBranches: apiMocks.listProjectRemoteBranches,
  detectProjectTechnologies: apiMocks.detectProjectTechnologies,
  listProjectIssueStatuses: vi.fn().mockResolvedValue([]),
}));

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
import EdgeConfig from "./EdgeConfig.svelte";
import LoopGroupConfig from "./LoopGroupConfig.svelte";
import ProjectWorkflowsView from "./ProjectWorkflowsView.svelte";
import WorkflowListSidebar from "./WorkflowListSidebar.svelte";
import WorkflowStepConfig from "./WorkflowStepConfig.svelte";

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

async function openStartDrawer() {
  await clickNode(screen.getByTestId("workflow-start-node"));
}

async function openStepDrawer(index: number) {
  const nodes = screen.getAllByTestId("workflow-step-node");
  await clickNode(nodes[index]);
}

async function openStartEventMenu() {
  await fireEvent.click(screen.getByTestId("workflow-add-node-start"));
  await flushUi();
}

async function openStepEventMenu(stepIndex: number) {
  const addBtns = screen.getAllByTestId("workflow-add-node-step");
  await fireEvent.click(addBtns[stepIndex]);
  await flushUi();
}

async function addStepFromStart(stepType: string, event = "completed") {
  await openStartEventMenu();
  await fireEvent.click(
    screen.getByTestId(`workflow-event-menu-item-${event}`),
  );
  await flushUi();
  await fireEvent.click(screen.getByTestId(`add-node-option-step:${stepType}`));
  await fireEvent.click(screen.getByTestId("confirm-add-workflow-node"));
  await flushUi();
}

async function addBranchFromStep(
  stepIndex: number,
  stepType: string,
  event = "completed",
  mode: "parallel" | "insert" | null = null,
) {
  await openStepEventMenu(stepIndex);
  await fireEvent.click(
    screen.getByTestId(`workflow-event-menu-item-${event}`),
  );
  await flushUi();
  await fireEvent.click(screen.getByTestId(`add-node-option-step:${stepType}`));
  if (mode) {
    const modeBtn = screen.queryByTestId(`add-branch-mode-${mode}`);
    if (modeBtn) await fireEvent.click(modeBtn);
  }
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
      retry_limit: typeof n.retry_limit === "number" ? n.retry_limit : null,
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
  it("renders loading state, empty auto-draft unified canvas with start & end nodes, error state, and onBack", async () => {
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
    expect(screen.getByText("feat/test")).toBeTruthy();
    expect(screen.getByText("Loading workflows...")).toBeTruthy();
    expect(screen.getByTestId("workflow-canvas-loading")).toBeTruthy();

    deferred.resolve([]);
    await flushUi();

    expect(screen.getByText("Saved Workflows (0)")).toBeTruthy();
    expect(screen.getByText("Unsaved draft")).toBeTruthy();
    expect(screen.getByTestId("workflow-flow-canvas")).toBeTruthy();
    expect(screen.getByTestId("workflow-start-node")).toBeTruthy();
    expect(screen.getByTestId("workflow-end-node")).toBeTruthy();
    expect(screen.getByTestId("workflow-add-node-start")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Create Workflow" }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Delete Workflow" }),
    ).toBeNull();

    await fireEvent.click(screen.getByRole("button", { name: /Projects/ }));
    expect(onBack).toHaveBeenCalledTimes(1);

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

  it("shows error banner and canvas error state when listProjectWorkflows rejects", async () => {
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
    await openStartEventMenu();
    await fireEvent.click(
      screen.getByTestId("workflow-event-menu-item-completed"),
    );
    await flushUi();
    expect(screen.queryByTestId("add-node-option-step:js_install")).toBeNull();
    expect(warnSpy).toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  it("supports workflow selection, start node config, CRUD, and node removal", async () => {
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

    await fireEvent.click(screen.getByRole("button", { name: /Release/ }));
    await openStartDrawer();
    expect(
      screen.getByRole("option", { name: "legacy-base (not in remote refs)" }),
    ).toBeTruthy();

    await fireEvent.input(screen.getByLabelText("Branch Naming Template"), {
      target: { value: "release/{key}-rc" },
    });
    await fireEvent.click(
      screen.getByRole("button", { name: "Close configuration drawer" }),
    );
    await flushUi();
    expect(screen.getByTestId("workflow-start-node").textContent).toContain(
      "release/{key}-rc",
    );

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

    await fireEvent.click(screen.getByRole("button", { name: /New Workflow/ }));
    await fireEvent.input(screen.getByLabelText("Workflow Name"), {
      target: { value: "Hotfix" },
    });
    await addStepFromStart("script");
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

    await fireEvent.click(screen.getByRole("button", { name: /CI Pipeline/ }));
    await fireEvent.click(
      screen.getByRole("button", { name: "Delete Workflow" }),
    );
    await flushUi();
    expect(apiMocks.deleteProjectWorkflow).toHaveBeenCalledWith(10);
  });

  it("authors multi-branch event edges, multiple branches on the same event, and multiple end nodes", async () => {
    apiMocks.listProjectWorkflows.mockResolvedValue([]);

    render(ProjectWorkflowsView, {
      props: { project: baseProject, gitInfo: null, onBack: vi.fn() },
    });
    await flushUi();

    await fireEvent.input(screen.getByLabelText("Workflow Name"), {
      target: { value: "Multi Branch Flow" },
    });

    // 1. Add AI Agent from Start (inserts before default End node)
    await addStepFromStart("ai_agent");
    await fireEvent.input(screen.getByLabelText("Prompt"), {
      target: { value: "Implement {task.key}" },
    });

    // 2. From AI Agent, select 'not_modified' event from context menu and add a new named End node ("No Changes")
    await openStepEventMenu(0);
    await fireEvent.click(
      screen.getByTestId("workflow-event-menu-item-not_modified"),
    );
    await flushUi();
    expect(
      screen
        .getByTestId("add-dialog-event-not_modified")
        .getAttribute("aria-pressed"),
    ).toBe("true");
    await fireEvent.click(screen.getByTestId("add-node-option-end"));
    await fireEvent.input(screen.getByTestId("add-end-label-input"), {
      target: { value: "No Changes" },
    });
    await fireEvent.click(screen.getByTestId("confirm-add-workflow-node"));
    await flushUi();
    expect(screen.getAllByTestId("workflow-end-node")).toHaveLength(2);

    // 3. From AI Agent, select 'code_modified' event and add Create Pull Request
    await addBranchFromStep(0, "create_pull_request", "code_modified");
    expect(screen.getAllByTestId("workflow-step-node")).toHaveLength(2);

    // 4. From Create PR (step index 1), attach TWO outgoing branches to the SAME 'merged' event
    await addBranchFromStep(1, "slack_notification", "merged", "parallel");
    await fireEvent.input(screen.getByLabelText("Channel ID"), {
      target: { value: "C-RELEASE" },
    });

    await addBranchFromStep(1, "issue_update", "merged", "parallel");
    await fireEvent.input(screen.getByLabelText("Target Status"), {
      target: { value: "Done" },
    });

    await fireEvent.click(
      screen.getByRole("button", { name: "Create Workflow" }),
    );
    await flushUi();

    expect(apiMocks.createProjectWorkflow).toHaveBeenCalledTimes(1);
    const callArgs = apiMocks.createProjectWorkflow.mock.calls[0][0];
    expect(
      callArgs.nodes.filter((n: WorkflowNodeInput) => n.node_type === "end"),
    ).toHaveLength(2);
    expect(
      callArgs.edges.filter((e: WorkflowEdgeInput) => e.event === "merged"),
    ).toHaveLength(2);
    expect(
      callArgs.edges.some((e: WorkflowEdgeInput) => e.event === "not_modified"),
    ).toBe(true);
    expect(
      callArgs.edges.some(
        (e: WorkflowEdgeInput) => e.event === "code_modified",
      ),
    ).toBe(true);
  });

  it("creates a loop group, configures iteration limit, wires loop-back & exit edges, and shows validation feedback", async () => {
    apiMocks.listProjectWorkflows.mockResolvedValue([]);

    render(ProjectWorkflowsView, {
      props: { project: baseProject, gitInfo: null, onBack: vi.fn() },
    });
    await flushUi();

    await fireEvent.input(screen.getByLabelText("Workflow Name"), {
      target: { value: "Loop Flow" },
    });

    // Add script step (Run Tests) and AI Agent step (Fix Tests)
    await addStepFromStart("script");
    await fireEvent.input(screen.getByLabelText("Command"), {
      target: { value: "pnpm test" },
    });
    await addBranchFromStep(0, "ai_agent", "failed", "parallel");
    await fireEvent.input(screen.getByLabelText("Prompt"), {
      target: { value: "Fix failing tests" },
    });

    // Create Loop Group from Run Tests (step 0)
    await openStepDrawer(0);
    await fireEvent.click(screen.getByTestId("create-loop-group-from-node"));
    await flushUi();

    expect(screen.getByTestId("workflow-loop-group-node")).toBeTruthy();
    // Newly created loop group has no loop-back edge yet -> validation error banner appears!
    expect(
      screen.getByTestId("workflow-validation-error").textContent,
    ).toContain("loop-back edge");
    const saveBtn = screen.getByRole("button", {
      name: "Create Workflow",
    }) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(true);

    // Add Fix Tests (step_2) as member of the loop group
    await fireEvent.click(screen.getByTestId("loop-group-member-step_2"));
    await flushUi();

    // Configure loop group label and iteration limit (reject negative, then set 4)
    await fireEvent.input(screen.getByTestId("loop-group-label-input"), {
      target: { value: "Retry Tests" },
    });
    await fireEvent.input(screen.getByTestId("loop-group-limit-input"), {
      target: { value: "-1" },
    });
    await flushUi();
    expect(screen.getByTestId("loop-group-limit-error")).toBeTruthy();
    expect(saveBtn.disabled).toBe(true);

    await fireEvent.input(screen.getByTestId("loop-group-limit-input"), {
      target: { value: "4" },
    });
    await flushUi();

    // Wire loop-back edge from Fix Tests (step_2) on 'completed' to Entry (step_1)
    await fireEvent.change(screen.getByTestId("loop-back-source-select"), {
      target: { value: "step_2" },
    });
    await fireEvent.change(screen.getByTestId("loop-back-event-select"), {
      target: { value: "completed" },
    });
    await fireEvent.click(screen.getByTestId("loop-group-add-loopback"));
    await flushUi();

    // Validation clears because step_1 already has completed -> end exit edge!
    expect(screen.queryByTestId("workflow-validation-error")).toBeNull();
    expect(saveBtn.disabled).toBe(false);

    await fireEvent.click(saveBtn);
    await flushUi();

    expect(apiMocks.createProjectWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Loop Flow",
        loopGroups: [
          expect.objectContaining({
            label: "Retry Tests",
            iteration_limit: 4,
            entry_node_key: "step_1",
          }),
        ],
        edges: expect.arrayContaining([
          expect.objectContaining({
            source_node_key: "step_2",
            event: "completed",
            target_node_key: "step_1",
          }),
        ]),
      }),
    );

    // Removing the End node triggers missing end node validation feedback
    await clickNode(screen.getByTestId("workflow-end-node"));
    await fireEvent.click(screen.getByTestId("remove-end-node-button"));
    await flushUi();
    expect(
      screen.getByTestId("workflow-validation-error").textContent,
    ).toContain("at least one end node");
    expect(
      (
        screen.getByRole("button", {
          name: "Create Workflow",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("displays validation feedback when a loaded workflow has an invalid event on an edge", async () => {
    apiMocks.listProjectWorkflows.mockResolvedValueOnce([
      {
        ...sampleWorkflow,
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
            event: "merged",
            target_node_key: "end",
            edge_order: 2,
          },
        ],
      },
    ]);

    render(ProjectWorkflowsView, {
      props: { project: baseProject, gitInfo: null, onBack: vi.fn() },
    });
    await flushUi();

    expect(
      screen.getByTestId("workflow-validation-error").textContent,
    ).toContain("does not support outgoing event 'merged'");
    expect(
      (
        screen.getByRole("button", {
          name: "Save Changes",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it("displays error banner when save or delete rejects and supports duplicating workflows", async () => {
    const duplicatedWorkflow = {
      ...sampleWorkflow,
      id: 99,
      name: "CI Pipeline - Copy",
      is_default: false,
    };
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

    const delBtn = screen.getByRole("button", {
      name: "Delete Workflow",
    }) as HTMLButtonElement;
    await fireEvent.click(delBtn);
    await flushUi();
    expect(screen.getByText(/Delete failed/)).toBeTruthy();

    apiMocks.listProjectWorkflows.mockResolvedValueOnce([
      sampleWorkflow,
      duplicatedWorkflow,
    ]);
    apiMocks.createProjectWorkflow.mockResolvedValueOnce(duplicatedWorkflow);
    await fireEvent.click(screen.getByTestId("workflow-actions-trigger"));
    await fireEvent.click(screen.getByRole("menuitem", { name: "Duplicate" }));
    await flushUi();
    expect(screen.getByText("Saved Workflows (2)")).toBeTruthy();
  });

  it("supports Antigravity, Codex, and Go Makefile steps in the unified editor", async () => {
    apiMocks.detectCodingAgents.mockResolvedValue([
      { id: "claude", name: "Claude Code", path: "/usr/local/bin/claude" },
      { id: "antigravity", name: "Antigravity", path: "/opt/homebrew/bin/agy" },
      { id: "codex", name: "Codex", path: "/opt/homebrew/bin/codex" },
    ]);
    apiMocks.listCodingAgentModels.mockResolvedValue([
      { id: "gemini-4-neon-high", label: "Gemini 4 Neon (High)" },
    ]);
    apiMocks.detectProjectTechnologies.mockResolvedValueOnce({
      javascript: null,
      go: {
        detected: true,
        makefiles: [
          { cwd: ".", filename: "Makefile", targets: ["build", "test"] },
        ],
      },
    });
    apiMocks.listProjectWorkflows.mockResolvedValue([]);

    render(ProjectWorkflowsView, {
      props: { project: baseProject, gitInfo: null, onBack: vi.fn() },
    });
    await flushUi();

    await fireEvent.input(screen.getByLabelText("Workflow Name"), {
      target: { value: "Agent & Make Flow" },
    });

    await addStepFromStart("ai_agent");
    await fireEvent.change(screen.getByLabelText("Coding Agent"), {
      target: { value: "codex" },
    });
    await fireEvent.change(screen.getByLabelText("Effort"), {
      target: { value: "xhigh" },
    });
    await fireEvent.input(screen.getByLabelText("Prompt"), {
      target: { value: "Implement {task.key}" },
    });

    await addBranchFromStep(0, "makefile", "code_modified", "parallel");
    expect(
      screen.getByTestId("step-terminates-branch-note").textContent,
    ).toContain("terminates its branch");
    await fireEvent.click(
      screen.getByRole("button", { name: "Create Workflow" }),
    );
    await flushUi();

    expect(apiMocks.createProjectWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Agent & Make Flow",
        edges: expect.not.arrayContaining([
          expect.objectContaining({
            source_node_key: "step_2",
            target_node_key: "end",
          }),
        ]),
        nodes: expect.arrayContaining([
          expect.objectContaining({
            node_type: "ai_agent",
            config: expect.objectContaining({
              agent: "codex",
              effort: "xhigh",
            }),
          }),
          expect.objectContaining({
            node_type: "makefile",
            makefile_config: expect.objectContaining({
              makefile_path: "Makefile",
              target: "build",
            }),
          }),
        ]),
      }),
    );
  });

  it("prevents ABA P1->P2->P1 stale race and renders WorkflowListSidebar safely", async () => {
    const p1ListSlow = createDeferred<Workflow[]>();
    const p1TechSlow = createDeferred<ProjectTechnologies | null>();
    apiMocks.listProjectWorkflows.mockReturnValueOnce(p1ListSlow.promise);
    apiMocks.detectProjectTechnologies.mockReturnValueOnce(p1TechSlow.promise);

    const { rerender } = render(ProjectWorkflowsView, {
      props: { project: baseProject, gitInfo: null, onBack: vi.fn() },
    });

    apiMocks.listProjectWorkflows.mockResolvedValueOnce([
      { ...sampleWorkflow, id: 201, project_id: 2, name: "P2 Workflow" },
    ]);
    apiMocks.detectProjectTechnologies.mockResolvedValueOnce(null);
    await rerender({
      project: { ...baseProject, id: 2, name: "Project 2", path: "/tmp/p2" },
      gitInfo: null,
      onBack: vi.fn(),
    });
    await flushUi();

    apiMocks.listProjectWorkflows.mockResolvedValueOnce([
      { ...sampleWorkflow, id: 102, project_id: 1, name: "P1 Fresh Workflow" },
    ]);
    await rerender({
      project: baseProject,
      gitInfo: null,
      onBack: vi.fn(),
    });
    await flushUi();

    p1ListSlow.resolve([
      { ...sampleWorkflow, id: 101, project_id: 1, name: "P1 Ancient Stale" },
    ]);
    p1TechSlow.resolve(null);
    await flushUi();
    expect(
      (screen.getByLabelText("Workflow Name") as HTMLInputElement).value,
    ).toBe("P1 Fresh Workflow");

    cleanup();
    render(WorkflowListSidebar, {
      props: {
        workflows: [],
        selectedId: "new",
        loading: false,
        draftName: null,
        onSelect: vi.fn(),
      },
    });
    expect(screen.getByText("New Workflow")).toBeTruthy();
  });

  it("renders friendly event labels across menus, edge pills, dialogs, and config views, and confirms cascading edge deletion", async () => {
    apiMocks.listProjectWorkflows.mockResolvedValue([]);

    render(ProjectWorkflowsView, {
      props: { project: baseProject, gitInfo: null, onBack: vi.fn() },
    });
    await flushUi();

    // Start node menu only lists Completed
    await openStartEventMenu();
    const startMenu = screen.getByTestId("workflow-node-event-menu");
    expect(startMenu.textContent).toContain("Completed");
    expect(screen.queryByTestId("workflow-event-menu-item-failed")).toBeNull();
    await fireEvent.click(
      screen.getByTestId("workflow-event-menu-item-completed"),
    );
    await flushUi();

    // Add Create Pull Request step
    await fireEvent.click(
      screen.getByTestId("add-node-option-step:create_pull_request"),
    );
    await fireEvent.click(screen.getByTestId("confirm-add-workflow-node"));
    await flushUi();

    // StartNodeConfig shows friendly event label "Completed"
    await openStartDrawer();
    expect(
      screen.getByTestId("start-outgoing-edges-section").textContent,
    ).toContain("Completed");

    // Step node menu for create_pull_request lists allowed events with friendly labels
    await openStepEventMenu(0);
    const prMenu = screen.getByTestId("workflow-node-event-menu");
    expect(prMenu.textContent).toContain("PR Merged");
    expect(prMenu.textContent).toContain("PR Conflict");
    expect(prMenu.textContent).toContain("PR Review Assigned");
    expect(prMenu.textContent).toContain("PR Action Failed");
    expect(
      screen.queryByTestId("workflow-event-menu-item-code_modified"),
    ).toBeNull();

    // Selecting "PR Merged" opens AddWorkflowNodeDialog with "merged" preselected
    await fireEvent.click(
      screen.getByTestId("workflow-event-menu-item-merged"),
    );
    await flushUi();
    const dialog = screen.getByTestId("add-workflow-node-dialog");
    expect(
      screen
        .getByTestId("add-dialog-event-merged")
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(dialog.textContent).toContain("PR Merged");

    // Add an unshared script step on PR Merged
    await fireEvent.click(screen.getByTestId("add-node-option-step:script"));
    await fireEvent.click(screen.getByTestId("confirm-add-workflow-node"));
    await flushUi();

    // Add an unshared dedicated End node off that script step so we have a multi-node unshared branch
    await addBranchFromStep(1, "slack_notification", "completed", "parallel");
    expect(screen.getAllByTestId("workflow-step-node")).toHaveLength(3);

    // WorkflowStepConfig shows friendly event labels in edge dropdown while keeping raw option values
    await openStepDrawer(0);
    const stepEdgesSection = screen.getByTestId("node-outgoing-edges-section");
    expect(stepEdgesSection.textContent).toContain("PR Merged");
    const eventSelect = stepEdgesSection.querySelector(
      'select[aria-label="Edge event"]',
    ) as HTMLSelectElement;
    expect(eventSelect.value).toBe("completed");
    const mergedOption = [...eventSelect.options].find(
      (opt) => opt.value === "merged",
    );
    expect(mergedOption?.textContent).toBe("PR Merged");

    // Triggering Remove Edge on the PR Merged edge opens confirmation Dialog.svelte
    const removeButtons = stepEdgesSection.querySelectorAll("button");
    const removeMergedButton = [...removeButtons].find(
      (btn) => btn.textContent?.trim() === "Remove Edge",
    );
    // The second outgoing edge on step_1 is the PR Merged edge (first is Completed -> end)
    const edgeRows = [
      ...stepEdgesSection.querySelectorAll(".rounded-ui-lg.border"),
    ];
    const mergedRow = edgeRows.find(
      (row) =>
        (
          row.querySelector(
            'select[aria-label="Edge event"]',
          ) as HTMLSelectElement | null
        )?.value === "merged",
    );
    expect(mergedRow).toBeTruthy();
    const mergedRemoveBtn = [...mergedRow!.querySelectorAll("button")].find(
      (btn) => btn.textContent?.trim() === "Remove Edge",
    )!;
    expect(removeMergedButton).toBeTruthy();
    await fireEvent.click(mergedRemoveBtn);
    await flushUi();

    const confirmDialog = screen.getByTestId("delete-workflow-edge-dialog");
    expect(confirmDialog.textContent).toContain("PR Merged");
    expect(
      screen.getByTestId("delete-edge-removed-nodes").textContent,
    ).toContain("Script");

    // Cancelling keeps the workflow graph unchanged
    await fireEvent.click(screen.getByTestId("cancel-delete-workflow-edge"));
    await flushUi();
    expect(screen.getAllByTestId("workflow-step-node")).toHaveLength(3);

    // Re-open Remove Edge -> Confirm removes the edge and both unshared downstream nodes
    await fireEvent.click(mergedRemoveBtn);
    await flushUi();
    await fireEvent.click(screen.getByTestId("confirm-delete-workflow-edge"));
    await flushUi();

    expect(screen.getAllByTestId("workflow-step-node")).toHaveLength(1);
    expect(
      screen
        .getByTestId("node-outgoing-edges-section")
        .querySelectorAll('select[aria-label="Edge event"]'),
    ).toHaveLength(1);

    // EdgeConfig renders friendly event labels while preserving raw option values
    cleanup();
    const onUpdateEdge = vi.fn();
    render(EdgeConfig, {
      props: {
        edge: {
          localKey: 1,
          sourceNodeKey: "step_1",
          event: "merged",
          targetNodeKey: "end",
        },
        nodes: [
          {
            localKey: 10,
            nodeKey: "step_1",
            nodeType: "create_pull_request",
            label: "Create PR",
            loopGroupKey: null,
            step: null,
          },
          {
            localKey: 11,
            nodeKey: "end",
            nodeType: "end",
            label: "Done",
            loopGroupKey: null,
            step: null,
          },
        ],
        onUpdateEdge,
      },
    });
    const edgeConfigSelect = screen.getByTestId(
      "edge-event-select",
    ) as HTMLSelectElement;
    expect(edgeConfigSelect.value).toBe("merged");
    expect(
      [...edgeConfigSelect.options].find((o) => o.value === "merged")
        ?.textContent,
    ).toBe("PR Merged");
    await fireEvent.change(edgeConfigSelect, {
      target: { value: "pr_conflict" },
    });
    expect(onUpdateEdge).toHaveBeenCalledWith({ event: "pr_conflict" });
  });

  it("disables ineligible nodes in LoopGroupConfig and ineligible loop groups in WorkflowStepConfig", async () => {
    const makeNode = (
      localKey: number,
      nodeKey: string,
      loopGroupKey: string | null = null,
    ) => ({
      localKey,
      nodeKey,
      nodeType: "script" as const,
      label: nodeKey,
      loopGroupKey,
      step: {
        localKey,
        stepType: "script" as const,
        label: nodeKey,
        command: `echo ${nodeKey}`,
        retryLimit: 3,
        slackNotification: null,
      },
    });
    const nodes = [
      {
        localKey: 1,
        nodeKey: "start",
        nodeType: "start" as const,
        label: "Start",
        loopGroupKey: null,
        step: null,
      },
      makeNode(2, "O"),
      makeNode(3, "A", "loop_1"),
      makeNode(4, "B"),
      makeNode(5, "C"),
      makeNode(6, "D"),
      makeNode(7, "E"),
      {
        localKey: 8,
        nodeKey: "End",
        nodeType: "end" as const,
        label: "End",
        loopGroupKey: null,
        step: null,
      },
    ];
    const edges = [
      {
        localKey: 100,
        sourceNodeKey: "start",
        event: "completed" as const,
        targetNodeKey: "O",
      },
      {
        localKey: 101,
        sourceNodeKey: "O",
        event: "completed" as const,
        targetNodeKey: "A",
      },
      {
        localKey: 102,
        sourceNodeKey: "A",
        event: "completed" as const,
        targetNodeKey: "B",
      },
      {
        localKey: 103,
        sourceNodeKey: "B",
        event: "completed" as const,
        targetNodeKey: "C",
      },
      {
        localKey: 104,
        sourceNodeKey: "C",
        event: "completed" as const,
        targetNodeKey: "End",
      },
      {
        localKey: 105,
        sourceNodeKey: "B",
        event: "failed" as const,
        targetNodeKey: "D",
      },
      {
        localKey: 106,
        sourceNodeKey: "A",
        event: "failed" as const,
        targetNodeKey: "E",
      },
    ];
    const group = {
      localKey: 200,
      groupKey: "loop_1",
      label: "Loop A",
      iterationLimit: 3,
      entryNodeKey: "A",
    };

    render(LoopGroupConfig, {
      props: {
        group,
        nodes,
        edges,
      },
    });

    expect(
      (screen.getByTestId("loop-group-member-A") as HTMLInputElement).disabled,
    ).toBe(false);
    expect(
      (screen.getByTestId("loop-group-member-O") as HTMLInputElement).disabled,
    ).toBe(false);
    expect(
      (screen.getByTestId("loop-group-member-E") as HTMLInputElement).disabled,
    ).toBe(false);
    expect(
      (screen.getByTestId("loop-group-member-B") as HTMLInputElement).disabled,
    ).toBe(true);
    expect(
      (screen.getByTestId("loop-group-member-C") as HTMLInputElement).disabled,
    ).toBe(true);
    expect(
      (screen.getByTestId("loop-group-member-D") as HTMLInputElement).disabled,
    ).toBe(true);

    // WorkflowStepConfig disables loop_1 for B (reaches End outside group) and enables loop_1 for E
    cleanup();
    const bNode = nodes.find((n) => n.nodeKey === "B")!;
    render(WorkflowStepConfig, {
      props: {
        node: bNode,
        step: bNode.step!,
        nodes,
        edges,
        loopGroups: [group],
      },
    });
    const bSelect = screen.getByTestId(
      "node-loop-group-select",
    ) as HTMLSelectElement;
    const bLoopOpt = [...bSelect.options].find((o) => o.value === "loop_1")!;
    expect(bLoopOpt.disabled).toBe(true);

    cleanup();
    const eNode = nodes.find((n) => n.nodeKey === "E")!;
    render(WorkflowStepConfig, {
      props: {
        node: eNode,
        step: eNode.step!,
        nodes,
        edges,
        loopGroups: [group],
      },
    });
    const eSelect = screen.getByTestId(
      "node-loop-group-select",
    ) as HTMLSelectElement;
    const eLoopOpt = [...eSelect.options].find((o) => o.value === "loop_1")!;
    expect(eLoopOpt.disabled).toBe(false);
  });
});
