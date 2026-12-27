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
    APPROVAL_AGENT,
    APPROVAL_DECISION,
    APPROVAL_TOOL,
    type AgentApprovalEvent,
    type ApprovalDecision,
  } from "$lib/features/approvals";

  export interface AgentApprovalResolvePayload {
    requestId: string;
    decision: ApprovalDecision;
    feedback: string | null;
  }

  interface Props {
    open?: boolean;
    approval?: AgentApprovalEvent | null;
    submitting?: boolean;
    submitError?: string;
    onClose?: () => void;
    onResolve?: (payload: AgentApprovalResolvePayload) => void;
  }

  const AGENT_LABELS: Readonly<Record<string, string>> = Object.freeze({
    [APPROVAL_AGENT.CLAUDE]: "Claude Code",
    [APPROVAL_AGENT.AGY]: "Antigravity (agy)",
    [APPROVAL_AGENT.CODEX]: "Codex",
  });

  let {
    open = false,
    approval = null,
    submitting = false,
    submitError = "",
    onClose,
    onResolve,
  }: Props = $props();

  let alternativePrompt = $state("");

  $effect(() => {
    if (open && approval?.requestId) {
      alternativePrompt = "";
    }
  });

  let agentLabel = $derived(
    (approval?.agent ? AGENT_LABELS[approval.agent] : undefined) ??
      approval?.agent ??
      "Coding Agent",
  );
  let isExitEnvelopeApproval = $derived(
    approval?.toolName === APPROVAL_TOOL.EXIT_ENVELOPE,
  );

  function handleApprove(): void {
    if (!approval || submitting) return;
    onResolve?.({
      requestId: approval.requestId,
      decision: APPROVAL_DECISION.ALLOW,
      feedback: null,
    });
  }

  function handleReject(event?: Event): void {
    event?.preventDefault?.();
    if (!approval || submitting) return;
    onResolve?.({
      requestId: approval.requestId,
      decision: APPROVAL_DECISION.DENY,
      feedback: alternativePrompt.trim() || null,
    });
  }
</script>

<Dialog
  {open}
  title={isExitEnvelopeApproval
    ? "Agent Approval Required"
    : "Tool Approval Required"}
  preventClose={submitting}
  class="max-w-xl"
  data-testid="agent-approval-dialog"
  {onClose}
>
  {#if approval}
    <form class="space-y-ui-4" onsubmit={handleReject}>
      <div class="flex flex-wrap items-center gap-ui-2">
        <Badge
          variant={BADGE_VARIANT.ACCENT}
          size={BADGE_SIZE.SM}
          data-testid="approval-dialog-agent"
        >
          {agentLabel}
        </Badge>
        <Badge
          variant={BADGE_VARIANT.WARNING}
          size={BADGE_SIZE.SM}
          class="font-ui-mono"
          data-testid="approval-dialog-tool"
        >
          {approval.toolName}
        </Badge>
      </div>

      {#if approval.reason}
        <Alert
          variant={ALERT_VARIANT.WARNING}
          size={ALERT_SIZE.SM}
          data-testid="approval-dialog-reason"
        >
          {approval.reason}
        </Alert>
      {/if}

      <div class="space-y-ui-1-5">
        <div
          class="text-caption font-semibold tracking-wide text-text-muted uppercase"
        >
          Target
        </div>
        <div
          data-testid="approval-dialog-target"
          class="rounded-ui-lg border border-border-subtle bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-xs break-all text-text-strong"
        >
          {approval.target}
        </div>
      </div>

      {#if approval.preview}
        <div class="space-y-ui-1-5">
          <div
            class="text-caption font-semibold tracking-wide text-text-muted uppercase"
          >
            {isExitEnvelopeApproval ? "Approval Request" : "Preview"}
          </div>
          <pre
            data-testid="approval-dialog-preview"
            class="max-h-48 overflow-auto rounded-ui-lg border border-border-subtle bg-surface-canvas p-ui-3 font-ui-mono text-ui-xs wrap-break-word whitespace-pre-wrap text-text-secondary">{approval.preview}</pre>
        </div>
      {/if}

      <div class="space-y-ui-1-5">
        <label
          for="approval-alternative-prompt"
          class="block text-ui-xs font-medium text-text-secondary"
        >
          {isExitEnvelopeApproval
            ? "Custom prompt (continue session with custom instructions)"
            : "Alternative instructions (reject & redirect)"}
        </label>
        <textarea
          id="approval-alternative-prompt"
          data-testid="approval-alternative-prompt"
          bind:value={alternativePrompt}
          rows="3"
          disabled={submitting}
          placeholder={isExitEnvelopeApproval
            ? "Optional custom prompt to send in the same coding session instead of approving..."
            : "Optional instructions to redirect the agent instead of running this tool..."}
          class="w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
        ></textarea>
      </div>

      {#if submitError}
        <Alert variant={ALERT_VARIANT.DANGER} size={ALERT_SIZE.SM}>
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
        data-testid="approval-reject-btn"
        disabled={submitting}
        onclick={handleReject}
      >
        {alternativePrompt.trim()
          ? isExitEnvelopeApproval
            ? "Send Custom Prompt"
            : "Reject & Redirect"
          : "Reject"}
      </Button>
      <Button
        variant={BUTTON_VARIANT.PRIMARY}
        size={BUTTON_SIZE.SM}
        data-testid="approval-approve-btn"
        disabled={submitting}
        onclick={handleApprove}
      >
        {submitting ? "Submitting…" : "Approve"}
      </Button>
    </div>
  {/snippet}
</Dialog>
