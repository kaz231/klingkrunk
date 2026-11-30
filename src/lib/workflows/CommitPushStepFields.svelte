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
    COMMIT_MESSAGE_PLACEHOLDERS,
    DEFAULT_COMMIT_SUMMARY_PROMPT,
    DEFAULT_LOCAL_MODEL_ID,
    formatCommitPreview,
  } from "./stepSchema.js";

  let {
    step,
    detectedAgents = [],
    llmModels = [],
    agentModels = {},
    onUpdate,
  } = $props();

  let usesAiSummary = $derived(
    (step.messageTemplate ?? "").includes("{ai_summary}"),
  );
  let selectedLocalModel = $derived(
    llmModels.find((m) => m.id === (step.model || llmModels[0]?.id)),
  );
  let showCodingAgentModels = $derived(isCodingAgentWithModels(step.agent));
  let showEffort = $derived(agentSupportsEffort(step.agent));
  let codingModelOptions = $derived(
    buildAgentModelOptions(step.agent, agentModels, step.model),
  );
  let messageInputEl = $state(null);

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
      placeholder="e.g. Commit & Push changes"
      class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
    />
  </div>

  <div>
    <label
      for="wf-cp-agent-{step.localKey}"
      class="block text-xs font-medium text-slate-300"
    >
      AI Agent for Summary
    </label>
    <select
      id="wf-cp-agent-{step.localKey}"
      value={step.agent}
      onchange={(e) => handleAgentChange(e.currentTarget.value)}
      class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
    >
      <option value={LOCAL_LLM_AGENT}>Local LLM</option>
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
</div>

<div>
  <div class="flex flex-wrap items-center justify-between gap-2">
    <label
      for="wf-cp-msg-{step.localKey}"
      class="block text-xs font-medium text-slate-300"
    >
      Commit Message Format
    </label>
    <div class="flex flex-wrap items-center gap-1">
      <span class="text-[11px] text-slate-500">Insert:</span>
      {#each COMMIT_MESSAGE_PLACEHOLDERS as token (token)}
        <button
          type="button"
          onclick={() =>
            insertAtCursor(
              messageInputEl,
              step.messageTemplate,
              token,
              (messageTemplate) => onUpdate({ messageTemplate }),
              { fallbackSeparator: " " },
            )}
          class="cursor-pointer rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono text-[11px] text-amber-300 transition hover:border-amber-500/50 hover:bg-slate-900"
        >
          {token}
        </button>
      {/each}
    </div>
  </div>
  <input
    bind:this={messageInputEl}
    id="wf-cp-msg-{step.localKey}"
    type="text"
    value={step.messageTemplate}
    oninput={(e) => onUpdate({ messageTemplate: e.currentTarget.value })}
    placeholder={"{issue_key}: {ai_summary}"}
    class="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
  />
  <p class="mt-1 text-[11px] text-slate-400">
    Preview:
    <span
      class="ml-1 rounded bg-slate-950 px-1.5 py-0.5 font-mono text-amber-300"
    >
      {formatCommitPreview(step.messageTemplate) || "—"}
    </span>
  </p>
</div>

{#if usesAiSummary}
  {#if step.agent === LOCAL_LLM_AGENT}
    <div class="grid gap-3 sm:grid-cols-2">
      <div>
        <label
          for="wf-cp-local-model-{step.localKey}"
          class="block text-xs font-medium text-slate-300"
        >
          Local Model
        </label>
        <select
          id="wf-cp-local-model-{step.localKey}"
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
          for="wf-cp-claude-model-{step.localKey}"
          class="block text-xs font-medium text-slate-300"
        >
          Model
        </label>
        <select
          id="wf-cp-claude-model-{step.localKey}"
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
            for="wf-cp-claude-effort-{step.localKey}"
            class="block text-xs font-medium text-slate-300"
          >
            Effort
          </label>
          <select
            id="wf-cp-claude-effort-{step.localKey}"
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
        for="wf-cp-prompt-{step.localKey}"
        class="block text-xs font-medium text-slate-300"
      >
        AI Summary Prompt
      </label>
      <button
        type="button"
        onclick={() =>
          onUpdate({ summaryPrompt: DEFAULT_COMMIT_SUMMARY_PROMPT })}
        class="cursor-pointer text-[11px] text-sky-400 hover:underline"
      >
        Reset to default
      </button>
    </div>
    <textarea
      id="wf-cp-prompt-{step.localKey}"
      rows="3"
      value={step.summaryPrompt}
      oninput={(e) => onUpdate({ summaryPrompt: e.currentTarget.value })}
      placeholder={DEFAULT_COMMIT_SUMMARY_PROMPT}
      class="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
    ></textarea>
    <p class="mt-1 text-[11px] text-slate-400">
      Automatically includes <span class="font-mono text-slate-300">
        git status
      </span>, truncated
      <span class="font-mono text-slate-300">git diff</span>, and issue title
      &amp; description.
    </p>
  </div>
{:else}
  <p
    class="rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 text-[11px] text-slate-400"
  >
    AI summary generation will be skipped because <span
      class="font-mono text-slate-300"
    >
      {"{ai_summary}"}
    </span> is not in the commit message format.
  </p>
{/if}
