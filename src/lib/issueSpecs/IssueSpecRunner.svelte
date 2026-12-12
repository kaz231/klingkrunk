<script>
  import { onDestroy } from "svelte";
  import { onIssueDraftProgress } from "../api/events.js";
  import { cancelIssueDraft, generateIssueDraft } from "../api/issueSpecs.js";
  import { formatAgentLabel } from "../codingAgents.js";
  import { isJiraHosting } from "../issueHosting.js";
  import {
    Alert,
    ALERT_SIZE,
    ALERT_VARIANT,
    Badge,
    BADGE_SIZE,
    BADGE_VARIANT,
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
  } from "$lib/ui";
  import IssueSpecDraftPreview from "./IssueSpecDraftPreview.svelte";
  import {
    createIssueForSpec,
    getMcpBlockedReason,
    hasActiveIssueSpecWork,
    makeDraftRequestId,
  } from "./specRunner.js";

  const taskDescId = $props.id();

  let {
    spec,
    atlassianConnected = false,
    atlassianHasWriteScope = false,
    githubConnected = false,
    onEdit,
    onDelete,
    onOpenSettings,
    onIssueCreated,
  } = $props();

  let userDescription = $state("");
  let reviewDraftFirst = $state(true);

  let generating = $state(false);
  let activeRequestId = $state(null);
  let progressLog = $state([]);
  let showProgressDetails = $state(true);

  let draft = $state(null);
  let draftTitle = $state("");
  let draftDescription = $state("");
  let regenFeedback = $state("");

  let creating = $state(false);
  let errorMsg = $state("");
  let confirmDelete = $state(false);

  let disposed = false;
  let specEpoch = 0;

  /**
   * Returns whether this runner holds active input, a draft, or an in-flight request.
   */
  export function hasActiveWork() {
    return hasActiveIssueSpecWork({
      userDescription,
      generating,
      creating,
      draft,
      draftTitle,
      draftDescription,
    });
  }

  /**
   * Cancels any in-flight draft generation before exiting, switching specs, or on user cancel.
   */
  export async function cancelActiveGeneration() {
    specEpoch += 1;
    generating = false;
    const reqId = activeRequestId;
    activeRequestId = null;
    await sendCancelDraft(reqId);
  }

  async function sendCancelDraft(reqId) {
    if (!reqId) return;
    try {
      await cancelIssueDraft(reqId);
    } catch {
      // Ignore cancellation errors
    }
  }

  const unlistenProgress = onIssueDraftProgress((payload) => {
    if (
      disposed ||
      !activeRequestId ||
      payload.request_id !== activeRequestId
    ) {
      return;
    }
    progressLog = [...progressLog.slice(-49), payload];
  });

  onDestroy(() => {
    disposed = true;
    unlistenProgress();
  });

  let lastSpecId = null;
  $effect(() => {
    const id = spec?.id ?? null;
    if (id !== lastSpecId) {
      lastSpecId = id;
      specEpoch += 1;
      generating = false;
      creating = false;
      activeRequestId = null;
      userDescription = "";
      draft = null;
      draftTitle = "";
      draftDescription = "";
      regenFeedback = "";
      errorMsg = "";
      progressLog = [];
      confirmDelete = false;
    }
  });

  let mcpBlockedReason = $derived(
    getMcpBlockedReason({
      spec,
      atlassianConnected,
      atlassianHasWriteScope,
      githubConnected,
    }),
  );

  async function submitIssueToHosting(title, description) {
    if (mcpBlockedReason) {
      throw new Error(mcpBlockedReason);
    }
    const epoch = specEpoch;
    creating = true;
    errorMsg = "";
    try {
      const created = await createIssueForSpec({
        spec,
        title,
        description,
      });
      if (disposed || epoch !== specEpoch) return;
      onIssueCreated?.(created);
      draft = null;
      draftTitle = "";
      draftDescription = "";
      regenFeedback = "";
      userDescription = "";
      progressLog = [];
    } finally {
      if (!disposed && epoch === specEpoch) {
        creating = false;
      }
    }
  }

  async function runGeneration({ isRegenerate = false } = {}) {
    if (!userDescription.trim()) {
      errorMsg = "Please describe the task before generating.";
      return;
    }
    const epoch = specEpoch;
    const reqId = makeDraftRequestId();
    activeRequestId = reqId;
    generating = true;
    errorMsg = "";
    progressLog = [];

    try {
      const result = await generateIssueDraft({
        requestId: reqId,
        specId: spec.id,
        userDescription: userDescription.trim(),
        previousDraft: isRegenerate
          ? { title: draftTitle, description: draftDescription }
          : null,
        feedback: isRegenerate ? regenFeedback.trim() || null : null,
      });
      if (disposed || epoch !== specEpoch) return;

      if (reviewDraftFirst || isRegenerate) {
        draft = result;
        draftTitle = result.title;
        draftDescription = result.description;
        regenFeedback = "";
      } else {
        await submitIssueToHosting(result.title, result.description);
      }
    } catch (err) {
      if (!disposed && epoch === specEpoch) {
        errorMsg = String(err);
      }
    } finally {
      if (!disposed && epoch === specEpoch) {
        generating = false;
        activeRequestId = null;
      }
    }
  }

  async function handleCancelGeneration() {
    await cancelActiveGeneration();
  }

  async function handleApproveDraft() {
    if (!draftTitle.trim()) {
      errorMsg = "Issue title cannot be empty.";
      return;
    }
    const epoch = specEpoch;
    try {
      await submitIssueToHosting(draftTitle.trim(), draftDescription);
    } catch (err) {
      if (!disposed && epoch === specEpoch) {
        errorMsg = String(err);
      }
    }
  }

  function handleFormSubmit(event) {
    event.preventDefault();
    runGeneration({ isRegenerate: false });
  }
