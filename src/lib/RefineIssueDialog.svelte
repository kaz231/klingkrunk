<script>
  import { onDestroy, untrack } from "svelte";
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
    Dialog,
  } from "$lib/ui";
  import { onIssueDraftProgress } from "./api/events.js";
  import { cancelIssueDraft, refineIssueDraft } from "./api/issueSpecs.js";
  import { resolveActionErrorMessage } from "$lib/shared/utils/asyncAction.js";
  import { formatAgentLabel } from "./codingAgents.js";
  import IssueDraftProgressCard from "./issueSpecs/IssueDraftProgressCard.svelte";
  import {
    fetchIssueDetailsForRefinement,
    getMcpBlockedReason,
    makeDraftRequestId,
  } from "./issueSpecs/specRunner.js";

  const specSelectId = $props.id();

  let {
    open = false,
    issue = null,
    project = null,
    isJira = false,
    matchingSpecs = [],
    atlassianConnected = false,
    atlassianHasWriteScope = false,
    githubConnected = false,
    resolvedGithubAccount = null,
    onClose,
    onOpenSettings,
    onOpenSpecs,
    onNoChanges,
    onNeedsRefinement,
    fetchIssueDetails = fetchIssueDetailsForRefinement,
    runRefineIssue = refineIssueDraft,
    cancelRefineIssue = cancelIssueDraft,
    listenRefineProgress = onIssueDraftProgress,
  } = $props();

  let selectedSpecId = $state(null);
  let refining = $state(false);
  let activeRequestId = $state(null);
  let phaseMessage = $state("");
  let progressLog = $state([]);
  let showProgressDetails = $state(true);
  let errorMsg = $state("");
  let refineEpoch = 0;
  let inFlightRequestId = null;
  let disposed = false;
  let lastOpenedIssueKey = null;

  let selectedSpec = $derived(
    matchingSpecs.find((s) => s.id === selectedSpecId) ??
      matchingSpecs[0] ??
      null,
  );
  let mcpBlockedReason = $derived(
    getMcpBlockedReason({
      spec: selectedSpec,
      atlassianConnected,
      atlassianHasWriteScope,
      githubConnected,
      githubAccount: resolvedGithubAccount,
      isEditMode: true,
    }),
  );
  let hostingLabel = $derived(isJira ? "Jira" : "GitHub");
  let issueKeyLabel = $derived(
    typeof issue?.key === "string" && issue.key.trim() ? issue.key.trim() : "",
  );
  let issueSummaryLabel = $derived(
    typeof issue?.summary === "string" && issue.summary.trim()
      ? issue.summary.trim()
      : "Untitled issue",
  );

  async function cancelInFlightRefinement() {
    refineEpoch += 1;
    const reqId = inFlightRequestId;
    inFlightRequestId = null;
    refining = false;
    activeRequestId = null;
    phaseMessage = "";
    if (!reqId) return;
    try {
      await cancelRefineIssue(reqId);
    } catch {
      // Ignore cancellation errors
    }
  }

  onDestroy(() => {
    disposed = true;
    void cancelInFlightRefinement();
  });

  $effect(() => {
    if (!open) {
      lastOpenedIssueKey = null;
      return;
    }
    const nextKey = issue?.key ?? null;
    if (nextKey !== lastOpenedIssueKey) {
      lastOpenedIssueKey = nextKey;
      untrack(() => {
        refineEpoch += 1;
        inFlightRequestId = null;
        refining = false;
        activeRequestId = null;
        phaseMessage = "";
        progressLog = [];
        showProgressDetails = true;
        errorMsg = "";
        selectedSpecId = matchingSpecs[0]?.id ?? null;
      });
    } else if (
      selectedSpecId == null ||
      !matchingSpecs.some((s) => s.id === selectedSpecId)
    ) {
      untrack(() => {
        selectedSpecId = matchingSpecs[0]?.id ?? null;
      });
    }
  });

  $effect(() => {
    if (!open || !refining || !activeRequestId) return;
    const reqId = activeRequestId;
    return listenRefineProgress((payload) => {
      if (disposed || payload?.request_id !== reqId) return;
      progressLog = [...progressLog.slice(-49), payload];
    });
  });

  async function handleStartRefinement() {
    if (!issue || !selectedSpec || refining || mcpBlockedReason) return;

    const epoch = ++refineEpoch;
    const reqId = makeDraftRequestId();
    const spec = selectedSpec;
    const targetIssue = issue;

    inFlightRequestId = null;
    refining = true;
    activeRequestId = null;
    errorMsg = "";
    progressLog = [];
    phaseMessage = "Fetching issue details...";

    try {
      const editIssue = await fetchIssueDetails({
        issue: targetIssue,
        project,
        isJira,
        resolvedGithubAccount,
      });
      if (disposed || epoch !== refineEpoch) return;

      inFlightRequestId = reqId;
      activeRequestId = reqId;
      phaseMessage = "Comparing issue against repository code...";

      const result = await runRefineIssue({
        requestId: reqId,
        specId: spec.id,
        issueKey: editIssue.key,
        currentTitle: editIssue.currentTitle,
        currentDescription: editIssue.currentDescription,
      });
      if (disposed || epoch !== refineEpoch) return;

      inFlightRequestId = null;
      refining = false;
      activeRequestId = null;
      phaseMessage = "";

      if (result?.needs_refinement) {
        onNeedsRefinement?.({
          spec,
          editIssue,
          refinedDraft: result,
        });
      } else {
        onNoChanges?.({
          issueKey: editIssue.key,
          issue: targetIssue,
        });
      }
      onClose?.();
    } catch (err) {
      if (disposed || epoch !== refineEpoch) return;
      inFlightRequestId = null;
      refining = false;
      activeRequestId = null;
      phaseMessage = "";
      errorMsg = resolveActionErrorMessage(err, "Failed to refine issue.");
    }
  }

  async function handleCancelClick() {
    if (refining) {
      await cancelInFlightRefinement();
      return;
    }
    onClose?.();
  }

  function handleDialogClose() {
    if (refining) {
      void cancelInFlightRefinement();
    }
    onClose?.();
  }
