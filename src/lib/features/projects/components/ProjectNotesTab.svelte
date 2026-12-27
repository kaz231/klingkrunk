<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import {
    ActionMenu,
    Alert,
    ALERT_SIZE,
    ALERT_VARIANT,
    Badge,
    BADGE_SIZE,
    BADGE_VARIANT,
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    Dialog,
  } from "$lib/ui";
  import {
    formatExactDate,
    formatRelativeTime,
  } from "$lib/shared/utils/date.js";
  import { resolveActionErrorMessage } from "$lib/shared/utils/asyncAction.js";
  import {
    createProjectNote,
    deleteProjectNote,
    listProjectNotes,
    updateProjectNote,
  } from "../api.js";
  import {
    buildProjectNoteMenuItems,
    formatProjectNotePreview,
    prepareProjectNotes,
    removeProjectNoteFromList,
    upsertProjectNoteInList,
  } from "../projectNotes.js";
  import type { ProjectIssueSpecSummary } from "../state/projectIssuesController.svelte.js";
  import type { Project, ProjectNote } from "../types.js";
  import ProjectNoteDrawer from "./ProjectNoteDrawer.svelte";

  interface Props {
    project?: Project | null;
    issueSpecs?: readonly ProjectIssueSpecSummary[];
    now?: number;
    onCreateDraftTask?:
      ((spec: ProjectIssueSpecSummary, note: ProjectNote) => void) | undefined;
    loadNotes?: (projectId: number) => Promise<ProjectNote[]>;
    createNote?: (projectId: number, content: string) => Promise<ProjectNote>;
    updateNote?: (noteId: number, content: string) => Promise<ProjectNote>;
    deleteNote?: (noteId: number) => Promise<void>;
  }

  let {
    project = null,
    issueSpecs = [],
    now = Date.now(),
    onCreateDraftTask = undefined,
    loadNotes = listProjectNotes,
    createNote = createProjectNote,
    updateNote = updateProjectNote,
    deleteNote = deleteProjectNote,
  }: Props = $props();

  let notes = $state<ProjectNote[]>([]);
  let loading = $state(false);
  let loadError = $state("");
  let actionError = $state("");
  let creating = $state(false);
  let saving = $state(false);
  let deleting = $state(false);
  let selectedNoteId = $state<number | null>(null);
  let renderedDrawerNote = $state<ProjectNote | null>(null);
  let isEditing = $state(false);
  let drawerError = $state("");
  let pendingDeleteNote = $state<ProjectNote | null>(null);

  let disposed = false;
  let lastProjectId: number | null = null;
  let loadReqSeq = 0;

  onDestroy(() => {
    disposed = true;
  });

  let selectedNote = $derived(
    selectedNoteId != null
      ? (notes.find((item) => item.id === selectedNoteId) ?? null)
      : null,
  );

  let displayedError = $derived(actionError || loadError);

  $effect(() => {
    if (selectedNote) {
      renderedDrawerNote = selectedNote;
    }
  });

  async function fetchNotes(targetProjectId: number): Promise<void> {
    if (!targetProjectId) return;
    const reqSeq = ++loadReqSeq;
    loading = true;
    loadError = "";
    try {
      const result = await loadNotes(targetProjectId);
      if (
        disposed ||
        reqSeq !== loadReqSeq ||
        project?.id !== targetProjectId
      ) {
        return;
      }
      notes = prepareProjectNotes(result, targetProjectId);
    } catch (err) {
      if (
        disposed ||
        reqSeq !== loadReqSeq ||
        project?.id !== targetProjectId
      ) {
        return;
      }
      notes = [];
      loadError = resolveActionErrorMessage(err, "Failed to load notes.");
    } finally {
      if (
        !disposed &&
        reqSeq === loadReqSeq &&
        project?.id === targetProjectId
      ) {
        loading = false;
      }
    }
  }

  $effect(() => {
    const projectId = project?.id ?? null;
    if (projectId !== lastProjectId) {
      lastProjectId = projectId;
      loadReqSeq += 1;
      notes = [];
      loading = false;
      loadError = "";
      actionError = "";
      creating = false;
      saving = false;
      deleting = false;
      selectedNoteId = null;
      renderedDrawerNote = null;
      isEditing = false;
      drawerError = "";
      pendingDeleteNote = null;
      if (projectId != null) {
        untrack(() => {
          void fetchNotes(projectId);
        });
      }
    }
  });

  async function handleCreateNote(): Promise<void> {
    const targetProjectId = project?.id;
    if (!targetProjectId || creating) return;
    creating = true;
    actionError = "";
    drawerError = "";
    try {
      const created = await createNote(targetProjectId, "");
      if (disposed || project?.id !== targetProjectId) return;
      notes = upsertProjectNoteInList(notes, created);
      selectedNoteId = created.id;
      renderedDrawerNote = created;
      isEditing = true;
    } catch (err) {
      if (!disposed && project?.id === targetProjectId) {
        actionError = resolveActionErrorMessage(err, "Failed to create note.");
      }
    } finally {
      if (!disposed) {
        creating = false;
      }
    }
  }

  function handleOpenNote(note: ProjectNote): void {
    if (!note) return;
    actionError = "";
    drawerError = "";
    selectedNoteId = note.id;
    renderedDrawerNote = note;
    isEditing = false;
  }

  function handleCloseDrawer(): void {
    selectedNoteId = null;
    isEditing = false;
    drawerError = "";
  }

  function handleDrawerAfterClose(): void {
    if (!selectedNote) {
      renderedDrawerNote = null;
    }
  }

  async function handleSaveNote(nextContent: string): Promise<void> {
    const targetNote = selectedNote;
    const targetProjectId = project?.id;
    if (!targetNote || !targetProjectId || saving) return;
    saving = true;
    drawerError = "";
    actionError = "";
    try {
      const updated = await updateNote(
        targetNote.id,
        typeof nextContent === "string" ? nextContent : "",
      );
      if (disposed || project?.id !== targetProjectId) return;
      notes = upsertProjectNoteInList(notes, updated);
      renderedDrawerNote = updated;
      isEditing = false;
    } catch (err) {
      if (!disposed && project?.id === targetProjectId) {
        drawerError = resolveActionErrorMessage(err, "Failed to save note.");
      }
    } finally {
      if (!disposed) {
        saving = false;
      }
    }
  }

  function requestDeleteNote(note: ProjectNote): void {
    if (!note || deleting) return;
    actionError = "";
    pendingDeleteNote = note;
  }

  async function handleConfirmDelete(): Promise<void> {
    const targetNote = pendingDeleteNote;
    const targetProjectId = project?.id;
    if (!targetNote || !targetProjectId || deleting) return;
    deleting = true;
    actionError = "";
    try {
      await deleteNote(targetNote.id);
      if (disposed || project?.id !== targetProjectId) return;
      notes = removeProjectNoteFromList(notes, targetNote.id);
      if (selectedNoteId === targetNote.id) {
        selectedNoteId = null;
        renderedDrawerNote = null;
        isEditing = false;
        drawerError = "";
      }
    } catch (err) {
      if (!disposed && project?.id === targetProjectId) {
        actionError = resolveActionErrorMessage(err, "Failed to delete note.");
      }
    } finally {
      if (!disposed) {
        deleting = false;
        pendingDeleteNote = null;
      }
    }
  }