</script>

<div class="flex h-full flex-col overflow-hidden">
  <header
    class="flex shrink-0 flex-wrap items-start justify-between gap-ui-4 border-b border-border-subtle px-ui-6 py-ui-4"
  >
    <div class="min-w-0 flex-1">
      <div class="flex flex-wrap items-center gap-ui-2">
        <h2 class="truncate text-ui-lg font-semibold text-text-strong">
          {spec.title}
        </h2>
        <Badge
          variant={isJiraHosting(spec.issue_hosting)
            ? BADGE_VARIANT.ACCENT
            : BADGE_VARIANT.HIGHLIGHT}
          size={BADGE_SIZE.SM}
          class="uppercase"
        >
          {spec.issue_hosting}
        </Badge>
      </div>
      <div
        class="mt-ui-1-5 flex flex-wrap items-center gap-ui-2 text-ui-xs text-text-muted"
      >
        <span>
          Project:
          <strong class="font-medium text-text-primary">
            {spec.project_name}
          </strong>
        </span>
        <span aria-hidden="true">·</span>
        {#if isJiraHosting(spec.issue_hosting)}
          <span>
            Target:
            <strong class="font-ui-mono font-medium text-text-primary">
              {spec.jira_project_key}
            </strong>
            ({spec.jira_issue_type})
          </span>
        {:else}
          <span>
            Repo:
            <strong class="font-ui-mono font-medium text-text-primary">
              {spec.github_repo || "auto-detect"}
            </strong>
          </span>
        {/if}
        <span aria-hidden="true">·</span>
        <span>
          Agent:
          <strong class="font-medium text-text-primary">
            {formatAgentLabel(spec.agent_id)}
            {#if spec.agent_model}
              ({spec.agent_model})
            {/if}
          </strong>
        </span>
      </div>
      {#if spec.labels?.length > 0}
        <div class="mt-ui-2 flex flex-wrap gap-ui-1-5">
          {#each spec.labels as label (label)}
            <Badge variant={BADGE_VARIANT.NEUTRAL} size={BADGE_SIZE.SM}>
              {label}
            </Badge>
          {/each}
        </div>
      {/if}
    </div>

    {#if onEdit || onDelete}
      <div class="flex shrink-0 items-center gap-ui-2">
        {#if onEdit}
          <Button
            variant={BUTTON_VARIANT.SECONDARY}
            size={BUTTON_SIZE.SM}
            onclick={() => onEdit?.(spec)}
            disabled={generating || creating}
          >
            Edit
          </Button>
        {/if}
        {#if onDelete}
          {#if confirmDelete}
            <Button
              variant={BUTTON_VARIANT.DANGER}
              size={BUTTON_SIZE.SM}
              onclick={() => onDelete?.(spec.id)}
            >
              Confirm Delete
            </Button>
            <Button
              variant={BUTTON_VARIANT.GHOST}
              size={BUTTON_SIZE.SM}
              onclick={() => (confirmDelete = false)}
            >
              Cancel
            </Button>
          {:else}
            <Button
              variant={BUTTON_VARIANT.DANGER}
              size={BUTTON_SIZE.SM}
              onclick={() => (confirmDelete = true)}
              disabled={generating || creating}
            >
              Delete
            </Button>
          {/if}
        {/if}
      </div>
    {/if}
  </header>

  <div class="flex-1 space-y-ui-5 overflow-y-auto px-ui-6 py-ui-5">
    {#if mcpBlockedReason}
      <Alert
        variant={ALERT_VARIANT.WARNING}
        size={ALERT_SIZE.MD}
        class="flex items-center justify-between gap-ui-3"
      >
        <span>{mcpBlockedReason}</span>
        <Button
          variant={BUTTON_VARIANT.WARNING}
          size={BUTTON_SIZE.SM}
          class="shrink-0"
          onclick={() => onOpenSettings?.()}
        >
          Connector Settings
        </Button>
      </Alert>
    {/if}

    {#if errorMsg}
      <Alert variant={ALERT_VARIANT.DANGER} size={ALERT_SIZE.MD}>
        {errorMsg}
      </Alert>
    {/if}

    {#if !generating && !draft}
      <form onsubmit={handleFormSubmit} class="space-y-ui-3">
        <div>
          <label
            for={taskDescId}
            class="block text-ui-xs font-medium text-text-secondary"
          >
            Describe the task
          </label>
          <textarea
            id={taskDescId}
            rows="5"
            bind:value={userDescription}
            disabled={generating || creating}
            placeholder="Describe what needs to be built, fixed, or changed..."
            class="mt-ui-1-5 w-full rounded-ui-xl border border-border-default bg-surface-canvas px-ui-3-5 py-ui-2-5 text-ui-sm text-text-primary placeholder-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none disabled:opacity-60"
          ></textarea>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-ui-3">
          <label
            class="flex cursor-pointer items-center gap-ui-2 text-ui-xs text-text-secondary"
          >
            <input
              type="checkbox"
              bind:checked={reviewDraftFirst}
              disabled={generating || creating}
              class="size-3.5 rounded-ui-sm border-border-default bg-surface-canvas text-accent-primary focus:ring-focus-ring"
            />
            <span>See a draft first before creating the issue</span>
          </label>

          <Button
            type="submit"
            variant={BUTTON_VARIANT.PRIMARY}
            size={BUTTON_SIZE.MD}
            disabled={generating ||
              creating ||
              !userDescription.trim() ||
              (!reviewDraftFirst && Boolean(mcpBlockedReason))}
          >
            {#if generating}
              Generating...
            {:else if creating}
              Creating Issue...
            {:else if reviewDraftFirst}
              Generate Draft
            {:else}
              Generate & Create Issue
            {/if}
          </Button>
        </div>
      </form>
    {/if}

    {#if generating}
      <div
        class="rounded-ui-xl border border-accent-border bg-accent-subtle p-ui-4 text-ui-xs"
      >
        <div class="flex items-center justify-between gap-ui-3">
          <div class="flex items-center gap-ui-2-5">
            <span class="size-2.5 animate-pulse rounded-ui-full bg-accent-hover"
            ></span>
            <span class="font-medium text-text-primary">
              {progressLog.at(-1)?.message || "Generating issue draft..."}
            </span>
          </div>
          <div class="flex items-center gap-ui-2">
            {#if progressLog.length > 0}
              <button
                type="button"
                onclick={() => (showProgressDetails = !showProgressDetails)}
                class="cursor-pointer text-caption text-text-muted hover:text-text-primary"
              >
                {showProgressDetails ? "Hide activity" : "Show activity"}
              </button>
            {/if}
            <Button
              variant={BUTTON_VARIANT.DANGER}
              size={BUTTON_SIZE.SM}
              onclick={handleCancelGeneration}
            >
              Cancel
            </Button>
          </div>
        </div>

        {#if showProgressDetails && progressLog.length > 0}
          <ul
            class="mt-ui-3 max-h-36 space-y-ui-1 overflow-y-auto border-t border-border-subtle pt-ui-2-5 font-ui-mono text-caption text-text-muted"
          >
            {#each progressLog as entry, idx (idx)}
              <li class="truncate">
                <span class="text-text-subtle">›</span>
                {entry.message}
              </li>
            {/each}
          </ul>
        {/if}
      </div>
    {/if}

    {#if draft && !generating}
      <IssueSpecDraftPreview
        bind:draftTitle
        bind:draftDescription
        bind:regenFeedback
        {creating}
        mcpBlocked={Boolean(mcpBlockedReason)}
        onRegenerate={() => runGeneration({ isRegenerate: true })}
        onDiscard={() => {
          draft = null;
          draftTitle = "";
          draftDescription = "";
          regenFeedback = "";
          errorMsg = "";
        }}
        onApprove={handleApproveDraft}
      />
    {/if}
  </div>
</div>
