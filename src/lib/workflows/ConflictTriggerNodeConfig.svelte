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

  let { subStepCount = 0, onRemoveSubWorkflow, onAddConflictStep } = $props();
</script>

<div class="space-y-ui-4">
  <div
    class="flex items-center justify-between gap-ui-2 border-b border-border-subtle pb-ui-3"
  >
    <Badge variant={BADGE_VARIANT.WARNING} size={BADGE_SIZE.SM}>
      Auto-generated on Conflict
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
    Runs once per commit when merge conflicts are detected on the open PR, and
    ends with an automatic mergeability check step.
  </p>

  <div
    class="space-y-ui-2 rounded-ui-lg border border-border-subtle bg-surface-subtle p-ui-3"
  >
    <p class="text-caption font-medium text-text-secondary">
      Conflict context placeholder
    </p>
    <div class="flex flex-wrap gap-ui-1-5">
      {#each schema.CONFLICT_SUB_WORKFLOW_PLACEHOLDERS as token (token)}
        <code
          class="rounded-ui-sm bg-surface-canvas px-ui-1-5 py-0.5 font-ui-mono text-caption text-status-warning-text"
        >
          {token}
        </code>
      {/each}
    </div>
    <p class="text-caption text-text-muted">
      Use
      <code class="font-ui-mono text-status-warning-text">
        {schema.CONFLICT_CONTEXT_PLACEHOLDER}
      </code>
      in AI Agent prompts and step templates to insert the target branch and PR metadata.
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
      onclick={() => onAddConflictStep?.()}
    >
      + Add Conflict Step
    </Button>
  </div>
</div>
