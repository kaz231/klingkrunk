<script>
  import javascriptIconUrl from "../../assets/javascript.svg";
  import AiAgentStepFields from "./AiAgentStepFields.svelte";
  import CommitPushStepFields from "./CommitPushStepFields.svelte";
  import CreatePrStepFields from "./CreatePrStepFields.svelte";
  import GithubMcpStepFields from "./GithubMcpStepFields.svelte";
  import IssueUpdateSidekick from "./IssueUpdateSidekick.svelte";
  import JsStepFields from "./JsStepFields.svelte";
  import ReviewSubWorkflowEditor from "./ReviewSubWorkflowEditor.svelte";
  import ScriptStepFields from "./ScriptStepFields.svelte";
  import SlackNotificationSidekick from "./SlackNotificationSidekick.svelte";
  import { makeIssueUpdate, makeSlackNotification } from "./stepSchema.js";

  let {
    step,
    index,
    totalSteps,
    project,
    context = {},
    isSubWorkflow = false,
    stepBadge = null,
    onUpdate,
    onMove,
    onRemove,
  } = $props();

  let detectedAgents = $derived(context.detectedAgents ?? []);
  let llmModels = $derived(context.llmModels ?? []);
  let agentModels = $derived(context.agentModels ?? {});
  let prTemplates = $derived(context.prTemplates ?? []);
  let remoteBranches = $derived(context.remoteBranches ?? []);
  let jsPackages = $derived(context.jsPackages ?? []);
  let jsInstallTargets = $derived(context.jsInstallTargets ?? []);
  let agentDetected = $derived(detectedAgents.some((a) => a.id === step.agent));
</script>

<li
  class="relative pl-11"
  data-testid={isSubWorkflow ? "sub-workflow-step-card" : "workflow-step-card"}
  data-step-index={index}
>
  <span
    class="absolute top-4 left-0 flex h-8 w-8 items-center justify-center rounded-full border border-slate-700 bg-slate-950 text-xs font-semibold text-slate-300"
    aria-hidden="true"
  >
    {stepBadge ?? index + 2}
  </span>

  <div class="rounded-xl border border-slate-800 bg-slate-900/50 p-4 space-y-3">
    <div class="flex items-center justify-between gap-2">
      <div class="flex items-center gap-2">
        {#if step.stepType === "ai_agent"}
          <span
            class="rounded-full border border-violet-500/40 bg-violet-500/10 px-2 py-0.5 text-[11px] font-medium text-violet-300"
          >
            AI Agent
          </span>
          {#if step.agent && !agentDetected}
            <span
              class="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-300"
            >
              Not detected on this machine
            </span>
          {/if}
        {:else if step.stepType === "github_mcp"}
          <span
            class="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-300"
          >
            GitHub MCP
          </span>
          {#if !project?.github_connector_id}
            <span
              class="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-300"
            >
              No GitHub account assigned to project
            </span>
          {/if}
        {:else if step.stepType === "commit_push"}
          <span
            class="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-300"
          >
            Commit &amp; Push
          </span>
        {:else if step.stepType === "create_pull_request"}
          <span
            class="rounded-full border border-teal-500/40 bg-teal-500/10 px-2 py-0.5 text-[11px] font-medium text-teal-300"
          >
            Create Pull Request
          </span>
          {#if !project?.github_connector_id}
            <span
              class="rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-300"
            >
              No GitHub account assigned to project
            </span>
          {/if}
        {:else if step.stepType === "js_script"}
          <span
            class="inline-flex items-center gap-1.5 rounded-full border border-yellow-500/40 bg-yellow-500/10 px-2 py-0.5 text-[11px] font-medium text-yellow-300"
          >
            <img src={javascriptIconUrl} alt="" class="h-3 w-3 shrink-0" />
            <span>Run {step.packageManager} script</span>
          </span>
        {:else if step.stepType === "js_install"}
          <span
            class="inline-flex items-center gap-1.5 rounded-full border border-yellow-500/40 bg-yellow-500/10 px-2 py-0.5 text-[11px] font-medium text-yellow-300"
          >
            <img src={javascriptIconUrl} alt="" class="h-3 w-3 shrink-0" />
            <span>Install {step.packageManager} dependencies</span>
          </span>
        {:else}
          <span
            class="rounded-full border border-slate-700 bg-slate-950 px-2 py-0.5 text-[11px] font-medium text-slate-300"
          >
            Script Step
          </span>
        {/if}
      </div>

      <div class="flex items-center gap-1">
        <button
          type="button"
          onclick={() => onMove(-1)}
          disabled={index === 0}
          title="Move step up"
          aria-label="Move step up"
          class="cursor-pointer rounded border border-slate-700/80 bg-slate-950 px-2 py-1 text-xs text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
        >
          ↑
        </button>
        <button
          type="button"
          onclick={() => onMove(1)}
          disabled={index === totalSteps - 1}
          title="Move step down"
          aria-label="Move step down"
          class="cursor-pointer rounded border border-slate-700/80 bg-slate-950 px-2 py-1 text-xs text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
        >
          ↓
        </button>
        <button
          type="button"
          onclick={onRemove}
          title="Remove step"
          aria-label="Remove step"
          class="cursor-pointer rounded border border-slate-700/80 bg-slate-950 px-2 py-1 text-xs text-rose-400 transition hover:border-rose-500/40 hover:bg-rose-500/10"
        >
          Remove
        </button>
      </div>
    </div>

    {#if step.stepType === "ai_agent"}
      <AiAgentStepFields {step} {detectedAgents} {agentModels} {onUpdate} />
    {:else if step.stepType === "github_mcp"}
      <GithubMcpStepFields {step} {onUpdate} />
    {:else if step.stepType === "commit_push"}
      <CommitPushStepFields
        {step}
        {detectedAgents}
        {llmModels}
        {agentModels}
        {onUpdate}
      />
    {:else if step.stepType === "create_pull_request"}
      <CreatePrStepFields
        {step}
        {detectedAgents}
        {llmModels}
        {agentModels}
        {prTemplates}
        {remoteBranches}
        {onUpdate}
      />
    {:else if step.stepType === "js_script" || step.stepType === "js_install"}
      <JsStepFields {step} {jsPackages} {jsInstallTargets} {onUpdate} />
    {:else}
      <ScriptStepFields {step} {onUpdate} />
    {/if}
  </div>

  <SlackNotificationSidekick
    localKey={step.localKey}
    slackNotification={step.slackNotification}
    onAttach={() => onUpdate({ slackNotification: makeSlackNotification() })}
    onUpdate={(patch) =>
      onUpdate({
        slackNotification: { ...step.slackNotification, ...patch },
      })}
    onRemove={() => onUpdate({ slackNotification: null })}
  />

  <IssueUpdateSidekick
    localKey={step.localKey}
    issueUpdate={step.issueUpdate}
    {project}
    onAttach={() => onUpdate({ issueUpdate: makeIssueUpdate() })}
    onUpdate={(patch) =>
      onUpdate({
        issueUpdate: { ...step.issueUpdate, ...patch },
      })}
    onRemove={() => onUpdate({ issueUpdate: null })}
  />

  {#if !isSubWorkflow && step.stepType === "create_pull_request"}
    <ReviewSubWorkflowEditor
      localKey={step.localKey}
      subSteps={step.reviewSubWorkflow ?? []}
      {project}
      {context}
      onChange={(reviewSubWorkflow) => onUpdate({ reviewSubWorkflow })}
    />
  {/if}
</li>