</script>

<div class="flex min-h-0 flex-1 overflow-hidden">
  <div
    class="min-h-0 flex-1 overflow-y-auto px-ui-8 py-ui-6"
    role="tabpanel"
    data-testid="project-notes-panel"
  >
    <div class="mx-auto max-w-5xl space-y-ui-4">
      <div class="flex flex-wrap items-center justify-between gap-ui-3">
        <div class="flex items-center gap-ui-2">
          <h2 class="text-ui-sm font-semibold text-text-strong">Notes</h2>
          {#if !loading && !loadError}
            <Badge variant={BADGE_VARIANT.NEUTRAL} size={BADGE_SIZE.XS}>
              {notes.length}
            </Badge>
          {/if}
        </div>
        <Button
          variant={BUTTON_VARIANT.PRIMARY}
          size={BUTTON_SIZE.SM}
          disabled={creating || !project?.id}
          data-testid="project-notes-new-button"
          onclick={handleCreateNote}
        >
          <span aria-hidden="true">+</span>
          <span>{creating ? "Creating..." : "New note"}</span>
        </Button>
      </div>

      {#if displayedError}
        <Alert
          variant={ALERT_VARIANT.DANGER}
          size={ALERT_SIZE.MD}
          data-testid="project-notes-error"
          class="flex flex-wrap items-center justify-between gap-ui-3"
        >
          <div class="min-w-0 flex-1">
            <p class="font-medium">{displayedError}</p>
          </div>
          {#if loadError && project?.id}
            {@const retryProjectId = project.id}
            <Button
              variant={BUTTON_VARIANT.SECONDARY}
              size={BUTTON_SIZE.SM}
              data-testid="project-notes-retry-button"
              onclick={() => fetchNotes(retryProjectId)}
            >
              Retry
            </Button>
          {/if}
        </Alert>
      {/if}

      {#if loading && notes.length === 0}
        <div
          class="rounded-ui-xl border border-border-subtle bg-surface-subtle p-ui-8 text-center text-ui-xs text-text-muted"
          data-testid="project-notes-loading"
        >
          Loading notes...
        </div>
      {:else if !loadError && notes.length === 0}
        <div
          class="rounded-ui-xl border border-dashed border-border-default bg-surface-subtle p-ui-8 text-center"
          data-testid="project-notes-empty"
        >
          <h3 class="text-ui-sm font-semibold text-text-primary">
            No notes yet
          </h3>
          <p class="mt-ui-1 text-ui-xs text-text-muted">
            Capture plain-text Markdown notes for this project and convert them
            into draft tasks.
          </p>
          <Button
            variant={BUTTON_VARIANT.SUBTLE}
            size={BUTTON_SIZE.SM}
            class="mt-ui-4"
            disabled={creating || !project?.id}
            data-testid="project-notes-empty-new-button"
            onclick={handleCreateNote}
          >
            <span aria-hidden="true">+</span>
            <span>New note</span>
          </Button>
        </div>
      {:else if notes.length > 0}
        <ul class="space-y-ui-2-5" data-testid="project-notes-list">
          {#each notes as note (note.id)}
            {@const preview = formatProjectNotePreview(note.content)}
            {@const isSelected = selectedNoteId === note.id}
            <li
              data-testid="project-note-item"
              data-note-id={note.id}
              class="flex items-center justify-between gap-ui-4 rounded-ui-xl border bg-surface-subtle px-ui-4 py-ui-3-5 transition {isSelected
                ? 'border-accent-primary'
                : 'border-border-subtle hover:border-border-default'}"
            >
              <button
                type="button"
                data-testid="project-note-open-button"
                onclick={() => handleOpenNote(note)}
                class="min-w-0 flex-1 cursor-pointer rounded-ui-md text-left focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
              >
                <p
                  data-testid="project-note-preview"
                  data-empty={preview.isEmpty ? "true" : "false"}
                  class="truncate text-ui-sm {preview.isEmpty
                    ? 'text-text-subtle italic'
                    : 'font-medium text-text-strong'}"
                >
                  {preview.text}
                </p>
                <p
                  class="mt-ui-1 text-ui-xs text-text-muted"
                  title={formatExactDate(note.updated_at)}
                >
                  Updated {formatRelativeTime(note.updated_at, now)}
                </p>
              </button>

              <div class="shrink-0">
                <ActionMenu
                  label="Note actions"
                  menuId={`project-note-actions-menu-${note.id}`}
                  triggerTestId="project-note-actions-trigger"
                  menuTestId="project-note-actions-menu"
                  floating={true}
                  stopPropagation={true}
                  disabled={deleting}
                  items={buildProjectNoteMenuItems({
                    note,
                    specs: issueSpecs,
                    projectId: project?.id ?? null,
                    disabled: deleting,
                    onCreateDraftTask: (spec, targetNote) =>
                      onCreateDraftTask?.(spec, targetNote),
                    onDelete: requestDeleteNote,
                  })}
                />
              </div>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  </div>

  <ProjectNoteDrawer
    open={Boolean(selectedNote)}
    note={renderedDrawerNote}
    editing={isEditing}
    {saving}
    error={drawerError}
    {now}
    onClose={handleCloseDrawer}
    onAfterClose={handleDrawerAfterClose}
    onStartEdit={() => {
      drawerError = "";
      isEditing = true;
    }}
    onCancelEdit={() => {
      drawerError = "";
      isEditing = false;
    }}
    onSave={handleSaveNote}
  />
</div>

<Dialog
  open={pendingDeleteNote !== null}
  title="Delete note?"
  preventClose={deleting}
  onClose={() => {
    if (!deleting) pendingDeleteNote = null;
  }}
  class="max-w-md"
  data-testid="project-note-delete-dialog"
>
  <p class="text-ui-sm text-text-secondary">
    Are you sure you want to delete this note? This action cannot be undone.
  </p>

  {#snippet footer({ close })}
    <Button
      variant={BUTTON_VARIANT.SECONDARY}
      size={BUTTON_SIZE.MD}
      onclick={close}
      disabled={deleting}
    >
      Cancel
    </Button>
    <Button
      variant={BUTTON_VARIANT.DANGER}
      size={BUTTON_SIZE.MD}
      onclick={handleConfirmDelete}
      disabled={deleting}
      data-testid="project-note-delete-confirm"
    >
      {deleting ? "Deleting..." : "Delete"}
    </Button>
  {/snippet}
</Dialog>
