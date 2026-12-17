<script>
  import { untrack } from "svelte";
  import {
    Badge,
    BADGE_SIZE,
    BADGE_VARIANT,
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    ChevronRightIcon,
  } from "$lib/ui";

  const uid = $props.id();
  const draftTitleId = `${uid}-title`;
  const draftDescriptionId = `${uid}-description`;
  const mainPanelId = `${uid}-main-panel`;
  const regenFeedbackId = `${uid}-regen-feedback`;

  let {
    draft = null,
    splitSubtasks = false,
    isEditMode = false,
    editIssueKey = "",
    draftTitle = $bindable(""),
    draftDescription = $bindable(""),
    draftSubtasks = $bindable([]),
    regenFeedback = $bindable(""),
    creating = false,
    mcpBlocked = false,
    onRegenerate,
    onDiscard,
    onApprove,
  } = $props();

  let mainExpanded = $state(true);
  let expandedSubtasks = $state({});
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

  function toggleSubtask(index) {
    expandedSubtasks = {
      ...expandedSubtasks,
      [index]: !expandedSubtasks[index],
    };
  }

  function updateSubtask(index, patch) {
    draftSubtasks = draftSubtasks.map((sub, i) =>
      i === index ? { ...sub, ...patch } : sub,
    );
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
      {isEditMode
        ? "Review and edit before saving changes"
        : "Review and edit before creating"}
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
              <label
                for={draftTitleId}
                class="block text-ui-xs font-medium text-text-secondary"
              >
                Issue Title
              </label>
              <input
                id={draftTitleId}
                type="text"
                bind:value={draftTitle}
                disabled={creating}
                class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-sm text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
              />
            </div>

            <div>
              <label
                for={draftDescriptionId}
                class="block text-ui-xs font-medium text-text-secondary"
              >
                Issue Description (Markdown)
              </label>
              <textarea
                id={draftDescriptionId}
                rows="8"
                bind:value={draftDescription}
                disabled={creating}
                class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-xs/relaxed text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
              ></textarea>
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
          {@const titleId = `${uid}-subtask-${idx}-title`}
          {@const descId = `${uid}-subtask-${idx}-description`}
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
                  <label
                    for={titleId}
                    class="block text-ui-xs font-medium text-text-secondary"
                  >
                    Sub-task {idx + 1} Title
                  </label>
                  <input
                    id={titleId}
                    type="text"
                    value={subtask.title}
                    oninput={(e) =>
                      updateSubtask(idx, { title: e.currentTarget.value })}
                    disabled={creating}
                    class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-sm text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    for={descId}
                    class="block text-ui-xs font-medium text-text-secondary"
                  >
                    Sub-task {idx + 1} Description (Markdown)
                  </label>
                  <textarea
                    id={descId}
                    rows="6"
                    value={subtask.description}
                    oninput={(e) =>
                      updateSubtask(idx, {
                        description: e.currentTarget.value,
                      })}
                    disabled={creating}
                    class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-xs/relaxed text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
                  ></textarea>
                </div>
              </div>
            {/if}
          </div>
        {/each}
      </div>
    </div>
  {:else}
    <div>
      <label
        for={draftTitleId}
        class="block text-ui-xs font-medium text-text-secondary"
      >
        Issue Title
      </label>
      <input
        id={draftTitleId}
        type="text"
        bind:value={draftTitle}
        disabled={creating}
        class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-sm text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
      />
    </div>

    <div>
      <label
        for={draftDescriptionId}
        class="block text-ui-xs font-medium text-text-secondary"
      >
        Issue Description (Markdown)
      </label>
      <textarea
        id={draftDescriptionId}
        rows="10"
        bind:value={draftDescription}
        disabled={creating}
        class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-xs/relaxed text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
      ></textarea>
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
