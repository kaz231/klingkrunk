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
import type { GithubAccountStatus } from "$lib/features/connectors";
import ProjectSpecsTab, {
  type ProjectSpecItem,
} from "./ProjectSpecsTab.svelte";
import type { Project } from "../types.js";

const mockDetectCodingAgents = vi.fn();
const mockListCodingAgentModels = vi.fn();
const mockDetectProjectGithubRepo = vi.fn();
const mockListAtlassianProjects = vi.fn();
const mockListAtlassianIssueTypes = vi.fn();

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
  detectProjectGithubRepo: (...args: unknown[]) =>
    mockDetectProjectGithubRepo(...args),
}));

vi.mock("../../issue-specs/api.js", () => ({
  listAtlassianProjects: (...args: unknown[]) =>
    mockListAtlassianProjects(...args),
  listAtlassianIssueTypes: (...args: unknown[]) =>
    mockListAtlassianIssueTypes(...args),
}));

const jiraProject: Project = {
  id: 1,
  name: "klingkrunk",
  path: "/Users/dev/Projects/klingkrunk",
  issue_source: "jira",
  github_connector_id: null,
  slack_connector_id: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

const githubProject: Project = {
  id: 2,
  name: "web-app",
  path: "/Users/dev/Projects/web-app",
  issue_source: "github",
  github_connector_id: null,
  slack_connector_id: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

const connectedGithubAccounts: GithubAccountStatus[] = [
  {
    id: "gh-1",
    provider: "github",
    endpoint: "https://api.github.com",
    status: "connected",
    account_name: "octocat",
    account_email: null,
    account_id: "1",
    scope: "repo",
    client_id: null,
    assigned_project_count: 1,
    last_error: null,
    updated_at: null,
  },
];

const sampleSpecs: ProjectSpecItem[] = [
  {
    id: 101,
    title: "Backend Story Spec",
    project_id: 1,
    project_name: "klingkrunk",
    project_path: "/Users/dev/Projects/klingkrunk",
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
  },
  {
    id: 102,
    title: "Frontend Bug Spec",
    project_id: 2,
    project_name: "web-app",
    project_path: "/Users/dev/Projects/web-app",
    issue_hosting: "github",
    jira_project_key: null,
    jira_issue_type: null,
    github_repo: "acme/web-app",
    labels: ["bug"],
    title_spec: "Prefix [Bug]",
    description_spec: "Include repro steps",
    agent_id: "antigravity",
    agent_model: "gemini-4",
    agent_effort: null,
  },
];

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

describe("ProjectSpecsTab", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDetectCodingAgents.mockResolvedValue([
      { id: "claude", name: "Claude Code", path: "/usr/local/bin/claude" },
      { id: "antigravity", name: "Antigravity", path: "/opt/homebrew/bin/agy" },
    ]);
    mockListCodingAgentModels.mockResolvedValue([
      { id: "gemini-4", label: "Gemini 4" },
    ]);
    mockDetectProjectGithubRepo.mockResolvedValue(["acme", "web-app"]);
    mockListAtlassianProjects.mockResolvedValue([
      { id: "1", key: "ENG", name: "Engineering" },
    ]);
    mockListAtlassianIssueTypes.mockResolvedValue([
      { id: "10", name: "Story", description: null },
    ]);
  });

  afterEach(() => {
    cleanup();
  });

  it("filters specs to the active project and renders title, agent, New spec CTA, and item options menu", async () => {
    const onNewTask = vi.fn();

    render(ProjectSpecsTab, {
      props: {
        project: jiraProject,
        specs: sampleSpecs,
        onNewTask,
      },
    });

    const panel = screen.getByTestId("project-specs-panel");
    expect(within(panel).getByTestId("project-specs-new-button")).toBeTruthy();

    const items = within(panel).getAllByTestId("project-spec-item");
    expect(items).toHaveLength(1);
    expect(within(items[0]).getByTestId("project-spec-title").textContent).toBe(
      "Backend Story Spec",
    );
    expect(within(items[0]).getByTestId("project-spec-agent").textContent).toBe(
      "Claude Code (sonnet)",
    );
    expect(screen.queryByText("Frontend Bug Spec")).toBeNull();

    await fireEvent.click(
      within(items[0]).getByTestId("project-spec-actions-trigger"),
    );

    const menu = within(items[0]).getByTestId("project-spec-actions-menu");
    const newTaskItem = within(menu).getByRole("menuitem", {
      name: "New task",
    });
    expect(within(menu).getByRole("menuitem", { name: "Edit" })).toBeTruthy();
    expect(within(menu).getByRole("menuitem", { name: "Delete" })).toBeTruthy();

    await fireEvent.click(newTaskItem);
    expect(onNewTask).toHaveBeenCalledWith(sampleSpecs[0]);
  });

  it("renders empty state with an add button when the active project has no specs", () => {
    render(ProjectSpecsTab, {
      props: {
        project: { ...jiraProject, id: 99, name: "empty-project" },
        specs: sampleSpecs,
      },
    });

    expect(screen.getByTestId("project-specs-new-button")).toBeTruthy();
    const empty = screen.getByTestId("project-specs-empty");
    expect(empty.textContent).toContain("No specs yet");
    expect(
      within(empty).getByRole("button", { name: "Add a new spec" }),
    ).toBeTruthy();
  });

  it("opens create editor with Back button, hides locked project inputs while hydrating repo, and saves back to list", async () => {
    const onCreateSpec = vi.fn().mockResolvedValue({
      id: 201,
      title: "New GitHub Spec",
      project_id: 2,
      issue_hosting: "github",
      github_repo: "acme/web-app",
      agent_id: "claude",
    });

    render(ProjectSpecsTab, {
      props: {
        project: githubProject,
        specs: [],
        githubAccounts: connectedGithubAccounts,
        onCreateSpec,
      },
    });

    await fireEvent.click(screen.getByTestId("project-specs-empty-new-button"));

    const backBtn = screen.getByTestId("project-spec-editor-back");
    expect(backBtn.textContent).toContain("Back");

    expect(screen.queryByLabelText("KlingKrunk Project")).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Jira \(Atlassian MCP\)/ }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: /GitHub \(GitHub MCP\)/ }),
    ).toBeNull();
    expect(screen.queryByLabelText(/GitHub Repository/)).toBeNull();

    await waitFor(() => {
      expect(mockDetectProjectGithubRepo).toHaveBeenCalledWith(
        githubProject.path,
      );
    });

    // Clicking Back returns to the list without saving
    await fireEvent.click(backBtn);
    expect(screen.getByTestId("project-specs-empty")).toBeTruthy();
    expect(onCreateSpec).not.toHaveBeenCalled();

    // Reopen via header New spec CTA and save
    await fireEvent.click(screen.getByTestId("project-specs-new-button"));
    await waitFor(() => {
      expect(mockDetectProjectGithubRepo).toHaveBeenCalledTimes(2);
    });
    await fireEvent.input(screen.getByLabelText("Spec Title"), {
      target: { value: "New GitHub Spec" },
    });
    await fireEvent.click(screen.getByRole("button", { name: "Create Spec" }));

    await waitFor(() => {
      expect(onCreateSpec).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "New GitHub Spec",
          project_id: 2,
          issue_hosting: "github",
          github_repo: "acme/web-app",
        }),
      );
    });
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Create Spec" })).toBeNull();
    });
  });

  it("opens edit editor over the list, hides locked inherited fields, and returns to list on save", async () => {
    const onUpdateSpec = vi.fn().mockResolvedValue({
      ...sampleSpecs[0],
      title: "Updated Story Spec",
    });

    render(ProjectSpecsTab, {
      props: {
        project: jiraProject,
        specs: sampleSpecs,
        connectorStatus: { status: "connected", has_jira_write_scope: true },
        onUpdateSpec,
      },
    });

    const item = screen.getByTestId("project-spec-item");
    await fireEvent.click(
      within(item).getByTestId("project-spec-actions-trigger"),
    );
    await fireEvent.click(within(item).getByRole("menuitem", { name: "Edit" }));

    expect(
      (screen.getByLabelText("Spec Title") as HTMLInputElement).value,
    ).toBe("Backend Story Spec");
    expect(screen.queryByLabelText("KlingKrunk Project")).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Jira \(Atlassian MCP\)/ }),
    ).toBeNull();

    await fireEvent.input(screen.getByLabelText("Spec Title"), {
      target: { value: "Updated Story Spec" },
    });
    await fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      expect(onUpdateSpec).toHaveBeenCalledWith(
        101,
        expect.objectContaining({
          title: "Updated Story Spec",
          project_id: 1,
          issue_hosting: "jira",
          jira_project_key: "ENG",
          jira_issue_type: "Story",
        }),
      );
    });
    await waitFor(() => {
      expect(screen.getByTestId("project-specs-list")).toBeTruthy();
    });
  });

  it("requires dialog confirmation before deleting and shows error message on failure", async () => {
    const onDeleteSpec = vi
      .fn()
      .mockRejectedValueOnce(new Error("Database is locked"))
      .mockResolvedValueOnce(true);

    render(ProjectSpecsTab, {
      props: {
        project: jiraProject,
        specs: sampleSpecs,
        onDeleteSpec,
      },
    });

    const item = screen.getByTestId("project-spec-item");
    await fireEvent.click(
      within(item).getByTestId("project-spec-actions-trigger"),
    );
    await fireEvent.click(
      within(item).getByRole("menuitem", { name: "Delete" }),
    );

    const dialog = screen.getByTestId(
      "project-spec-delete-dialog",
    ) as HTMLDialogElement;
    expect(dialog.open).toBe(true);
    expect(dialog.textContent).toContain("Backend Story Spec");

    // Cancel closes dialog without calling onDeleteSpec
    await fireEvent.click(
      within(dialog).getByRole("button", { name: "Cancel" }),
    );
    expect(onDeleteSpec).not.toHaveBeenCalled();

    // Reopen and confirm -> failure shows error alert
    await fireEvent.click(
      within(item).getByTestId("project-spec-actions-trigger"),
    );
    await fireEvent.click(
      within(item).getByRole("menuitem", { name: "Delete" }),
    );
    await fireEvent.click(screen.getByTestId("project-spec-delete-confirm"));

    const errorAlert = await screen.findByTestId("project-specs-error");
    expect(errorAlert.textContent).toContain("Database is locked");
    expect(onDeleteSpec).toHaveBeenCalledWith(101);

    // Retry and succeed -> clears error
    await fireEvent.click(
      within(item).getByTestId("project-spec-actions-trigger"),
    );
    await fireEvent.click(
      within(item).getByRole("menuitem", { name: "Delete" }),
    );
    await fireEvent.click(screen.getByTestId("project-spec-delete-confirm"));

    await waitFor(() => {
      expect(onDeleteSpec).toHaveBeenCalledTimes(2);
      expect(screen.queryByTestId("project-specs-error")).toBeNull();
    });
  });

  it("preserves unsaved editor input and avoids re-detecting repo when project reference refreshes", async () => {
    const { rerender } = render(ProjectSpecsTab, {
      props: {
        project: githubProject,
        specs: [],
        githubAccounts: connectedGithubAccounts,
      },
    });

    await fireEvent.click(screen.getByTestId("project-specs-new-button"));
    await waitFor(() => {
      expect(mockDetectProjectGithubRepo).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByLabelText(/GitHub Repository/)).toBeNull();

    const titleInput = screen.getByLabelText("Spec Title");
    await fireEvent.input(titleInput, {
      target: { value: "In-progress Draft Title" },
    });

    await rerender({
      project: { ...githubProject },
      specs: [],
      githubAccounts: connectedGithubAccounts,
    });

    expect(
      (screen.getByLabelText("Spec Title") as HTMLInputElement).value,
    ).toBe("In-progress Draft Title");
    expect(mockDetectProjectGithubRepo).toHaveBeenCalledTimes(1);
  });
});
