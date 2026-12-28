<script lang="ts">
  import type { GitInfo, Project } from "$lib/features/projects";
  import { Button, BUTTON_SIZE, BUTTON_VARIANT, GitIcon } from "$lib/ui";

  interface Props {
    project: Project;
    gitInfo?: GitInfo | null;
    backLabel: string;
    mutating?: boolean;
    onBack?: () => void;
    onNewWorkflow?: () => void;
  }

  let {
    project,
    gitInfo = null,
    backLabel,
    mutating = false,
    onBack,
    onNewWorkflow,
  }: Props = $props();
</script>

<header
  class="flex shrink-0 flex-wrap items-center justify-between gap-ui-4 border-b border-border-subtle px-ui-8 py-ui-5"
>
  <div class="flex min-w-0 items-center gap-ui-3">
    <Button
      variant={BUTTON_VARIANT.SECONDARY}
      size={BUTTON_SIZE.SM}
      onclick={() => onBack?.()}
    >
      <span aria-hidden="true">←</span>
      <span>{backLabel}</span>
    </Button>
    <div class="min-w-0">
      <div class="flex items-center gap-ui-2-5">
        <h1
          class="truncate text-ui-lg font-bold tracking-tight text-text-strong"
        >
          {project.name} — Workflows
        </h1>
        {#if gitInfo?.is_repo}
          <span
            class="inline-flex items-center gap-ui-1-5 rounded-ui-full border border-border-default bg-surface-base px-ui-2 py-0.5 text-ui-xs font-medium text-text-primary"
          >
            <GitIcon class="size-3 shrink-0 text-status-warning" />
            <span class="font-ui-mono">{gitInfo.branch ?? "HEAD"}</span>
          </span>
        {/if}
      </div>
      <p class="mt-0.5 truncate font-ui-mono text-ui-xs text-text-subtle">
        {project.path}
      </p>
    </div>
  </div>
  <Button
    variant={BUTTON_VARIANT.PRIMARY}
    size={BUTTON_SIZE.MD}
    disabled={mutating}
    onclick={() => onNewWorkflow?.()}
  >
    <span aria-hidden="true">+</span>
    <span>New Workflow</span>
  </Button>
</header>
