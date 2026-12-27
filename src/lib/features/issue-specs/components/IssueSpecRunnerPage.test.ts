import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/svelte";
import type { IssueSpec } from "../types.js";
import IssueSpecRunnerPage from "./IssueSpecRunnerPage.svelte";

const mockGenerateIssueDraft = vi.fn();
const mockCancelIssueDraft = vi.fn();
const mockCreateAtlassianIssue = vi.fn();
const mockCreateGithubIssue = vi.fn();
const mockOnIssueDraftProgress = vi.fn();

vi.mock("../api.js", () => ({
  generateIssueDraft: (...args: unknown[]) => mockGenerateIssueDraft(...args),
  refineIssueDraft: vi.fn(),
  cancelIssueDraft: (...args: unknown[]) => mockCancelIssueDraft(...args),
  createAtlassianIssue: (...args: unknown[]) =>
    mockCreateAtlassianIssue(...args),
  updateAtlassianIssueContent: vi.fn(),
  createGithubIssue: (...args: unknown[]) => mockCreateGithubIssue(...args),
  updateGithubIssueContent: vi.fn(),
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

const secondSpec: IssueSpec = {
  ...sampleSpec,
  id: 12,
  title: "Frontend Bug Spec",
  issue_hosting: "github",
  jira_project_key: null,
  jira_issue_type: null,
  github_repo: "acme/klingkrunk",
  labels: [],
};

describe("IssueSpecRunnerPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockOnIssueDraftProgress.mockReturnValue(() => {});
    mockCancelIssueDraft.mockResolvedValue(true);
  });

  afterEach(() => {
    cleanup();
  });

  it("renders the spec header with metadata, labels, and action buttons", () => {
    const onEdit = vi.fn();
    const { container } = render(IssueSpecRunnerPage, {
      props: {
        spec: sampleSpec,
        atlassianConnected: true,
        atlassianHasWriteScope: true,
        onEdit,
        onDelete: vi.fn(),
      },
    });

    const header = container.querySelector("header")!;
    expect(header).toBeTruthy();
    expect(
      screen.getByRole("heading", { level: 2, name: "Backend Story Spec" }),
    ).toBeTruthy();
    expect(header.textContent).toContain("jira");
    expect(header.textContent).toContain("klingkrunk");
    expect(header.textContent).toContain("ENG");
    expect(header.textContent).toContain("backend");
    expect(screen.getByRole("button", { name: "Delete" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(onEdit).toHaveBeenCalledWith(sampleSpec);
  });

  it("confirms or cancels deletion and resets confirm state when spec changes", async () => {
    const onDelete = vi.fn();
    const { rerender } = render(IssueSpecRunnerPage, {
      props: {
        spec: sampleSpec,
        atlassianConnected: true,
        atlassianHasWriteScope: true,
        onEdit: vi.fn(),
        onDelete,
      },
    });

    await fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.getByRole("button", { name: "Confirm Delete" })).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Delete" })).toBeTruthy();

    await fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.getByRole("button", { name: "Confirm Delete" })).toBeTruthy();

    await rerender({
      spec: secondSpec,
      atlassianConnected: true,
      atlassianHasWriteScope: true,
      onEdit: vi.fn(),
      onDelete,
    });
    expect(screen.getByRole("button", { name: "Delete" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Confirm Delete" })).toBeNull();

    await fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await fireEvent.click(
      screen.getByRole("button", { name: "Confirm Delete" }),
    );
    expect(onDelete).toHaveBeenCalledWith(secondSpec.id);
  });

  it("disables Edit and Delete while runner is busy and forwards runner methods", async () => {
    let resolveDraft: ((value: unknown) => void) | undefined;
    mockGenerateIssueDraft.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveDraft = resolve;
        }),
    );

    const { component } = render(IssueSpecRunnerPage, {
      props: {
        spec: sampleSpec,
        atlassianConnected: true,
        atlassianHasWriteScope: true,
        onEdit: vi.fn(),
        onDelete: vi.fn(),
      },
    });

    expect(component.hasActiveWork()).toBe(false);

    await fireEvent.input(screen.getByLabelText("Describe the task"), {
      target: { value: "Add rate limiting" },
    });
    expect(component.hasActiveWork()).toBe(true);

    await fireEvent.click(
      screen.getByRole("button", { name: "Generate Draft" }),
    );

    await waitFor(() => {
      expect(
        (screen.getByRole("button", { name: "Edit" }) as HTMLButtonElement)
          .disabled,
      ).toBe(true);
      expect(
        (screen.getByRole("button", { name: "Delete" }) as HTMLButtonElement)
          .disabled,
      ).toBe(true);
    });

    await component.cancelActiveGeneration();
    expect(mockCancelIssueDraft).toHaveBeenCalledTimes(1);

    await waitFor(() => {
      expect(
        (screen.getByRole("button", { name: "Edit" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false);
      expect(
        (screen.getByRole("button", { name: "Delete" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false);
    });

    resolveDraft?.({ title: "Late", description: "Late" });
  });
});
