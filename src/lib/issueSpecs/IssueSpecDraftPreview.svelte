<script>
  import { Button, BUTTON_SIZE, BUTTON_VARIANT } from "$lib/ui";

  const uid = $props.id();
  const draftTitleId = `${uid}-title`;
  const draftDescriptionId = `${uid}-description`;
  const regenFeedbackId = `${uid}-regen-feedback`;

  let {
    draftTitle = $bindable(""),
    draftDescription = $bindable(""),
    regenFeedback = $bindable(""),
    creating = false,
    mcpBlocked = false,
    onRegenerate,
    onDiscard,
    onApprove,
  } = $props();
</script>

<section
  aria-label="Issue Draft Preview"
  class="space-y-ui-4 rounded-ui-xl border border-border-default bg-surface-subtle p-ui-5"
>
  <div class="flex items-center justify-between gap-ui-2">
    <h3 class="text-ui-sm font-semibold text-text-strong">Draft Preview</h3>
    <span class="text-caption text-text-muted">
      Review and edit before creating
    </span>
  </div>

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
      disabled={creating || mcpBlocked || !draftTitle.trim()}
    >
      {creating ? "Creating Issue..." : "Approve & Create Issue"}
    </Button>
  </div>
</section>
