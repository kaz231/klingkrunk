// @ts-check
import { ACTION_MENU_ITEM_TYPE, ACTION_MENU_ITEM_VARIANT } from "$lib/ui";
import {
  filterIssueSpecsForProject,
  formatProjectSpecTitle,
} from "./projectPageHelpers.js";

export const EMPTY_PROJECT_NOTE_PLACEHOLDER = "Empty note";
export const PROJECT_NOTE_PREVIEW_MAX_LENGTH = 140;

/**
 * Filters backend-sorted notes to `projectId` while preserving backend ordering.
 *
 * @template {{ id?: number, project_id?: number | null }} T
 * @param {T[] | null | undefined} notes
 * @param {number | null | undefined} projectId
 * @returns {T[]}
 */
export function prepareProjectNotes(notes, projectId) {
  if (!Array.isArray(notes) || projectId == null) return [];
  return notes.filter((note) => note && note.project_id === projectId);
}

/**
 * Inserts or updates `note` at the front of `notes` (matching backend
 * `updated_at DESC` ordering after a create or update).
 *
 * @template {{ id: number, project_id?: number | null }} T
 * @param {T[] | null | undefined} notes
 * @param {T | null | undefined} note
 * @returns {T[]}
 */
export function upsertProjectNoteInList(notes, note) {
  const base = Array.isArray(notes) ? notes : [];
  if (!note || note.id == null) return base;
  return [note, ...base.filter((item) => item?.id !== note.id)];
}

/**
 * Removes the note matching `noteId` from `notes`.
 *
 * @template {{ id: number }} T
 * @param {T[] | null | undefined} notes
 * @param {number | null | undefined} noteId
 * @returns {T[]}
 */
export function removeProjectNoteFromList(notes, noteId) {
  if (!Array.isArray(notes)) return [];
  if (noteId == null) return notes;
  return notes.filter((item) => item?.id !== noteId);
}

/**
 * Formats a plain-text single-line preview for a note item, returning the empty
 * placeholder when the note has no non-whitespace content and truncating long
 * previews with an ellipsis.
 *
 * @param {string | null | undefined} content
 * @param {number} [maxLength=PROJECT_NOTE_PREVIEW_MAX_LENGTH]
 * @returns {{ text: string, isEmpty: boolean, isTruncated: boolean }}
 */
export function formatProjectNotePreview(
  content,
  maxLength = PROJECT_NOTE_PREVIEW_MAX_LENGTH,
) {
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
 *
 * @template {{ id: number }} TNote
 * @template {{ id: number, title?: string | null, project_id?: number | null }} TSpec
 * @param {{
 *   note: TNote,
 *   specs?: TSpec[] | null,
 *   projectId?: number | null,
 *   disabled?: boolean,
 *   onCreateDraftTask?: (spec: TSpec, note: TNote) => void,
 *   onDelete?: (note: TNote) => void,
 * }} params
 * @returns {Array<Record<string, unknown>>}
 */
export function buildProjectNoteMenuItems({
  note,
  specs = [],
  projectId = null,
  disabled = false,
  onCreateDraftTask = undefined,
  onDelete = undefined,
}) {
  const projectSpecs = filterIssueSpecsForProject(specs, projectId);
  const specItems =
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
