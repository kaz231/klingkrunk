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
const mockCancelIssueDraft = vi.fn();
const mockCreateAtlassianIssue = vi.fn();
const mockCreateGithubIssue = vi.fn();
const mockOnIssueDraftProgress = vi.fn();

vi.mock("../api/issueSpecs.js", () => ({
  generateIssueDraft: (...args) => mockGenerateIssueDraft(...args),
  cancelIssueDraft: (...args) => mockCancelIssueDraft(...args),
  createAtlassianIssue: (...args) => mockCreateAtlassianIssue(...args),
  createGithubIssue: (...args) => mockCreateGithubIssue(...args),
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

describe("IssueSpecRunner header visibility by mode", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockOnIssueDraftProgress.mockReturnValue(() => {});
    mockCancelIssueDraft.mockResolvedValue(true);
  });

  afterEach(() => {
    cleanup();
  });

  it("renders the spec header with metadata, labels, and action buttons outside tab mode", () => {
    const { container } = render(IssueSpecRunner, {
      props: {
        spec: sampleSpec,
        atlassianConnected: true,
        atlassianHasWriteScope: true,
        onEdit: vi.fn(),
        onDelete: vi.fn(),
      },
    });

    const header = container.querySelector("header");
    expect(header).toBeTruthy();
    expect(
      screen.getByRole("heading", { level: 2, name: "Backend Story Spec" }),
    ).toBeTruthy();
    expect(header.textContent).toContain("jira");
    expect(header.textContent).toContain("klingkrunk");
    expect(header.textContent).toContain("ENG");
    expect(header.textContent).toContain("backend");
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Delete" })).toBeTruthy();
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
        onEdit: vi.fn(),
        onDelete: vi.fn(),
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
});
