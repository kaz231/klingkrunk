<script lang="ts">
  import * as schema from "../stepSchema.js";
  import type {
    JsScriptStepDraft,
    MakefileStepDraft,
    ScriptStepDraft,
  } from "../types.js";

  type RetryableStep = ScriptStepDraft | JsScriptStepDraft | MakefileStepDraft;

  interface Props {
    step: RetryableStep;
    onUpdate?: (patch: { retryLimit: string }) => void;
  }

  let { step, onUpdate }: Props = $props();

  let validationError = $derived(
    schema.validateScriptRetryLimit(step?.retryLimit),
  );
  let inputValue = $derived(
    step?.retryLimit ?? schema.DEFAULT_SCRIPT_RETRY_LIMIT,
  );
  let inputId = $derived(`script-retry-limit-${step?.localKey ?? "step"}`);
</script>

<div
  class="space-y-ui-1-5 rounded-ui-lg border border-border-subtle bg-surface-subtle p-ui-3"
>
  <div class="flex items-center justify-between gap-ui-2">
    <label for={inputId} class="text-ui-xs font-medium text-text-secondary">
      Failure Retry Limit
    </label>
    <span class="text-caption text-text-muted">
      Default: {schema.DEFAULT_SCRIPT_RETRY_LIMIT}
    </span>
  </div>

  <input
    id={inputId}
    type="text"
    inputmode="numeric"
    value={inputValue}
    oninput={(e) => onUpdate?.({ retryLimit: e.currentTarget.value })}
    placeholder={String(schema.DEFAULT_SCRIPT_RETRY_LIMIT)}
    data-testid="script-retry-limit-input"
    aria-invalid={validationError ? "true" : undefined}
    class="w-full rounded-ui-lg border bg-surface-canvas px-ui-3 py-ui-1-5 text-ui-sm text-text-primary placeholder:text-text-subtle focus:ring-1 focus:outline-none {validationError
      ? 'border-status-danger-border focus:border-status-danger-border focus:ring-status-danger-border'
      : 'border-border-default focus:border-accent-primary focus:ring-focus-ring'}"
  />

  {#if validationError}
    <p
      class="text-caption font-medium text-status-danger-text"
      data-testid="script-retry-limit-error"
    >
      {validationError}
    </p>
  {:else}
    <p class="text-caption text-text-muted">
      Runs the attached failure sub-workflow and retries this script up to the
      configured limit (0 disables retries).
    </p>
  {/if}
</div>
