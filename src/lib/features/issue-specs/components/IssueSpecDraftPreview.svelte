<script lang="ts">
  import { untrack } from "svelte";
  import {
    Badge,
    BADGE_SIZE,
    BADGE_VARIANT,
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    ChevronRightIcon,
    MarkdownContent,
  } from "$lib/ui";
  import type {
    DraftMentionedFile,
    GeneratedIssueDraft,
    RefinedIssueDraft,
    SubtaskDraft,
  } from "../types.js";

  interface Props {
    draft?: GeneratedIssueDraft | RefinedIssueDraft | null;
    splitSubtasks?: boolean;
    isEditMode?: boolean;
    editIssueKey?: string;
    draftTitle?: string;
    draftDescription?: string;
    draftSubtasks?: SubtaskDraft[];
    draftFiles?: DraftMentionedFile[];
    regenFeedback?: string;
    creating?: boolean;
    mcpBlocked?: boolean;
    onFileClick?: (filePath: string, fileLines?: string | null) => void;
    onRegenerate?: () => void;
    onDiscard?: () => void;
    onApprove?: () => void;
  }

  const uid = $props.id();
  const mainPanelId = `${uid}-main-panel`;
  const regenFeedbackId = `${uid}-regen-feedback`;

  let {
    draft = null,
    splitSubtasks = false,
    isEditMode = false,
    editIssueKey = "",
    draftTitle = "",
    draftDescription = "",
    draftSubtasks = [],
    draftFiles = [],
    regenFeedback = $bindable(""),
    creating = false,
    mcpBlocked = false,
    onFileClick = undefined,
    onRegenerate,
    onDiscard,
    onApprove,
  }: Props = $props();

  let mentionedFiles = $derived(
    Array.isArray(draftFiles) && draftFiles.length > 0
      ? draftFiles
      : draft && "files" in draft && Array.isArray(draft.files)
        ? draft.files
        : [],
  );

  let mainExpanded = $state(true);
  let expandedSubtasks = $state<Record<number, boolean>>({});
  let lastDraftRef = untrack(() => draft);
  let showSplitSubtasks = $derived(!isEditMode && splitSubtasks);

  $effect(() => {
    const currentDraft = draft;
    if (currentDraft !== lastDraftRef) {
      lastDraftRef = currentDraft;
      mainExpanded = true;
      expandedSubtasks = {};
    }
  });

  function toggleSubtask(index: number): void {
    expandedSubtasks = {
      ...expandedSubtasks,
      [index]: !expandedSubtasks[index],
    };
  }

  let hasInvalidSubtasks = $derived(
    showSplitSubtasks &&
      (!Array.isArray(draftSubtasks) ||
        draftSubtasks.length === 0 ||
        draftSubtasks.some((s) => !String(s?.title ?? "").trim())),
  );
</script>

<section
  aria-label={isEditMode ? "Refined Issue Preview" : "Issue Draft Preview"}
  class="space-y-ui-4 rounded-ui-xl border border-border-default bg-surface-subtle p-ui-5"
