// @ts-check
import { parseTimestampMs } from "$lib/shared/utils/date.js";
import { ACTION_MENU_ITEM_TYPE, ACTION_MENU_ITEM_VARIANT } from "$lib/ui";
import {
  filterIssueSpecsForProject,
  formatProjectSpecTitle,
} from "./projectPageHelpers.js";

export const EMPTY_PROJECT_NOTE_PLACEHOLDER = "Empty note";
export const PROJECT_NOTE_PREVIEW_MAX_LENGTH = 140;

/**
 * Returns project notes sorted by `updated_at` descending (newest first),
 * using `id` descending as a deterministic tiebreaker.
 *
 * @template {{ id?: number, updated_at?: string | null }} T
 * @param {T[] | null | undefined} notes
 * @returns {T[]}
 */
export function sortProjectNotesNewestFirst(notes) {
  if (!Array.isArray(notes)) return [];
  return [...notes].sort((a, b) => {
    const aMs = parseTimestampMs(a?.updated_at) ?? Number.NEGATIVE_INFINITY;
    const bMs = parseTimestampMs(b?.updated_at) ?? Number.NEGATIVE_INFINITY;
    if (bMs !== aMs) return bMs - aMs;
    return (b?.id ?? 0) - (a?.id ?? 0);
  });
}

/**
 * Filters notes to `projectId` and sorts them by `updated_at` descending.
 *
 * @template {{ id?: number, project_id?: number | null, updated_at?: string | null }} T
 * @param {T[] | null | undefined} notes
 * @param {number | null | undefined} projectId
 * @returns {T[]}
 */
export function prepareProjectNotes(notes, projectId) {
  if (!Array.isArray(notes) || projectId == null) return [];
  return sortProjectNotesNewestFirst(
    notes.filter((note) => note && note.project_id === projectId),
  );
}

/**
 * Inserts or updates `note` in `notes` and returns the list re-sorted by `updated_at` descending.
 *
 * @template {{ id: number, project_id?: number | null, updated_at?: string | null }} T
 * @param {T[] | null | undefined} notes
 * @param {T | null | undefined} note
 * @returns {T[]}
 */
export function upsertProjectNoteInList(notes, note) {
  const base = Array.isArray(notes) ? notes : [];
  if (!note || note.id == null) return base;
  const idx = base.findIndex((item) => item?.id === note.id);
  const next =
    idx >= 0
      ? base.map((item, i) => (i === idx ? note : item))
      : [note, ...base];
  return sortProjectNotesNewestFirst(next);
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
