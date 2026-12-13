<script>
  import {
    BADGE_SIZE,
    BADGE_VARIANT,
    Badge,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    Button,
  } from "$lib/ui";
  import * as schema from "./stepSchema.js";

  let { subStepCount = 0, onRemoveSubWorkflow, onAddMergedStep } = $props();
</script>

<div class="space-y-ui-4">
  <div
    class="flex items-center justify-between gap-ui-2 border-b border-border-subtle pb-ui-3"
  >
    <Badge variant={BADGE_VARIANT.SUCCESS} size={BADGE_SIZE.SM}>
      Auto-generated on Merge
    </Badge>
    <Button
      variant={BUTTON_VARIANT.DANGER}
      size={BUTTON_SIZE.SM}
      onclick={() => onRemoveSubWorkflow?.()}
    >
      Remove Sub-Workflow
    </Button>
  </div>

  <p class="text-ui-xs text-text-muted">
    Runs once when the tracked pull request merges. Supports Issue Update, Slack
    Notification, Script, and AI Agent steps.
  </p>

  <div
    class="space-y-ui-2 rounded-ui-lg border border-border-subtle bg-surface-subtle p-ui-3"
  >
    <p class="text-caption font-medium text-text-secondary">
      Merged PR placeholders
    </p>
    <div class="flex flex-wrap gap-ui-1-5">
      {#each schema.MERGED_SUB_WORKFLOW_PLACEHOLDERS as token (token)}
        <code
          class="rounded-ui-sm bg-surface-canvas px-ui-1-5 py-0.5 font-ui-mono text-caption text-status-success-text"
        >
          {token}
        </code>
      {/each}
    </div>
    <p class="text-caption text-text-muted">
      Use these placeholders in Slack messages, scripts, or AI Agent prompts to
      reference the merged pull request.
    </p>
  </div>

  <div class="flex items-center justify-between gap-ui-2">
    <span class="text-ui-xs text-text-secondary">
      {subStepCount}
      {subStepCount === 1 ? "sub-step" : "sub-steps"} configured
    </span>
    <Button
      variant={BUTTON_VARIANT.PRIMARY}
      size={BUTTON_SIZE.SM}
      onclick={() => onAddMergedStep?.()}
    >
      + Add Merged Step
    </Button>
  </div>
</div>
