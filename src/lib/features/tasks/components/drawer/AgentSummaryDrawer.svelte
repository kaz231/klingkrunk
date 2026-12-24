<script module>
  export const EXIT_ENVELOPE_YES_NO = Object.freeze({
    YES: "yes",
    NO: "no",
  });
</script>

<script>
  import {
    ALERT_SIZE,
    ALERT_VARIANT,
    Alert,
    BADGE_SIZE,
    BADGE_VARIANT,
    Badge,
  } from "$lib/ui";
  import MarkdownContent from "../../../../MarkdownContent.svelte";
  import { statusLabel, stepStatusBadgeVariant } from "../../stepStatus.js";

  let { step, envelope = null } = $props();
</script>

<div
  class="flex shrink-0 flex-wrap items-center justify-between gap-ui-2 border-b border-border-subtle/80 bg-surface-canvas/40 px-ui-5 py-ui-3"
>
  <div class="flex min-w-0 items-center gap-ui-2">
    <Badge
      variant={stepStatusBadgeVariant(step?.status)}
      size={BADGE_SIZE.SM}
      class="gap-ui-1-5"
    >
      {statusLabel(step?.status)}
    </Badge>
    {#if step?.subtitle}
      <span class="truncate font-ui-mono text-ui-xs text-text-muted">
        {step.subtitle}
      </span>
    {/if}
  </div>

  {#if envelope}
    <Badge
      variant={envelope.code_was_modified === EXIT_ENVELOPE_YES_NO.YES
        ? BADGE_VARIANT.SUCCESS
        : BADGE_VARIANT.NEUTRAL}
      size={BADGE_SIZE.SM}
      data-testid="agent-summary-code-modified"
    >
      Code modified: {envelope.code_was_modified === EXIT_ENVELOPE_YES_NO.YES
        ? "Yes"
        : "No"}
    </Badge>
  {/if}
</div>

<div
  data-testid="agent-summary-content"
  class="min-h-0 flex-1 space-y-ui-4 overflow-auto bg-surface-canvas p-ui-5"
>
  {#if envelope}
    {#if envelope.requires_approval === EXIT_ENVELOPE_YES_NO.YES && envelope.approval_request}
      <Alert
        variant={ALERT_VARIANT.WARNING}
        size={ALERT_SIZE.SM}
        data-testid="agent-summary-approval-request"
      >
        {envelope.approval_request}
      </Alert>
    {/if}
    {#if envelope.summary?.trim()}
      <MarkdownContent content={envelope.summary} />
    {:else}
      <p class="text-ui-xs text-text-subtle">No summary provided.</p>
    {/if}
  {:else}
    <p class="text-ui-xs text-text-subtle">
      Summary will appear once the coding agent returns its JSON exit envelope.
    </p>
  {/if}
</div>