</script>

<Dialog
  {open}
  title="Refine Issue"
  onClose={handleDialogClose}
  class="max-w-lg"
  data-testid="refine-issue-dialog"
>
  <div class="space-y-ui-4">
    {#if issue}
      <div
        class="rounded-ui-xl border border-border-subtle bg-surface-subtle px-ui-3-5 py-ui-3"
      >
        <div class="flex items-center gap-ui-2">
          {#if issueKeyLabel}
            <Badge
              variant={BADGE_VARIANT.ACCENT}
              size={BADGE_SIZE.XS}
              class="font-ui-mono"
            >
              {issueKeyLabel}
            </Badge>
          {/if}
          <span
            class="min-w-0 flex-1 truncate text-ui-xs font-medium text-text-strong"
            title={issueSummaryLabel}
          >
            {issueSummaryLabel}
          </span>
        </div>
      </div>
    {/if}

    {#if matchingSpecs.length === 0}
      <Alert
        variant={ALERT_VARIANT.DANGER}
        size={ALERT_SIZE.MD}
        data-testid="refine-issue-no-specs-error"
      >
        No matching {hostingLabel} Issue Spec exists for this project. Create a
        {hostingLabel} Issue Spec in the Specs tab before refining issues.
      </Alert>
    {:else}
      <div>
        <label
          for={specSelectId}
          class="block text-ui-xs font-medium text-text-secondary"
        >
          Issue Spec
        </label>
        <select
          id={specSelectId}
          value={selectedSpec?.id ?? ""}
          disabled={refining}
          onchange={(e) => {
            const parsed = Number(e.currentTarget.value);
            selectedSpecId = Number.isFinite(parsed) ? parsed : null;
          }}
          data-testid="refine-issue-spec-select"
          class="mt-ui-1-5 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-sm text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none disabled:opacity-60"
        >
          {#each matchingSpecs as spec (spec.id)}
            <option value={spec.id}>
              {spec.title} ({formatAgentLabel(spec.agent_id)})
            </option>
          {/each}
        </select>
        <p class="mt-ui-1 text-caption text-text-muted">
          The selected spec's coding agent will inspect the repository in
          read-only mode to verify the issue requirements.
        </p>
      </div>

      {#if mcpBlockedReason}
        <Alert
          variant={ALERT_VARIANT.WARNING}
          size={ALERT_SIZE.MD}
          data-testid="refine-issue-mcp-error"
          class="flex items-center justify-between gap-ui-3"
        >
          <span>{mcpBlockedReason}</span>
          {#if onOpenSettings}
            <Button
              variant={BUTTON_VARIANT.WARNING}
              size={BUTTON_SIZE.SM}
              class="shrink-0"
              onclick={() => {
                onClose?.();
                onOpenSettings?.();
              }}
            >
              Connector Settings
            </Button>
          {/if}
        </Alert>
      {/if}

      {#if errorMsg}
        <Alert
          variant={ALERT_VARIANT.DANGER}
          size={ALERT_SIZE.MD}
          data-testid="refine-issue-error"
        >
          {errorMsg}
        </Alert>
      {/if}

      {#if refining}
        <IssueDraftProgressCard
          {progressLog}
          fallbackMessage={phaseMessage || "Refining issue..."}
          showDetails={showProgressDetails}
          onToggleDetails={() => (showProgressDetails = !showProgressDetails)}
          testId="refine-issue-progress"
        />
      {/if}
    {/if}
  </div>

  {#snippet footer()}
    {#if matchingSpecs.length === 0}
      <Button
        variant={BUTTON_VARIANT.SECONDARY}
        size={BUTTON_SIZE.MD}
        onclick={() => onClose?.()}
      >
        Close
      </Button>
      {#if onOpenSpecs}
        <Button
          variant={BUTTON_VARIANT.PRIMARY}
          size={BUTTON_SIZE.MD}
          onclick={() => {
            onClose?.();
            onOpenSpecs?.();
          }}
        >
          Open Specs
        </Button>
      {/if}
    {:else if refining}
      <Button
        variant={BUTTON_VARIANT.DANGER}
        size={BUTTON_SIZE.MD}
        data-testid="refine-issue-cancel"
        onclick={handleCancelClick}
      >
        Cancel
      </Button>
    {:else}
      <Button
        variant={BUTTON_VARIANT.SECONDARY}
        size={BUTTON_SIZE.MD}
        onclick={handleCancelClick}
      >
        Close
      </Button>
      <Button
        variant={BUTTON_VARIANT.PRIMARY}
        size={BUTTON_SIZE.MD}
        disabled={!selectedSpec || Boolean(mcpBlockedReason)}
        data-testid="refine-issue-submit"
        onclick={handleStartRefinement}
      >
        Refine Issue
      </Button>
    {/if}
  {/snippet}
</Dialog>
