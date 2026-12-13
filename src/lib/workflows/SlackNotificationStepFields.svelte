<script>
  import { insertAtCursor } from "./insertAtCursor.js";
  import * as schema from "./stepSchema.js";

  let { step, subWorkflowPlaceholders = [], onUpdate } = $props();

  let slackMessageEl = $state(null);

  let placeholderTokens = $derived([
    ...schema.SLACK_PLACEHOLDERS,
    ...subWorkflowPlaceholders.filter(
      (token) => !schema.SLACK_PLACEHOLDERS.includes(token),
    ),
  ]);
</script>

<div class="space-y-ui-3">
  <div>
    <label
      for="wf-slack-step-channel-{step.localKey}"
      class="block text-ui-xs font-medium text-text-secondary"
    >
      Channel ID
    </label>
    <input
      id="wf-slack-step-channel-{step.localKey}"
      type="text"
      value={step.channelId ?? ""}
      oninput={(e) => onUpdate?.({ channelId: e.currentTarget.value })}
      placeholder="e.g. C0123456789"
      class="mt-ui-1-5 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-notify focus:ring-1 focus:ring-accent-notify focus:outline-none"
    />
  </div>

  <div>
    <label
      for="wf-slack-step-msg-{step.localKey}"
      class="block text-ui-xs font-medium text-text-secondary"
    >
      Message Template
    </label>
    <textarea
      bind:this={slackMessageEl}
      id="wf-slack-step-msg-{step.localKey}"
      rows="4"
      value={step.messageTemplate ?? ""}
      oninput={(e) => onUpdate?.({ messageTemplate: e.currentTarget.value })}
      placeholder={schema.DEFAULT_SLACK_TEMPLATE}
      class="mt-ui-1-5 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-notify focus:ring-1 focus:ring-accent-notify focus:outline-none"
    ></textarea>
  </div>

  <div class="flex flex-wrap items-center gap-ui-1-5">
    <span class="text-caption font-medium text-text-subtle uppercase">
      Placeholders:
    </span>
    {#each placeholderTokens as token (token)}
      <button
        type="button"
        onclick={() =>
          insertAtCursor(
            slackMessageEl,
            step.messageTemplate ?? "",
            token,
            (messageTemplate) => onUpdate?.({ messageTemplate }),
            { fallbackSeparator: " " },
          )}
        class="cursor-pointer rounded-ui-sm border border-border-default bg-surface-canvas px-ui-1-5 py-0.5 font-ui-mono text-caption text-accent-notify-text transition hover:border-accent-notify-border hover:bg-accent-notify-subtle"
      >
        {token}
      </button>
    {/each}
  </div>
</div>
