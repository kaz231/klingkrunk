<script lang="ts">
  import type { LlmModelInfo } from "$lib/features/connectors";
  import { Button, BUTTON_SIZE, BUTTON_VARIANT } from "$lib/ui";
  import {
    agentSupportsEffort,
    buildAgentModelOptions,
    formatAgentLabel,
    getEffortOptionsForAgent,
    isCodingAgentWithModels,
    LOCAL_LLM_AGENT,
    type DynamicModelsByAgent,
  } from "$lib/shared/utils/codingAgents.js";
  import type { BlackboardTreeNode } from "../blackboardContext.js";
  import {
    DEFAULT_LOCAL_MODEL_ID,
    DEFAULT_UPDATE_PR_DESCRIPTION_PROMPT,
  } from "../stepSchema.js";
  import type {
    DetectedCodingAgent,
    UpdatePrDescriptionStepDraft,
  } from "../types.js";
  import AddContextButton from "./AddContextButton.svelte";
  import PlaceholderWarning from "./PlaceholderWarning.svelte";

  interface Props {
    step: UpdatePrDescriptionStepDraft;
    blackboardTree?: BlackboardTreeNode[];
    projectId?: number | null;
    detectedAgents?: DetectedCodingAgent[];
    llmModels?: LlmModelInfo[];
    agentModels?: DynamicModelsByAgent;
    remoteBranches?: string[];
    onUpdate: (patch: Partial<UpdatePrDescriptionStepDraft>) => void;
  }

  let {
    step,
    blackboardTree = [],
    projectId = null,
    detectedAgents = [],
    llmModels = [],
    agentModels = {},
    remoteBranches = [],
    onUpdate,
  }: Props = $props();

  let selectedLocalModel = $derived(
    llmModels.find((m) => m.id === step.model) ?? llmModels[0] ?? null,
  );
  let showCodingAgentModels = $derived(isCodingAgentWithModels(step.agent));
  let showEffort = $derived(agentSupportsEffort(step.agent));
  let codingModelOptions = $derived(
    buildAgentModelOptions(step.agent, agentModels, step.model),
  );
  let effortOptions = $derived(getEffortOptionsForAgent(step.agent));

  function handleAgentChange(agent: string) {
    if (agent === LOCAL_LLM_AGENT) {
      onUpdate({
        agent,
        model: llmModels[0]?.id ?? DEFAULT_LOCAL_MODEL_ID,
        effort: "",
      });
    } else {
      onUpdate({ agent, model: "", effort: "" });
    }
  }
</script>

