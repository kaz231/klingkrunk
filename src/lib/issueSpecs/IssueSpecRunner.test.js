import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/svelte";
import { createTerminalsStore } from "../stores/terminalsStore.svelte.js";
import IssueSpecRunner from "./IssueSpecRunner.svelte";

const mockGenerateIssueDraft = vi.fn();
const mockRefineIssueDraft = vi.fn();
const mockCancelIssueDraft = vi.fn();
const mockCreateAtlassianIssue = vi.fn();
const mockCreateAtlassianIssueWithSubtasks = vi.fn();
const mockUpdateAtlassianIssueContent = vi.fn();
const mockCreateGithubIssue = vi.fn();
const mockCreateGithubIssueWithSubtasks = vi.fn();
const mockUpdateGithubIssueContent = vi.fn();
const mockOnIssueDraftProgress = vi.fn();

vi.mock("../api/issueSpecs.js", () => ({
  generateIssueDraft: (...args) => mockGenerateIssueDraft(...args),
  refineIssueDraft: (...args) => mockRefineIssueDraft(...args),
  cancelIssueDraft: (...args) => mockCancelIssueDraft(...args),
  createAtlassianIssue: (...args) => mockCreateAtlassianIssue(...args),
  createAtlassianIssueWithSubtasks: (...args) =>
    mockCreateAtlassianIssueWithSubtasks(...args),
  updateAtlassianIssueContent: (...args) =>
    mockUpdateAtlassianIssueContent(...args),
  createGithubIssue: (...args) => mockCreateGithubIssue(...args),
  createGithubIssueWithSubtasks: (...args) =>
    mockCreateGithubIssueWithSubtasks(...args),
  updateGithubIssueContent: (...args) => mockUpdateGithubIssueContent(...args),
}));

vi.mock("../api/events.js", () => ({
  onIssueDraftProgress: (...args) => mockOnIssueDraftProgress(...args),
}));

const sampleSpec = {
  id: 11,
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
  agent_model: null,
  agent_effort: null,
};

describe("IssueSpecRunner onGeneratingChange", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockOnIssueDraftProgress.mockReturnValue(() => {});
    mockCancelIssueDraft.mockResolvedValue(true);
  });

  afterEach(() => {
    cleanup();
  });

  it("reports generation transitions on start, completion, error, cancel, and unmount", async () => {
    const pending = [];
    mockGenerateIssueDraft.mockImplementation(
      () =>
        new Promise((resolve, reject) => {
          pending.push({ resolve, reject });
        }),
    );

    const onGeneratingChange = vi.fn();
    const { unmount } = render(IssueSpecRunner, {
      props: {
        spec: sampleSpec,
        atlassianConnected: true,
        atlassianHasWriteScope: true,
        onGeneratingChange,
      },
    });

    expect(onGeneratingChange).not.toHaveBeenCalled();

    await fireEvent.input(screen.getByLabelText("Describe the task"), {
      target: { value: "Add rate limiting" },
    });
    await fireEvent.click(
      screen.getByRole("button", { name: "Generate Draft" }),
    );

    await waitFor(() => {
      expect(onGeneratingChange).toHaveBeenLastCalledWith(true);
    });

    pending[0].resolve({
      title: "Draft: Add rate limiting",
      description: "AC",
    });
    await waitFor(() => {
      expect(onGeneratingChange).toHaveBeenLastCalledWith(false);
    });

    // Regeneration error also reports false
    await fireEvent.click(screen.getByRole("button", { name: "Regenerate" }));
    await waitFor(() => {
      expect(onGeneratingChange).toHaveBeenLastCalledWith(true);
    });

    pending[1].reject(new Error("Timeout"));
    await waitFor(() => {
      expect(onGeneratingChange).toHaveBeenLastCalledWith(false);
    });

    // Cancelling generation reports false
    await fireEvent.click(screen.getByRole("button", { name: "Regenerate" }));
    await waitFor(() => {
      expect(onGeneratingChange).toHaveBeenLastCalledWith(true);
    });

    await fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(onGeneratingChange).toHaveBeenLastCalledWith(false);
    });
    expect(mockCancelIssueDraft).toHaveBeenCalledTimes(1);

    // Unmounting while generating resets parent indicator to false
    await fireEvent.click(screen.getByRole("button", { name: "Regenerate" }));
    await waitFor(() => {
      expect(onGeneratingChange).toHaveBeenLastCalledWith(true);
    });

    onGeneratingChange.mockClear();
    unmount();
    expect(onGeneratingChange).toHaveBeenCalledTimes(1);
    expect(onGeneratingChange).toHaveBeenCalledWith(false);
  });
});

