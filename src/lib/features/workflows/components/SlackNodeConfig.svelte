<script lang="ts">
  import {
    BADGE_SIZE,
    BADGE_VARIANT,
    Badge,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    Button,
  } from "$lib/ui";
  import type { BlackboardTreeNode } from "../blackboardContext.js";
  import * as schema from "../stepSchema.js";
  import type { SlackNotificationDraft } from "../types.js";
  import AddContextButton from "./AddContextButton.svelte";
  import PlaceholderWarning from "./PlaceholderWarning.svelte";

  interface Props {
    localKey: number | string;
    slackNotification: SlackNotificationDraft;
    blackboardTree?: BlackboardTreeNode[];
    projectId?: number | null;
    onUpdate?: (slackNotification: SlackNotificationDraft) => void;
    onRemove?: () => void;
  }

  let {
    localKey,
    slackNotification,
    blackboardTree = [],
    projectId = null,
    onUpdate,
    onRemove,
  }: Props = $props();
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
    <div class="flex items-center justify-between gap-ui-2">
      <label
        for="wf-slack-msg-{localKey}"
        class="block text-ui-xs font-medium text-text-secondary"
      >
        Message Template
      </label>
      <AddContextButton
        tree={blackboardTree}
        {projectId}
        value={slackNotification.messageTemplate}
        onAppend={(messageTemplate) =>
          onUpdate?.({
            ...slackNotification,
            messageTemplate,
          })}
      />
    </div>
    <textarea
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
    <PlaceholderWarning
      value={slackNotification.messageTemplate}
      tree={blackboardTree}
    />
  </div>
</div>
