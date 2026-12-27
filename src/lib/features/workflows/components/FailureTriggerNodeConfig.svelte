<script lang="ts">
  import {
    BADGE_SIZE,
    BADGE_VARIANT,
    Badge,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    Button,
  } from "$lib/ui";
  import type {
    JsScriptStepDraft,
    MakefileStepDraft,
    ScriptStepDraft,
  } from "../types.js";
  import ScriptRetryLimitField from "./ScriptRetryLimitField.svelte";

  type RetryableStep = ScriptStepDraft | JsScriptStepDraft | MakefileStepDraft;

  interface Props {
    step: RetryableStep;
    subStepCount?: number;
    onUpdateStep?: (patch: { retryLimit: string }) => void;
    onRemoveSubWorkflow?: () => void;
    onAddFailureStep?: () => void;
  }

  let {
    step,
    subStepCount = 0,
    onUpdateStep,
    onRemoveSubWorkflow,
    onAddFailureStep,
  }: Props = $props();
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
