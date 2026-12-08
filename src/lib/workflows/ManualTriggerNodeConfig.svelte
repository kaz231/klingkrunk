<script>
  import {
    Alert,
    ALERT_SIZE,
    ALERT_VARIANT,
    BADGE_SIZE,
    BADGE_VARIANT,
    Badge,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    Button,
  } from "$lib/ui";
  import * as schema from "./stepSchema.js";

  let {
    manualSubWorkflow,
    nameRequired = false,
    onUpdate,
    onRemoveSubWorkflow,
    onAddManualStep,
  } = $props();

  let name = $derived(manualSubWorkflow?.name ?? "");
  let subStepCount = $derived((manualSubWorkflow?.steps ?? []).length);
  let nameMissing = $derived(nameRequired && !String(name).trim());
</script>

<div class="space-y-ui-4">
  <div
    class="flex items-center justify-between gap-ui-2 border-b border-border-subtle pb-ui-3"
  >
    <Badge variant={BADGE_VARIANT.ACCENT} size={BADGE_SIZE.SM}>
      Manual Trigger
    </Badge>
    <Button
      variant={BUTTON_VARIANT.DANGER}
      size={BUTTON_SIZE.SM}
      onclick={() => onRemoveSubWorkflow?.()}
    >
      Remove Sub-Workflow
    </Button>
  </div>

  <p class="text-ui-xs text-text-muted">
    Runs on demand when triggered from the task timeline with a prompt.
  </p>

  <div>
    <label
      for="manual-sub-workflow-name"
      class="block text-ui-xs font-medium text-text-secondary"
    >
      Sub-Workflow Name
      {#if nameRequired}
        <span class="text-status-danger-text">*</span>
      {/if}
    </label>
    <input
      id="manual-sub-workflow-name"
      data-testid="manual-sub-workflow-name-input"
      type="text"
      value={name}
      oninput={(e) => onUpdate?.({ name: e.currentTarget.value })}
      placeholder={nameRequired
        ? "Required (e.g. Fix Lint, Add Tests)"
        : "Optional (e.g. Fix Lint)"}
      aria-invalid={nameMissing ? "true" : undefined}
      class="mt-ui-1 w-full rounded-ui-lg border bg-surface-canvas px-ui-3 py-ui-1-5 text-ui-sm text-text-primary placeholder:text-text-subtle focus:ring-1 focus:outline-none {nameMissing
        ? 'border-status-danger-border focus:border-status-danger focus:ring-status-danger'
        : 'border-border-default focus:border-accent-primary focus:ring-focus-ring'}"
    />
    {#if nameMissing}
      <Alert
        variant={ALERT_VARIANT.DANGER}
        size={ALERT_SIZE.SM}
        data-testid="manual-sub-workflow-name-error"
        class="mt-ui-2"
      >
        A non-empty name is required when a pull request step has multiple
        manual sub-workflows.
      </Alert>
    {/if}
  </div>

  <div
    class="space-y-ui-2 rounded-ui-lg border border-border-subtle bg-surface-subtle p-ui-3"
  >
    <p class="text-caption font-medium text-text-secondary">
      Manual prompt placeholder
    </p>
    <div class="flex flex-wrap gap-ui-1-5">
      {#each schema.MANUAL_SUB_WORKFLOW_PLACEHOLDERS as token (token)}
        <code
          class="rounded-ui-sm bg-surface-canvas px-ui-1-5 py-0.5 font-ui-mono text-caption text-accent-hover"
        >
          {token}
        </code>
      {/each}
    </div>
    <p class="text-caption text-text-muted">
      Use <code class="font-ui-mono text-accent-hover">{"{prompt}"}</code> in AI Agent
      prompts and step templates to insert the text submitted in the trigger dialog.
    </p>
  </div>

  <div class="flex items-center justify-between gap-ui-2">
    <span class="text-ui-xs text-text-secondary">
      {subStepCount}
      {subStepCount === 1 ? "sub-step" : "sub-steps"} configured
    </span>
    <Button
      variant={BUTTON_VARIANT.PRIMARY}
      size={BUTTON_SIZE.SM}
      onclick={() => onAddManualStep?.()}
    >
      + Add Step
    </Button>
  </div>
</div>
