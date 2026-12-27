<script lang="ts">
  import {
    BADGE_SIZE,
    BADGE_VARIANT,
    Badge,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    CopyButton,
  } from "$lib/ui";
  import { safeHttpUrl } from "$lib/shared/utils/format.js";
  import type { TimelineStepLike } from "../../timeline.js";
  import {
    CONTEXT_VIEW_KIND,
    getContextEmptyMessage,
    resolveNodeBlackboardContext,
    type ContextFieldItem,
  } from "./contextModel.js";

  interface Props {
    mode?: string | null;
    step?: TimelineStepLike | null;
    blackboard?: unknown;
  }

  let { mode = null, step = null, blackboard = null }: Props = $props();

  let resolved = $derived(
    resolveNodeBlackboardContext({ mode, step, blackboard }),
  );
</script>

{#snippet fieldList(fields: ContextFieldItem[])}
  <dl class="space-y-ui-3">
    {#each fields as field (field.path)}
      {@const safeUrl =
        field.key === "url" || field.key === "pr_url"
          ? safeHttpUrl(field.value)
          : null}
      <div
        data-testid="context-field-{field.key}"
        class="rounded-ui-lg border border-border-subtle bg-surface-base/70 p-ui-3-5"
      >
        <div class="flex items-center justify-between gap-ui-2">
          <div class="flex min-w-0 items-center gap-ui-2">
            <dt class="text-ui-xs font-medium text-text-primary">
              {field.key}
            </dt>
            <code
              class="truncate rounded-ui-sm bg-surface-canvas px-ui-1-5 py-0.5 font-ui-mono text-2xs text-text-muted ring-1 ring-border-subtle"
            >
              {`{${field.path}}`}
            </code>
          </div>
          {#if !field.isEmpty}
            <CopyButton
              value={field.value}
              label="Copy"
              variant={BUTTON_VARIANT.GHOST}
              size={BUTTON_SIZE.SM}
              class="shrink-0"
            />
          {/if}
        </div>

        <dd class="mt-ui-2">
          {#if field.isEmpty}
            <span class="text-ui-xs text-text-subtle italic">Empty</span>
          {:else if safeUrl}
            <a
              href={safeUrl}
              target="_blank"
              rel="noopener noreferrer"
              class="font-ui-mono text-ui-xs break-all text-accent-info-hover transition hover:text-accent-info-text hover:underline"
            >
              {safeUrl} &nearr;
            </a>
          {:else if field.isMultiline}
            <pre
              class="max-h-60 overflow-auto rounded-ui-md border border-border-subtle/80 bg-surface-canvas p-ui-2-5 font-ui-mono text-ui-xs wrap-break-word whitespace-pre-wrap text-text-secondary">{field.value}</pre>
          {:else}
            <div
              class="font-ui-mono text-ui-xs wrap-break-word text-text-secondary"
            >
              {field.value}
            </div>
          {/if}
        </dd>
      </div>
    {/each}
  </dl>
{/snippet}

<div
  data-testid="blackboard-context-drawer"
  class="min-h-0 flex-1 space-y-ui-5 overflow-y-auto bg-surface-canvas p-ui-5"
>
  {#if resolved.kind === CONTEXT_VIEW_KIND.INPUT_TASK}
    {#if resolved.workflowFields.length > 0}
      <section data-testid="context-workflow-section" class="space-y-ui-2-5">
        <div class="flex items-center justify-between gap-ui-2">
          <h3
            class="text-ui-xs font-medium tracking-wide text-text-muted uppercase"
          >
            Workflow Context
          </h3>
          <Badge variant={BADGE_VARIANT.NEUTRAL} size={BADGE_SIZE.SM}>
            workflow
          </Badge>
        </div>
        {@render fieldList(resolved.workflowFields)}
      </section>
    {/if}

    {#if resolved.taskFields.length > 0}
      <section data-testid="context-task-section" class="space-y-ui-2-5">
        <div class="flex items-center justify-between gap-ui-2">
          <h3
            class="text-ui-xs font-medium tracking-wide text-text-muted uppercase"
          >
            Task Context
          </h3>
          <Badge variant={BADGE_VARIANT.ACCENT} size={BADGE_SIZE.SM}>
            task
          </Badge>
        </div>
        {@render fieldList(resolved.taskFields)}
      </section>
    {/if}
  {:else if resolved.kind === CONTEXT_VIEW_KIND.STEP}
    <section data-testid="context-step-section" class="space-y-ui-3">
      <div class="flex items-center justify-between gap-ui-2">
        <h3
          class="text-ui-xs font-medium tracking-wide text-text-muted uppercase"
        >
          Generated Context
        </h3>
        <Badge
          variant={BADGE_VARIANT.ACCENT}
          size={BADGE_SIZE.SM}
          data-testid="context-blackboard-key"
          class="font-ui-mono"
        >
          steps.{resolved.blackboardKey}
        </Badge>
      </div>
      {@render fieldList(resolved.fields)}
    </section>
  {:else}
    {@const empty = getContextEmptyMessage(resolved.reason)}
    <div
      data-testid="context-empty-state"
      class="flex h-full min-h-40 flex-col items-center justify-center rounded-ui-lg border border-dashed border-border-subtle bg-surface-base/40 p-ui-6 text-center"
    >
      <p class="text-ui-xs font-medium text-text-secondary">{empty.title}</p>
      <p class="mt-ui-1-5 max-w-xs text-caption text-text-muted">
        {empty.description}
      </p>
    </div>
  {/if}
</div>
