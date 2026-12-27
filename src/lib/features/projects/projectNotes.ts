import {
  ACTION_MENU_ITEM_TYPE,
  ACTION_MENU_ITEM_VARIANT,
  type ActionMenuActionItem,
  type ActionMenuEntry,
} from "$lib/ui";
import {
  filterIssueSpecsForProject,
  formatProjectSpecTitle,
} from "./projectPageHelpers.js";

export const EMPTY_PROJECT_NOTE_PLACEHOLDER = "Empty note";
export const PROJECT_NOTE_PREVIEW_MAX_LENGTH = 140;

export interface ProjectNotePreview {
  text: string;
  isEmpty: boolean;
  isTruncated: boolean;
}

export interface ProjectNoteSpecMenuItem extends ActionMenuActionItem {
  spec?: unknown;
}

export interface BuildProjectNoteMenuItemsParams<
  TNote extends { id: number },
  TSpec extends {
    id: number;
    title?: string | null;
    project_id?: number | null;
  },
> {
  note: TNote;
  specs?: readonly TSpec[] | null;
  projectId?: number | null;
  disabled?: boolean;
  onCreateDraftTask?: (spec: TSpec, note: TNote) => void;
  onDelete?: (note: TNote) => void;
}

/**
 * Filters backend-sorted notes to `projectId` while preserving backend ordering.
 */
export function prepareProjectNotes<
  T extends { id?: number; project_id?: number | null },
>(
  notes: readonly (T | null | undefined)[] | null | undefined,
  projectId: number | null | undefined,
): T[] {
  if (!Array.isArray(notes) || projectId == null) return [];
  return notes.filter(
    (note): note is T => Boolean(note) && note?.project_id === projectId,
  );
}

/**
 * Inserts or updates `note` at the front of `notes` (matching backend
 * `updated_at DESC` ordering after a create or update).
 */
export function upsertProjectNoteInList<
  T extends { id: number; project_id?: number | null },
>(notes: readonly T[] | null | undefined, note: T | null | undefined): T[] {
  const base = Array.isArray(notes) ? [...notes] : [];
  if (!note || note.id == null) return base;
  return [note, ...base.filter((item) => item?.id !== note.id)];
}

/**
 * Removes the note matching `noteId` from `notes`.
 */
export function removeProjectNoteFromList<T extends { id: number }>(
  notes: readonly T[] | null | undefined,
  noteId: number | null | undefined,
): T[] {
  if (!Array.isArray(notes)) return [];
  if (noteId == null) return [...notes];
  return notes.filter((item) => item?.id !== noteId);
}

/**
 * Formats a plain-text single-line preview for a note item, returning the empty
 * placeholder when the note has no non-whitespace content and truncating long
 * previews with an ellipsis.
 */
export function formatProjectNotePreview(
  content: string | null | undefined,
  maxLength = PROJECT_NOTE_PREVIEW_MAX_LENGTH,
): ProjectNotePreview {
  const normalized =
    typeof content === "string" ? content.replace(/\s+/g, " ").trim() : "";
  if (!normalized) {
    return {
      text: EMPTY_PROJECT_NOTE_PLACEHOLDER,
      isEmpty: true,
      isTruncated: false,
    };
  }
  const limit =
    typeof maxLength === "number" && Number.isFinite(maxLength) && maxLength > 1
      ? Math.floor(maxLength)
      : PROJECT_NOTE_PREVIEW_MAX_LENGTH;
  if (normalized.length <= limit) {
    return {
      text: normalized,
      isEmpty: false,
      isTruncated: false,
    };
  }
  const truncated = normalized.slice(0, limit - 1).trimEnd();
  return {
    text: `${truncated}…`,
    isEmpty: false,
    isTruncated: true,
  };
}

/**
 * Builds the three-dots `ActionMenu` items for a project note row.
 */
export function buildProjectNoteMenuItems<
  TNote extends { id: number },
  TSpec extends {
    id: number;
    title?: string | null;
    project_id?: number | null;
  },
>({
  note,
  specs = [],
  projectId = null,
  disabled = false,
  onCreateDraftTask = undefined,
  onDelete = undefined,
}: BuildProjectNoteMenuItemsParams<TNote, TSpec>): ActionMenuEntry[] {
  const projectSpecs = filterIssueSpecsForProject(specs, projectId);
  const specItems: ActionMenuEntry[] =
    projectSpecs.length > 0
      ? projectSpecs.map((spec) => ({
          id: `draft-spec-${spec.id}`,
          label: formatProjectSpecTitle(spec),
          testId: "project-note-action-draft-spec",
          disabled,
          spec,
          onSelect: () => onCreateDraftTask?.(spec, note),
        }))
      : [
          {
            id: "no-issue-specs",
            label: "No issue specs",
            disabled: true,
            testId: "project-note-action-no-specs",
          },
        ];

  return [
    {
      id: "create-draft-task",
      label: "Create draft task",
      testId: "project-note-action-draft-task",
      submenuTestId: "project-note-action-draft-task-submenu",
      disabled,
      items: specItems,
    },
    { id: "note-actions-sep", type: ACTION_MENU_ITEM_TYPE.SEPARATOR },
    {
      id: "delete",
      label: "Delete",
      variant: ACTION_MENU_ITEM_VARIANT.DANGER,
      testId: "project-note-action-delete",
      disabled,
      onSelect: () => onDelete?.(note),
    },
  ];
}
