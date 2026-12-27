<script lang="ts">
  import {
    agentSupportsEffort,
    agentSupportsSandbox,
    buildAgentModelOptions,
    formatAgentLabel,
    getEffortOptionsForAgent,
    getPermissionModesForAgent,
    isCodingAgentWithModels,
    PERMISSION_MODE,
    type DynamicModelsByAgent,
  } from "$lib/shared/utils/codingAgents.js";
  import type { BlackboardTreeNode } from "../blackboardContext.js";
  import type { AiAgentStepDraft, DetectedCodingAgent } from "../types.js";
  import AddContextButton from "./AddContextButton.svelte";
  import PlaceholderWarning from "./PlaceholderWarning.svelte";

  interface Props {
    step: AiAgentStepDraft;
    blackboardTree?: BlackboardTreeNode[];
    projectId?: number | null;
    detectedAgents?: DetectedCodingAgent[];
    agentModels?: DynamicModelsByAgent;
    onUpdate: (patch: Partial<AiAgentStepDraft>) => void;
  }

  let {
    step,
    blackboardTree = [],
    projectId = null,
    detectedAgents = [],
    agentModels = {},
    onUpdate,
  }: Props = $props();

  let agentDetected = $derived(detectedAgents.some((a) => a.id === step.agent));
  let showAgentControls = $derived(isCodingAgentWithModels(step.agent));
  let showEffort = $derived(agentSupportsEffort(step.agent));
  let showSandbox = $derived(agentSupportsSandbox(step.agent));
  let modelOptions = $derived(
    buildAgentModelOptions(step.agent, agentModels, step.model),
  );
  let effortOptions = $derived(getEffortOptionsForAgent(step.agent));
  let permissionModes = $derived(getPermissionModesForAgent(step.agent));

  function handleAgentChange(agent: string) {
    onUpdate({
      agent,
      model: "",
      effort: "",
      permissionMode: PERMISSION_MODE.DEFAULT,
      sandbox: false,
    });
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
      placeholder="e.g. Implement ticket"
      class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
    />
  </div>

  <div>
    <label
      for="wf-step-agent-{step.localKey}"
      class="block text-ui-xs font-medium text-text-secondary"
    >
      Coding Agent
    </label>
    {#if detectedAgents.length === 0 && !step.agent}
      <p
        class="mt-ui-1 rounded-ui-lg border border-status-warning-border bg-status-warning-subtle px-ui-3 py-ui-2 text-ui-xs text-status-warning-text"
      >
        No supported coding agents detected (e.g. Claude Code, Antigravity).
      </p>
    {:else}
      <select
        id="wf-step-agent-{step.localKey}"
        value={step.agent}
        onchange={(e) => handleAgentChange(e.currentTarget.value)}
        class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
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
  <div class="grid gap-ui-3 {showEffort ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}">
    <div>
      <label
        for="wf-step-model-{step.localKey}"
        class="block text-ui-xs font-medium text-text-secondary"
      >
        Model
      </label>
      <select
        id="wf-step-model-{step.localKey}"
        value={step.model}
        onchange={(e) => onUpdate({ model: e.currentTarget.value })}
        class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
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
          class="block text-ui-xs font-medium text-text-secondary"
        >
          Effort
        </label>
        <select
          id="wf-step-effort-{step.localKey}"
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

    <div>
      <label
        for="wf-step-perm-{step.localKey}"
        class="block text-ui-xs font-medium text-text-secondary"
      >
        Permissions
      </label>
      <select
        id="wf-step-perm-{step.localKey}"
        value={step.permissionMode}
        onchange={(e) => onUpdate({ permissionMode: e.currentTarget.value })}
        class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
      >
        {#each permissionModes as opt (opt.value)}
          <option value={opt.value}>{opt.label}</option>
        {/each}
      </select>
    </div>
  </div>
{/if}

{#if showSandbox}
  <label
    class="flex cursor-pointer items-center gap-ui-2 text-ui-xs text-text-secondary"
  >
    <input
      id="wf-step-sandbox-{step.localKey}"
      type="checkbox"
      checked={Boolean(step.sandbox)}
      onchange={(e) => onUpdate({ sandbox: e.currentTarget.checked })}
      class="size-3.5 rounded-ui-sm border-border-default bg-surface-canvas text-accent-primary focus:ring-focus-ring"
    />
    <span>Run in sandbox (terminal restrictions enabled)</span>
  </label>
{/if}

<label
  class="flex cursor-pointer items-center gap-ui-2 text-ui-xs text-text-secondary"
>
  <input
    type="checkbox"
    checked={step.interactive}
    onchange={(e) => onUpdate({ interactive: e.currentTarget.checked })}
    class="size-3.5 rounded-ui-sm border-border-default bg-surface-canvas text-accent-primary focus:ring-focus-ring"
  />
  <span>
    Run interactively in terminal (waits for session exit before next step)
  </span>
</label>

<div>
  <div class="flex flex-wrap items-center justify-between gap-ui-2">
    <label
      for="wf-step-prompt-{step.localKey}"
      class="block text-ui-xs font-medium text-text-secondary"
    >
      Prompt
    </label>
    <AddContextButton
      tree={blackboardTree}
      {projectId}
      value={step.prompt}
      onAppend={(prompt) => onUpdate({ prompt })}
    />
  </div>
  <textarea
    id="wf-step-prompt-{step.localKey}"
    rows="4"
    value={step.prompt}
    oninput={(e) => onUpdate({ prompt: e.currentTarget.value })}
    placeholder={"e.g. Implement {task.key}: {task.title}\n\nDetails:\n{task.description}\n\nIssue: {task.url}"}
    class="mt-ui-1-5 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
  ></textarea>
  <PlaceholderWarning value={step.prompt} tree={blackboardTree} />
</div>
