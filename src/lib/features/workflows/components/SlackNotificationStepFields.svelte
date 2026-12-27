<script lang="ts">
  import type { BlackboardTreeNode } from "../blackboardContext.js";
  import * as schema from "../stepSchema.js";
  import type { SlackNotificationStepDraft } from "../types.js";
  import AddContextButton from "./AddContextButton.svelte";
  import PlaceholderWarning from "./PlaceholderWarning.svelte";

  interface Props {
    step: SlackNotificationStepDraft;
    blackboardTree?: BlackboardTreeNode[];
    projectId?: number | null;
    onUpdate?: (patch: Partial<SlackNotificationStepDraft>) => void;
  }

  let {
    step,
    blackboardTree = [],
    projectId = null,
    onUpdate,
  }: Props = $props();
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
    <div class="flex items-center justify-between gap-ui-2">
      <label
        for="wf-slack-step-msg-{step.localKey}"
        class="block text-ui-xs font-medium text-text-secondary"
      >
        Message Template
      </label>
      <AddContextButton
        tree={blackboardTree}
        {projectId}
        value={step.messageTemplate ?? ""}
        onAppend={(messageTemplate) => onUpdate?.({ messageTemplate })}
      />
    </div>
    <textarea
      id="wf-slack-step-msg-{step.localKey}"
      rows="4"
      value={step.messageTemplate ?? ""}
      oninput={(e) => onUpdate?.({ messageTemplate: e.currentTarget.value })}
      placeholder={schema.DEFAULT_SLACK_TEMPLATE}
      class="mt-ui-1-5 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-notify focus:ring-1 focus:ring-accent-notify focus:outline-none"
    ></textarea>
    <PlaceholderWarning
      value={step.messageTemplate ?? ""}
      tree={blackboardTree}
    />
  </div>
</div>