describe("IssueSpecRunner header omission and mode behavior", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockOnIssueDraftProgress.mockReturnValue(() => {});
    mockCancelIssueDraft.mockResolvedValue(true);
  });

  afterEach(() => {
    cleanup();
  });

  it("does not render a spec header even when used standalone", () => {
    const { container } = render(IssueSpecRunner, {
      props: {
        spec: sampleSpec,
        atlassianConnected: true,
        atlassianHasWriteScope: true,
      },
    });

    expect(container.querySelector("header")).toBeNull();
    expect(
      screen.queryByRole("heading", { level: 2, name: "Backend Story Spec" }),
    ).toBeNull();
    expect(screen.getByLabelText("Describe the task")).toBeTruthy();
  });

  it("omits the spec header in tab mode while keeping alerts, form, generation progress, and draft preview", async () => {
    let resolveDraft;
    mockGenerateIssueDraft.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveDraft = resolve;
        }),
    );

    const tabStore = createTerminalsStore();
    const project = {
      id: sampleSpec.project_id,
      name: sampleSpec.project_name,
      path: sampleSpec.project_path,
    };
    const tab = tabStore.openProjectIssueTab(project, sampleSpec);

    const { container } = render(IssueSpecRunner, {
      props: {
        spec: sampleSpec,
        project,
        tabId: tab.id,
        tabStore,
        atlassianConnected: false,
        atlassianHasWriteScope: false,
      },
    });

    expect(container.querySelector("header")).toBeNull();
    expect(
      screen.queryByRole("heading", { level: 2, name: "Backend Story Spec" }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();

    // MCP alert and task description form still render
    expect(screen.getByRole("alert").textContent).toContain(
      "Atlassian MCP is not connected",
    );
    await fireEvent.input(screen.getByLabelText("Describe the task"), {
      target: { value: "Add rate limiting" },
    });
    await fireEvent.click(
      screen.getByRole("button", { name: "Generate Draft" }),
    );

    // Generation progress renders in tab mode
    expect(screen.getByText("Generating issue draft...")).toBeTruthy();

    resolveDraft({
      title: "Draft: Add rate limiting",
      description: "AC",
    });

    await waitFor(() => {
      expect(screen.getByLabelText("Issue Title").value).toBe(
        "Draft: Add rate limiting",
      );
    });
    tabStore.destroy();
  });

  it("renders main story open and sub-tasks collapsed, sends edited sub-tasks on approval, and reports partial failures", async () => {
    const splitSpec = {
      ...sampleSpec,
      split_subtasks: true,
      split_prompt: "Split by backend and frontend",
    };

    mockGenerateIssueDraft.mockResolvedValue({
      title: "Main Feature Story",
      description: "Overview",
      subtasks: [
        { title: "Backend Task", description: "API work" },
        { title: "Frontend Task", description: "UI work" },
      ],
    });
    mockCreateAtlassianIssueWithSubtasks
      .mockResolvedValueOnce({
        main_issue: {
          key: "ENG-200",
          id: "200",
          summary: "Main Feature Story",
          url: "https://acme.atlassian.net/browse/ENG-200",
        },
        subtasks: [
          {
            key: "ENG-201",
            id: "201",
            summary: "Edited Backend Task",
            url: "https://acme.atlassian.net/browse/ENG-201",
          },
        ],
        failed_subtasks: [
          { index: 1, title: "Frontend Task", error: "Jira permission error" },
        ],
      })
      .mockResolvedValueOnce({
        main_issue: {
          key: "ENG-300",
          id: "300",
          summary: "Main Feature Story",
          url: "https://acme.atlassian.net/browse/ENG-300",
        },
        subtasks: [
          {
            key: "ENG-301",
            id: "301",
            summary: "Edited Backend Task",
            url: "https://acme.atlassian.net/browse/ENG-301",
          },
          {
            key: "ENG-302",
            id: "302",
            summary: "Frontend Task",
            url: "https://acme.atlassian.net/browse/ENG-302",
          },
        ],
        failed_subtasks: [],
      });

    const onIssueCreated = vi.fn();
    render(IssueSpecRunner, {
      props: {
        spec: splitSpec,
        atlassianConnected: true,
        atlassianHasWriteScope: true,
        onIssueCreated,
      },
    });

    await fireEvent.input(screen.getByLabelText("Describe the task"), {
      target: { value: "Build split feature" },
    });
    await fireEvent.click(
      screen.getByRole("button", { name: "Generate Draft" }),
    );

    const mainAccordion = await screen.findByTestId("draft-main-accordion");
    expect(
      mainAccordion
        .querySelector("button[aria-expanded]")
        .getAttribute("aria-expanded"),
    ).toBe("true");
    const sub0Toggle = screen
      .getByTestId("draft-subtask-accordion-0")
      .querySelector("button[aria-expanded]");
    expect(sub0Toggle.getAttribute("aria-expanded")).toBe("false");

    await fireEvent.click(sub0Toggle);
    await fireEvent.input(screen.getByLabelText("Sub-task 1 Title"), {
      target: { value: "Edited Backend Task" },
    });

    await fireEvent.click(
      screen.getByRole("button", { name: "Approve & Create Issues" }),
    );

    await waitFor(() => {
      expect(mockCreateAtlassianIssueWithSubtasks).toHaveBeenCalledWith({
        projectKey: "ENG",
        issueTypeName: "Story",
        summary: "Main Feature Story",
        description: "Overview",
        labels: ["backend"],
        subtasks: [
          { title: "Edited Backend Task", description: "API work" },
          { title: "Frontend Task", description: "UI work" },
        ],
      });
    });

    // Partial failure keeps preview and reports main issue key + failed subtask
    await waitFor(() => {
      const alertText = screen.getByRole("alert").textContent;
      expect(alertText).toContain("ENG-200");
      expect(alertText).toContain("Frontend Task");
      expect(alertText).toContain("Jira permission error");
    });
    expect(onIssueCreated).not.toHaveBeenCalled();

    // Retry succeeds
    await fireEvent.click(
      screen.getByRole("button", { name: "Approve & Create Issues" }),
    );
    await waitFor(() => {
      expect(onIssueCreated).toHaveBeenCalledWith(
        expect.objectContaining({
          hosting: "jira",
          key: "ENG-300",
          subtaskCount: 2,
        }),
      );
    });
  });

  it("supports edit mode for refined issues: regenerating with feedback, cancelling, saving via update, and discarding", async () => {
    let resolveRegen;
    mockRefineIssueDraft.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRegen = resolve;
        }),
    );
    mockUpdateGithubIssueContent.mockResolvedValue({
      number: 42,
      key: "#42",
      repo: "acme/klingkrunk",
      title: "Saved refined title",
      url: "https://github.com/acme/klingkrunk/issues/42",
    });

    const ghSpec = {
      ...sampleSpec,
      id: 22,
      issue_hosting: "github",
      github_repo: "acme/klingkrunk",
      split_subtasks: true,
    };
    const editIssue = {
      key: "#42",
      number: 42,
      repo: "acme/klingkrunk",
      url: "https://github.com/acme/klingkrunk/issues/42",
      hosting: "github",
      currentTitle: "Original GH title",
      currentDescription: "Original GH description",
    };

    const onIssueUpdated = vi.fn();
    const onDiscardEdit = vi.fn();
    render(IssueSpecRunner, {
      props: {
        spec: ghSpec,
        editIssue,
        initialDraft: {
          needs_refinement: true,
          title: "Proposed GH title",
          description: "Proposed GH description",
        },
        githubConnected: true,
        onIssueUpdated,
        onDiscardEdit,
      },
    });

    expect(screen.queryByLabelText("Describe the task")).toBeNull();
    expect(screen.getByLabelText("Issue Title").value).toBe(
      "Proposed GH title",
    );
    expect(screen.getByLabelText("Issue Description (Markdown)").value).toBe(
      "Proposed GH description",
    );

    // Regenerate with feedback and cancel first attempt
    await fireEvent.input(screen.getByLabelText("Feedback to regenerate"), {
      target: { value: "Include new file path" },
    });
    await fireEvent.click(screen.getByRole("button", { name: "Regenerate" }));
    expect(screen.getByText("Refining issue...")).toBeTruthy();

    await fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(mockCancelIssueDraft).toHaveBeenCalledTimes(1);
    resolveRegen({
      needs_refinement: true,
      title: "Stale title",
      description: "Stale body",
    });
    await waitFor(() => {
      expect(screen.getByLabelText("Issue Title").value).toBe(
        "Proposed GH title",
      );
    });

    // Second regeneration succeeds
    mockRefineIssueDraft.mockResolvedValueOnce({
      needs_refinement: true,
      title: "Regenerated GH title",
      description: "Regenerated GH description",
    });
    await fireEvent.input(screen.getByLabelText("Feedback to regenerate"), {
      target: { value: "Include new file path" },
    });
    await fireEvent.click(screen.getByRole("button", { name: "Regenerate" }));

    await waitFor(() => {
      expect(screen.getByLabelText("Issue Title").value).toBe(
        "Regenerated GH title",
      );
    });
    expect(mockRefineIssueDraft).toHaveBeenLastCalledWith(
      expect.objectContaining({
        specId: 22,
        issueKey: "#42",
        currentTitle: "Original GH title",
        currentDescription: "Original GH description",
        previousDraft: {
          title: "Proposed GH title",
          description: "Proposed GH description",
        },
        feedback: "Include new file path",
      }),
    );

    // Edit title and save changes via updateGithubIssueContent (not create)
    await fireEvent.input(screen.getByLabelText("Issue Title"), {
      target: { value: "Saved refined title" },
    });
    await fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      expect(mockUpdateGithubIssueContent).toHaveBeenCalledWith({
        owner: "acme",
        repo: "klingkrunk",
        issueNumber: 42,
        title: "Saved refined title",
        body: "Regenerated GH description",
        projectId: 1,
      });
    });
    expect(mockCreateGithubIssue).not.toHaveBeenCalled();
    expect(onIssueUpdated).toHaveBeenCalledWith(
      expect.objectContaining({
        hosting: "github",
        key: "#42",
        title: "Saved refined title",
      }),
    );
  });
});