>
  <div class="flex items-center justify-between gap-ui-2">
    <div class="flex items-center gap-ui-2">
      <h3 class="text-ui-sm font-semibold text-text-strong">
        {isEditMode ? "Refined Issue" : "Draft Preview"}
      </h3>
      {#if isEditMode && editIssueKey}
        <Badge variant={BADGE_VARIANT.ACCENT} size={BADGE_SIZE.SM}>
          {editIssueKey}
        </Badge>
      {/if}
    </div>
    <span class="text-caption text-text-muted">
      {isEditMode ? "Review before saving changes" : "Review before creating"}
    </span>
  </div>

  {#if showSplitSubtasks}
    <div class="space-y-ui-3">
      <div
        data-testid="draft-main-accordion"
        class="overflow-hidden rounded-ui-lg border border-border-default bg-surface-canvas"
      >
        <button
          type="button"
          aria-expanded={mainExpanded}
          aria-controls={mainPanelId}
          onclick={() => (mainExpanded = !mainExpanded)}
          class="flex w-full cursor-pointer items-center gap-ui-2-5 px-ui-3-5 py-ui-2-5 text-left transition hover:bg-surface-subtle focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
        >
          <ChevronRightIcon
            class="size-3.5 shrink-0 text-text-muted transition-transform {mainExpanded
              ? 'rotate-90'
              : ''}"
          />
          <Badge variant={BADGE_VARIANT.ACCENT} size={BADGE_SIZE.SM}>
            Main Story
          </Badge>
          <span
            class="min-w-0 flex-1 truncate text-ui-xs font-medium text-text-strong"
          >
            {draftTitle.trim() || "Untitled Main Story"}
          </span>
        </button>

        {#if mainExpanded}
          <div
            id={mainPanelId}
            class="space-y-ui-3 border-t border-border-subtle p-ui-3-5"
          >
            <div>
              <h4 class="text-ui-xs font-medium text-text-secondary">
                Issue Title
              </h4>
              <p
                data-testid="draft-title"
                class="mt-ui-1 rounded-ui-lg border border-border-subtle bg-surface-subtle px-ui-3 py-ui-2 text-ui-sm font-semibold text-text-strong select-text"
              >
                {draftTitle.trim() || "Untitled Main Story"}
              </p>
            </div>

            <div>
              <h4 class="text-ui-xs font-medium text-text-secondary">
                Issue Description
              </h4>
              <div
                data-testid="draft-description"
                class="mt-ui-1 rounded-ui-lg border border-border-subtle bg-surface-subtle px-ui-3-5 py-ui-2-5"
              >
                {#if draftDescription?.trim()}
                  <MarkdownContent
                    content={draftDescription}
                    {mentionedFiles}
                    {onFileClick}
                  />
                {:else}
                  <p class="text-ui-xs text-text-muted">
                    No description provided.
                  </p>
                {/if}
              </div>
            </div>
          </div>
        {/if}
      </div>

      <div class="space-y-ui-2">
        <div class="flex items-center justify-between">
          <h4 class="text-ui-xs font-semibold text-text-secondary">
            Sub-tasks ({draftSubtasks.length})
          </h4>
        </div>

        {#each draftSubtasks as subtask, idx (idx)}
          {@const isExpanded = Boolean(expandedSubtasks[idx])}
          {@const panelId = `${uid}-subtask-${idx}-panel`}
          <div
            data-testid={`draft-subtask-accordion-${idx}`}
            class="overflow-hidden rounded-ui-lg border border-border-default bg-surface-canvas"
          >
            <button
              type="button"
              aria-expanded={isExpanded}
              aria-controls={panelId}
              onclick={() => toggleSubtask(idx)}
              class="flex w-full cursor-pointer items-center gap-ui-2-5 px-ui-3-5 py-ui-2-5 text-left transition hover:bg-surface-subtle focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
            >
              <ChevronRightIcon
                class="size-3.5 shrink-0 text-text-muted transition-transform {isExpanded
                  ? 'rotate-90'
                  : ''}"
              />
              <Badge variant={BADGE_VARIANT.NEUTRAL} size={BADGE_SIZE.SM}>
                Sub-task {idx + 1}
              </Badge>
              <span
                class="min-w-0 flex-1 truncate text-ui-xs font-medium text-text-primary"
              >
                {String(subtask.title ?? "").trim() || `Sub-task ${idx + 1}`}
              </span>
            </button>

            {#if isExpanded}
              <div
                id={panelId}
                class="space-y-ui-3 border-t border-border-subtle p-ui-3-5"
              >
                <div>
                  <h5 class="text-ui-xs font-medium text-text-secondary">
                    Sub-task {idx + 1} Title
                  </h5>
                  <p
                    data-testid={`draft-subtask-title-${idx}`}
                    class="mt-ui-1 rounded-ui-lg border border-border-subtle bg-surface-subtle px-ui-3 py-ui-2 text-ui-sm font-medium text-text-strong select-text"
                  >
                    {String(subtask.title ?? "").trim() ||
                      `Sub-task ${idx + 1}`}
                  </p>
                </div>

                <div>
                  <h5 class="text-ui-xs font-medium text-text-secondary">
                    Sub-task {idx + 1} Description
                  </h5>
                  <div
                    data-testid={`draft-subtask-description-${idx}`}
                    class="mt-ui-1 rounded-ui-lg border border-border-subtle bg-surface-subtle px-ui-3-5 py-ui-2-5"
                  >
                    {#if subtask.description?.trim()}
                      <MarkdownContent
                        content={subtask.description}
                        {mentionedFiles}
                        {onFileClick}
                      />
                    {:else}
                      <p class="text-ui-xs text-text-muted">
                        No description provided.
                      </p>
                    {/if}
                  </div>
                </div>
              </div>
            {/if}
          </div>
        {/each}
      </div>
    </div>
  {:else}
    <div class="space-y-ui-3">
      <div>
        <h4 class="text-ui-xs font-medium text-text-secondary">Issue Title</h4>
        <p
          data-testid="draft-title"
          class="mt-ui-1 rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-sm font-semibold text-text-strong select-text"
        >
          {draftTitle.trim() || "Untitled Issue"}
        </p>
      </div>

      <div>
        <h4 class="text-ui-xs font-medium text-text-secondary">
          Issue Description
        </h4>
        <div
          data-testid="draft-description"
          class="mt-ui-1 rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3-5 py-ui-2-5"
        >
          {#if draftDescription?.trim()}
            <MarkdownContent
              content={draftDescription}
              {mentionedFiles}
              {onFileClick}
            />
          {:else}
            <p class="text-ui-xs text-text-muted">No description provided.</p>
          {/if}
        </div>
      </div>
    </div>
  {/if}

  <div class="space-y-ui-1-5 border-t border-border-subtle pt-ui-3">
    <label
      for={regenFeedbackId}
      class="block text-ui-xs font-medium text-text-secondary"
    >
      Feedback to regenerate
    </label>
    <div class="flex flex-wrap items-end gap-ui-2">
      <textarea
        id={regenFeedbackId}
        rows="3"
        bind:value={regenFeedback}
        disabled={creating}
        placeholder="Optional feedback to regenerate (e.g. 'add edge cases', 'make shorter')..."
        class="min-w-0 flex-1 rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary placeholder-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none disabled:opacity-60"
      ></textarea>
      <Button
        variant={BUTTON_VARIANT.SECONDARY}
        size={BUTTON_SIZE.SM}
        onclick={() => onRegenerate?.()}
        disabled={creating}
      >
        Regenerate
      </Button>
    </div>
  </div>

  <div class="flex items-center justify-end gap-ui-2 pt-ui-1">
    <Button
      variant={BUTTON_VARIANT.SECONDARY}
      size={BUTTON_SIZE.MD}
      onclick={() => onDiscard?.()}
      disabled={creating}
    >
      Discard
    </Button>
    <Button
      variant={BUTTON_VARIANT.SUCCESS}
      size={BUTTON_SIZE.MD}
      onclick={() => onApprove?.()}
      disabled={creating ||
        mcpBlocked ||
        !draftTitle.trim() ||
        hasInvalidSubtasks}
    >
      {#if creating}
        {#if isEditMode}
          Saving Changes...
        {:else}
          {showSplitSubtasks ? "Creating Issues..." : "Creating Issue..."}
        {/if}
      {:else if isEditMode}
        Save Changes
      {:else}
        {showSplitSubtasks
          ? "Approve & Create Issues"
          : "Approve & Create Issue"}
      {/if}
    </Button>
  </div>
</section>
