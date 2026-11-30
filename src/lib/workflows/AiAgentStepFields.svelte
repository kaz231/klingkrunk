<script>
  import {
    agentSupportsEffort,
    agentSupportsSandbox,
    buildAgentModelOptions,
    CLAUDE_EFFORTS,
    formatAgentLabel,
    getPermissionModesForAgent,
    isCodingAgentWithModels,
    PERMISSION_MODE,
  } from "../codingAgents.js";
  import { insertAtCursor } from "./insertAtCursor.js";
  import { PROMPT_PLACEHOLDERS } from "./stepSchema.js";

  let { step, detectedAgents = [], agentModels = {}, onUpdate } = $props();

  let agentDetected = $derived(detectedAgents.some((a) => a.id === step.agent));
  let showAgentControls = $derived(isCodingAgentWithModels(step.agent));
  let showEffort = $derived(agentSupportsEffort(step.agent));
  let showSandbox = $derived(agentSupportsSandbox(step.agent));
  let modelOptions = $derived(
    buildAgentModelOptions(step.agent, agentModels, step.model),
  );
  let permissionModes = $derived(getPermissionModesForAgent(step.agent));
  let promptEl = $state(null);

  function handleAgentChange(agent) {
    onUpdate({
      agent,
      model: "",
      effort: "",
      permissionMode: PERMISSION_MODE.DEFAULT,
      sandbox: false,
    });
  }
</script>

<div class="grid gap-3 sm:grid-cols-2">
  <div>
    <label
      for="wf-step-label-{step.localKey}"
      class="block text-xs font-medium text-slate-300"
    >
      Label <span class="text-slate-500">(optional)</span>
    </label>
    <input
      id="wf-step-label-{step.localKey}"
      type="text"
      value={step.label}
      oninput={(e) => onUpdate({ label: e.currentTarget.value })}
      placeholder="e.g. Implement ticket"
      class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
    />
  </div>

  <div>
    <label
      for="wf-step-agent-{step.localKey}"
      class="block text-xs font-medium text-slate-300"
    >
      Coding Agent
    </label>
    {#if detectedAgents.length === 0 && !step.agent}
      <p
        class="mt-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300"
      >
        No supported coding agents detected (e.g. Claude Code, Antigravity).
      </p>
    {:else}
      <select
        id="wf-step-agent-{step.localKey}"
        value={step.agent}
        onchange={(e) => handleAgentChange(e.currentTarget.value)}
        class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
      >
        {#if !step.agent}
          <option value="">Select coding agent...</option>
        {/if}
        {#each detectedAgents as ag (ag.id)}
          <option value={ag.id}>{ag.name}</option>
        {/each}
        {#if step.agent && !agentDetected}
          <option value={step.agent}>
            {formatAgentLabel(step.agent)} (not detected)
          </option>
        {/if}
      </select>
    {/if}
  </div>
</div>

{#if showAgentControls}
  <div class="grid gap-3 {showEffort ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}">
    <div>
      <label
        for="wf-step-model-{step.localKey}"
        class="block text-xs font-medium text-slate-300"
      >
        Model
      </label>
      <select
        id="wf-step-model-{step.localKey}"
        value={step.model}
        onchange={(e) => onUpdate({ model: e.currentTarget.value })}
        class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
      >
        {#each modelOptions as opt (opt.value)}
          <option value={opt.value}>{opt.label}</option>
        {/each}
      </select>
    </div>

    {#if showEffort}
      <div>
        <label
          for="wf-step-effort-{step.localKey}"
          class="block text-xs font-medium text-slate-300"
        >
          Effort
        </label>
        <select
          id="wf-step-effort-{step.localKey}"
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

    <div>
      <label
        for="wf-step-perm-{step.localKey}"
        class="block text-xs font-medium text-slate-300"
      >
        Permissions
      </label>
      <select
        id="wf-step-perm-{step.localKey}"
        value={step.permissionMode}
        onchange={(e) => onUpdate({ permissionMode: e.currentTarget.value })}
        class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
      >
        {#each permissionModes as opt (opt.value)}
          <option value={opt.value}>{opt.label}</option>
        {/each}
      </select>
    </div>
  </div>
{/if}

{#if showSandbox}
  <label class="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
    <input
      id="wf-step-sandbox-{step.localKey}"
      type="checkbox"
      checked={Boolean(step.sandbox)}
      onchange={(e) => onUpdate({ sandbox: e.currentTarget.checked })}
      class="h-3.5 w-3.5 rounded border-slate-700 bg-slate-950 text-sky-500 focus:ring-sky-500"
    />
    <span>Run in sandbox (terminal restrictions enabled)</span>
  </label>
{/if}

<label class="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
  <input
    type="checkbox"
    checked={step.interactive}
    onchange={(e) => onUpdate({ interactive: e.currentTarget.checked })}
    class="h-3.5 w-3.5 rounded border-slate-700 bg-slate-950 text-sky-500 focus:ring-sky-500"
  />
  <span>
    Run interactively in terminal (waits for session exit before next step)
  </span>
</label>

<div>
  <div class="flex flex-wrap items-center justify-between gap-2">
    <label
      for="wf-step-prompt-{step.localKey}"
      class="block text-xs font-medium text-slate-300"
    >
      Prompt
    </label>
    <div class="flex flex-wrap items-center gap-1.5">
      <span class="text-[11px] text-slate-500">Placeholders:</span>
      {#each PROMPT_PLACEHOLDERS as token (token)}
        <button
          type="button"
          onclick={() =>
            insertAtCursor(promptEl, step.prompt, token, (prompt) =>
              onUpdate({ prompt }),
            )}
          class="cursor-pointer rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono text-[11px] text-violet-300 transition hover:border-violet-500/50 hover:bg-slate-900"
        >
          {token}
        </button>
      {/each}
    </div>
  </div>
  <textarea
    bind:this={promptEl}
    id="wf-step-prompt-{step.localKey}"
    rows="4"
    value={step.prompt}
    oninput={(e) => onUpdate({ prompt: e.currentTarget.value })}
    placeholder={"e.g. Implement {key}: {title}\n\nDetails:\n{description}\n\nIssue: {url}"}
    class="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
  ></textarea>
</div>
