<script>
  import { insertAtCursor } from "./insertAtCursor.js";
  import { DEFAULT_SLACK_TEMPLATE, SLACK_PLACEHOLDERS } from "./stepSchema.js";

  let { localKey, slackNotification, onAttach, onUpdate, onRemove } = $props();

  let messageEl = $state(null);
</script>

<div
  class="relative mt-2 ml-4 pl-5 before:absolute before:top-0 before:bottom-3 before:left-1.5 before:w-px before:bg-slate-800"
>
  {#if !slackNotification}
    <button
      type="button"
      onclick={onAttach}
      class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-dashed border-fuchsia-500/35 bg-fuchsia-500/5 px-3 py-1.5 text-[11px] font-medium text-fuchsia-300 transition hover:border-fuchsia-400/60 hover:bg-fuchsia-500/10"
    >
      <span aria-hidden="true">+</span>
      <span>Add Slack Notification Side-kick</span>
    </button>
  {:else}
    <div
      class="rounded-xl border border-fuchsia-500/30 bg-slate-900/80 p-3.5 shadow-sm"
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <span
            class="rounded-full border border-fuchsia-500/40 bg-fuchsia-500/15 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-fuchsia-300 uppercase"
          >
            Side-kick
          </span>
          <span class="text-xs font-semibold text-white">
            Slack Notification
          </span>
          <span class="text-[11px] text-slate-400">on step success</span>
        </div>
        <button
          type="button"
          onclick={onRemove}
          class="cursor-pointer rounded border border-slate-700 bg-slate-950/70 px-2 py-0.5 text-[11px] text-slate-400 transition hover:border-rose-500/40 hover:text-rose-300"
        >
          Remove
        </button>
      </div>

      <div class="mt-3 grid gap-3 sm:grid-cols-3">
        <div>
          <label
            for="wf-slack-channel-{localKey}"
            class="block text-[11px] font-medium text-slate-300"
          >
            Channel ID
          </label>
          <input
            id="wf-slack-channel-{localKey}"
            type="text"
            value={slackNotification.channelId}
            oninput={(e) => onUpdate({ channelId: e.currentTarget.value })}
            placeholder="e.g. C0123456789"
            class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 placeholder-slate-500 focus:border-fuchsia-500 focus:ring-1 focus:ring-fuchsia-500 focus:outline-none"
          />
        </div>

        <div class="sm:col-span-2">
          <label
            for="wf-slack-msg-{localKey}"
            class="block text-[11px] font-medium text-slate-300"
          >
            Message Template
          </label>
          <textarea
            bind:this={messageEl}
            id="wf-slack-msg-{localKey}"
            rows="2"
            value={slackNotification.messageTemplate}
            oninput={(e) =>
              onUpdate({ messageTemplate: e.currentTarget.value })}
            placeholder={DEFAULT_SLACK_TEMPLATE}
            class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 placeholder-slate-500 focus:border-fuchsia-500 focus:ring-1 focus:ring-fuchsia-500 focus:outline-none"
          ></textarea>
        </div>
      </div>

      <div class="mt-2 flex flex-wrap items-center gap-1.5">
        <span class="text-[10px] font-medium text-slate-500 uppercase">
          Placeholders:
        </span>
        {#each SLACK_PLACEHOLDERS as token (token)}
          <button
            type="button"
            onclick={() =>
              insertAtCursor(
                messageEl,
                slackNotification.messageTemplate,
                token,
                (messageTemplate) => onUpdate({ messageTemplate }),
                { fallbackSeparator: " " },
              )}
            class="cursor-pointer rounded border border-slate-700/80 bg-slate-950 px-1.5 py-0.5 font-mono text-[10px] text-fuchsia-300 transition hover:border-fuchsia-500/50 hover:bg-fuchsia-500/10"
          >
            {token}
          </button>
        {/each}
      </div>
    </div>
  {/if}
</div>
