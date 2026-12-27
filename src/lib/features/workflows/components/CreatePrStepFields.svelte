<script lang="ts">
  import type { LlmModelInfo } from "$lib/features/connectors";
  import type { PrTemplateInfo } from "$lib/features/projects";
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
    DEFAULT_CUSTOM_PR_TEMPLATE,
    DEFAULT_LOCAL_MODEL_ID,
    DEFAULT_PR_PROMPT,
  } from "../stepSchema.js";
  import type { CreatePrStepDraft, DetectedCodingAgent } from "../types.js";
  import AddContextButton from "./AddContextButton.svelte";
  import PlaceholderWarning from "./PlaceholderWarning.svelte";

  interface Props {
    step: CreatePrStepDraft;
    blackboardTree?: BlackboardTreeNode[];
    projectId?: number | null;
    detectedAgents?: DetectedCodingAgent[];
    llmModels?: LlmModelInfo[];
    agentModels?: DynamicModelsByAgent;
    prTemplates?: PrTemplateInfo[];
    remoteBranches?: string[];
    onUpdate: (patch: Partial<CreatePrStepDraft>) => void;
  }

  let {
    step,
    blackboardTree = [],
    projectId = null,
    detectedAgents = [],
    llmModels = [],
    agentModels = {},
    prTemplates = [],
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

<div class="grid gap-ui-3 sm:grid-cols-3">
  <div>
    <label
      for="wf-pr-label-{step.localKey}"
      class="block text-ui-xs font-medium text-text-secondary"
    >
      Step Label <span class="text-text-subtle">(optional)</span>
    </label>
    <input
      id="wf-pr-label-{step.localKey}"
      type="text"
      value={step.label}
      oninput={(e) => onUpdate({ label: e.currentTarget.value })}
      placeholder="e.g. Open Pull Request"
      class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
    />
  </div>

  <div>
    <label
      for="wf-pr-base-{step.localKey}"
      class="block text-ui-xs font-medium text-text-secondary"
    >
      Base Branch
    </label>
    <select
      id="wf-pr-base-{step.localKey}"
      value={step.baseBranch}
      onchange={(e) => onUpdate({ baseBranch: e.currentTarget.value })}
      class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-xs text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
    >
      {#if step.baseBranch && !remoteBranches.includes(step.baseBranch)}
        <option value={step.baseBranch}>{step.baseBranch}</option>
      {/if}
      {#if remoteBranches.length === 0 && !step.baseBranch}
        <option value="main">main</option>
        <option value="master">master</option>
      {/if}
      {#each remoteBranches as branch (branch)}
        <option value={branch}>{branch}</option>
      {/each}
    </select>
  </div>

  <div>
    <label
      for="wf-pr-state-{step.localKey}"
      class="block text-ui-xs font-medium text-text-secondary"
    >
      PR State
    </label>
    <select
      id="wf-pr-state-{step.localKey}"
      value={step.draft ? "draft" : "open"}
      onchange={(e) => onUpdate({ draft: e.currentTarget.value === "draft" })}
      class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
    >
      <option value="open">Open</option>
      <option value="draft">Draft</option>
    </select>
  </div>
</div>

<div>
  <div class="flex items-center justify-between gap-ui-2">
    <label
      for="wf-pr-template-select-{step.localKey}"
      class="block text-ui-xs font-medium text-text-secondary"
    >
      PR Template
    </label>
    {#if prTemplates.length === 0}
      <span
        class="rounded-ui-sm border border-status-warning-border bg-status-warning-subtle px-ui-2 py-0.5 text-caption font-medium text-status-warning-text"
      >
        No PR template found in repository
      </span>
    {/if}
  </div>
  <select
    id="wf-pr-template-select-{step.localKey}"
    value={step.templatePath}
    onchange={(e) => onUpdate({ templatePath: e.currentTarget.value })}
    class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
  >
    {#each prTemplates as tmpl (tmpl.relative_path)}
      <option value={tmpl.relative_path}>Repo template: {tmpl.name}</option>
    {/each}
    <option value="">Custom template (with placeholders)</option>
  </select>
  {#if step.templatePath}
    <p class="mt-ui-1 text-caption text-text-muted">
      AI will generate both the PR title and full description by filling out
      <span class="font-ui-mono text-text-secondary">{step.templatePath}</span>.
    </p>
  {/if}
</div>

{#if !step.templatePath}
  <div>
    <div class="flex flex-wrap items-center justify-between gap-ui-2">
      <label
        for="wf-pr-tmpl-{step.localKey}"
        class="block text-ui-xs font-medium text-text-secondary"
      >
        Custom PR Description Template
      </label>
      <AddContextButton
        tree={blackboardTree}
        {projectId}
        value={step.customTemplate}
        testId="add-context-pr-template"
        onAppend={(customTemplate) => onUpdate({ customTemplate })}
      />
    </div>
    <textarea
      id="wf-pr-tmpl-{step.localKey}"
      rows="4"
      value={step.customTemplate}
      oninput={(e) => onUpdate({ customTemplate: e.currentTarget.value })}
      placeholder={DEFAULT_CUSTOM_PR_TEMPLATE}
      class="mt-ui-1-5 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
    ></textarea>
    <PlaceholderWarning
      value={step.customTemplate}
      tree={blackboardTree}
      extraValidTokens={["title", "summary"]}
      testId="unresolved-placeholder-pr-template"
    />
    <p class="mt-ui-1 text-caption text-text-muted">
      AI generates <span class="font-ui-mono text-text-secondary">
        {"{title}"}
      </span>
      and
      <span class="font-ui-mono text-text-secondary">{"{summary}"}</span>.
    </p>
  </div>
{/if}

<div>
  <label
    for="wf-pr-agent-{step.localKey}"
    class="block text-ui-xs font-medium text-text-secondary"
  >
    Agent / LLM
  </label>
  <select
    id="wf-pr-agent-{step.localKey}"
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
        for="wf-pr-local-model-{step.localKey}"
        class="block text-ui-xs font-medium text-text-secondary"
      >
        Local Model
      </label>
      <select
        id="wf-pr-local-model-{step.localKey}"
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
        for="wf-pr-claude-model-{step.localKey}"
        class="block text-ui-xs font-medium text-text-secondary"
      >
        Model
      </label>
      <select
        id="wf-pr-claude-model-{step.localKey}"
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
          for="wf-pr-claude-effort-{step.localKey}"
          class="block text-ui-xs font-medium text-text-secondary"
        >
          Effort
        </label>
        <select
          id="wf-pr-claude-effort-{step.localKey}"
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
      for="wf-pr-prompt-{step.localKey}"
      class="block text-ui-xs font-medium text-text-secondary"
    >
      PR Generation Prompt
    </label>
    <div class="flex items-center gap-ui-1">
      <AddContextButton
        tree={blackboardTree}
        {projectId}
        value={step.prompt}
        testId="add-context-pr-prompt"
        onAppend={(prompt) => onUpdate({ prompt })}
      />
      <Button
        variant={BUTTON_VARIANT.GHOST}
        size={BUTTON_SIZE.SM}
        onclick={() => onUpdate({ prompt: DEFAULT_PR_PROMPT })}
        class="px-ui-1-5 py-ui-1 text-caption text-accent-hover hover:underline"
      >
        Reset to default
      </Button>
    </div>
  </div>
  <textarea
    id="wf-pr-prompt-{step.localKey}"
    rows="3"
    value={step.prompt}
    oninput={(e) => onUpdate({ prompt: e.currentTarget.value })}
    placeholder={DEFAULT_PR_PROMPT}
    class="mt-ui-1-5 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
  ></textarea>
  <PlaceholderWarning
    value={step.prompt}
    tree={blackboardTree}
    testId="unresolved-placeholder-pr-prompt"
  />
  <p class="mt-ui-1 text-caption text-text-muted">
    Automatically includes <span class="font-ui-mono text-text-secondary">
      git log
    </span>
    against base branch and issue title &amp; description.
  </p>
</div>
