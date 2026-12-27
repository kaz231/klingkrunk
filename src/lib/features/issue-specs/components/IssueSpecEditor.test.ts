import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/svelte";
import IssueSpecEditor from "./IssueSpecEditor.svelte";

const mockListAtlassianProjects = vi.fn();
const mockListAtlassianIssueTypes = vi.fn();
const mockDetectProjectGithubRepo = vi.fn();

vi.mock("../api.js", () => ({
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
  };
});

const jiraProject = {
  id: 1,
  name: "core-api",
  path: "/Users/dev/Projects/core-api",
  issue_source: "jira",
};

const githubProject = {
  id: 2,
  name: "web-app",
  path: "/Users/dev/Projects/web-app",
  issue_source: "github",
};

const detectedAgents = [
  { id: "claude", name: "Claude Code", path: "/usr/local/bin/claude" },
];

describe("IssueSpecEditor", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListAtlassianProjects.mockResolvedValue([
      { id: "1", key: "ENG", name: "Engineering" },
    ]);
    mockListAtlassianIssueTypes.mockResolvedValue([
      { id: "10", name: "Story", description: null },
    ]);
    mockDetectProjectGithubRepo.mockResolvedValue(["acme", "web-app"]);
  });

  afterEach(() => {
    cleanup();
  });

  it("keeps KlingKrunk Project, Issue Hosting, and GitHub Repository visible outside project context", async () => {
    const onSave = vi.fn().mockResolvedValue({});

    render(IssueSpecEditor, {
      props: {
        projects: [jiraProject, githubProject],
        detectedAgents,
        atlassianConnected: true,
        atlassianHasWriteScope: true,
        githubConnected: true,
        onSave,
      },
    });

    const projectSelect = screen.getByLabelText(
      "KlingKrunk Project",
    ) as HTMLSelectElement;
    expect(projectSelect.disabled).toBe(false);
    expect(
      screen.getByRole("button", { name: /Jira \(Atlassian MCP\)/ }),
    ).toBeTruthy();
    const githubBtn = screen.getByRole("button", {
      name: /GitHub \(GitHub MCP\)/,
    });
    expect(githubBtn).toBeTruthy();

    await fireEvent.change(projectSelect, { target: { value: "2" } });
    await fireEvent.click(githubBtn);

    const repoInput = (await screen.findByLabelText(
      /GitHub Repository/,
    )) as HTMLInputElement;
    await waitFor(() => {
      expect(repoInput.value).toBe("acme/web-app");
    });

    await fireEvent.input(screen.getByLabelText("Spec Title"), {
      target: { value: "Standalone GitHub Spec" },
    });
    await fireEvent.click(screen.getByRole("button", { name: "Create Spec" }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Standalone GitHub Spec",
          project_id: 2,
          issue_hosting: "github",
          github_repo: "acme/web-app",
        }),
      );
    });
  });

  it("hydrates project, GitHub hosting, and detected repo from lockedProject while hiding inherited inputs", async () => {
    const detectGithubRepo = vi.fn().mockResolvedValue(["acme", "web-app"]);
    const onSave = vi.fn().mockResolvedValue({});

    render(IssueSpecEditor, {
      props: {
        projects: [jiraProject, githubProject],
        lockedProject: githubProject,
        detectedAgents,
        githubConnected: true,
        detectGithubRepo,
        onSave,
      },
    });

    expect(screen.queryByLabelText("KlingKrunk Project")).toBeNull();
    expect(screen.queryByText("Issue Hosting")).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Jira \(Atlassian MCP\)/ }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: /GitHub \(GitHub MCP\)/ }),
    ).toBeNull();
    expect(screen.queryByLabelText(/GitHub Repository/)).toBeNull();

    await waitFor(() => {
      expect(detectGithubRepo).toHaveBeenCalledWith(githubProject.path);
    });

    await fireEvent.input(screen.getByLabelText("Spec Title"), {
      target: { value: "Locked GitHub Spec" },
    });
    await fireEvent.input(screen.getByLabelText(/Labels/), {
      target: { value: "bug, ui" },
    });
    await fireEvent.click(screen.getByRole("button", { name: "Create Spec" }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Locked GitHub Spec",
          project_id: 2,
          issue_hosting: "github",
          github_repo: "acme/web-app",
          labels: ["bug", "ui"],
        }),
      );
    });
  });

  it("hydrates Jira hosting from lockedProject and shows Jira project and issue type fields", async () => {
    const onSave = vi.fn().mockResolvedValue({});

    render(IssueSpecEditor, {
      props: {
        lockedProject: jiraProject,
        detectedAgents,
        atlassianConnected: true,
        atlassianHasWriteScope: true,
        onSave,
      },
    });

    expect(screen.queryByLabelText("KlingKrunk Project")).toBeNull();
    expect(screen.queryByText("Issue Hosting")).toBeNull();
    expect(mockDetectProjectGithubRepo).not.toHaveBeenCalled();

    await waitFor(() => {
      expect(
        screen
          .getByLabelText("Jira Project")
          .querySelector('option[value="ENG"]'),
      ).toBeTruthy();
    });
    await fireEvent.change(screen.getByLabelText("Jira Project"), {
      target: { value: "ENG" },
    });

    await waitFor(() => {
      expect(
        screen
          .getByLabelText(/Issue Type/)
          .querySelector('option[value="Story"]'),
      ).toBeTruthy();
    });
    await fireEvent.change(screen.getByLabelText(/Issue Type/), {
      target: { value: "Story" },
    });
    await fireEvent.input(screen.getByLabelText("Spec Title"), {
      target: { value: "Locked Jira Spec" },
    });

    await fireEvent.click(screen.getByRole("button", { name: "Create Spec" }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Locked Jira Spec",
          project_id: 1,
          issue_hosting: "jira",
          jira_project_key: "ENG",
          jira_issue_type: "Story",
        }),
      );
    });
  });

  it("shows a form error alert on validation failure and when onSave rejects, and invokes onCancel", async () => {
    const onSave = vi
      .fn()
      .mockRejectedValue(new Error("Database write failed"));
    const onCancel = vi.fn();

    render(IssueSpecEditor, {
      props: {
        lockedProject: githubProject,
        detectedAgents,
        githubConnected: true,
        onSave,
        onCancel,
      },
    });

    // Validation failure: missing title
    await fireEvent.click(screen.getByRole("button", { name: "Create Spec" }));
    expect(screen.getByRole("alert").textContent).toContain(
      "Please enter a spec title.",
    );
    expect(onSave).not.toHaveBeenCalled();

    // Rejection from onSave
    await fireEvent.input(screen.getByLabelText("Spec Title"), {
      target: { value: "Failing Spec" },
    });
    await fireEvent.click(screen.getByRole("button", { name: "Create Spec" }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain(
        "Database write failed",
      );
    });

    await fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("toggles Split Prompt visibility via Split into sub-tasks checkbox and requires a non-empty prompt", async () => {
    const onSave = vi.fn().mockResolvedValue({});

    render(IssueSpecEditor, {
      props: {
        lockedProject: githubProject,
        detectedAgents,
        githubConnected: true,
        onSave,
      },
    });

    const checkbox = screen.getByLabelText(
      "Split into sub-tasks",
    ) as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
    expect(screen.queryByLabelText(/Split Prompt/)).toBeNull();

    await fireEvent.click(checkbox);
    expect(checkbox.checked).toBe(true);
    const splitPromptInput = screen.getByLabelText(/Split Prompt/);
    expect(splitPromptInput).toBeTruthy();

    await fireEvent.input(screen.getByLabelText("Spec Title"), {
      target: { value: "Split Spec" },
    });
    await fireEvent.click(screen.getByRole("button", { name: "Create Spec" }));

    expect(screen.getByRole("alert").textContent).toContain(
      "Split prompt is required when splitting into sub-tasks.",
    );
    expect(onSave).not.toHaveBeenCalled();

    // Unchecking hides the textarea and saves with split_subtasks = false
    await fireEvent.click(checkbox);
    expect(screen.queryByLabelText(/Split Prompt/)).toBeNull();

    // Re-checking shows it again and entering a prompt succeeds
    await fireEvent.click(checkbox);
    await fireEvent.input(screen.getByLabelText(/Split Prompt/), {
      target: { value: "Split into backend and frontend sub-tasks" },
    });
    await fireEvent.click(screen.getByRole("button", { name: "Create Spec" }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Split Spec",
          split_subtasks: true,
          split_prompt: "Split into backend and frontend sub-tasks",
        }),
      );
    });
  });

  it("supports Codex agent selection, Codex model options, and Codex effort levels", async () => {
    const onSave = vi.fn().mockResolvedValue({});

    render(IssueSpecEditor, {
      props: {
        lockedProject: githubProject,
        detectedAgents: [
          ...detectedAgents,
          { id: "codex", name: "Codex", path: "/opt/homebrew/bin/codex" },
        ],
        githubConnected: true,
        onSave,
      },
    });

    const agentSelect = screen.getByLabelText("AI Agent") as HTMLSelectElement;
    await fireEvent.change(agentSelect, { target: { value: "codex" } });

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

    await fireEvent.input(screen.getByLabelText("Spec Title"), {
      target: { value: "Codex Spec" },
    });
    await fireEvent.change(modelSelect, { target: { value: "gpt-6.2-sol" } });
    await fireEvent.change(effortSelect, { target: { value: "xhigh" } });
    await fireEvent.click(screen.getByRole("button", { name: "Create Spec" }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Codex Spec",
          agent_id: "codex",
          agent_model: "gpt-6.2-sol",
          agent_effort: "xhigh",
        }),
      );
    });
  });
});
