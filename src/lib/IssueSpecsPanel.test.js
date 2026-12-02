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

vi.mock("./api/workflows.js", () => ({
  detectCodingAgents: (...args) => mockDetectCodingAgents(...args),
  listCodingAgentModels: (...args) => mockListCodingAgentModels(...args),
}));

vi.mock("./api/issueSpecs.js", () => ({
  generateIssueDraft: (...args) => mockGenerateIssueDraft(...args),
  cancelIssueDraft: (...args) => mockCancelIssueDraft(...args),
  createAtlassianIssue: (...args) => mockCreateAtlassianIssue(...args),
  createGithubIssue: (...args) => mockCreateGithubIssue(...args),
  listAtlassianProjects: (...args) => mockListAtlassianProjects(...args),
  listAtlassianIssueTypes: (...args) => mockListAtlassianIssueTypes(...args),
}));

vi.mock("./api/projects.js", () => ({
  detectProjectGithubRepo: (...args) => mockDetectProjectGithubRepo(...args),
}));

vi.mock("./api/events.js", () => ({
  onIssueDraftProgress: (...args) => mockOnIssueDraftProgress(...args),
}));

const PROJECTS = [{ id: 10, name: "demo-app", path: "/tmp/demo-app" }];

const JIRA_SPEC = {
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
  agent_id: "claude",
  agent_model: "sonnet",
  agent_effort: "medium",
};

const GITHUB_SPEC = {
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
  agent_id: "claude",
  agent_model: null,
  agent_effort: null,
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
      connectorStatus: { status: "connected", has_jira_write_scope: true },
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

    const titleInput = await screen.findByLabelText("Issue Title");
    expect(titleInput.value).toBe("Add rate limiter");

    await fireEvent.input(titleInput, {
      target: { value: "Add rate limiter (edited)" },
    });

    await fireEvent.click(
      screen.getByRole("button", { name: "Approve & Create Issue" }),
    );

    await waitFor(() => {
      expect(mockCreateAtlassianIssue).toHaveBeenCalledWith({
        projectKey: "ENG",
        issueTypeName: "Story",
        summary: "Add rate limiter (edited)",
        description: "## Context\nProtect login.",
        labels: ["backend"],
      });
    });

    expect(onIssueCreated).toHaveBeenCalledWith({
      hosting: "jira",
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
      connectorStatus: { status: "disconnected", has_jira_write_scope: false },
      githubAccounts: [{ id: "gh-1", status: "connected" }],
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
      key: "#77",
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
      connectorStatus: { status: "disconnected", has_jira_write_scope: false },
      githubAccounts: [{ id: "gh-1", status: "connected" }],
      onCreateSpec,
    });

    await fireEvent.click(
      screen.getAllByRole("button", { name: /New Spec/ })[0],
    );

    await fireEvent.input(screen.getByLabelText("Spec Title"), {
      target: { value: "Antigravity Bug Spec" },
    });

    const agentSelect = screen.getByLabelText("AI Agent");
    await waitFor(() => {
      expect(mockListCodingAgentModels).toHaveBeenCalledWith("antigravity");
    });

    await fireEvent.change(agentSelect, { target: { value: "antigravity" } });
    expect(screen.queryByLabelText("Effort")).toBeNull();

    const modelSelect = screen.getByLabelText("Model");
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
      connectorStatus: { status: "connected", has_jira_write_scope: true },
      githubAccounts: [{ id: "gh-1", status: "connected" }],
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
    expect(screen.getByLabelText("Spec Title").value).toBe("GitHub Bug");
  });

  it("guards spec switching and editor transitions when active input or draft exists, keeping state on cancel", async () => {
    mockGenerateIssueDraft.mockResolvedValue({
      title: "Generated title",
      description: "Generated description",
    });

    render(IssueSpecsPanel, {
      specs: [JIRA_SPEC, GITHUB_SPEC],
      projects: PROJECTS,
      connectorStatus: { status: "connected", has_jira_write_scope: true },
      githubAccounts: [{ id: "gh-1", status: "connected" }],
    });

    const taskInput = screen.getByLabelText("Describe the task");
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
    expect(screen.getByLabelText("Describe the task").value).toBe(
      "Implement rate limiting",
    );

    // Generate a draft, then try opening Edit -> Cancel preserves draft
    await fireEvent.click(
      screen.getByRole("button", { name: "Generate Draft" }),
    );
    await screen.findByLabelText("Issue Title");
    await fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByLabelText("Issue Title").value).toBe("Generated title");

    // Try New Spec -> Confirm opens Create editor
    await fireEvent.click(screen.getByRole("button", { name: /New Spec/ }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    await fireEvent.click(
      screen.getByRole("button", { name: "Discard & Leave" }),
    );
    await waitFor(() => {
      expect(screen.getByLabelText("Spec Title").value).toBe("");
    });
  });

  it("cancels active draft generation via cancelIssueDraft when user confirms switching specs", async () => {
    let resolveDraft;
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
      connectorStatus: { status: "connected", has_jira_write_scope: true },
      githubAccounts: [{ id: "gh-1", status: "connected" }],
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
    resolveDraft({ title: "Stale draft", description: "Stale body" });
    await waitFor(() => {
      expect(screen.queryByLabelText("Issue Title")).toBeNull();
    });
  });

  it("guards navigation while issue creation is in progress and ignores stale errors after confirm", async () => {
    let rejectIssue;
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
      connectorStatus: { status: "connected", has_jira_write_scope: true },
      githubAccounts: [{ id: "gh-1", status: "connected" }],
    });

    await fireEvent.input(screen.getByLabelText("Describe the task"), {
      target: { value: "Create slow issue" },
    });
    await fireEvent.click(
      screen.getByRole("button", { name: "Generate Draft" }),
    );
    await screen.findByLabelText("Issue Title");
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

    rejectIssue(new Error("Stale creation failure"));
    await waitFor(() => {
      expect(screen.queryByRole("alert")).toBeNull();
    });
  });
});
