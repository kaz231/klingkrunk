<script>
  import {
    BADGE_SIZE,
    BADGE_VARIANT,
    Badge,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    Button,
  } from "$lib/ui";
  import { getStepDefinition, summarizeWorkflowStep } from "./steps/index.js";

  let {
    step,
    index = 0,
    total = 0,
    project = null,
    context = {},
    subWorkflowPlaceholders = [],
    onUpdate,
    onMove,
    onRemove,
  } = $props();

  let stepDef = $derived(getStepDefinition(step?.stepType));
  let summary = $derived(summarizeWorkflowStep(step, { project, context }));
  let StepFields = $derived(stepDef.FieldsComponent);
  let fieldProps = $derived(stepDef.getFieldProps?.(context, project) ?? {});
</script>

<div class="space-y-ui-4">
  <div
    class="flex flex-wrap items-center justify-between gap-ui-2 border-b border-border-subtle pb-ui-3"
  >
    <div class="flex flex-wrap items-center gap-ui-2">
      <Badge variant={summary.badgeVariant} size={BADGE_SIZE.SM}>
        {summary.typeLabel}
      </Badge>
      {#if summary.warning}
        <Badge variant={BADGE_VARIANT.WARNING} size={BADGE_SIZE.XS}>
          {summary.warning}
        </Badge>
      {/if}
    </div>

    <div class="flex items-center gap-ui-1">
      <Button
        variant={BUTTON_VARIANT.SECONDARY}
        size={BUTTON_SIZE.SM}
        disabled={index === 0}
        aria-label="Move step up"
        title="Move step up"
        onclick={() => onMove?.(-1)}
      >
        ↑
      </Button>
      <Button
        variant={BUTTON_VARIANT.SECONDARY}
        size={BUTTON_SIZE.SM}
        disabled={index === total - 1}
        aria-label="Move step down"
        title="Move step down"
        onclick={() => onMove?.(1)}
      >
        ↓
      </Button>
      <Button
        variant={BUTTON_VARIANT.DANGER}
        size={BUTTON_SIZE.SM}
        aria-label="Remove step"
        title="Remove step"
        onclick={() => onRemove?.()}
      >
        Remove
      </Button>
    </div>
  </div>

  <div class="space-y-ui-3">
    {#if subWorkflowPlaceholders.length > 0}
      <div
        class="flex flex-wrap items-center gap-ui-1-5 rounded-ui-lg border border-status-warning-border bg-status-warning-subtle px-ui-3 py-ui-2"
      >
        <span class="text-caption font-medium text-status-warning-text">
          Conflict placeholders:
        </span>
        {#each subWorkflowPlaceholders as token (token)}
          <code
            class="rounded-ui-sm bg-surface-canvas px-ui-1-5 py-0.5 font-ui-mono text-caption text-status-warning-text"
          >
            {token}
          </code>
        {/each}
      </div>
    {/if}
    {#key step.localKey}
      <StepFields
        {step}
        {...fieldProps}
        onUpdate={(patch) => onUpdate?.(patch)}
      />
    {/key}
  </div>
</div>
