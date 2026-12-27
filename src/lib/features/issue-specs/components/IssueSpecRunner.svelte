<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import type { GithubAccountStatus } from "$lib/features/connectors";
  import { onIssueDraftProgress } from "../subscriptions.js";
  import {
    cancelIssueDraft,
    generateIssueDraft,
    refineIssueDraft,
  } from "../api.js";
  import {
    createSpecTabDraftState,
    type SpecTabDraftState,
    type SpecTabEditIssue,
  } from "../issueSpecDrafts.js";
  import {
    Alert,
    ALERT_SIZE,
    ALERT_VARIANT,
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
  } from "$lib/ui";
  import IssueDraftProgressCard from "./IssueDraftProgressCard.svelte";
  import IssueSpecDraftPreview from "./IssueSpecDraftPreview.svelte";
  import IssueSpecFileDrawer from "./IssueSpecFileDrawer.svelte";
  import {
    type CreatedIssueForSpecResult,
    type UpdatedIssueForSpecResult,
    buildRefineIssueDraftParams,
    createInitialEditDraftState,
    createIssueForSpec,
    getMcpBlockedReason,
    hasActiveIssueSpecWork,
    makeDraftRequestId,
    normalizeDraftSubtasks,
    updateIssueForSpec,
    validateDraftForApproval,
  } from "../specRunner.js";
  import type {
    GeneratedIssueDraft,
    IssueSpec,
    RefinedIssueDraft,
    SubtaskDraft,
  } from "../types.js";

  export interface IssueSpecRunnerProjectRef {
    id: number;
    path?: string | null;
    name?: string | null;
  }

  export type IssueSpecRunnerSpec = Partial<IssueSpec> &
    Pick<IssueSpec, "id" | "title" | "project_id" | "issue_hosting">;

  export interface IssueSpecRunnerTabStore {
    getIssueTabDraft: (tabId: string) => SpecTabDraftState | null | undefined;
    updateIssueTabDraft: (
      tabId: string,
      patch: Partial<SpecTabDraftState>,
    ) => void;
    discardIssueTabDraft: (tabId: string) => void;
    cancelIssueTabGeneration: (tabId: string) => Promise<void>;
    generateIssueTabDraft: (params: {
      tabId: string;
      spec: IssueSpecRunnerSpec;
      project: IssueSpecRunnerProjectRef | null;
      isRegenerate: boolean;
      mcpBlockedReason: string | null;
      onIssueCreated?: (created: unknown) => void;
      onIssueUpdated?: (updated: unknown) => void;
    }) => Promise<void>;
    approveIssueTabDraft: (params: {
      tabId: string;
      spec: IssueSpecRunnerSpec;
      project: IssueSpecRunnerProjectRef | null;
      mcpBlockedReason: string | null;
      onIssueCreated?: (created: unknown) => void;
      onIssueUpdated?: (updated: unknown) => void;
    }) => Promise<void>;
  }

  interface Props {
    spec: IssueSpecRunnerSpec;
    project?: IssueSpecRunnerProjectRef | null;
    tabId?: string | null;
    tabStore?: IssueSpecRunnerTabStore | null;
    editIssue?: SpecTabEditIssue | null;
    initialDraft?: GeneratedIssueDraft | RefinedIssueDraft | null;
    atlassianConnected?: boolean;
    atlassianHasWriteScope?: boolean;
    githubConnected?: boolean;
    githubAccount?: GithubAccountStatus | { scope?: string | null } | null;
    onOpenSettings?: () => void;
    onIssueCreated?: (issue: CreatedIssueForSpecResult) => void;
    onIssueUpdated?: (issue: UpdatedIssueForSpecResult) => void;
    onDiscardEdit?: () => void;
    onGeneratingChange?: (generating: boolean) => void;
    onBusyChange?: (busy: boolean) => void;
    checkVscodeAvailable?: () => Promise<boolean>;
    openFileInVscode?: (
      projectPath: string,
      filePath: string,
    ) => Promise<unknown>;
    revealFileInFinder?: (
      projectPath: string,
      filePath: string,
    ) => Promise<unknown>;
  }

  const taskDescId = $props.id();

  let {
    spec,
    project = null,
    tabId = null,
    tabStore = null,
    editIssue = null,
    initialDraft = null,
    atlassianConnected = false,
    atlassianHasWriteScope = false,
    githubConnected = false,
    githubAccount = null,
    onOpenSettings,
    onIssueCreated,
    onIssueUpdated,
    onDiscardEdit = undefined,
    onGeneratingChange = undefined,
    onBusyChange = undefined,
    checkVscodeAvailable = undefined,
    openFileInVscode = undefined,
    revealFileInFinder = undefined,
  }: Props = $props();

  let localDraft = $state<SpecTabDraftState>(
    createInitialEditDraftState(
      untrack(() => editIssue),
      untrack(() => initialDraft),
    ),
  );
  let previewFilePath = $state<string | null>(null);
  let previewFileLines = $state<string | null>(null);

  let disposed = false;
  let specEpoch = 0;
  let lastReportedGenerating = false;
  let lastReportedBusy = false;

  let isTabMode = $derived(Boolean(tabId && tabStore));
  let draftState = $derived(
    tabId && tabStore
      ? (tabStore.getIssueTabDraft(tabId) ?? createSpecTabDraftState())
      : localDraft,
  );
  let activeEditIssue = $derived(
    isTabMode ? (draftState.editIssue ?? null) : editIssue,
  );
  let isEditMode = $derived(Boolean(activeEditIssue));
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

  function updateDraft(patch: Partial<SpecTabDraftState>): void {
    if (tabId && tabStore) {
      tabStore.updateIssueTabDraft(tabId, patch);
    } else {
      localDraft = { ...localDraft, ...patch };
    }
  }

  /**
   * Returns whether this runner holds active input, a draft, or an in-flight request.
   */
  export function hasActiveWork(): boolean {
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
  export async function cancelActiveGeneration(): Promise<void> {
    if (tabId && tabStore) {
      await tabStore.cancelIssueTabGeneration(tabId);
      return;
    }
    specEpoch += 1;
    const reqId = localDraft.activeRequestId;
    updateDraft({ generating: false, activeRequestId: null });
    await sendCancelDraft(reqId);
  }

  async function sendCancelDraft(reqId: string | null): Promise<void> {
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

  let lastSpecId = untrack(() => spec?.id ?? null);
  let lastEditKey = untrack(() => editIssue?.key ?? null);
  let lastInitialDraft = untrack(() => initialDraft);
  $effect(() => {
    const id = spec?.id ?? null;
    const nextEditKey = editIssue?.key ?? null;
    const nextInitialDraft = initialDraft;
    if (isTabMode) {
      if (id !== lastSpecId) {
        previewFilePath = null;
        previewFileLines = null;
      }
      lastSpecId = id;
      lastEditKey = nextEditKey;
      lastInitialDraft = nextInitialDraft;
      return;
    }
    if (
      id !== lastSpecId ||
      nextEditKey !== lastEditKey ||
      nextInitialDraft !== lastInitialDraft
    ) {
      lastSpecId = id;
      lastEditKey = nextEditKey;
      lastInitialDraft = nextInitialDraft;
      previewFilePath = null;
      previewFileLines = null;
      specEpoch += 1;
      localDraft = createInitialEditDraftState(editIssue, nextInitialDraft);
    }
  });

  $effect(() => {
    if (!draft || generating) {
      previewFilePath = null;
      previewFileLines = null;
    }
  });

  function handleFileClick(
    filePath: string,
    fileLines: string | null = null,
  ): void {
    previewFilePath = filePath;
    previewFileLines = fileLines ?? null;
  }

  function closeFileDrawer(): void {
    previewFilePath = null;
    previewFileLines = null;
  }

  let mcpBlockedReason = $derived(
    getMcpBlockedReason({
      spec,
      atlassianConnected,
      atlassianHasWriteScope,
      githubConnected,
      githubAccount,
      isEditMode,
    }),
  );

  async function submitIssueToHosting(
    title: string,
    description: string,
    subtasks: SubtaskDraft[] = [],
  ): Promise<void> {
    if (mcpBlockedReason) {
      throw new Error(mcpBlockedReason);
    }
    const epoch = specEpoch;
    updateDraft({ creating: true, errorMsg: "" });
    try {
      if (activeEditIssue) {
        const updated = await updateIssueForSpec({
          spec,
          editIssue: activeEditIssue,
          title,
          description,
        });
        if (disposed || epoch !== specEpoch) return;
        onIssueUpdated?.(updated);
        updateDraft({
          draft: null,
          draftTitle: "",
          draftDescription: "",
          draftSubtasks: [],
          regenFeedback: "",
          progressLog: [],
        });
        return;
      }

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

  async function runGeneration({
    isRegenerate = false,
  }: { isRegenerate?: boolean } = {}): Promise<void> {
    if (tabId && tabStore) {
      await tabStore.generateIssueTabDraft({
        tabId,
        spec,
        project,
        isRegenerate,
        mcpBlockedReason,
        onIssueCreated: onIssueCreated
          ? (created) => onIssueCreated(created as CreatedIssueForSpecResult)
          : undefined,
        onIssueUpdated: onIssueUpdated
          ? (updated) => onIssueUpdated(updated as UpdatedIssueForSpecResult)
          : undefined,
      });
      return;
    }
    if (!activeEditIssue && !userDescription.trim()) {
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
      if (activeEditIssue) {
        const result = await refineIssueDraft(
          buildRefineIssueDraftParams({
            requestId: reqId,
            specId: spec.id,
            editIssue: activeEditIssue,
            draftTitle,
            draftDescription,
            regenFeedback,
          }),
        );
        if (disposed || epoch !== specEpoch) return;

        updateDraft({
          draft: result,
          draftTitle: result.title,
          draftDescription: result.description,
          draftSubtasks: [],
          regenFeedback: "",
        });
        return;
      }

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

  async function handleCancelGeneration(): Promise<void> {
    await cancelActiveGeneration();
  }

  async function handleApproveDraft(): Promise<void> {
    if (tabId && tabStore) {
      await tabStore.approveIssueTabDraft({
        tabId,
        spec,
        project,
        mcpBlockedReason,
        onIssueCreated: onIssueCreated
          ? (created) => onIssueCreated(created as CreatedIssueForSpecResult)
          : undefined,
        onIssueUpdated: onIssueUpdated
          ? (updated) => onIssueUpdated(updated as UpdatedIssueForSpecResult)
          : undefined,
      });
      return;
    }
    const validationError = validateDraftForApproval({
      spec,
      draftTitle,
      draftSubtasks,
      isEditMode,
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
        isEditMode ? [] : draftSubtasks,
      );
    } catch (err) {
      if (!disposed && epoch === specEpoch) {
        updateDraft({ errorMsg: String(err) });
      }
    }
  }

  function handleFormSubmit(event: Event): void {
    event.preventDefault();
    runGeneration({ isRegenerate: false });
  }
</script>

<div class="flex h-full overflow-hidden">
  <div class="min-w-0 flex-1 overflow-y-auto px-ui-6 py-ui-5">
    <div class="mx-auto max-w-4xl space-y-ui-5">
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

      {#if !generating && !draft && !isEditMode}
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
        <IssueDraftProgressCard
          {progressLog}
          fallbackMessage={isEditMode
            ? "Refining issue..."
            : "Generating issue draft..."}
          showDetails={showProgressDetails}
          onToggleDetails={() =>
            updateDraft({ showProgressDetails: !showProgressDetails })}
          onCancel={handleCancelGeneration}
        />
      {/if}

      {#if draft && !generating}
        <IssueSpecDraftPreview
          {draft}
          splitSubtasks={Boolean(spec?.split_subtasks) && !isEditMode}
          {isEditMode}
          editIssueKey={activeEditIssue?.key ?? ""}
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
            if (tabId && tabStore) {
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
              if (isEditMode) {
                onDiscardEdit?.();
              }
            }
          }}
          onApprove={handleApproveDraft}
        />
      {/if}
    </div>
  </div>

  <IssueSpecFileDrawer
    open={Boolean(previewFilePath && draft && !generating)}
    filePath={previewFilePath}
    fileLines={previewFileLines}
    projectPath={spec?.project_path ?? ""}
    openInVscodeFn={openFileInVscode}
    revealInFinderFn={revealFileInFinder}
    checkVscodeAvailableFn={checkVscodeAvailable}
    onClose={closeFileDrawer}
  />
</div>
