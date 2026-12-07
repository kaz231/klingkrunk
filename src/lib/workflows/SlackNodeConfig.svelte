<script>
  import {
    BADGE_SIZE,
    BADGE_VARIANT,
    Badge,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    Button,
  } from "$lib/ui";
  import { insertAtCursor } from "./insertAtCursor.js";
  import * as schema from "./stepSchema.js";

  let { localKey, slackNotification, onUpdate, onRemove } = $props();

  let slackMessageEl = $state(null);
</script>

<div class="space-y-ui-4">
  <div
    class="flex items-center justify-between gap-ui-2 border-b border-border-subtle pb-ui-3"
  >
    <div class="flex items-center gap-ui-2">
      <Badge variant={BADGE_VARIANT.NOTIFY} size={BADGE_SIZE.SM}>
        Side-kick
      </Badge>
      <span class="text-ui-xs text-text-muted">on step success</span>
    </div>
    <Button
      variant={BUTTON_VARIANT.DANGER}
      size={BUTTON_SIZE.SM}
      onclick={() => onRemove?.()}
    >
      Remove
    </Button>
  </div>

  <div>
    <label
      for="wf-slack-channel-{localKey}"
      class="block text-ui-xs font-medium text-text-secondary"
    >
      Channel ID
    </label>
    <input
      id="wf-slack-channel-{localKey}"
      type="text"
      value={slackNotification.channelId}
      oninput={(e) =>
        onUpdate?.({
          ...slackNotification,
          channelId: e.currentTarget.value,
        })}
      placeholder="e.g. C0123456789"
      class="mt-ui-1-5 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-notify focus:ring-1 focus:ring-accent-notify focus:outline-none"
    />
  </div>

  <div>
    <label
      for="wf-slack-msg-{localKey}"
      class="block text-ui-xs font-medium text-text-secondary"
    >
      Message Template
    </label>
    <textarea
      bind:this={slackMessageEl}
      id="wf-slack-msg-{localKey}"
      rows="4"
      value={slackNotification.messageTemplate}
      oninput={(e) =>
        onUpdate?.({
          ...slackNotification,
          messageTemplate: e.currentTarget.value,
        })}
      placeholder={schema.DEFAULT_SLACK_TEMPLATE}
      class="mt-ui-1-5 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-notify focus:ring-1 focus:ring-accent-notify focus:outline-none"
    ></textarea>
  </div>

  <div class="flex flex-wrap items-center gap-ui-1-5">
    <span class="text-caption font-medium text-text-subtle uppercase">
      Placeholders:
    </span>
    {#each schema.SLACK_PLACEHOLDERS as token (token)}
      <button
        type="button"
        onclick={() =>
          insertAtCursor(
            slackMessageEl,
            slackNotification.messageTemplate,
            token,
            (messageTemplate) =>
              onUpdate?.({
                ...slackNotification,
                messageTemplate,
              }),
            { fallbackSeparator: " " },
          )}
        class="cursor-pointer rounded-ui-sm border border-border-default bg-surface-canvas px-ui-1-5 py-0.5 font-ui-mono text-caption text-accent-notify-text transition hover:border-accent-notify-border hover:bg-accent-notify-subtle"
      >
        {token}
      </button>
    {/each}
  </div>
</div>
