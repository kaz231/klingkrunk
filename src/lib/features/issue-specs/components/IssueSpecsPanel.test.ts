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
import type {
  ConnectorStatus,
  GithubAccountStatus,
} from "$lib/features/connectors";
import type { Project } from "$lib/features/projects";
import type { IssueSpec } from "../types.js";
import IssueSpecsPanel from "./IssueSpecsPanel.svelte";

const mockDetectCodingAgents = vi.fn();
const mockListCodingAgentModels = vi.fn();
const mockGenerateIssueDraft = vi.fn();
const mockCancelIssueDraft = vi.fn();
const mockCreateAtlassianIssue = vi.fn();
const mockCreateGithubIssue = vi.fn();
const mockListAtlassianProjects = vi.fn();
const mockListAtlassianIssueTypes = vi.fn();
const mockDetectProjectGithubRepo = vi.fn();
const mockOnIssueDraftProgress = vi.fn();

vi.mock("$lib/features/workflows", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("$lib/features/workflows")>();
  return {
    ...actual,
    detectCodingAgents: (...args: unknown[]) => mockDetectCodingAgents(...args),
    listCodingAgentModels: (...args: unknown[]) =>
      mockListCodingAgentModels(...args),
  };
});

vi.mock("../api.js", () => ({
  generateIssueDraft: (...args: unknown[]) => mockGenerateIssueDraft(...args),
  refineIssueDraft: vi.fn(),
  cancelIssueDraft: (...args: unknown[]) => mockCancelIssueDraft(...args),
  createAtlassianIssue: (...args: unknown[]) =>
    mockCreateAtlassianIssue(...args),
  updateAtlassianIssueContent: vi.fn(),
  createGithubIssue: (...args: unknown[]) => mockCreateGithubIssue(...args),
  updateGithubIssueContent: vi.fn(),
  listAtlassianProjects: (...args: unknown[]) =>
    mockListAtlassianProjects(...args),
  listAtlassianIssueTypes: (...args: unknown[]) =>
    mockListAtlassianIssueTypes(...args),
}));

vi.mock("$lib/features/projects", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("$lib/features/projects")>();
  return {
    ...actual,
    detectProjectGithubRepo: (...args: unknown[]) =>
      mockDetectProjectGithubRepo(...args),
    readProjectFile: vi.fn(),
    openProjectFileInVscode: vi.fn(),
    revealProjectFileInFinder: vi.fn(),
  };
});

vi.mock("../subscriptions.js", () => ({
  onIssueDraftProgress: (...args: unknown[]) =>
    mockOnIssueDraftProgress(...args),
}));

type PanelConnectorStatus = ConnectorStatus & {
  has_jira_write_scope?: boolean;
};

const CONNECTED_STATUS = {
  status: "connected",
  has_jira_write_scope: true,
} as PanelConnectorStatus;

const DISCONNECTED_STATUS = {
  status: "disconnected",
  has_jira_write_scope: false,
} as PanelConnectorStatus;

const CONNECTED_GH_ACCOUNTS = [
  { id: "gh-1", status: "connected" },
] as GithubAccountStatus[];

const PROJECTS = [
  { id: 10, name: "demo-app", path: "/tmp/demo-app" },
] as Project[];

const JIRA_SPEC: IssueSpec = {
  id: 1,
  title: "Backend Story",
  project_id: 10,
  project_name: "demo-app",
  project_path: "/tmp/demo-app",
  issue_hosting: "jira",
  jira_project_key: "ENG",
  jira_issue_type: "Story",
  github_repo: null,
  labels: ["backend"],
  title_spec: "Imperative",
  description_spec: "Include AC",
  split_subtasks: false,
  split_prompt: "",
  agent_id: "claude",
  agent_model: "sonnet",
  agent_effort: "medium",
  updated_at: "2026-12-01T10:00:00Z",
  created_at: "2026-12-01T10:00:00Z",
};

