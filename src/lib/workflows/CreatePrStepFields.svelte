<script>
  import {
    agentSupportsEffort,
    buildAgentModelOptions,
    CLAUDE_EFFORTS,
    formatAgentLabel,
    isCodingAgentWithModels,
    LOCAL_LLM_AGENT,
  } from "../codingAgents.js";
  import { insertAtCursor } from "./insertAtCursor.js";
  import {
    CREATE_PR_PLACEHOLDERS,
    DEFAULT_CUSTOM_PR_TEMPLATE,
    DEFAULT_LOCAL_MODEL_ID,
    DEFAULT_PR_PROMPT,
  } from "./stepSchema.js";

  let {
    step,
    detectedAgents = [],
    llmModels = [],
    agentModels = {},
    prTemplates = [],
    remoteBranches = [],
    onUpdate,
  } = $props();

  let selectedLocalModel = $derived(
    llmModels.find((m) => m.id === step.model) ?? llmModels[0] ?? null,
  );
  let showCodingAgentModels = $derived(isCodingAgentWithModels(step.agent));
  let showEffort = $derived(agentSupportsEffort(step.agent));
  let codingModelOptions = $derived(
    buildAgentModelOptions(step.agent, agentModels, step.model),
  );
  let customTemplateEl = $state(null);

  function handleAgentChange(agent) {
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

<div class="grid gap-3 sm:grid-cols-3">
  <div>
    <label
      for="wf-pr-label-{step.localKey}"
      class="block text-xs font-medium text-slate-300"
    >
      Step Label <span class="text-slate-500">(optional)</span>
    </label>
    <input
      id="wf-pr-label-{step.localKey}"
      type="text"
      value={step.label}
      oninput={(e) => onUpdate({ label: e.currentTarget.value })}
      placeholder="e.g. Open Pull Request"
      class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
    />
  </div>

  <div>
    <label
      for="wf-pr-base-{step.localKey}"
      class="block text-xs font-medium text-slate-300"
    >
      Base Branch
    </label>
    <select
      id="wf-pr-base-{step.localKey}"
      value={step.baseBranch}
      onchange={(e) => onUpdate({ baseBranch: e.currentTarget.value })}
      class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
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
      class="block text-xs font-medium text-slate-300"
    >
      PR State
    </label>
    <select
      id="wf-pr-state-{step.localKey}"
      value={step.draft ? "draft" : "open"}
      onchange={(e) => onUpdate({ draft: e.currentTarget.value === "draft" })}
      class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
    >
      <option value="open">Open</option>
      <option value="draft">Draft</option>
    </select>
  </div>
</div>

<div>
  <div class="flex items-center justify-between gap-2">
    <label
      for="wf-pr-template-select-{step.localKey}"
      class="block text-xs font-medium text-slate-300"
    >
      PR Template
    </label>
    {#if prTemplates.length === 0}
      <span
        class="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-300"
      >
        No PR template found in repository
      </span>
    {/if}
  </div>
  <select
    id="wf-pr-template-select-{step.localKey}"
    value={step.templatePath}
    onchange={(e) => onUpdate({ templatePath: e.currentTarget.value })}
    class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
  >
    {#each prTemplates as tmpl (tmpl.relative_path)}
      <option value={tmpl.relative_path}>Repo template: {tmpl.name}</option>
    {/each}
    <option value="">Custom template (with placeholders)</option>
  </select>
  {#if step.templatePath}
    <p class="mt-1 text-[11px] text-slate-400">
      AI will generate both the PR title and full description by filling out
      <span class="font-mono text-slate-300">{step.templatePath}</span>.
    </p>
  {/if}
</div>

{#if !step.templatePath}
  <div>
    <div class="flex flex-wrap items-center justify-between gap-2">
      <label
        for="wf-pr-tmpl-{step.localKey}"
        class="block text-xs font-medium text-slate-300"
      >
        Custom PR Description Template
      </label>
      <div class="flex flex-wrap items-center gap-1">
        {#each CREATE_PR_PLACEHOLDERS as token (token)}
          <button
            type="button"
            onclick={() =>
              insertAtCursor(
                customTemplateEl,
                step.customTemplate,
                token,
                (customTemplate) => onUpdate({ customTemplate }),
                { fallbackSeparator: "\n" },
              )}
            class="cursor-pointer rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono text-[10px] text-sky-300 transition hover:border-sky-500/60 hover:bg-slate-900"
          >
            {token}
          </button>
        {/each}
      </div>
    </div>
    <textarea
      bind:this={customTemplateEl}
      id="wf-pr-tmpl-{step.localKey}"
      rows="4"
      value={step.customTemplate}
      oninput={(e) => onUpdate({ customTemplate: e.currentTarget.value })}
      placeholder={DEFAULT_CUSTOM_PR_TEMPLATE}
      class="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
    ></textarea>
    <p class="mt-1 text-[11px] text-slate-400">
      AI generates <span class="font-mono text-slate-300">{"{title}"}</span>
      and
      <span class="font-mono text-slate-300">{"{summary}"}</span>; issue
      placeholders are filled from the task.
    </p>
  </div>
{/if}

<div>
  <label
    for="wf-pr-agent-{step.localKey}"
    class="block text-xs font-medium text-slate-300"
  >
    Agent / LLM
  </label>
  <select
    id="wf-pr-agent-{step.localKey}"
    value={step.agent}
    onchange={(e) => handleAgentChange(e.currentTarget.value)}
    class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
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
  <div class="grid gap-3 sm:grid-cols-2">
    <div>
      <label
        for="wf-pr-local-model-{step.localKey}"
        class="block text-xs font-medium text-slate-300"
      >
        Local Model
      </label>
      <select
        id="wf-pr-local-model-{step.localKey}"
        value={step.model}
        onchange={(e) => onUpdate({ model: e.currentTarget.value })}
        class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
      >
        {#each llmModels as m (m.id)}
          <option value={m.id}>
            {m.name}
            {m.status === "installed" ? "" : "(not downloaded)"}
          </option>
        {/each}
      </select>
      {#if selectedLocalModel && selectedLocalModel.status !== "installed"}
        <p class="mt-1 text-[11px] text-amber-300">
          Model not downloaded yet. Download it in Settings &gt; LLMs before
          running.
        </p>
      {/if}
    </div>
  </div>
{:else if showCodingAgentModels}
  <div class="grid gap-3 sm:grid-cols-2">
    <div>
      <label
        for="wf-pr-claude-model-{step.localKey}"
        class="block text-xs font-medium text-slate-300"
      >
        Model
      </label>
      <select
        id="wf-pr-claude-model-{step.localKey}"
        value={step.model}
        onchange={(e) => onUpdate({ model: e.currentTarget.value })}
        class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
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
          class="block text-xs font-medium text-slate-300"
        >
          Effort
        </label>
        <select
          id="wf-pr-claude-effort-{step.localKey}"
          value={step.effort}
          onchange={(e) => onUpdate({ effort: e.currentTarget.value })}
          class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
        >
          {#each CLAUDE_EFFORTS as opt (opt.value)}
            <option value={opt.value}>{opt.label}</option>
          {/each}
        </select>
      </div>
    {/if}
  </div>
{/if}

<div>
  <div class="flex items-center justify-between gap-2">
    <label
      for="wf-pr-prompt-{step.localKey}"
      class="block text-xs font-medium text-slate-300"
    >
      PR Generation Prompt
    </label>
    <button
      type="button"
      onclick={() => onUpdate({ prompt: DEFAULT_PR_PROMPT })}
      class="cursor-pointer text-[11px] text-sky-400 hover:underline"
    >
      Reset to default
    </button>
  </div>
  <textarea
    id="wf-pr-prompt-{step.localKey}"
    rows="3"
    value={step.prompt}
    oninput={(e) => onUpdate({ prompt: e.currentTarget.value })}
    placeholder={DEFAULT_PR_PROMPT}
    class="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
  ></textarea>
  <p class="mt-1 text-[11px] text-slate-400">
    Automatically includes <span class="font-mono text-slate-300">git log</span>
    against base branch and issue title &amp; description.
  </p>
</div>
