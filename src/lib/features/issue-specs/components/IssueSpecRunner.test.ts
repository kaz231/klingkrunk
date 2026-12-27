import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/svelte";
import { createTerminalsStore } from "$lib/features/terminals";
import type { SpecTabEditIssue } from "../issueSpecDrafts.js";
import type { IssueSpec } from "../types.js";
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
const mockReadProjectFile = vi.fn();

vi.mock("../api.js", () => ({
  generateIssueDraft: (...args: unknown[]) => mockGenerateIssueDraft(...args),
  refineIssueDraft: (...args: unknown[]) => mockRefineIssueDraft(...args),
  cancelIssueDraft: (...args: unknown[]) => mockCancelIssueDraft(...args),
  createAtlassianIssue: (...args: unknown[]) =>
    mockCreateAtlassianIssue(...args),
  createAtlassianIssueWithSubtasks: (...args: unknown[]) =>
    mockCreateAtlassianIssueWithSubtasks(...args),
  updateAtlassianIssueContent: (...args: unknown[]) =>
    mockUpdateAtlassianIssueContent(...args),
  createGithubIssue: (...args: unknown[]) => mockCreateGithubIssue(...args),
  createGithubIssueWithSubtasks: (...args: unknown[]) =>
    mockCreateGithubIssueWithSubtasks(...args),
  updateGithubIssueContent: (...args: unknown[]) =>
    mockUpdateGithubIssueContent(...args),
}));

vi.mock("$lib/features/projects", () => ({
  detectProjectGithubRepo: vi.fn(),
  readProjectFile: (...args: unknown[]) => mockReadProjectFile(...args),
}));

vi.mock("../subscriptions.js", () => ({
  onIssueDraftProgress: (...args: unknown[]) =>
    mockOnIssueDraftProgress(...args),
}));

