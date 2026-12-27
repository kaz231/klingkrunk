import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/svelte";
import ProjectNotesTab from "./ProjectNotesTab.svelte";
import { EMPTY_PROJECT_NOTE_PLACEHOLDER } from "../projectNotes.js";
import type { ProjectIssueSpecSummary } from "../state/projectIssuesController.svelte.js";
import type { Project } from "../types.js";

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

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const project: Project = {
  id: 1,
  name: "klingkrunk",
  path: "/tmp/klingkrunk",
  github_connector_id: null,
  slack_connector_id: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};
const specs: ProjectIssueSpecSummary[] = [
  { id: 101, project_id: 1, title: "Bug Spec" },
  { id: 102, project_id: 2, title: "Other Project Spec" },
];

describe("ProjectNotesTab", () => {
  it("renders notes in backend-provided order with empty placeholder and truncated preview", async () => {
    const longContent = "Long note content ".repeat(12);
    const loadNotes = vi.fn().mockResolvedValue([
      {
        id: 2,
        project_id: 1,
        content: longContent,
        updated_at: "2026-01-03T00:00:00Z",
        created_at: "2026-01-02T00:00:00Z",
      },
      {
        id: 1,
        project_id: 1,
        content: "",
        updated_at: "2026-01-01T00:00:00Z",
        created_at: "2026-01-01T00:00:00Z",
      },
    ]);

    render(ProjectNotesTab, {
      props: { project, issueSpecs: specs, loadNotes },
    });

    await waitFor(() => {
      expect(screen.getAllByTestId("project-note-item")).toHaveLength(2);
    });

    const items = screen.getAllByTestId("project-note-item");
    expect(items[0].getAttribute("data-note-id")).toBe("2");
    expect(items[1].getAttribute("data-note-id")).toBe("1");

    const previews = screen.getAllByTestId("project-note-preview");
    expect(previews[0].textContent?.endsWith("…")).toBe(true);
    expect(previews[1].textContent).toBe(EMPTY_PROJECT_NOTE_PLACEHOLDER);
  });

  it("creates an empty note in edit mode, saves empty and Markdown edits, and re-sorts", async () => {
    const loadNotes = vi.fn().mockResolvedValue([
      {
        id: 1,
        project_id: 1,
        content: "# Existing newer",
        updated_at: "2026-01-02T00:00:00Z",
        created_at: "2026-01-02T00:00:00Z",
      },
    ]);
    const createNote = vi.fn().mockResolvedValue({
      id: 2,
      project_id: 1,
      content: "",
      updated_at: "2026-01-03T00:00:00Z",
      created_at: "2026-01-03T00:00:00Z",
    });
    const updateNote = vi
      .fn()
      .mockResolvedValueOnce({
        id: 2,
        project_id: 1,
        content: "",
        updated_at: "2026-01-04T00:00:00Z",
        created_at: "2026-01-03T00:00:00Z",
      })
      .mockResolvedValueOnce({
        id: 1,
        project_id: 1,
        content: "## Promoted note\n\n- bullet",
        updated_at: "2026-01-05T00:00:00Z",
        created_at: "2026-01-02T00:00:00Z",
      });

    render(ProjectNotesTab, {
      props: { project, issueSpecs: specs, loadNotes, createNote, updateNote },
    });

    await waitFor(() => {
      expect(screen.getAllByTestId("project-note-item")).toHaveLength(1);
    });

    // Click New note -> creates empty note and opens drawer in edit mode
    await fireEvent.click(screen.getByTestId("project-notes-new-button"));
    await waitFor(() => {
      expect(createNote).toHaveBeenCalledWith(1, "");
      expect(screen.getByTestId("project-note-editor-textarea")).toBeTruthy();
    });

    // Saving an empty note succeeds and keeps it in the list
    await fireEvent.click(screen.getByTestId("project-note-editor-save"));
    await waitFor(() => {
      expect(updateNote).toHaveBeenCalledWith(2, "");
      expect(
        screen.getByTestId("project-note-drawer-empty-content"),
      ).toBeTruthy();
    });
    expect(screen.getAllByTestId("project-note-item")).toHaveLength(2);

    // Click older note (id 1) -> opens Markdown view, click body -> inline edit, save -> re-sorts to top
    const olderRow = screen
      .getAllByTestId("project-note-item")
      .find((el) => el.getAttribute("data-note-id") === "1");
    expect(olderRow).toBeTruthy();
    await fireEvent.click(
      within(olderRow as HTMLElement).getByTestId("project-note-open-button"),
    );

    const markdownView = await screen.findByTestId(
      "project-note-drawer-markdown-view",
    );
    expect(markdownView.querySelector("h1")?.textContent).toBe(
      "Existing newer",
    );

    await fireEvent.click(markdownView);
    const textarea = await screen.findByTestId("project-note-editor-textarea");
    await fireEvent.input(textarea, {
      target: { value: "## Promoted note\n\n- bullet" },
    });
    await fireEvent.click(screen.getByTestId("project-note-editor-save"));

    await waitFor(() => {
      expect(updateNote).toHaveBeenLastCalledWith(
        1,
        "## Promoted note\n\n- bullet",
      );
      const updatedView = screen.getByTestId(
        "project-note-drawer-markdown-view",
      );
      expect(updatedView.querySelector("h2")?.textContent).toBe(
        "Promoted note",
      );
    });

    const reordered = screen.getAllByTestId("project-note-item");
    expect(reordered[0].getAttribute("data-note-id")).toBe("1");
    expect(reordered[1].getAttribute("data-note-id")).toBe("2");
  });

  it("supports draft task menu (with specs and empty specs) and confirmed deletion closing open drawer", async () => {
    const onCreateDraftTask = vi.fn();
    const loadNotes = vi.fn().mockResolvedValue([
      {
        id: 10,
        project_id: 1,
        content: "Fix pagination bug",
        updated_at: "2026-01-03T00:00:00Z",
        created_at: "2026-01-03T00:00:00Z",
      },
    ]);
    const deleteNote = vi.fn().mockResolvedValue(undefined);

    const { rerender } = render(ProjectNotesTab, {
      props: {
        project,
        issueSpecs: specs,
        loadNotes,
        deleteNote,
        onCreateDraftTask,
      },
    });

    await waitFor(() => {
      expect(screen.getAllByTestId("project-note-item")).toHaveLength(1);
    });

    // Open drawer first
    await fireEvent.click(screen.getByTestId("project-note-open-button"));
    expect(
      screen.getByTestId("project-note-drawer").hasAttribute("data-closed"),
    ).toBe(false);

    // Open three-dots menu -> Create draft task -> select spec
    await fireEvent.click(screen.getByTestId("project-note-actions-trigger"));
    await fireEvent.click(screen.getByTestId("project-note-action-draft-task"));
    const specBtn = await screen.findByTestId("project-note-action-draft-spec");
    expect(specBtn.textContent).toContain("Bug Spec");
    await fireEvent.click(specBtn);
    expect(onCreateDraftTask).toHaveBeenCalledWith(
      specs[0],
      expect.objectContaining({ id: 10, content: "Fix pagination bug" }),
    );

    // When project has no issue specs, show disabled empty state in draft task menu
    await rerender({
      project,
      issueSpecs: [],
      loadNotes,
      deleteNote,
      onCreateDraftTask,
    });
    await fireEvent.click(screen.getByTestId("project-note-actions-trigger"));
    await fireEvent.click(screen.getByTestId("project-note-action-draft-task"));
    const noSpecsItem = (await screen.findByTestId(
      "project-note-action-no-specs",
    )) as HTMLButtonElement;
    expect(noSpecsItem.disabled).toBe(true);
    expect(noSpecsItem.textContent).toContain("No issue specs");

    // Delete via confirmation dialog closes the open drawer
    await fireEvent.click(screen.getByTestId("project-note-action-delete"));
    const dialog = screen.getByTestId(
      "project-note-delete-dialog",
    ) as HTMLDialogElement;
    expect(dialog.open).toBe(true);
    await fireEvent.click(screen.getByTestId("project-note-delete-confirm"));

    await waitFor(() => {
      expect(deleteNote).toHaveBeenCalledWith(10);
      expect(screen.queryAllByTestId("project-note-item")).toHaveLength(0);
      expect(
        screen.getByTestId("project-note-drawer").hasAttribute("data-closed"),
      ).toBe(true);
    });
  });

  it("shows error alerts when load, create, update, or delete fails", async () => {
    const loadNotes = vi
      .fn()
      .mockRejectedValueOnce(new Error("DB offline"))
      .mockResolvedValue([
        {
          id: 5,
          project_id: 1,
          content: "Existing",
          updated_at: "2026-01-01T00:00:00Z",
          created_at: "2026-01-01T00:00:00Z",
        },
      ]);
    const createNote = vi.fn().mockRejectedValue(new Error("Create failed"));
    const updateNote = vi.fn().mockRejectedValue(new Error("Update failed"));
    const deleteNote = vi.fn().mockRejectedValue(new Error("Delete failed"));

    render(ProjectNotesTab, {
      props: {
        project,
        issueSpecs: specs,
        loadNotes,
        createNote,
        updateNote,
        deleteNote,
      },
    });

    // Load failure alert + retry
    await waitFor(() => {
      expect(screen.getByTestId("project-notes-error").textContent).toContain(
        "DB offline",
      );
    });
    await fireEvent.click(screen.getByTestId("project-notes-retry-button"));
    await waitFor(() => {
      expect(screen.getAllByTestId("project-note-item")).toHaveLength(1);
    });

    // Create failure alert
    await fireEvent.click(screen.getByTestId("project-notes-new-button"));
    await waitFor(() => {
      expect(screen.getByTestId("project-notes-error").textContent).toContain(
        "Create failed",
      );
    });

    // Update failure alert inside drawer
    await fireEvent.click(screen.getByTestId("project-note-open-button"));
    await fireEvent.click(
      screen.getByTestId("project-note-drawer-markdown-view"),
    );
    await fireEvent.click(screen.getByTestId("project-note-editor-save"));
    await waitFor(() => {
      expect(
        screen.getByTestId("project-note-drawer-error").textContent,
      ).toContain("Update failed");
    });

    // Delete failure alert
    await fireEvent.click(screen.getByTestId("project-note-actions-trigger"));
    await fireEvent.click(screen.getByTestId("project-note-action-delete"));
    await fireEvent.click(screen.getByTestId("project-note-delete-confirm"));
    await waitFor(() => {
      expect(screen.getByTestId("project-notes-error").textContent).toContain(
        "Delete failed",
      );
    });
  });
});
