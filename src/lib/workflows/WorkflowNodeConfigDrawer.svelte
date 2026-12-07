<script>
  import {
    BADGE_SIZE,
    BADGE_VARIANT,
    Badge,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    Button,
    SideDrawer,
  } from "$lib/ui";
  import AiAgentStepFields from "./AiAgentStepFields.svelte";
  import CommitPushStepFields from "./CommitPushStepFields.svelte";
  import CreatePrStepFields from "./CreatePrStepFields.svelte";
  import GithubMcpStepFields from "./GithubMcpStepFields.svelte";
  import { insertAtCursor } from "./insertAtCursor.js";
  import IssueUpdateSidekick from "./IssueUpdateSidekick.svelte";
  import JsStepFields from "./JsStepFields.svelte";
  import ScriptStepFields from "./ScriptStepFields.svelte";
  import * as schema from "./stepSchema.js";
  import {
    SELECTED_NODE_KIND,
    summarizeWorkflowStep,
    WORKFLOW_STEP_TYPE,
  } from "./workflowGraph.js";

  let {
    selected = null,
    form,
    project = null,
    context = {},
    onClose,
    onUpdateWorktree,
    onUpdateStep,
    onMoveStep,
    onRemoveStep,
    onUpdateReviewStep,
    onMoveReviewStep,
    onRemoveReviewStep,
    onRemoveReviewSubWorkflow,
    onOpenAddReviewStep,
  } = $props();

  let slackMessageEl = $state(null);

  let detectedAgents = $derived(context.detectedAgents ?? []);
  let llmModels = $derived(context.llmModels ?? []);
  let agentModels = $derived(context.agentModels ?? {});
  let prTemplates = $derived(context.prTemplates ?? []);
  let remoteBranches = $derived(context.remoteBranches ?? []);
  let jsPackages = $derived(context.jsPackages ?? []);
  let jsInstallTargets = $derived(context.jsInstallTargets ?? []);

  let previewBranch = $derived(
    schema.formatSampleBranchPreview(form?.branchTemplate ?? ""),
  );

  let drawerTitle = $derived.by(() => {
    if (!selected) return "";
    switch (selected.kind) {
      case SELECTED_NODE_KIND.WORKTREE:
        return "Create Worktree";
      case SELECTED_NODE_KIND.STEP:
      case SELECTED_NODE_KIND.REVIEW_STEP:
        return summarizeWorkflowStep(selected.step, { project, context }).title;
      case SELECTED_NODE_KIND.SLACK:
        return "Slack Notification";
      case SELECTED_NODE_KIND.ISSUE_UPDATE:
        return "Issue Update";
      case SELECTED_NODE_KIND.REVIEW_TRIGGER:
        return "PR Review Sub-Workflow";
      default:
        return "Configure Node";
    }
  });

  function updateCurrentStep(patch) {
    if (!selected) return;
    if (selected.kind === SELECTED_NODE_KIND.STEP) {
      onUpdateStep?.(selected.index, patch);
    } else if (selected.kind === SELECTED_NODE_KIND.REVIEW_STEP) {
      onUpdateReviewStep?.(selected.parentIndex, selected.index, patch);
    }
  }

  function updateAttachmentTarget(patch) {
    if (!selected) return;
    if (selected.subStepIndex !== null && selected.subStepIndex !== undefined) {
      onUpdateReviewStep?.(selected.parentIndex, selected.subStepIndex, patch);
    } else {
      onUpdateStep?.(selected.index, patch);
    }
  }
</script>

<SideDrawer
  open={Boolean(selected)}
  title={drawerTitle}
  ariaLabel="Node configuration"
  closeAriaLabel="Close configuration drawer"
  defaultWidthRem={28}
  minWidthRem={22}
  maxWidthRem={44}
  {onClose}
  data-testid="workflow-config-drawer"
