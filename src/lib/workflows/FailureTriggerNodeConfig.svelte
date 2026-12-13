<script>
  import {
    BADGE_SIZE,
    BADGE_VARIANT,
    Badge,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    Button,
  } from "$lib/ui";
  import ScriptRetryLimitField from "./ScriptRetryLimitField.svelte";
  import * as schema from "./stepSchema.js";

  let {
    step,
    subStepCount = 0,
    onUpdateStep,
    onRemoveSubWorkflow,
    onAddFailureStep,
  } = $props();
</script>

<div class="space-y-ui-4">
  <div
    class="flex items-center justify-between gap-ui-2 border-b border-border-subtle pb-ui-3"
  >
    <Badge variant={BADGE_VARIANT.DANGER} size={BADGE_SIZE.SM}>
      Failure Recovery Loop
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
    Runs these recovery steps whenever this script fails, then automatically
    re-runs the script step up to the configured retry limit.
  </p>

  <ScriptRetryLimitField {step} onUpdate={onUpdateStep} />

  <div
    class="space-y-ui-2 rounded-ui-lg border border-border-subtle bg-surface-subtle p-ui-3"
  >
    <p class="text-caption font-medium text-text-secondary">
      Failure placeholders for AI Agent steps
    </p>
    <div class="flex flex-wrap gap-ui-1-5">
      {#each schema.FAILURE_SUB_WORKFLOW_PLACEHOLDERS as token (token)}
        <code
          class="rounded-ui-sm bg-surface-canvas px-ui-1-5 py-0.5 font-ui-mono text-caption text-status-danger-text"
        >
          {token}
        </code>
      {/each}
    </div>
  </div>

  <div class="flex items-center justify-between gap-ui-2">
    <span class="text-ui-xs text-text-secondary">
      {subStepCount}
      {subStepCount === 1 ? "sub-step" : "sub-steps"} configured
    </span>
    <Button
      variant={BUTTON_VARIANT.PRIMARY}
      size={BUTTON_SIZE.SM}
      onclick={() => onAddFailureStep?.()}
    >
      + Add Failure Step
    </Button>
  </div>
</div>