<div class="grid gap-ui-3 sm:grid-cols-2">
  <div>
    <label
      for="wf-step-label-{step.localKey}"
      class="block text-ui-xs font-medium text-text-secondary"
    >
      Step Label <span class="text-text-subtle">(optional)</span>
    </label>
    <input
      id="wf-step-label-{step.localKey}"
      type="text"
      value={step.label}
      oninput={(e) => onUpdate({ label: e.currentTarget.value })}
      placeholder="e.g. Update PR Description"
      class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary placeholder-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
    />
  </div>

  <div>
    <label
      for="wf-upd-pr-base-{step.localKey}"
      class="block text-ui-xs font-medium text-text-secondary"
    >
      Base Branch <span class="text-text-subtle">(optional)</span>
    </label>
    <select
      id="wf-upd-pr-base-{step.localKey}"
      value={step.baseBranch}
      onchange={(e) => onUpdate({ baseBranch: e.currentTarget.value })}
      class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-xs text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
    >
      <option value="">Use linked PR base branch</option>
      {#if step.baseBranch && !remoteBranches.includes(step.baseBranch)}
        <option value={step.baseBranch}>{step.baseBranch}</option>
      {/if}
      {#each remoteBranches as branch (branch)}
        <option value={branch}>{branch}</option>
      {/each}
    </select>
  </div>
</div>

<div>
  <label
    for="wf-upd-pr-agent-{step.localKey}"
    class="block text-ui-xs font-medium text-text-secondary"
  >
    Agent / LLM
  </label>
  <select
    id="wf-upd-pr-agent-{step.localKey}"
    value={step.agent}
    onchange={(e) => handleAgentChange(e.currentTarget.value)}
    class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
  >
    <option value={LOCAL_LLM_AGENT}>Local LLM (in-app)</option>
    {#each detectedAgents as ag (ag.id)}
      <option value={ag.id}>{ag.name}</option>
    {/each}
    {#if step.agent && step.agent !== LOCAL_LLM_AGENT && !detectedAgents.some((a) => a.id === step.agent)}
      <option value={step.agent}>
        {formatAgentLabel(step.agent)} (not detected)
      </option>
    {/if}
  </select>
</div>

{#if step.agent === LOCAL_LLM_AGENT}
  <div class="grid gap-ui-3 sm:grid-cols-2">
    <div>
      <label
        for="wf-upd-pr-local-model-{step.localKey}"
        class="block text-ui-xs font-medium text-text-secondary"
      >
        Local Model
      </label>
      <select
        id="wf-upd-pr-local-model-{step.localKey}"
        value={step.model}
        onchange={(e) => onUpdate({ model: e.currentTarget.value })}
        class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
      >
        {#each llmModels as m (m.id)}
          <option value={m.id}>
            {m.name}
            {m.status === "installed" ? "" : "(not downloaded)"}
          </option>
        {/each}
      </select>
      {#if selectedLocalModel && selectedLocalModel.status !== "installed"}
        <p class="mt-ui-1 text-caption text-status-warning-text">
          Model not downloaded yet. Download it in Settings &gt; LLMs before
          running.
        </p>
      {/if}
    </div>
  </div>
{:else if showCodingAgentModels}
  <div class="grid gap-ui-3 sm:grid-cols-2">
    <div>
      <label
        for="wf-upd-pr-coding-model-{step.localKey}"
        class="block text-ui-xs font-medium text-text-secondary"
      >
        Model
      </label>
      <select
        id="wf-upd-pr-coding-model-{step.localKey}"
        value={step.model}
        onchange={(e) => onUpdate({ model: e.currentTarget.value })}
        class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
      >
        {#each codingModelOptions as opt (opt.value)}
          <option value={opt.value}>{opt.label}</option>
        {/each}
      </select>
    </div>

    {#if showEffort}
      <div>
        <label
          for="wf-upd-pr-coding-effort-{step.localKey}"
          class="block text-ui-xs font-medium text-text-secondary"
        >
          Effort
        </label>
        <select
          id="wf-upd-pr-coding-effort-{step.localKey}"
          value={step.effort}
          onchange={(e) => onUpdate({ effort: e.currentTarget.value })}
          class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
        >
          {#each effortOptions as opt (opt.value)}
            <option value={opt.value}>{opt.label}</option>
          {/each}
        </select>
      </div>
    {/if}
  </div>
{/if}

<div>
  <div class="flex items-center justify-between gap-ui-2">
    <label
      for="wf-upd-pr-prompt-{step.localKey}"
      class="block text-ui-xs font-medium text-text-secondary"
    >
      Update Instructions Prompt
    </label>
    <div class="flex items-center gap-ui-1">
      <AddContextButton
        tree={blackboardTree}
        {projectId}
        value={step.prompt}
        onAppend={(prompt) => onUpdate({ prompt })}
      />
      <Button
        variant={BUTTON_VARIANT.GHOST}
        size={BUTTON_SIZE.SM}
        onclick={() =>
          onUpdate({ prompt: DEFAULT_UPDATE_PR_DESCRIPTION_PROMPT })}
        class="px-ui-1-5 py-ui-1 text-caption text-accent-hover hover:underline"
      >
        Reset to default
      </Button>
    </div>
  </div>
  <textarea
    id="wf-upd-pr-prompt-{step.localKey}"
    rows="3"
    value={step.prompt}
    oninput={(e) => onUpdate({ prompt: e.currentTarget.value })}
    placeholder={DEFAULT_UPDATE_PR_DESCRIPTION_PROMPT}
    class="mt-ui-1-5 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
  ></textarea>
  <PlaceholderWarning value={step.prompt} tree={blackboardTree} />
  <p class="mt-ui-1 text-caption text-text-muted">
    Automatically collects the current PR description, recent commits, and
    branch diff, then updates the linked GitHub PR description without
    confirmation.
  </p>
</div>
