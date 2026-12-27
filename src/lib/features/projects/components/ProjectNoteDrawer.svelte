<script lang="ts">
  import { tick, untrack } from "svelte";
  import {
    Alert,
    ALERT_SIZE,
    ALERT_VARIANT,
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    MarkdownContent,
    SideDrawer,
  } from "$lib/ui";
  import {
    formatExactDate,
    formatRelativeTime,
  } from "$lib/shared/utils/date.js";
  import { EMPTY_PROJECT_NOTE_PLACEHOLDER } from "../projectNotes.js";
  import type { ProjectNote } from "../types.js";

  const editorTextareaId = $props.id();

  interface Props {
    open?: boolean;
    note?: ProjectNote | null;
    editing?: boolean;
    saving?: boolean;
    error?: string;
    now?: number;
    onClose?: () => void;
    onAfterClose?: (() => void) | undefined;
    onStartEdit?: () => void;
    onCancelEdit?: () => void;
    onSave?: (content: string) => void;
  }

  let {
    open = false,
    note = null,
    editing = false,
    saving = false,
    error = "",
    now = Date.now(),
    onClose = undefined,
    onAfterClose = undefined,
    onStartEdit = undefined,
    onCancelEdit = undefined,
    onSave = undefined,
  }: Props = $props();

  let draftContent = $state(untrack(() => note?.content ?? ""));
  let textareaEl = $state<HTMLTextAreaElement | null>(null);

  $effect(() => {
    const noteId = note?.id ?? null;
    const noteContent = note?.content ?? "";
    const isEditing = Boolean(editing);
    const isOpen = Boolean(open);
    if (!isOpen || noteId == null) return;
    if (isEditing) {
      draftContent = noteContent;
      void tick().then(() => {
        textareaEl?.focus();
      });
    } else {
      draftContent = noteContent;
    }
  });

  function handleMarkdownClick(event: MouseEvent): void {
    if (saving || !note) return;
    if (event.target instanceof Element && event.target.closest("a")) {
      return;
    }
    onStartEdit?.();
  }

  function handleMarkdownKeydown(event: KeyboardEvent): void {
    if (saving || !note) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onStartEdit?.();
    }
  }

  function handleTextareaKeydown(event: KeyboardEvent): void {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      if (!saving) {
        onSave?.(draftContent);
      }
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (!saving) {
        onCancelEdit?.();
      }
    }
  }

  function handleFormSubmit(event: Event): void {
    event.preventDefault();
    if (!saving) {
      onSave?.(draftContent);
    }
  }
</script>

<SideDrawer
  {open}
  title="Note"
  ariaLabel="Project note"
  closeAriaLabel="Close note drawer"
  defaultWidthRem={32}
  minWidthRem={24}
  maxWidthRem={48}
  handleAriaLabel="Resize note drawer"
  handleTestId="project-note-drawer-resize-handle"
  {onClose}
  {onAfterClose}
  data-testid="project-note-drawer"
>
  {#snippet headerActions()}
    {#if note && !editing}
      <Button
        variant={BUTTON_VARIANT.GHOST}
        size={BUTTON_SIZE.SM}
        data-testid="project-note-drawer-edit-button"
        onclick={() => onStartEdit?.()}
      >
        Edit
      </Button>
    {/if}
  {/snippet}

  {#if note}
    <div class="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div
        class="flex shrink-0 items-center justify-between gap-ui-2 border-b border-border-subtle px-ui-5 py-ui-2-5 text-ui-xs text-text-muted"
      >
        <span title={formatExactDate(note.updated_at)}>
          Updated {formatRelativeTime(note.updated_at, now)}
        </span>
        {#if !editing}
          <span class="text-caption text-text-subtle">Click note to edit</span>
        {/if}
      </div>

      {#if error}
        <div class="shrink-0 px-ui-5 pt-ui-4">
          <Alert
            variant={ALERT_VARIANT.DANGER}
            size={ALERT_SIZE.MD}
            data-testid="project-note-drawer-error"
          >
            {error}
          </Alert>
        </div>
      {/if}

      {#if editing}
        <form
          onsubmit={handleFormSubmit}
          class="flex min-h-0 flex-1 flex-col gap-ui-3 overflow-y-auto p-ui-5"
          data-testid="project-note-editor-form"
        >
          <div class="flex min-h-0 flex-1 flex-col">
            <label
              for={editorTextareaId}
              class="mb-ui-1-5 block text-ui-xs font-medium text-text-secondary"
            >
              Markdown
            </label>
            <textarea
              bind:this={textareaEl}
              id={editorTextareaId}
              bind:value={draftContent}
              onkeydown={handleTextareaKeydown}
              disabled={saving}
              rows="12"
              placeholder="Write plain-text Markdown note..."
              data-testid="project-note-editor-textarea"
              class="min-h-48 w-full flex-1 resize-y rounded-ui-xl border border-border-default bg-surface-canvas px-ui-3-5 py-ui-2-5 font-ui-mono text-ui-sm text-text-primary placeholder-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none disabled:opacity-60"
            ></textarea>
          </div>

          <div class="flex shrink-0 items-center justify-end gap-ui-2">
            <Button
              type="button"
              variant={BUTTON_VARIANT.SECONDARY}
              size={BUTTON_SIZE.SM}
              disabled={saving}
              data-testid="project-note-editor-cancel"
              onclick={() => onCancelEdit?.()}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant={BUTTON_VARIANT.PRIMARY}
              size={BUTTON_SIZE.SM}
              disabled={saving}
              data-testid="project-note-editor-save"
            >
              {saving ? "Saving..." : "Save"}
            </Button>
          </div>
        </form>
      {:else}
        <div class="min-h-0 flex-1 overflow-y-auto p-ui-5">
          <div
            role="button"
            tabindex="0"
            aria-label="Edit note content"
            data-testid="project-note-drawer-markdown-view"
            onclick={handleMarkdownClick}
            onkeydown={handleMarkdownKeydown}
            class="min-h-24 cursor-pointer rounded-ui-xl border border-border-subtle bg-surface-canvas/40 p-ui-4 transition hover:border-border-default focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
          >
            {#if note.content && note.content.trim()}
              <MarkdownContent content={note.content} />
            {:else}
              <p
                class="text-ui-sm text-text-subtle italic"
                data-testid="project-note-drawer-empty-content"
              >
                {EMPTY_PROJECT_NOTE_PLACEHOLDER} — click to edit
              </p>
            {/if}
          </div>
        </div>
      {/if}
    </div>
  {/if}
</SideDrawer>
