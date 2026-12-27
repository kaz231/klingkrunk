<script lang="ts">
  import {
    Alert,
    ALERT_SIZE,
    ALERT_VARIANT,
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    Dialog,
  } from "$lib/ui";
  import type { ManualSubWorkflowDefinition } from "../../timeline.js";

  export interface ManualSubWorkflowSubmitPayload {
    subWorkflowId: string;
    prompt: string;
  }

  interface Props {
    open?: boolean;
    manualSubWorkflows?: ManualSubWorkflowDefinition[];
    submitting?: boolean;
    submitError?: string;
    onClose?: () => void;
    onSubmit?: (payload: ManualSubWorkflowSubmitPayload) => void;
  }

  let {
    open = false,
    manualSubWorkflows = [],
    submitting = false,
    submitError = "",
    onClose,
    onSubmit,
  }: Props = $props();

  let selectedId = $state("");
  let promptText = $state("");
  let validationError = $state("");

  $effect(() => {
    if (open) {
      selectedId = manualSubWorkflows[0]?.id ?? "";
      promptText = "";
      validationError = "";
    }
  });

  function handleSubmit(e: Event): void {
    e.preventDefault();
    if (submitting) return;
    const trimmedPrompt = String(promptText ?? "").trim();
    if (!trimmedPrompt) {
      validationError = "Prompt is required.";
      return;
    }
    const targetId = selectedId || manualSubWorkflows[0]?.id || "";
    if (!targetId) {
      validationError = "Select a manual sub-workflow.";
      return;
    }
    validationError = "";
    onSubmit?.({
      subWorkflowId: targetId,
      prompt: trimmedPrompt,
    });
  }
</script>

<Dialog
  {open}
  title="Run Manual Sub-Workflow"
  preventClose={submitting}
  {onClose}
  class="max-w-lg"
  data-testid="manual-sub-workflow-dialog"
>
  <form
    id="trigger-manual-sub-workflow-form"
    onsubmit={handleSubmit}
    class="space-y-ui-4"
    novalidate
  >
    {#if submitError}
      <Alert
        variant={ALERT_VARIANT.DANGER}
        size={ALERT_SIZE.SM}
        data-testid="manual-sub-workflow-submit-error"
      >
        {submitError}
      </Alert>
    {/if}

    <div>
      <label
        for="manual-sub-workflow-select"
        class="block text-ui-xs font-medium text-text-secondary"
      >
        Sub-Workflow
      </label>
      <select
        id="manual-sub-workflow-select"
        data-testid="manual-sub-workflow-select"
        bind:value={selectedId}
        disabled={submitting}
        class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-sm text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none disabled:opacity-50"
      >
        {#each manualSubWorkflows as mw, idx (mw.id)}
          <option value={mw.id}>
            {mw.name?.trim() || `Manual Sub-Workflow ${idx + 1}`}
          </option>
        {/each}
      </select>
    </div>

    <div>
      <label
        for="manual-sub-workflow-prompt"
        class="block text-ui-xs font-medium text-text-secondary"
      >
        Prompt <span class="text-status-danger-text">*</span>
      </label>
      <textarea
        id="manual-sub-workflow-prompt"
        data-testid="manual-sub-workflow-prompt"
        rows="4"
        bind:value={promptText}
        oninput={() => {
          if (validationError && String(promptText ?? "").trim()) {
            validationError = "";
          }
        }}
        disabled={submitting}
        placeholder="Describe what this manual sub-workflow should do..."
        aria-invalid={validationError ? "true" : undefined}
        class="mt-ui-1 w-full rounded-ui-lg border bg-surface-canvas px-ui-3 py-ui-2 text-ui-sm text-text-primary placeholder:text-text-subtle focus:ring-1 focus:outline-none disabled:opacity-50 {validationError
          ? 'border-status-danger-border focus:border-status-danger focus:ring-status-danger'
          : 'border-border-default focus:border-accent-primary focus:ring-focus-ring'}"
      ></textarea>
      {#if validationError}
        <Alert
          variant={ALERT_VARIANT.DANGER}
          size={ALERT_SIZE.SM}
          data-testid="manual-sub-workflow-prompt-error"
          class="mt-ui-2"
        >
          {validationError}
        </Alert>
      {/if}
    </div>
  </form>

  {#snippet footer({ close })}
    <Button
      variant={BUTTON_VARIANT.SECONDARY}
      size={BUTTON_SIZE.MD}
      onclick={close}
      disabled={submitting}
    >
      Cancel
    </Button>
    <Button
      type="submit"
      form="trigger-manual-sub-workflow-form"
      variant={BUTTON_VARIANT.PRIMARY}
      size={BUTTON_SIZE.MD}
      disabled={submitting}
      data-testid="manual-sub-workflow-submit"
    >
      {submitting ? "Running..." : "Run Sub-Workflow"}
    </Button>
  {/snippet}
</Dialog>
