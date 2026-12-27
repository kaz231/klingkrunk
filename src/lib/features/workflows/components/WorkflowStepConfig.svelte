<script lang="ts">
  import {
    BADGE_SIZE,
    BADGE_VARIANT,
    Badge,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    Button,
  } from "$lib/ui";
  import type { BlackboardTreeNode } from "../blackboardContext.js";
  import {
    getStepDefinition,
    isScriptStepType,
    summarizeWorkflowStep,
  } from "../steps/index.js";
  import type {
    JsScriptStepDraft,
    MakefileStepDraft,
    ScriptStepDraft,
    WorkflowProjectLike,
    WorkflowStepAny,
    WorkflowStepContext,
  } from "../types.js";
  import type { StepPatch } from "../workflowGraph.js";
  import ScriptRetryLimitField from "./ScriptRetryLimitField.svelte";

  interface Props {
    step: WorkflowStepAny;
    index?: number;
    total?: number;
    isSubWorkflow?: boolean;
    blackboardTree?: BlackboardTreeNode[];
    project?: WorkflowProjectLike;
    context?: WorkflowStepContext;
    onUpdate?: (patch: StepPatch) => void;
    onMove?: (delta: number) => void;
    onRemove?: () => void;
  }

  let {
    step,
    index = 0,
    total = 0,
    isSubWorkflow = false,
    blackboardTree = [],
    project = null,
    context = {},
    onUpdate,
    onMove,
    onRemove,
  }: Props = $props();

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
    {#key step.localKey}
      <StepFields
        {step}
        {blackboardTree}
        {...fieldProps}
        onUpdate={(patch: StepPatch) => onUpdate?.(patch)}
      />
    {/key}

    {#if !isSubWorkflow && isScriptStepType(step?.stepType)}
      <ScriptRetryLimitField
        step={step as ScriptStepDraft | JsScriptStepDraft | MakefileStepDraft}
        {onUpdate}
      />
    {/if}
  </div>
</div>
