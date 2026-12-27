<script lang="ts">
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
  import {
    APPROVAL_DECISION,
    type LocalIpcApprovalEvent,
    type LocalIpcApprovalResolvePayload,
  } from "../types.js";
  import {
    formatClientMetadata,
    formatRiskClassMeta,
    formatTargetIds,
  } from "../localIpcApprovalFormatting.js";

  interface Props {
    open?: boolean;
    approval?: LocalIpcApprovalEvent | null;
    queueCount?: number;
    submitting?: boolean;
    submitError?: string;
    onResolve?: ((payload: LocalIpcApprovalResolvePayload) => void) | undefined;
  }

  let {
    open = false,
    approval = null,
    queueCount = 0,
    submitting = false,
    submitError = "",
    onResolve = undefined,
  }: Props = $props();

  let denyReason = $state("");

  $effect(() => {
    if (open && approval?.requestId) {
      denyReason = "";
    }
  });

  let riskMeta = $derived(formatRiskClassMeta(approval?.riskClass));
  let targets = $derived(
    formatTargetIds(approval?.targetProjectId, approval?.targetWorkflowId),
  );
  let clientMeta = $derived(formatClientMetadata(approval));
  let reasons = $derived(
    Array.isArray(approval?.reasons)
      ? approval.reasons.filter(
          (r) => typeof r === "string" && r.trim().length > 0,
        )
      : [],
  );

  function handleAllow(): void {
    if (!approval || submitting) return;
    onResolve?.({
      requestId: approval.requestId,
      decision: APPROVAL_DECISION.ALLOW,
      reason: null,
    });
  }

  function handleDeny(event?: Event): void {
    event?.preventDefault?.();
    if (!approval || submitting) return;
    const trimmed = denyReason.trim();
    onResolve?.({
      requestId: approval.requestId,
      decision: APPROVAL_DECISION.DENY,
      reason: trimmed.length > 0 ? trimmed : null,
    });
  }
</script>

<Dialog
  {open}
  title="Local IPC Approval Required"
  preventClose={true}
  showCloseButton={false}
  class="max-w-xl"
  data-testid="local-ipc-approval-dialog"
>
  {#if approval}
    <form class="space-y-ui-4" onsubmit={handleDeny}>
      <div class="flex flex-wrap items-center gap-ui-2">
        <Badge
          variant={BADGE_VARIANT.ACCENT}
          size={BADGE_SIZE.SM}
          class="font-ui-mono"
          data-testid="local-ipc-approval-method"
        >
          {approval.method}
        </Badge>
        <Badge
          variant={riskMeta.badgeVariant}
          size={BADGE_SIZE.SM}
          data-testid="local-ipc-approval-risk"
        >
          {riskMeta.label}
        </Badge>
        {#if queueCount > 1}
          <Badge
            variant={BADGE_VARIANT.NEUTRAL}
            size={BADGE_SIZE.SM}
            data-testid="local-ipc-approval-queue"
          >
            1 of {queueCount} pending
          </Badge>
        {/if}
      </div>

      <div class="space-y-ui-1-5">
        <div
          class="text-caption font-semibold tracking-wide text-text-muted uppercase"
        >
          Summary
        </div>
        <div
          data-testid="local-ipc-approval-summary"
          class="rounded-ui-lg border border-border-subtle bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs wrap-break-word text-text-strong"
        >
          {approval.summary}
        </div>
      </div>

      {#if reasons.length > 0}
        <Alert
          variant={ALERT_VARIANT.WARNING}
          size={ALERT_SIZE.SM}
          data-testid="local-ipc-approval-reasons"
        >
          <div class="space-y-ui-1">
            <div class="font-semibold">Why approval is required</div>
            <ul class="list-disc space-y-ui-1 pl-ui-4">
              {#each reasons as item, idx (`${idx}-${item}`)}
                <li>{item}</li>
              {/each}
            </ul>
          </div>
        </Alert>
      {/if}

      <div class="grid grid-cols-1 gap-ui-3 sm:grid-cols-2">
        <div class="space-y-ui-1-5">
          <div
            class="text-caption font-semibold tracking-wide text-text-muted uppercase"
          >
            Targets
          </div>
          <div
            data-testid="local-ipc-approval-targets"
            class="flex flex-wrap items-center gap-ui-1-5 rounded-ui-lg border border-border-subtle bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-secondary"
          >
            {#if targets.hasTargets}
              {#if targets.projectLabel}
                <Badge
                  variant={BADGE_VARIANT.NEUTRAL}
                  size={BADGE_SIZE.XS}
                  class="font-ui-mono"
                >
                  {targets.projectLabel}
                </Badge>
              {/if}
              {#if targets.workflowLabel}
                <Badge
                  variant={BADGE_VARIANT.NEUTRAL}
                  size={BADGE_SIZE.XS}
                  class="font-ui-mono"
                >
                  {targets.workflowLabel}
                </Badge>
              {/if}
            {:else}
              <span class="text-text-muted">No target IDs</span>
            {/if}
          </div>
        </div>

        <div class="space-y-ui-1-5">
          <div
            class="text-caption font-semibold tracking-wide text-text-muted uppercase"
          >
            Client
          </div>
          <div
            data-testid="local-ipc-approval-client"
            class="flex flex-wrap items-center gap-ui-1-5 rounded-ui-lg border border-border-subtle bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-secondary"
          >
            <span class="font-medium text-text-strong">
              {clientMeta.clientLabel}
            </span>
            {#if clientMeta.pidLabel}
              <Badge
                variant={BADGE_VARIANT.NEUTRAL}
                size={BADGE_SIZE.XS}
                class="font-ui-mono"
              >
                {clientMeta.pidLabel}
              </Badge>
            {/if}
            {#if clientMeta.uidLabel}
              <Badge
                variant={BADGE_VARIANT.NEUTRAL}
                size={BADGE_SIZE.XS}
                class="font-ui-mono"
              >
                {clientMeta.uidLabel}
              </Badge>
            {/if}
          </div>
        </div>
      </div>

      <div class="space-y-ui-1-5">
        <label
          for="local-ipc-approval-deny-reason"
          class="block text-ui-xs font-medium text-text-secondary"
        >
          Denial reason (optional)
        </label>
        <input
          id="local-ipc-approval-deny-reason"
          data-testid="local-ipc-approval-reason-input"
          type="text"
          bind:value={denyReason}
          disabled={submitting}
          placeholder="Optional reason returned to the MCP client if denied..."
          class="w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
        />
      </div>

      {#if submitError}
        <Alert
          variant={ALERT_VARIANT.DANGER}
          size={ALERT_SIZE.SM}
          data-testid="local-ipc-approval-error"
        >
          {submitError}
        </Alert>
      {/if}
    </form>
  {/if}

  {#snippet footer()}
    <div class="flex w-full items-center justify-end gap-ui-2">
      <Button
        variant={BUTTON_VARIANT.DANGER}
        size={BUTTON_SIZE.SM}
        data-testid="local-ipc-approval-deny-btn"
        disabled={submitting}
        onclick={handleDeny}
      >
        Deny
      </Button>
      <Button
        variant={BUTTON_VARIANT.PRIMARY}
        size={BUTTON_SIZE.SM}
        data-testid="local-ipc-approval-allow-btn"
        disabled={submitting}
        onclick={handleAllow}
      >
        {submitting ? "Submitting..." : "Allow"}
      </Button>
    </div>
  {/snippet}
</Dialog>
