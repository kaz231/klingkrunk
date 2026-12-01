<script>
  import javascriptIconUrl from "../../assets/javascript.svg";
  import {
    createWorkflowStep,
    getJsAddButtons,
    moveStepInList,
    REVIEW_SUB_WORKFLOW_PLACEHOLDERS,
    SUB_WORKFLOW_ADD_STEP_BUTTONS,
  } from "./stepSchema.js";
  import WorkflowStepCard from "./WorkflowStepCard.svelte";

  let {
    localKey,
    subSteps = [],
    project = null,
    context = {},
    onChange,
  } = $props();

  let jsTech = $derived(context.techInfo?.javascript ?? null);
  let jsAddButtons = $derived(getJsAddButtons(jsTech));

  function addSubStep(type) {
    onChange?.([...subSteps, createWorkflowStep(type, context)]);
  }

  function updateSubStep(index, patch) {
    onChange?.(subSteps.map((s, i) => (i === index ? { ...s, ...patch } : s)));
  }

  function moveSubStep(index, delta) {
    onChange?.(moveStepInList(subSteps, index, delta));
  }

  function removeSubStep(index) {
    onChange?.(subSteps.filter((_, i) => i !== index));
  }
</script>

<div
  data-testid="review-sub-workflow-editor"
  data-parent-local-key={localKey}
  class="relative mt-3 ml-4 pl-5 before:absolute before:top-0 before:bottom-4 before:left-1.5 before:w-px before:bg-teal-500/35"
>
  <div
    class="rounded-xl border border-teal-500/30 bg-slate-950/60 p-4 space-y-3.5"
  >
    <div class="flex flex-wrap items-start justify-between gap-2">
      <div>
        <div class="flex items-center gap-2">
          <span
            class="rounded border border-teal-500/40 bg-teal-500/15 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-teal-300 uppercase"
          >
            PR Review Sub-Workflow
          </span>
          <span class="text-xs font-medium text-slate-200">
            {subSteps.length === 0
              ? "Not configured"
              : `${subSteps.length} ${subSteps.length === 1 ? "step" : "steps"}`}
          </span>
        </div>
        <p class="mt-1 text-[11px] text-slate-400">
          Runs a new horizontal branch whenever a reviewer submits comments or
          requests changes on the open PR.
        </p>
      </div>
    </div>

    <div
      class="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-800/80 bg-slate-900/50 px-3 py-2 text-[11px] text-slate-400"
    >
      <span class="font-medium text-slate-300">Review placeholders:</span>
      {#each REVIEW_SUB_WORKFLOW_PLACEHOLDERS as token (token)}
        <code
          class="rounded bg-slate-950 px-1.5 py-0.5 font-mono text-[10px] text-teal-300"
        >
          {token}
        </code>
      {/each}
    </div>

    {#if subSteps.length > 0}
      <ol
        class="relative space-y-3 before:absolute before:top-4 before:bottom-4 before:left-4 before:w-px before:bg-teal-500/30"
      >
        <li class="relative pl-11">
          <span
            class="absolute top-3 left-0 flex h-8 w-8 items-center justify-center rounded-full border border-teal-500/40 bg-slate-950 text-[11px] font-bold text-teal-300"
            aria-hidden="true"
          >
            R
          </span>
          <div
            class="rounded-xl border border-teal-500/25 bg-teal-500/5 px-4 py-3"
          >
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-xs font-semibold text-white">
                PR Review Trigger
              </span>
              <span
                class="rounded-full border border-teal-500/30 bg-teal-500/10 px-2 py-0.5 text-[10px] font-medium text-teal-300"
              >
                Auto-generated First Step
              </span>
            </div>
            <p class="mt-1 text-[11px] text-slate-400">
              Captures review type (<code class="text-slate-300">comments</code>
              or <code class="text-slate-300">request changes</code>), comment
              count, and full review comments.
            </p>
          </div>
        </li>

        {#each subSteps as subStep, idx (subStep.localKey)}
          <WorkflowStepCard
            step={subStep}
            index={idx}
            totalSteps={subSteps.length}
            {project}
            {context}
            isSubWorkflow={true}
            stepBadge={`R${idx + 1}`}
            onUpdate={(patch) => updateSubStep(idx, patch)}
            onMove={(delta) => moveSubStep(idx, delta)}
            onRemove={() => removeSubStep(idx)}
          />
        {/each}
      </ol>
    {/if}

    <div class="flex flex-wrap items-center gap-2 pt-1">
      {#each SUB_WORKFLOW_ADD_STEP_BUTTONS as btn (btn.type)}
        <button
          type="button"
          data-testid="add-sub-workflow-step-{btn.type}"
          onclick={() => addSubStep(btn.type)}
          class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-dashed px-2.5 py-1.5 text-[11px] font-medium transition {btn.buttonClass}"
        >
          <span aria-hidden="true">+</span>
          <span>{btn.label}</span>
        </button>
      {/each}
      {#each jsAddButtons as btn (btn.type)}
        <button
          type="button"
          data-testid="add-sub-workflow-step-{btn.type}"
          onclick={() => addSubStep(btn.type)}
          class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-dashed border-yellow-500/40 bg-yellow-500/5 px-2.5 py-1.5 text-[11px] font-medium text-yellow-300 transition hover:border-yellow-400/70 hover:bg-yellow-500/10"
        >
          <img src={javascriptIconUrl} alt="" class="h-3 w-3 shrink-0" />
          <span>{btn.label}</span>
        </button>
      {/each}
    </div>
  </div>
</div>