const sampleSpec: IssueSpec = {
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
  split_subtasks: false,
  split_prompt: "",
  agent_id: "claude",
  agent_model: null,
  agent_effort: null,
  updated_at: "2026-12-01T10:00:00Z",
  created_at: "2026-12-01T10:00:00Z",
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
    const pending: Array<{
      resolve: (val: unknown) => void;
      reject: (err: unknown) => void;
    }> = [];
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
    let resolveDraft: ((val: unknown) => void) | undefined;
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
        tabId: tab!.id,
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

    resolveDraft?.({
      title: "Draft: Add rate limiting",
      description: "AC",
    });

    await waitFor(() => {
      expect(screen.getByTestId("draft-title").textContent?.trim()).toBe(
        "Draft: Add rate limiting",
      );
    });
    tabStore.destroy();
  });

  it("renders main story open and sub-tasks collapsed as read-only Markdown, sends generated sub-tasks on approval, and reports partial failures", async () => {
    const splitSpec: IssueSpec = {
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
            summary: "Backend Task",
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
            summary: "Backend Task",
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
        .querySelector("button[aria-expanded]")!
        .getAttribute("aria-expanded"),
    ).toBe("true");
    const sub0Toggle = screen
      .getByTestId("draft-subtask-accordion-0")
      .querySelector("button[aria-expanded]")!;
    expect(sub0Toggle.getAttribute("aria-expanded")).toBe("false");

    await fireEvent.click(sub0Toggle);
    expect(
      screen.getByTestId("draft-subtask-title-0").textContent?.trim(),
    ).toBe("Backend Task");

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
          { title: "Backend Task", description: "API work" },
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
    let resolveRegen: ((val: unknown) => void) | undefined;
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
      title: "Regenerated GH title",
      url: "https://github.com/acme/klingkrunk/issues/42",
    });

    const ghSpec: IssueSpec = {
      ...sampleSpec,
      id: 22,
      issue_hosting: "github",
      github_repo: "acme/klingkrunk",
      split_subtasks: true,
    };
    const editIssue: SpecTabEditIssue = {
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
    expect(screen.getByTestId("draft-title").textContent?.trim()).toBe(
      "Proposed GH title",
    );
    expect(screen.getByTestId("draft-description").textContent).toContain(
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
    resolveRegen?.({
      needs_refinement: true,
      title: "Stale title",
      description: "Stale body",
    });
    await waitFor(() => {
      expect(screen.getByTestId("draft-title").textContent?.trim()).toBe(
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
      expect(screen.getByTestId("draft-title").textContent?.trim()).toBe(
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

    // Save changes via updateGithubIssueContent (not create)
    await fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      expect(mockUpdateGithubIssueContent).toHaveBeenCalledWith({
        owner: "acme",
        repo: "klingkrunk",
        issueNumber: 42,
        title: "Regenerated GH title",
        body: "Regenerated GH description",
        projectId: 1,
      });
    });
    expect(mockCreateGithubIssue).not.toHaveBeenCalled();
    expect(onIssueUpdated).toHaveBeenCalledWith(
      expect.objectContaining({
        hosting: "github",
        key: "#42",
        title: "Regenerated GH title",
      }),
    );
  });

  it("opens file drawer on draft file link click and closes it on close, discard, and spec switch", async () => {
    const checkVscodeAvailable = vi.fn().mockResolvedValue(true);
    const openFileInVscode = vi.fn().mockResolvedValue(undefined);
    const revealFileInFinder = vi.fn().mockResolvedValue(undefined);
    mockReadProjectFile.mockResolvedValue({
      relative_path: "src/lib/markdown.js",
      content: "export function renderMarkdownToHtml() {}",
    });
    mockGenerateIssueDraft.mockResolvedValue({
      title: "Draft with file links",
      description: "Update `src/lib/markdown.js` to handle file paths.",
    });

    const { rerender } = render(IssueSpecRunner, {
      props: {
        spec: sampleSpec,
        atlassianConnected: true,
        atlassianHasWriteScope: true,
        checkVscodeAvailable,
        openFileInVscode,
        revealFileInFinder,
      },
    });

    await fireEvent.input(screen.getByLabelText("Describe the task"), {
      target: { value: "Link project files" },
    });
    await fireEvent.click(
      screen.getByRole("button", { name: "Generate Draft" }),
    );

    const descEl = await screen.findByTestId("draft-description");
    const fileLink = descEl.querySelector(
      "a[data-file-path='src/lib/markdown.js']",
    )!;
    expect(fileLink).toBeTruthy();

    // Click file link opens drawer
    await fireEvent.click(fileLink);
    const drawer = screen.getByTestId("issue-spec-file-drawer");
    await waitFor(() => {
      expect(drawer.hasAttribute("data-closed")).toBe(false);
      expect(screen.getByTestId("file-preview-content").textContent).toBe(
        "export function renderMarkdownToHtml() {}",
      );
    });

    // Clicking close closes the drawer
    await fireEvent.click(
      screen.getByRole("button", { name: "Close file preview" }),
    );
    await waitFor(() => {
      expect(drawer.hasAttribute("data-closed")).toBe(true);
    });

    // Reopen and discard closes the drawer
    await fireEvent.click(fileLink);
    await waitFor(() => {
      expect(drawer.hasAttribute("data-closed")).toBe(false);
    });
    await fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    await waitFor(() => {
      expect(drawer.hasAttribute("data-closed")).toBe(true);
    });

    // Reopen and switch specs closes the drawer
    await fireEvent.input(screen.getByLabelText("Describe the task"), {
      target: { value: "Link project files again" },
    });
    await fireEvent.click(
      screen.getByRole("button", { name: "Generate Draft" }),
    );
    const descEl2 = await screen.findByTestId("draft-description");
    await fireEvent.click(
      descEl2.querySelector("a[data-file-path='src/lib/markdown.js']")!,
    );
    await waitFor(() => {
      expect(drawer.hasAttribute("data-closed")).toBe(false);
    });

    await rerender({
      spec: { ...sampleSpec, id: 99, title: "Other Spec" },
      atlassianConnected: true,
      atlassianHasWriteScope: true,
    });
    await waitFor(() => {
      expect(drawer.hasAttribute("data-closed")).toBe(true);
    });
  });

  it("links bare filenames from draft.files, shows target lines in the drawer, and forwards files on regenerate", async () => {
    const checkVscodeAvailable = vi.fn().mockResolvedValue(false);
    mockReadProjectFile.mockResolvedValue({
      relative_path: "src-tauri/src/domains/issues/draft.rs",
      content: "line 1\nline 2\nline 3\n",
    });
    mockGenerateIssueDraft.mockResolvedValue({
      title: "Draft using files metadata",
      description: "Inspect `draft.rs` before changing parser logic.",
      files: [
        {
          name: "draft.rs",
          path: "src-tauri/src/domains/issues/draft.rs",
          lines: "2-3",
        },
      ],
    });

    render(IssueSpecRunner, {
      props: {
        spec: sampleSpec,
        atlassianConnected: true,
        atlassianHasWriteScope: true,
        checkVscodeAvailable,
      },
    });

    await fireEvent.input(screen.getByLabelText("Describe the task"), {
      target: { value: "Improve draft parser" },
    });
    await fireEvent.click(
      screen.getByRole("button", { name: "Generate Draft" }),
    );

    const descEl = await screen.findByTestId("draft-description");
    const link = descEl.querySelector(
      "a[data-file-path='src-tauri/src/domains/issues/draft.rs']",
    )!;
    expect(link).toBeTruthy();
    await fireEvent.click(link);

    await waitFor(() => {
      expect(screen.getByTestId("file-preview-path").textContent?.trim()).toBe(
        "src-tauri/src/domains/issues/draft.rs",
      );
      expect(screen.getByTestId("file-preview-lines").textContent?.trim()).toBe(
        "L2-3",
      );
    });

    await fireEvent.click(screen.getByRole("button", { name: "Regenerate" }));
    await waitFor(() => {
      expect(mockGenerateIssueDraft).toHaveBeenCalledTimes(2);
    });
    expect(mockGenerateIssueDraft.mock.calls[1][0].previousDraft.files).toEqual(
      [
        {
          name: "draft.rs",
          path: "src-tauri/src/domains/issues/draft.rs",
          lines: "2-3",
        },
      ],
    );
  });

  it("wraps alerts, form, progress card, and draft preview inside an mx-auto max-w-4xl container within the full-width scroll pane", async () => {
    let resolveDraft: ((val: unknown) => void) | undefined;

    const { container } = render(IssueSpecRunner, {
      props: {
        spec: sampleSpec,
        atlassianConnected: false,
        atlassianHasWriteScope: false,
      },
    });

    const scrollPane = container.querySelector(".overflow-y-auto")!;
    expect(scrollPane).toBeTruthy();
    expect(scrollPane.classList.contains("flex-1")).toBe(true);
    expect(scrollPane.classList.contains("max-w-4xl")).toBe(false);

    const widthWrapper = scrollPane.firstElementChild!;
    expect(widthWrapper).toBeTruthy();
    expect(widthWrapper.classList.contains("mx-auto")).toBe(true);
    expect(widthWrapper.classList.contains("max-w-4xl")).toBe(true);

    // MCP warning alert and task description form live inside the max-w-4xl container
    const mcpAlert = screen.getByRole("alert");
    const form = container.querySelector("form")!;
    expect(widthWrapper.contains(mcpAlert)).toBe(true);
    expect(widthWrapper.contains(form)).toBe(true);

    // File drawer remains a sibling outside the scrollable pane
    const drawer = screen.getByTestId("issue-spec-file-drawer");
    expect(scrollPane.contains(drawer)).toBe(false);

    // Error alert (on failed generation) and progress card also render inside the max-w-4xl container
    await fireEvent.input(screen.getByLabelText("Describe the task"), {
      target: { value: "Verify layout wrapper" },
    });
    mockGenerateIssueDraft.mockRejectedValueOnce(new Error("Draft error"));
    await fireEvent.click(
      screen.getByRole("button", { name: "Generate Draft" }),
    );
    await waitFor(() => {
      const alerts = screen.getAllByRole("alert");
      expect(alerts).toHaveLength(2);
      for (const alert of alerts) {
        expect(widthWrapper.contains(alert)).toBe(true);
      }
    });

    // Progress card renders inside the max-w-4xl container while generating
    mockGenerateIssueDraft.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveDraft = resolve;
        }),
    );
    await fireEvent.click(
      screen.getByRole("button", { name: "Generate Draft" }),
    );
    const progressText = screen.getByText("Generating issue draft...");
    expect(widthWrapper.contains(progressText)).toBe(true);

    // Draft preview renders inside the max-w-4xl container
    resolveDraft?.({
      title: "Bounded width draft",
      description: "Draft description",
    });
    const preview = await screen.findByLabelText("Issue Draft Preview");
    expect(widthWrapper.contains(preview)).toBe(true);
  });
});
