<script lang="ts">
  import {
    BADGE_SIZE,
    BADGE_VARIANT,
    Badge,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    Button,
  } from "$lib/ui";

  interface Props {
    subStepCount?: number;
    onRemoveSubWorkflow?: () => void;
    onAddReviewStep?: () => void;
  }

  let {
    subStepCount = 0,
    onRemoveSubWorkflow,
    onAddReviewStep,
  }: Props = $props();
</script>

<div class="space-y-ui-4">
  <div
    class="flex items-center justify-between gap-ui-2 border-b border-border-subtle pb-ui-3"
  >
    <Badge variant={BADGE_VARIANT.INFO} size={BADGE_SIZE.SM}>
      Auto-generated First Step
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
    Runs a new horizontal branch whenever a reviewer submits comments or
    requests changes on the open PR.
  </p>

  <div class="flex items-center justify-between gap-ui-2">
    <span class="text-ui-xs text-text-secondary">
      {subStepCount}
      {subStepCount === 1 ? "sub-step" : "sub-steps"} configured
    </span>
    <Button
      variant={BUTTON_VARIANT.PRIMARY}
      size={BUTTON_SIZE.SM}
      onclick={() => onAddReviewStep?.()}
    >
      + Add Review Step
    </Button>
  </div>
</div>
