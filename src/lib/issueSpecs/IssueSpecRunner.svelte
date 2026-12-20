<script>
  import { onDestroy, untrack } from "svelte";
  import { onIssueDraftProgress } from "../api/events.js";
  import { cancelIssueDraft, generateIssueDraft } from "../api/issueSpecs.js";
  import { createSpecTabDraftState } from "../issueSpecDrafts.js";
  import {
    Alert,
    ALERT_SIZE,
    ALERT_VARIANT,
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
  } from "$lib/ui";
  import IssueSpecDraftPreview from "./IssueSpecDraftPreview.svelte";
  import IssueSpecFileDrawer from "./IssueSpecFileDrawer.svelte";
  import {
    createIssueForSpec,
    getMcpBlockedReason,
    hasActiveIssueSpecWork,
    makeDraftRequestId,
    normalizeDraftSubtasks,
    validateDraftForApproval,
  } from "./specRunner.js";

  const taskDescId = $props.id();

  let {
    spec,
    project = null,
    tabId = null,
    tabStore = null,
    atlassianConnected = false,
    atlassianHasWriteScope = false,
    githubConnected = false,
    onOpenSettings,
    onIssueCreated,
    onGeneratingChange,
    onBusyChange,
  } = $props();

  let localDraft = $state(createSpecTabDraftState());
  let previewFilePath = $state(null);
  let previewFileLines = $state(null);

  let disposed = false;
  let specEpoch = 0;
  let lastReportedGenerating = false;
  let lastReportedBusy = false;

  let isTabMode = $derived(Boolean(tabId && tabStore));
  let draftState = $derived(
    isTabMode
      ? (tabStore.getIssueTabDraft(tabId) ?? createSpecTabDraftState())
      : localDraft,
  );
  let userDescription = $derived(draftState.userDescription);
  let reviewDraftFirst = $derived(draftState.reviewDraftFirst);
  let generating = $derived(draftState.generating);
  let progressLog = $derived(draftState.progressLog);
  let showProgressDetails = $derived(draftState.showProgressDetails);
  let draft = $derived(draftState.draft);
  let draftTitle = $derived(draftState.draftTitle);
  let draftDescription = $derived(draftState.draftDescription);
  let draftSubtasks = $derived(
    normalizeDraftSubtasks(draftState.draftSubtasks),
  );
  let regenFeedback = $derived(draftState.regenFeedback);
  let creating = $derived(draftState.creating);
  let busy = $derived(generating || creating);
  let errorMsg = $derived(draftState.errorMsg);

  function updateDraft(patch) {
    if (isTabMode) {
      tabStore.updateIssueTabDraft(tabId, patch);
    } else {
      localDraft = { ...localDraft, ...patch };
    }
  }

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
      draftSubtasks,
    });
  }

  /**
   * Cancels any in-flight draft generation before exiting, switching specs, or on user cancel.
   */
  export async function cancelActiveGeneration() {
    if (isTabMode) {
      await tabStore.cancelIssueTabGeneration(tabId);
      return;
    }
    specEpoch += 1;
    const reqId = localDraft.activeRequestId;
    updateDraft({ generating: false, activeRequestId: null });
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

  $effect(() => {
    if (isTabMode) return;
    return onIssueDraftProgress((payload) => {
      if (
        disposed ||
        !localDraft.activeRequestId ||
        payload.request_id !== localDraft.activeRequestId
      ) {
        return;
      }
      updateDraft({
        progressLog: [...localDraft.progressLog.slice(-49), payload],
      });
    });
  });

  $effect(() => {
    const isGenerating = generating;
    if (isGenerating !== lastReportedGenerating) {
      lastReportedGenerating = isGenerating;
      untrack(() => {
        onGeneratingChange?.(isGenerating);
      });
    }
  });

  $effect(() => {
    const isBusy = busy;
    if (isBusy !== lastReportedBusy) {
      lastReportedBusy = isBusy;
      untrack(() => {
        onBusyChange?.(isBusy);
      });
    }
  });

  onDestroy(() => {
    disposed = true;
    if (lastReportedGenerating) {
      lastReportedGenerating = false;
      onGeneratingChange?.(false);
    }
    if (lastReportedBusy) {
      lastReportedBusy = false;
      onBusyChange?.(false);
    }
  });

  let lastSpecId = null;
  $effect(() => {
    const id = spec?.id ?? null;
    if (id !== lastSpecId) {
      lastSpecId = id;
      previewFilePath = null;
      previewFileLines = null;
      if (!isTabMode) {
        specEpoch += 1;
        localDraft = createSpecTabDraftState();
      }
    }
  });

  $effect(() => {
    if (!draft || generating) {
      previewFilePath = null;
      previewFileLines = null;
    }
  });

  function handleFileClick(filePath, fileLines = null) {
    previewFilePath = filePath;
    previewFileLines = fileLines ?? null;
  }

  function closeFileDrawer() {
    previewFilePath = null;
    previewFileLines = null;
  }

  let mcpBlockedReason = $derived(
    getMcpBlockedReason({
      spec,
      atlassianConnected,
      atlassianHasWriteScope,
      githubConnected,
    }),
  );

  async function submitIssueToHosting(title, description, subtasks = []) {
    if (mcpBlockedReason) {
      throw new Error(mcpBlockedReason);
    }
    const epoch = specEpoch;
    updateDraft({ creating: true, errorMsg: "" });
    try {
      const created = await createIssueForSpec({
        spec,
        title,
        description,
        subtasks,
      });
      if (disposed || epoch !== specEpoch) return;
      onIssueCreated?.(created);
      updateDraft({
        draft: null,
        draftTitle: "",
        draftDescription: "",
        draftSubtasks: [],
        regenFeedback: "",
        userDescription: "",
        progressLog: [],
      });
    } finally {
      if (!disposed && epoch === specEpoch) {
        updateDraft({ creating: false });
      }
    }
  }

  async function runGeneration({ isRegenerate = false } = {}) {
    if (isTabMode) {
      await tabStore.generateIssueTabDraft({
        tabId,
        spec,
        project,
        isRegenerate,
        mcpBlockedReason,
        onIssueCreated,
      });
      return;
    }
    if (!userDescription.trim()) {
      updateDraft({ errorMsg: "Please describe the task before generating." });
      return;
    }
    const epoch = specEpoch;
    const reqId = makeDraftRequestId();
    updateDraft({
      activeRequestId: reqId,
      generating: true,
      errorMsg: "",
      progressLog: [],
    });

    try {
      const result = await generateIssueDraft({
        requestId: reqId,
        specId: spec.id,
        userDescription: userDescription.trim(),
        previousDraft: isRegenerate
          ? {
              title: draftTitle,
              description: draftDescription,
              ...(draftSubtasks.length > 0 ? { subtasks: draftSubtasks } : {}),
              ...(Array.isArray(draft?.files) && draft.files.length > 0
                ? { files: draft.files }
                : {}),
            }
          : null,
        feedback: isRegenerate ? regenFeedback.trim() || null : null,
      });
      if (disposed || epoch !== specEpoch) return;

      const nextSubtasks = normalizeDraftSubtasks(result.subtasks);

      if (reviewDraftFirst || isRegenerate) {
        updateDraft({
          draft: result,
          draftTitle: result.title,
          draftDescription: result.description,
          draftSubtasks: nextSubtasks,
          regenFeedback: "",
        });
      } else {
        await submitIssueToHosting(
          result.title,
          result.description,
          nextSubtasks,
        );
      }
    } catch (err) {
      if (!disposed && epoch === specEpoch) {
        updateDraft({ errorMsg: String(err) });
      }
    } finally {
      if (!disposed && epoch === specEpoch) {
        updateDraft({ generating: false, activeRequestId: null });
      }
    }
  }

  async function handleCancelGeneration() {
    await cancelActiveGeneration();
  }

  async function handleApproveDraft() {
    if (isTabMode) {
      await tabStore.approveIssueTabDraft({
        tabId,
        spec,
        project,
        mcpBlockedReason,
        onIssueCreated,
      });
      return;
    }
    const validationError = validateDraftForApproval({
      spec,
      draftTitle,
      draftSubtasks,
    });
    if (validationError) {
      updateDraft({ errorMsg: validationError });
      return;
    }
    const epoch = specEpoch;
    try {
      await submitIssueToHosting(
        draftTitle.trim(),
        draftDescription,
        draftSubtasks,
      );
    } catch (err) {
      if (!disposed && epoch === specEpoch) {
        updateDraft({ errorMsg: String(err) });
      }
    }
  }

  function handleFormSubmit(event) {
    event.preventDefault();
    runGeneration({ isRegenerate: false });
  }
</script>

<div class="flex h-full overflow-hidden">
  <div class="min-w-0 flex-1 space-y-ui-5 overflow-y-auto px-ui-6 py-ui-5">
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
            value={userDescription}
            oninput={(e) =>
              updateDraft({ userDescription: e.currentTarget.value })}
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
              checked={reviewDraftFirst}
              onchange={(e) =>
                updateDraft({ reviewDraftFirst: e.currentTarget.checked })}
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
                onclick={() =>
                  updateDraft({ showProgressDetails: !showProgressDetails })}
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
        {draft}
        splitSubtasks={Boolean(spec?.split_subtasks)}
        {draftTitle}
        {draftDescription}
        {draftSubtasks}
        bind:regenFeedback={
          () => regenFeedback, (v) => updateDraft({ regenFeedback: v })
        }
        {creating}
        mcpBlocked={Boolean(mcpBlockedReason)}
        onFileClick={handleFileClick}
        onRegenerate={() => runGeneration({ isRegenerate: true })}
        onDiscard={() => {
          closeFileDrawer();
          if (isTabMode) {
            tabStore.discardIssueTabDraft(tabId);
          } else {
            updateDraft({
              draft: null,
              draftTitle: "",
              draftDescription: "",
              draftSubtasks: [],
              regenFeedback: "",
              errorMsg: "",
            });
          }
        }}
        onApprove={handleApproveDraft}
      />
    {/if}
  </div>

  <IssueSpecFileDrawer
    open={Boolean(previewFilePath && draft && !generating)}
    filePath={previewFilePath}
    fileLines={previewFileLines}
    projectPath={spec?.project_path ?? ""}
    onClose={closeFileDrawer}
  />
</div>
