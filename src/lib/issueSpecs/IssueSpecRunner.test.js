import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/svelte";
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
