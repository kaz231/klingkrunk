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
    DEFAULT_COMMIT_SUMMARY_PROMPT,
    DEFAULT_LOCAL_MODEL_ID,
    formatCommitPreview,
  } from "../stepSchema.js";
  import type { CommitPushStepDraft, DetectedCodingAgent } from "../types.js";
  import AddContextButton from "./AddContextButton.svelte";
  import PlaceholderWarning from "./PlaceholderWarning.svelte";

  interface Props {
    step: CommitPushStepDraft;
    blackboardTree?: BlackboardTreeNode[];
    projectId?: number | null;
    detectedAgents?: DetectedCodingAgent[];
    llmModels?: LlmModelInfo[];
    agentModels?: DynamicModelsByAgent;
    onUpdate: (patch: Partial<CommitPushStepDraft>) => void;
  }

  let {
    step,
    blackboardTree = [],
    projectId = null,
    detectedAgents = [],
    llmModels = [],
    agentModels = {},
    onUpdate,
  }: Props = $props();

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
      Label <span class="text-text-subtle">(optional)</span>
    </label>
    <input
      id="wf-step-label-{step.localKey}"
      type="text"
      value={step.label}
      oninput={(e) => onUpdate({ label: e.currentTarget.value })}
      placeholder="e.g. Commit & Push changes"
      class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
    />
  </div>

  <div>
    <label
      for="wf-cp-agent-{step.localKey}"
      class="block text-ui-xs font-medium text-text-secondary"
    >
      AI Agent for Summary
    </label>
    <select
      id="wf-cp-agent-{step.localKey}"
      value={step.agent}
      onchange={(e) => handleAgentChange(e.currentTarget.value)}
      class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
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
  <div class="flex flex-wrap items-center justify-between gap-ui-2">
    <label
      for="wf-cp-msg-{step.localKey}"
      class="block text-ui-xs font-medium text-text-secondary"
    >
      Commit Message Format
    </label>
    <AddContextButton
      tree={blackboardTree}
      {projectId}
      value={step.messageTemplate}
      testId="add-context-commit-message"
      onAppend={(messageTemplate) => onUpdate({ messageTemplate })}
    />
  </div>
  <input
    id="wf-cp-msg-{step.localKey}"
    type="text"
    value={step.messageTemplate}
    oninput={(e) => onUpdate({ messageTemplate: e.currentTarget.value })}
    placeholder={"{task.key}: {ai_summary}"}
    class="mt-ui-1-5 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
  />
  <PlaceholderWarning
    value={step.messageTemplate}
    tree={blackboardTree}
    extraValidTokens={["ai_summary"]}
    testId="unresolved-placeholder-commit-message"
  />
  <p class="mt-ui-1 text-caption text-text-muted">
    Preview:
    <span
      class="ml-ui-1 rounded-ui-sm bg-surface-canvas px-ui-1-5 py-0.5 font-ui-mono text-status-warning-text"
    >
      {formatCommitPreview(step.messageTemplate) || "—"}
    </span>
  </p>
</div>

{#if usesAiSummary}
  {#if step.agent === LOCAL_LLM_AGENT}
    <div class="grid gap-ui-3 sm:grid-cols-2">
      <div>
        <label
          for="wf-cp-local-model-{step.localKey}"
          class="block text-ui-xs font-medium text-text-secondary"
        >
          Local Model
        </label>
        <select
          id="wf-cp-local-model-{step.localKey}"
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
          for="wf-cp-claude-model-{step.localKey}"
          class="block text-ui-xs font-medium text-text-secondary"
        >
          Model
        </label>
        <select
          id="wf-cp-claude-model-{step.localKey}"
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
            for="wf-cp-claude-effort-{step.localKey}"
            class="block text-ui-xs font-medium text-text-secondary"
          >
            Effort
          </label>
          <select
            id="wf-cp-claude-effort-{step.localKey}"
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
        for="wf-cp-prompt-{step.localKey}"
        class="block text-ui-xs font-medium text-text-secondary"
      >
        AI Summary Prompt
      </label>
      <div class="flex items-center gap-ui-1">
        <AddContextButton
          tree={blackboardTree}
          {projectId}
          value={step.summaryPrompt}
          testId="add-context-commit-summary-prompt"
          onAppend={(summaryPrompt) => onUpdate({ summaryPrompt })}
        />
        <Button
          variant={BUTTON_VARIANT.GHOST}
          size={BUTTON_SIZE.SM}
          onclick={() =>
            onUpdate({ summaryPrompt: DEFAULT_COMMIT_SUMMARY_PROMPT })}
          class="px-ui-1-5 py-ui-1 text-caption text-accent-hover hover:underline"
        >
          Reset to default
        </Button>
      </div>
    </div>
    <textarea
      id="wf-cp-prompt-{step.localKey}"
      rows="3"
      value={step.summaryPrompt}
      oninput={(e) => onUpdate({ summaryPrompt: e.currentTarget.value })}
      placeholder={DEFAULT_COMMIT_SUMMARY_PROMPT}
      class="mt-ui-1-5 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
    ></textarea>
    <PlaceholderWarning
      value={step.summaryPrompt}
      tree={blackboardTree}
      testId="unresolved-placeholder-commit-summary-prompt"
    />
    <p class="mt-ui-1 text-caption text-text-muted">
      Automatically includes <span class="font-ui-mono text-text-secondary">
        git status
      </span>, truncated
      <span class="font-ui-mono text-text-secondary">git diff</span>, and issue
      title &amp; description.
    </p>
  </div>
{:else}
  <p
    class="rounded-ui-lg border border-border-subtle bg-surface-subtle px-ui-3 py-ui-2 text-caption text-text-muted"
  >
    AI summary generation will be skipped because <span
      class="font-ui-mono text-text-secondary"
    >
      {"{ai_summary}"}
    </span> is not in the commit message format.
  </p>
{/if}