>
  <div class="min-h-0 flex-1 overflow-y-auto p-ui-5">
    {#if selected?.kind === SELECTED_NODE_KIND.WORKTREE}
      <div class="space-y-ui-4">
        <div class="flex items-center gap-ui-2">
          <Badge variant={BADGE_VARIANT.ACCENT} size={BADGE_SIZE.SM}>
            Fixed First Step
          </Badge>
          <span class="text-ui-xs text-text-muted">
            Always runs first to create the task git worktree.
          </span>
        </div>

        <div>
          <div class="flex flex-wrap items-center justify-between gap-ui-2">
            <label
              for="wf-branch-template"
              class="block text-ui-xs font-medium text-text-secondary"
            >
              Branch Naming Template
            </label>
            <div class="flex flex-wrap items-center gap-ui-1-5">
              <span class="text-caption text-text-subtle">Placeholders:</span>
              {#each schema.BRANCH_PLACEHOLDERS as token (token)}
                <button
                  type="button"
                  onclick={() =>
                    onUpdateWorktree?.({
                      branchTemplate: schema.appendBranchPlaceholder(
                        form.branchTemplate,
                        token,
                      ),
                    })}
                  title={token === "{ai-title}"
                    ? "Generate a short branch title using the optional local LLM"
                    : undefined}
                  class="cursor-pointer rounded-ui-sm border border-border-default bg-surface-canvas px-ui-1-5 py-0.5 font-ui-mono text-caption text-accent-hover transition hover:border-accent-border hover:bg-surface-base"
                >
                  {token}
                </button>
              {/each}
            </div>
          </div>

          <input
            id="wf-branch-template"
            type="text"
            value={form.branchTemplate}
            oninput={(e) =>
              onUpdateWorktree?.({ branchTemplate: e.currentTarget.value })}
            placeholder={"e.g. feat/{key}-{title}"}
            class="mt-ui-1-5 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-sm text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
          />

          <p class="mt-ui-1-5 text-caption text-text-muted">
            Preview for
            <span class="font-ui-mono text-text-secondary">PROJ-123</span>
            ("Add user login flow"):
            <span
              data-testid="branch-preview"
              class="ml-ui-1 rounded-ui-sm bg-surface-canvas px-ui-1-5 py-0.5 font-ui-mono text-accent-hover"
            >
              {previewBranch || "—"}
            </span>
          </p>
        </div>

        <div>
          <label
            for="wf-base-branch"
            class="block text-ui-xs font-medium text-text-secondary"
          >
            Base Branch <span class="text-text-subtle">(optional)</span>
          </label>
          <select
            id="wf-base-branch"
            value={form.baseBranch}
            onchange={(e) =>
              onUpdateWorktree?.({ baseBranch: e.currentTarget.value })}
            class="mt-ui-1-5 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-sm text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
          >
            <option value="">Current HEAD (default)</option>
            {#if form.baseBranch && !remoteBranches.includes(form.baseBranch)}
              <option value={form.baseBranch}>
                {form.baseBranch} (not in remote refs)
              </option>
            {/if}
            {#each remoteBranches as branch (branch)}
              <option value={branch}>{branch}</option>
            {/each}
          </select>
        </div>
      </div>
    {:else if selected?.kind === SELECTED_NODE_KIND.STEP || selected?.kind === SELECTED_NODE_KIND.REVIEW_STEP}
      {@const step = selected.step}
      {@const summary = summarizeWorkflowStep(step, { project, context })}
      {@const total =
        selected.kind === SELECTED_NODE_KIND.STEP
          ? form.steps.length
          : (selected.parentStep.reviewSubWorkflow ?? []).length}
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
              disabled={selected.index === 0}
              aria-label="Move step up"
              title="Move step up"
              onclick={() =>
                selected.kind === SELECTED_NODE_KIND.STEP
                  ? onMoveStep?.(selected.index, -1)
                  : onMoveReviewStep?.(
                      selected.parentIndex,
                      selected.index,
                      -1,
                    )}
            >
              ↑
            </Button>
            <Button
              variant={BUTTON_VARIANT.SECONDARY}
              size={BUTTON_SIZE.SM}
              disabled={selected.index === total - 1}
              aria-label="Move step down"
              title="Move step down"
              onclick={() =>
                selected.kind === SELECTED_NODE_KIND.STEP
                  ? onMoveStep?.(selected.index, 1)
                  : onMoveReviewStep?.(selected.parentIndex, selected.index, 1)}
            >
              ↓
            </Button>
            <Button
              variant={BUTTON_VARIANT.DANGER}
              size={BUTTON_SIZE.SM}
              aria-label="Remove step"
              title="Remove step"
              onclick={() =>
                selected.kind === SELECTED_NODE_KIND.STEP
                  ? onRemoveStep?.(selected.index)
                  : onRemoveReviewStep?.(selected.parentIndex, selected.index)}
            >
              Remove
            </Button>
          </div>
        </div>

        <div class="space-y-ui-3">
          {#if step.stepType === WORKFLOW_STEP_TYPE.AI_AGENT}
            <AiAgentStepFields
              {step}
              {detectedAgents}
              {agentModels}
              onUpdate={updateCurrentStep}
            />
          {:else if step.stepType === WORKFLOW_STEP_TYPE.GITHUB_MCP}
            <GithubMcpStepFields {step} onUpdate={updateCurrentStep} />
          {:else if step.stepType === WORKFLOW_STEP_TYPE.COMMIT_PUSH}
            <CommitPushStepFields
              {step}
              {detectedAgents}
              {llmModels}
              {agentModels}
              onUpdate={updateCurrentStep}
            />
          {:else if step.stepType === WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST}
            <CreatePrStepFields
              {step}
              {detectedAgents}
              {llmModels}
              {agentModels}
              {prTemplates}
              {remoteBranches}
              onUpdate={updateCurrentStep}
            />
          {:else if step.stepType === WORKFLOW_STEP_TYPE.JS_SCRIPT || step.stepType === WORKFLOW_STEP_TYPE.JS_INSTALL}
            <JsStepFields
              {step}
              {jsPackages}
              {jsInstallTargets}
              onUpdate={updateCurrentStep}
            />
          {:else}
            <ScriptStepFields {step} onUpdate={updateCurrentStep} />
          {/if}
        </div>
      </div>
    {:else if selected?.kind === SELECTED_NODE_KIND.SLACK}
      {@const slackNotification = selected.step.slackNotification}
      <div class="space-y-ui-4">
        <div
          class="flex items-center justify-between gap-ui-2 border-b border-border-subtle pb-ui-3"
        >
          <div class="flex items-center gap-ui-2">
            <Badge variant={BADGE_VARIANT.NOTIFY} size={BADGE_SIZE.SM}>
              Side-kick
            </Badge>
            <span class="text-ui-xs text-text-muted">on step success</span>
          </div>
          <Button
            variant={BUTTON_VARIANT.DANGER}
            size={BUTTON_SIZE.SM}
            onclick={() => {
              updateAttachmentTarget({ slackNotification: null });
              onClose?.();
            }}
          >
            Remove
          </Button>
        </div>

        <div>
          <label
            for="wf-slack-channel-{selected.step.localKey}"
            class="block text-ui-xs font-medium text-text-secondary"
          >
            Channel ID
          </label>
          <input
            id="wf-slack-channel-{selected.step.localKey}"
            type="text"
            value={slackNotification.channelId}
            oninput={(e) =>
              updateAttachmentTarget({
                slackNotification: {
                  ...slackNotification,
                  channelId: e.currentTarget.value,
                },
              })}
            placeholder="e.g. C0123456789"
            class="mt-ui-1-5 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-notify focus:ring-1 focus:ring-accent-notify focus:outline-none"
          />
        </div>

        <div>
          <label
            for="wf-slack-msg-{selected.step.localKey}"
            class="block text-ui-xs font-medium text-text-secondary"
          >
            Message Template
          </label>
          <textarea
            bind:this={slackMessageEl}
            id="wf-slack-msg-{selected.step.localKey}"
            rows="4"
            value={slackNotification.messageTemplate}
            oninput={(e) =>
              updateAttachmentTarget({
                slackNotification: {
                  ...slackNotification,
                  messageTemplate: e.currentTarget.value,
                },
              })}
            placeholder={schema.DEFAULT_SLACK_TEMPLATE}
            class="mt-ui-1-5 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-notify focus:ring-1 focus:ring-accent-notify focus:outline-none"
          ></textarea>
        </div>

        <div class="flex flex-wrap items-center gap-ui-1-5">
          <span class="text-caption font-medium text-text-subtle uppercase">
            Placeholders:
          </span>
          {#each schema.SLACK_PLACEHOLDERS as token (token)}
            <button
              type="button"
              onclick={() =>
                insertAtCursor(
                  slackMessageEl,
                  slackNotification.messageTemplate,
                  token,
                  (messageTemplate) =>
                    updateAttachmentTarget({
                      slackNotification: {
                        ...slackNotification,
                        messageTemplate,
                      },
                    }),
                  { fallbackSeparator: " " },
                )}
              class="cursor-pointer rounded-ui-sm border border-border-default bg-surface-canvas px-ui-1-5 py-0.5 font-ui-mono text-caption text-accent-notify-text transition hover:border-accent-notify-border hover:bg-accent-notify-subtle"
            >
              {token}
            </button>
          {/each}
        </div>
      </div>
    {:else if selected?.kind === SELECTED_NODE_KIND.ISSUE_UPDATE}
      <IssueUpdateSidekick
        localKey={selected.step.localKey}
        issueUpdate={selected.step.issueUpdate}
        {project}
        onAttach={() =>
          updateAttachmentTarget({ issueUpdate: schema.makeIssueUpdate() })}
        onUpdate={(patch) =>
          updateAttachmentTarget({
            issueUpdate: { ...selected.step.issueUpdate, ...patch },
          })}
        onRemove={() => {
          updateAttachmentTarget({ issueUpdate: null });
          onClose?.();
        }}
      />
    {:else if selected?.kind === SELECTED_NODE_KIND.REVIEW_TRIGGER}
      {@const subSteps = selected.step.reviewSubWorkflow ?? []}
      <div class="space-y-ui-4">
        <div
          class="flex items-center justify-between gap-ui-2 border-b border-border-subtle pb-ui-3"
        >
          <Badge variant={BADGE_VARIANT.INFO} size={BADGE_SIZE.SM}>
            Auto-generated First Step
          </Badge>
          <Button
            variant={BUTTON_VARIANT.DANGER}
            size={BUTTON_SIZE.SM}
            onclick={() => onRemoveReviewSubWorkflow?.(selected.index)}
          >
            Remove Sub-Workflow
          </Button>
        </div>

        <p class="text-ui-xs text-text-muted">
          Runs a new horizontal branch whenever a reviewer submits comments or
          requests changes on the open PR.
        </p>

        <div
          class="space-y-ui-2 rounded-ui-lg border border-border-subtle bg-surface-subtle p-ui-3"
        >
          <p class="text-caption font-medium text-text-secondary">
            Review placeholders
          </p>
          <div class="flex flex-wrap gap-ui-1-5">
            {#each schema.REVIEW_SUB_WORKFLOW_PLACEHOLDERS as token (token)}
              <code
                class="rounded-ui-sm bg-surface-canvas px-ui-1-5 py-0.5 font-ui-mono text-caption text-accent-info-text"
              >
                {token}
              </code>
            {/each}
          </div>
        </div>

        <div class="flex items-center justify-between gap-ui-2">
          <span class="text-ui-xs text-text-secondary">
            {subSteps.length}
            {subSteps.length === 1 ? "sub-step" : "sub-steps"} configured
          </span>
          <Button
            variant={BUTTON_VARIANT.PRIMARY}
            size={BUTTON_SIZE.SM}
            onclick={() => onOpenAddReviewStep?.(selected.step.localKey)}
          >
            + Add Review Step
          </Button>
        </div>
      </div>
    {/if}
  </div>
</SideDrawer>
