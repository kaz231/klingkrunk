import { describe, expect, it, vi } from "vitest";
import {
  ACTION_MENU_ITEM_TYPE,
  ACTION_MENU_ITEM_VARIANT,
  type ActionMenuActionItem,
  type ActionMenuSubmenuItem,
} from "$lib/ui";
import {
  EMPTY_PROJECT_NOTE_PLACEHOLDER,
  buildProjectNoteMenuItems,
  formatProjectNotePreview,
  prepareProjectNotes,
  removeProjectNoteFromList,
  upsertProjectNoteInList,
} from "./projectNotes.js";

describe("projectNotes helpers", () => {
  it("filters project notes to the requested project while preserving backend order", () => {
    const notes = [
      {
        id: 4,
        project_id: 1,
        content: "newest",
        updated_at: "2026-01-03T10:00:00Z",
      },
      {
        id: 2,
        project_id: 2,
        content: "other project",
        updated_at: "2026-01-05T10:00:00Z",
      },
      {
        id: 1,
        project_id: 1,
        content: "oldest",
        updated_at: "2026-01-01T10:00:00Z",
      },
    ];

    expect(prepareProjectNotes(notes, 1).map((n) => n.id)).toEqual([4, 1]);
    expect(prepareProjectNotes(null, 1)).toEqual([]);
  });

  it("upserts created or updated notes at the front of the list and removes deleted notes", () => {
    const initial = [
      {
        id: 2,
        project_id: 1,
        content: "Newer",
        updated_at: "2026-01-02T00:00:00Z",
      },
      {
        id: 1,
        project_id: 1,
        content: "Older",
        updated_at: "2026-01-01T00:00:00Z",
      },
    ];

    const updatedOlder = {
      id: 1,
      project_id: 1,
      content: "Edited older",
      updated_at: "2026-01-03T00:00:00Z",
    };
    const reordered = upsertProjectNoteInList(initial, updatedOlder);
    expect(reordered.map((n) => n.id)).toEqual([1, 2]);
    expect(reordered[0].content).toBe("Edited older");

    const created = {
      id: 3,
      project_id: 1,
      content: "",
      updated_at: "2026-01-04T00:00:00Z",
    };
    const withNew = upsertProjectNoteInList(reordered, created);
    expect(withNew.map((n) => n.id)).toEqual([3, 1, 2]);

    expect(removeProjectNoteFromList(withNew, 1).map((n) => n.id)).toEqual([
      3, 2,
    ]);
  });

  it("formats empty placeholder and truncates long previews with an ellipsis", () => {
    expect(formatProjectNotePreview("")).toEqual({
      text: EMPTY_PROJECT_NOTE_PLACEHOLDER,
      isEmpty: true,
      isTruncated: false,
    });
    expect(formatProjectNotePreview("  \n\t  ")).toEqual({
      text: EMPTY_PROJECT_NOTE_PLACEHOLDER,
      isEmpty: true,
      isTruncated: false,
    });

    expect(formatProjectNotePreview("# Heading\n\nSome   details")).toEqual({
      text: "# Heading Some details",
      isEmpty: false,
      isTruncated: false,
    });

    const longContent = "A".repeat(200);
    const preview = formatProjectNotePreview(longContent, 20);
    expect(preview.isEmpty).toBe(false);
    expect(preview.isTruncated).toBe(true);
    expect(preview.text).toBe(`${"A".repeat(19)}…`);
    expect(preview.text.length).toBe(20);
  });

  it("builds note action menu items with project specs or a disabled empty state", () => {
    const note = { id: 10, project_id: 1, content: "Investigate timeout" };
    const specs = [
      { id: 101, project_id: 1, title: "Bug Spec" },
      { id: 102, project_id: 2, title: "Other Project Spec" },
    ];
    const onCreateDraftTask = vi.fn();
    const onDelete = vi.fn();

    const items = buildProjectNoteMenuItems({
      note,
      specs,
      projectId: 1,
      onCreateDraftTask,
      onDelete,
    });

    expect(items).toHaveLength(3);
    const draftMenu = items[0] as ActionMenuSubmenuItem;
    expect(draftMenu.id).toBe("create-draft-task");
    expect(draftMenu.items).toHaveLength(1);
    const firstSpecItem = draftMenu.items[0] as ActionMenuActionItem;
    expect(firstSpecItem.label).toBe("Bug Spec");
    firstSpecItem.onSelect?.();
    expect(onCreateDraftTask).toHaveBeenCalledWith(specs[0], note);

    expect(items[1]).toMatchObject({ type: ACTION_MENU_ITEM_TYPE.SEPARATOR });
    const deleteItem = items[2] as ActionMenuActionItem;
    expect(deleteItem.variant).toBe(ACTION_MENU_ITEM_VARIANT.DANGER);
    deleteItem.onSelect?.();
    expect(onDelete).toHaveBeenCalledWith(note);

    const emptySpecMenu = buildProjectNoteMenuItems({
      note,
      specs: [{ id: 102, project_id: 2, title: "Other Project Spec" }],
      projectId: 1,
    });
    expect((emptySpecMenu[0] as ActionMenuSubmenuItem).items).toEqual([
      {
        id: "no-issue-specs",
        label: "No issue specs",
        disabled: true,
        testId: "project-note-action-no-specs",
      },
    ]);
  });
});