const GITHUB_SPEC: IssueSpec = {
  id: 2,
  title: "GitHub Bug",
  project_id: 10,
  project_name: "demo-app",
  project_path: "/tmp/demo-app",
  issue_hosting: "github",
  jira_project_key: null,
  jira_issue_type: null,
  github_repo: "acme/demo-app",
  labels: ["bug"],
  title_spec: "Prefix with [Bug]",
  description_spec: "Include repro steps",
  split_subtasks: false,
  split_prompt: "",
  agent_id: "claude",
  agent_model: null,
  agent_effort: null,
  updated_at: "2026-12-01T10:00:00Z",
  created_at: "2026-12-01T10:00:00Z",
};

beforeAll(() => {
  Element.prototype.getAnimations ??= () => [];
  HTMLDialogElement.prototype.showModal ??= function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function () {
    this.open = false;
    this.dispatchEvent(new Event("close"));
  };
});

describe("IssueSpecsPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDetectCodingAgents.mockResolvedValue([
      { id: "claude", name: "Claude Code", path: "/usr/local/bin/claude" },
    ]);
    mockOnIssueDraftProgress.mockReturnValue(() => {});
    mockListAtlassianProjects.mockResolvedValue([
      { id: "1", key: "ENG", name: "Engineering" },
    ]);
    mockListAtlassianIssueTypes.mockResolvedValue([
      { id: "10", name: "Story", description: null },
    ]);
    mockDetectProjectGithubRepo.mockResolvedValue(["acme", "demo-app"]);
  });

  afterEach(() => {
    cleanup();
  });

  it("generates an editable draft, approves it, and creates a Jira issue", async () => {
    mockGenerateIssueDraft.mockResolvedValue({
      title: "Add rate limiter",
      description: "## Context\nProtect login.",
    });
    mockCreateAtlassianIssue.mockResolvedValue({
      key: "ENG-42",
      id: "10042",
      summary: "Add rate limiter (edited)",
      url: "https://acme.atlassian.net/browse/ENG-42",
    });

    const onIssueCreated = vi.fn();

    render(IssueSpecsPanel, {
      specs: [JIRA_SPEC],
      projects: PROJECTS,
      connectorStatus: CONNECTED_STATUS,
      githubAccounts: [],
      onIssueCreated,
    });

    const taskInput = screen.getByLabelText("Describe the task");
    await fireEvent.input(taskInput, {
      target: { value: "Protect login endpoint with rate limiting" },
    });

    await fireEvent.click(
      screen.getByRole("button", { name: "Generate Draft" }),
    );

    const titleEl = await screen.findByTestId("draft-title");
    expect(titleEl.textContent?.trim()).toBe("Add rate limiter");
    expect(screen.queryByLabelText("Issue Title")).toBeNull();

    await fireEvent.click(
      screen.getByRole("button", { name: "Approve & Create Issue" }),
    );

    await waitFor(() => {
      expect(mockCreateAtlassianIssue).toHaveBeenCalledWith({
        projectKey: "ENG",
        issueTypeName: "Story",
        summary: "Add rate limiter",
        description: "## Context\nProtect login.",
        labels: ["backend"],
      });
    });

    expect(onIssueCreated).toHaveBeenCalledWith({
      hosting: "jira",
      projectId: 10,
      key: "ENG-42",
      url: "https://acme.atlassian.net/browse/ENG-42",
      title: "Add rate limiter (edited)",
    });
  });

  it("creates a GitHub issue directly when 'See a draft first' is unchecked", async () => {
    mockGenerateIssueDraft.mockResolvedValue({
      title: "[Bug] Fix crash on empty input",
      description: "Repro steps...",
    });
    mockCreateGithubIssue.mockResolvedValue({
      number: 77,
      key: "#77",
      repo: "acme/demo-app",
      title: "[Bug] Fix crash on empty input",
      url: "https://github.com/acme/demo-app/issues/77",
    });

    const onIssueCreated = vi.fn();

    render(IssueSpecsPanel, {
      specs: [GITHUB_SPEC],
      projects: PROJECTS,
      connectorStatus: DISCONNECTED_STATUS,
      githubAccounts: CONNECTED_GH_ACCOUNTS,
      onIssueCreated,
    });

    await fireEvent.input(screen.getByLabelText("Describe the task"), {
      target: { value: "App crashes when form is empty" },
    });

    const checkbox = screen.getByLabelText(
      "See a draft first before creating the issue",
    );
    await fireEvent.click(checkbox);

    await fireEvent.click(
      screen.getByRole("button", { name: "Generate & Create Issue" }),
    );

    await waitFor(() => {
      expect(mockCreateGithubIssue).toHaveBeenCalledWith({
        owner: "acme",
        repo: "demo-app",
        title: "[Bug] Fix crash on empty input",
        body: "Repro steps...",
        labels: ["bug"],
        projectId: 10,
      });
    });

    expect(onIssueCreated).toHaveBeenCalledWith({
      hosting: "github",
      projectId: 10,
      key: "#77",
      number: 77,
      repo: "acme/demo-app",
      labels: ["bug"],
      url: "https://github.com/acme/demo-app/issues/77",
      title: "[Bug] Fix crash on empty input",
    });
  });

  it("allows creating an Issue Spec with Antigravity, loads dynamic models, hides Effort, and clears agent_effort", async () => {
    mockDetectCodingAgents.mockResolvedValue([
      { id: "claude", name: "Claude Code", path: "/usr/local/bin/claude" },
      { id: "antigravity", name: "Antigravity", path: "/opt/homebrew/bin/agy" },
    ]);
    mockListCodingAgentModels.mockResolvedValue([
      { id: "gemini-4-neon-high", label: "Gemini 4 Neon (High)" },
    ]);
    const onCreateSpec = vi.fn().mockResolvedValue({
      ...GITHUB_SPEC,
      id: 9,
      agent_id: "antigravity",
      agent_model: "gemini-4-neon-high",
      agent_effort: null,
    });

    render(IssueSpecsPanel, {
      specs: [],
      projects: PROJECTS,
      connectorStatus: DISCONNECTED_STATUS,
      githubAccounts: CONNECTED_GH_ACCOUNTS,
      onCreateSpec,
    });

    await fireEvent.click(
      screen.getAllByRole("button", { name: /New Spec/ })[0],
    );

    await fireEvent.input(screen.getByLabelText("Spec Title"), {
      target: { value: "Antigravity Bug Spec" },
    });

    const agentSelect = screen.getByLabelText("AI Agent") as HTMLSelectElement;
    await waitFor(() => {
      expect(mockListCodingAgentModels).toHaveBeenCalledWith("antigravity");
    });

    await fireEvent.change(agentSelect, { target: { value: "antigravity" } });
    expect(screen.queryByLabelText("Effort")).toBeNull();

    const modelSelect = screen.getByLabelText("Model") as HTMLSelectElement;
    await fireEvent.change(modelSelect, {
      target: { value: "gemini-4-neon-high" },
    });

    await fireEvent.click(screen.getByRole("button", { name: "Create Spec" }));

    await waitFor(() => {
      expect(onCreateSpec).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Antigravity Bug Spec",
          agent_id: "antigravity",
          agent_model: "gemini-4-neon-high",
          agent_effort: null,
        }),
      );
    });
  });

  it("allows immediate spec switching and opening editor when runner is clean or whitespace-only", async () => {
    render(IssueSpecsPanel, {
      specs: [JIRA_SPEC, GITHUB_SPEC],
      projects: PROJECTS,
      connectorStatus: CONNECTED_STATUS,
      githubAccounts: CONNECTED_GH_ACCOUNTS,
    });

    await fireEvent.input(screen.getByLabelText("Describe the task"), {
      target: { value: "   \n  " },
    });

    await fireEvent.click(screen.getByRole("button", { name: /GitHub Bug/ }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      screen.getByRole("heading", { level: 2, name: "GitHub Bug" }),
    ).toBeTruthy();

    await fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      (screen.getByLabelText("Spec Title") as HTMLInputElement).value,
    ).toBe("GitHub Bug");
  });

  it("guards spec switching and editor transitions when active input or draft exists, keeping state on cancel", async () => {
    mockGenerateIssueDraft.mockResolvedValue({
      title: "Generated title",
      description: "Generated description",
    });

    render(IssueSpecsPanel, {
      specs: [JIRA_SPEC, GITHUB_SPEC],
      projects: PROJECTS,
      connectorStatus: CONNECTED_STATUS,
      githubAccounts: CONNECTED_GH_ACCOUNTS,
    });

    const taskInput = screen.getByLabelText(
      "Describe the task",
    ) as HTMLTextAreaElement;
    await fireEvent.input(taskInput, {
      target: { value: "Implement rate limiting" },
    });

    // Switch spec -> dialog opens; Cancel keeps runner state intact
    await fireEvent.click(screen.getByRole("button", { name: /GitHub Bug/ }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      screen.getByRole("heading", { level: 2, name: "Backend Story" }),
    ).toBeTruthy();
    expect(
      (screen.getByLabelText("Describe the task") as HTMLTextAreaElement).value,
    ).toBe("Implement rate limiting");

    // Generate a draft, then try opening Edit -> Cancel preserves draft
    await fireEvent.click(
      screen.getByRole("button", { name: "Generate Draft" }),
    );
    await screen.findByTestId("draft-title");
    await fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByTestId("draft-title").textContent?.trim()).toBe(
      "Generated title",
    );

    // Try New Spec -> Confirm opens Create editor
    await fireEvent.click(screen.getByRole("button", { name: /New Spec/ }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    await fireEvent.click(
      screen.getByRole("button", { name: "Discard & Leave" }),
    );
    await waitFor(() => {
      expect(
        (screen.getByLabelText("Spec Title") as HTMLInputElement).value,
      ).toBe("");
    });
  });

  it("cancels active draft generation via cancelIssueDraft when user confirms switching specs", async () => {
    let resolveDraft: ((val: unknown) => void) | undefined;
    mockGenerateIssueDraft.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveDraft = resolve;
        }),
    );
    mockCancelIssueDraft.mockResolvedValue(true);

    render(IssueSpecsPanel, {
      specs: [JIRA_SPEC, GITHUB_SPEC],
      projects: PROJECTS,
      connectorStatus: CONNECTED_STATUS,
      githubAccounts: CONNECTED_GH_ACCOUNTS,
    });

    await fireEvent.input(screen.getByLabelText("Describe the task"), {
      target: { value: "Generate slow draft" },
    });
    await fireEvent.click(
      screen.getByRole("button", { name: "Generate Draft" }),
    );
    expect(mockGenerateIssueDraft).toHaveBeenCalledTimes(1);
    const reqId = mockGenerateIssueDraft.mock.calls[0][0].requestId;

    await fireEvent.click(screen.getByRole("button", { name: /GitHub Bug/ }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    await fireEvent.click(
      screen.getByRole("button", { name: "Discard & Leave" }),
    );

    await waitFor(() => {
      expect(mockCancelIssueDraft).toHaveBeenCalledWith(reqId);
      expect(
        screen.getByRole("heading", { level: 2, name: "GitHub Bug" }),
      ).toBeTruthy();
    });

    // Late resolution of cancelled request must not pollute newly selected spec
    resolveDraft?.({ title: "Stale draft", description: "Stale body" });
    await waitFor(() => {
      expect(screen.queryByTestId("draft-title")).toBeNull();
    });
  });

  it("guards navigation while issue creation is in progress and ignores stale errors after confirm", async () => {
    let rejectIssue: ((err: unknown) => void) | undefined;
    mockGenerateIssueDraft.mockResolvedValue({
      title: "Draft issue",
      description: "Body",
    });
    mockCreateAtlassianIssue.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectIssue = reject;
        }),
    );

    render(IssueSpecsPanel, {
      specs: [JIRA_SPEC, GITHUB_SPEC],
      projects: PROJECTS,
      connectorStatus: CONNECTED_STATUS,
      githubAccounts: CONNECTED_GH_ACCOUNTS,
    });

    await fireEvent.input(screen.getByLabelText("Describe the task"), {
      target: { value: "Create slow issue" },
    });
    await fireEvent.click(
      screen.getByRole("button", { name: "Generate Draft" }),
    );
    await screen.findByTestId("draft-title");
    await fireEvent.click(
      screen.getByRole("button", { name: "Approve & Create Issue" }),
    );

    await fireEvent.click(screen.getByRole("button", { name: /GitHub Bug/ }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(
      screen.getByRole("heading", { level: 2, name: "Backend Story" }),
    ).toBeTruthy();

    await fireEvent.click(screen.getByRole("button", { name: /GitHub Bug/ }));
    await fireEvent.click(
      screen.getByRole("button", { name: "Discard & Leave" }),
    );
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 2, name: "GitHub Bug" }),
      ).toBeTruthy();
    });

    rejectIssue?.(new Error("Stale creation failure"));
    await waitFor(() => {
      expect(screen.queryByRole("alert")).toBeNull();
    });
  });

  it("opens three-dot menu without selecting item, supports keyboard nav and outside-click dismissal", async () => {
    render(IssueSpecsPanel, {
      specs: [JIRA_SPEC, GITHUB_SPEC],
      projects: PROJECTS,
      connectorStatus: CONNECTED_STATUS,
      githubAccounts: CONNECTED_GH_ACCOUNTS,
      onCreateSpec: vi.fn(),
    });

    // Backend Story (JIRA_SPEC) is selected initially
    expect(
      screen.getByRole("heading", { level: 2, name: "Backend Story" }),
    ).toBeTruthy();

    const triggers = screen.getAllByTestId("issue-spec-actions-trigger");
    expect(triggers).toHaveLength(2);
    const githubTrigger = triggers[1];
    expect(githubTrigger.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("menu")).toBeNull();

    // Clicking trigger on non-selected spec opens menu without changing selection
    await fireEvent.click(githubTrigger);
    expect(githubTrigger.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("menu")).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Duplicate" })).toBeTruthy();
    expect(
      screen.getByRole("heading", { level: 2, name: "Backend Story" }),
    ).toBeTruthy();

    // Escape closes menu and restores focus to the trigger
    await fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(githubTrigger.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(githubTrigger);

    // ArrowDown on trigger opens menu and focuses first menuitem
    await fireEvent.keyDown(githubTrigger, { key: "ArrowDown" });
    await waitFor(() => {
      expect(document.activeElement).toBe(
        screen.getByRole("menuitem", { name: "Duplicate" }),
      );
    });

    // ArrowDown, ArrowUp, Home, End inside menu keep focus on valid menuitem
    const menu = screen.getByRole("menu");
    for (const key of ["ArrowDown", "ArrowUp", "Home", "End"]) {
      await fireEvent.keyDown(menu, { key });
      expect(document.activeElement).toBe(
        screen.getByRole("menuitem", { name: "Duplicate" }),
      );
    }

    // Tab closes menu
    await fireEvent.keyDown(menu, { key: "Tab" });
    expect(screen.queryByRole("menu")).toBeNull();

    // Outside click dismisses open menu
    await fireEvent.click(githubTrigger);
    expect(screen.getByRole("menu")).toBeTruthy();
    await fireEvent.click(document.body);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("duplicates spec via onCreateSpec, disables actions while saving, and selects the created copy", async () => {
    let resolveCreate: ((val: IssueSpec) => void) | undefined;
    const onCreateSpec = vi.fn(
      () =>
        new Promise<IssueSpec>((resolve) => {
          resolveCreate = resolve;
        }),
    );

    const { rerender } = render(IssueSpecsPanel, {
      specs: [JIRA_SPEC, GITHUB_SPEC],
      projects: PROJECTS,
      connectorStatus: CONNECTED_STATUS,
      githubAccounts: CONNECTED_GH_ACCOUNTS,
      onCreateSpec,
    });

    const triggers = screen.getAllByTestId("issue-spec-actions-trigger");
    await fireEvent.click(triggers[1]);
    await fireEvent.click(screen.getByRole("menuitem", { name: "Duplicate" }));

    // Menu closes, selection does not switch to GitHub Bug, triggers are disabled while saving
    expect(screen.queryByRole("menu")).toBeNull();
    expect(
      screen.getByRole("heading", { level: 2, name: "Backend Story" }),
    ).toBeTruthy();
    for (const btn of screen.getAllByTestId("issue-spec-actions-trigger")) {
      expect((btn as HTMLButtonElement).disabled).toBe(true);
    }

    expect(onCreateSpec).toHaveBeenCalledTimes(1);
    expect(onCreateSpec).toHaveBeenCalledWith({
      title: "GitHub Bug - Copy",
      project_id: 10,
      issue_hosting: "github",
      jira_project_key: null,
      jira_issue_type: null,
      github_repo: "acme/demo-app",
      labels: ["bug"],
      title_spec: "Prefix with [Bug]",
      description_spec: "Include repro steps",
      split_subtasks: false,
      split_prompt: "",
      agent_id: "claude",
      agent_model: null,
      agent_effort: null,
    });

    const duplicatedSpec: IssueSpec = {
      ...GITHUB_SPEC,
      id: 99,
      title: "GitHub Bug - Copy",
    };

    // Simulate store inserting created spec and resolving onCreateSpec
    await rerender({
      specs: [duplicatedSpec, JIRA_SPEC, GITHUB_SPEC],
      projects: PROJECTS,
      connectorStatus: CONNECTED_STATUS,
      githubAccounts: CONNECTED_GH_ACCOUNTS,
      onCreateSpec,
    });
    resolveCreate?.(duplicatedSpec);

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { level: 2, name: "GitHub Bug - Copy" }),
      ).toBeTruthy();
    });
    for (const btn of screen.getAllByTestId("issue-spec-actions-trigger")) {
      expect((btn as HTMLButtonElement).disabled).toBe(false);
    }
  });

  it("displays an error message and keeps current selection when duplication fails", async () => {
    const onCreateSpec = vi
      .fn()
      .mockRejectedValue(new Error("Failed to duplicate issue spec"));

    render(IssueSpecsPanel, {
      specs: [JIRA_SPEC, GITHUB_SPEC],
      projects: PROJECTS,
      connectorStatus: CONNECTED_STATUS,
      githubAccounts: CONNECTED_GH_ACCOUNTS,
      onCreateSpec,
    });

    expect(
      screen.getByRole("heading", { level: 2, name: "Backend Story" }),
    ).toBeTruthy();

    const triggers = screen.getAllByTestId("issue-spec-actions-trigger");
    await fireEvent.click(triggers[1]);
    await fireEvent.click(screen.getByRole("menuitem", { name: "Duplicate" }));

    await waitFor(() => {
      const alert = screen.getByRole("alert");
      expect(alert.textContent).toContain("Failed to duplicate issue spec");
    });

    // Selection remains on Backend Story and triggers are re-enabled
    expect(
      screen.getByRole("heading", { level: 2, name: "Backend Story" }),
    ).toBeTruthy();
    for (const btn of screen.getAllByTestId("issue-spec-actions-trigger")) {
      expect((btn as HTMLButtonElement).disabled).toBe(false);
    }
  });

  it("truncates long issue spec names and shows full name in tooltip on hover and focus", async () => {
    const longTitle =
      "Implement comprehensive end-to-end authentication flow with OAuth2 token refresh and audit logging";
    const longSpec: IssueSpec = {
      ...JIRA_SPEC,
      id: 3,
      title: longTitle,
    };

    render(IssueSpecsPanel, {
      specs: [longSpec],
      projects: PROJECTS,
      connectorStatus: CONNECTED_STATUS,
      githubAccounts: [],
    });

    const titleEl = screen.getByTestId("issue-spec-title");
    expect(titleEl.textContent?.trim()).toBe(longTitle);
    expect(titleEl.className).toContain("truncate");
    expect(titleEl.className).toContain("min-w-0");

    const titleRow = titleEl.parentElement;
    expect(titleRow?.className).toContain("w-full");
    expect(titleRow?.className).toContain("min-w-0");

    const specButton = titleEl.closest("button")!;
    expect(specButton).toBeTruthy();
    expect(screen.queryByRole("tooltip")).toBeNull();

    const tooltipWrapper = screen.getByTestId("issue-spec-tooltip-wrapper");
    await fireEvent.mouseEnter(tooltipWrapper);

    const hoverTooltip = screen.getByRole("tooltip");
    expect(hoverTooltip.getAttribute("data-testid")).toBe(
      "issue-spec-title-tooltip",
    );
    expect(hoverTooltip.textContent?.trim()).toBe(longTitle);
    expect(specButton.getAttribute("aria-describedby")).toBe(hoverTooltip.id);

    await fireEvent.mouseLeave(tooltipWrapper);
    expect(screen.queryByRole("tooltip")).toBeNull();

    await fireEvent.focusIn(specButton);
    const focusTooltip = screen.getByRole("tooltip");
    expect(focusTooltip.textContent?.trim()).toBe(longTitle);

    await fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).toBeNull();

    await fireEvent.focusIn(specButton);
    expect(screen.getByRole("tooltip")).toBeTruthy();
    await fireEvent.focusOut(specButton, { relatedTarget: document.body });
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("hides task form during generation and draft preview, and restores preserved text on cancel, error, discard, or creation", async () => {
    let resolveDraft: ((val: unknown) => void) | undefined;
    let rejectDraft: ((err: unknown) => void) | undefined;
    mockGenerateIssueDraft.mockImplementation(
      () =>
        new Promise((resolve, reject) => {
          resolveDraft = resolve;
          rejectDraft = reject;
        }),
    );
    mockCancelIssueDraft.mockResolvedValue(true);
    mockCreateAtlassianIssue.mockResolvedValue({
      key: "ENG-88",
      id: "10088",
      summary: "Protect login",
      url: "https://acme.atlassian.net/browse/ENG-88",
    });

    render(IssueSpecsPanel, {
      specs: [JIRA_SPEC],
      projects: PROJECTS,
      connectorStatus: CONNECTED_STATUS,
      githubAccounts: [],
    });

    const taskText = "Protect login endpoint with rate limiting";
    await fireEvent.input(screen.getByLabelText("Describe the task"), {
      target: { value: taskText },
    });

    // 1. Click Generate Draft -> task form is hidden while generation runs
    await fireEvent.click(
      screen.getByRole("button", { name: "Generate Draft" }),
    );
    expect(screen.queryByLabelText("Describe the task")).toBeNull();
    expect(
      screen.queryByLabelText("See a draft first before creating the issue"),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "Generate Draft" })).toBeNull();
    expect(screen.getByText("Generating issue draft...")).toBeTruthy();

    // 2. Cancel generation without a draft -> task form returns with preserved text
    await fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(mockCancelIssueDraft).toHaveBeenCalledTimes(1);
    });
    expect(
      (screen.getByLabelText("Describe the task") as HTMLTextAreaElement).value,
    ).toBe(taskText);
    expect(
      screen.getByLabelText("See a draft first before creating the issue"),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Generate Draft" })).toBeTruthy();

    // 3. Generation fails without a draft -> error shown, task form returns with preserved text
    await fireEvent.click(
      screen.getByRole("button", { name: "Generate Draft" }),
    );
    expect(screen.queryByLabelText("Describe the task")).toBeNull();
    rejectDraft?.(new Error("Agent failed"));
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("Agent failed");
      expect(
        (screen.getByLabelText("Describe the task") as HTMLTextAreaElement)
          .value,
      ).toBe(taskText);
    });

    // 4. Generation succeeds -> task form stays hidden while draft preview is shown
    await fireEvent.click(
      screen.getByRole("button", { name: "Generate Draft" }),
    );
    resolveDraft?.({ title: "Draft title", description: "Draft body" });
    await screen.findByTestId("draft-title");
    expect(screen.queryByLabelText("Describe the task")).toBeNull();
    expect(
      screen.queryByLabelText("See a draft first before creating the issue"),
    ).toBeNull();

    // 5. Discard draft -> task form returns with preserved text
    await fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(screen.queryByTestId("draft-title")).toBeNull();
    expect(
      (screen.getByLabelText("Describe the task") as HTMLTextAreaElement).value,
    ).toBe(taskText);

    // 6. Generate and approve draft -> task form returns cleared after creation
    await fireEvent.click(
      screen.getByRole("button", { name: "Generate Draft" }),
    );
    resolveDraft?.({ title: "Protect login", description: "Details" });
    await screen.findByTestId("draft-title");
    await fireEvent.click(
      screen.getByRole("button", { name: "Approve & Create Issue" }),
    );
    await waitFor(() => {
      expect(
        (screen.getByLabelText("Describe the task") as HTMLTextAreaElement)
          .value,
      ).toBe("");
    });
  });

  it("renders regeneration feedback as a multi-line textarea, preserves disabled state while creating, and submits multi-line feedback", async () => {
    let resolveRegen: ((val: unknown) => void) | undefined;
    let rejectRegen: ((err: unknown) => void) | undefined;
    mockGenerateIssueDraft
      .mockResolvedValueOnce({
        title: "Initial draft",
        description: "Initial body",
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve, reject) => {
            resolveRegen = resolve;
            rejectRegen = reject;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveRegen = resolve;
          }),
      );

    let resolveCreate: ((val: unknown) => void) | undefined;
    mockCreateAtlassianIssue.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveCreate = resolve;
        }),
    );

    render(IssueSpecsPanel, {
      specs: [JIRA_SPEC],
      projects: PROJECTS,
      connectorStatus: CONNECTED_STATUS,
      githubAccounts: [],
    });

    await fireEvent.input(screen.getByLabelText("Describe the task"), {
      target: { value: "Add rate limiting" },
    });
    await fireEvent.click(
      screen.getByRole("button", { name: "Generate Draft" }),
    );

    await screen.findByTestId("draft-title");
    const feedbackEl = screen.getByPlaceholderText(
      "Optional feedback to regenerate (e.g. 'add edge cases', 'make shorter')...",
    ) as HTMLTextAreaElement;
    expect(feedbackEl.tagName).toBe("TEXTAREA");
    expect(feedbackEl.disabled).toBe(false);

    const multiLineFeedback =
      "Add edge cases for 429 responses\nInclude Redis fallback details";
    await fireEvent.input(feedbackEl, {
      target: { value: multiLineFeedback },
    });

    // Failed regeneration keeps draft preview visible and task form hidden
    await fireEvent.click(screen.getByRole("button", { name: "Regenerate" }));
    expect(screen.queryByLabelText("Describe the task")).toBeNull();
    rejectRegen?.(new Error("Temporary failure"));
    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "Temporary failure",
      );
      expect(screen.getByTestId("draft-title").textContent?.trim()).toBe(
        "Initial draft",
      );
    });
    expect(screen.queryByLabelText("Describe the task")).toBeNull();

    // Successful regeneration sends multi-line feedback and clears textarea
    await fireEvent.click(screen.getByRole("button", { name: "Regenerate" }));
    expect(mockGenerateIssueDraft).toHaveBeenLastCalledWith(
      expect.objectContaining({
        previousDraft: {
          title: "Initial draft",
          description: "Initial body",
        },
        feedback: multiLineFeedback,
      }),
    );
    resolveRegen?.({
      title: "Updated draft",
      description: "Updated body with 429 and Redis",
    });
    await waitFor(() => {
      expect(screen.getByTestId("draft-title").textContent?.trim()).toBe(
        "Updated draft",
      );
    });
    const updatedFeedbackEl = screen.getByPlaceholderText(
      "Optional feedback to regenerate (e.g. 'add edge cases', 'make shorter')...",
    ) as HTMLTextAreaElement;
    expect(updatedFeedbackEl.value).toBe("");

    // Feedback textarea and Regenerate button disable while creating
    await fireEvent.click(
      screen.getByRole("button", { name: "Approve & Create Issue" }),
    );
    expect(updatedFeedbackEl.disabled).toBe(true);
    expect(
      (screen.getByRole("button", { name: "Regenerate" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);

    resolveCreate?.({
      key: "ENG-90",
      id: "10090",
      summary: "Updated draft",
      url: "https://acme.atlassian.net/browse/ENG-90",
    });
    await waitFor(() => {
      expect(
        (screen.getByLabelText("Describe the task") as HTMLTextAreaElement)
          .value,
      ).toBe("");
    });
  });

  it("renders the IssueSpecRunner header with spec metadata, labels, and action buttons", () => {
    const { container } = render(IssueSpecsPanel, {
      specs: [JIRA_SPEC],
      projects: PROJECTS,
      connectorStatus: CONNECTED_STATUS,
      githubAccounts: [],
    });

    const header = container.querySelector("header")!;
    expect(header).toBeTruthy();
    expect(
      screen.getByRole("heading", { level: 2, name: "Backend Story" }),
    ).toBeTruthy();
    expect(header.textContent).toContain("jira");
    expect(header.textContent).toContain("demo-app");
    expect(header.textContent).toContain("ENG");
    expect(header.textContent).toContain("backend");
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Delete" })).toBeTruthy();
  });
});
