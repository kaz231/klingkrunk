<script lang="ts">
  import { formatAgentLabel } from "$lib/shared/utils/codingAgents.js";
  import { isJiraHosting } from "$lib/shared/utils/issueHosting.js";
  import {
    Badge,
    BADGE_SIZE,
    BADGE_VARIANT,
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
  } from "$lib/ui";
  import type { CreatedIssueForSpecResult } from "../specRunner.js";
  import type { IssueSpec } from "../types.js";
  import IssueSpecRunner from "./IssueSpecRunner.svelte";

  interface Props {
    spec: IssueSpec;
    atlassianConnected?: boolean;
    atlassianHasWriteScope?: boolean;
    githubConnected?: boolean;
    onEdit?: (spec: IssueSpec) => void;
    onDelete?: (id: number) => void;
    onOpenSettings?: () => void;
    onIssueCreated?: (issue: CreatedIssueForSpecResult) => void;
    checkVscodeAvailable?: () => Promise<boolean>;
    openFileInVscode?: (
      projectPath: string,
      filePath: string,
    ) => Promise<unknown>;
    revealFileInFinder?: (
      projectPath: string,
      filePath: string,
    ) => Promise<unknown>;
  }

  let {
    spec,
    atlassianConnected = false,
    atlassianHasWriteScope = false,
    githubConnected = false,
    onEdit,
    onDelete,
    onOpenSettings,
    onIssueCreated,
    checkVscodeAvailable = undefined,
    openFileInVscode = undefined,
    revealFileInFinder = undefined,
  }: Props = $props();

  interface IssueSpecRunnerHandle {
    hasActiveWork?: () => boolean;
    cancelActiveGeneration?: () => Promise<void>;
  }

  let runnerRef = $state<IssueSpecRunnerHandle | null>(null);
  let confirmDelete = $state(false);
  let busy = $state(false);
  let lastSpecId: number | null = null;

  $effect(() => {
    const id = spec?.id ?? null;
    if (id !== lastSpecId) {
      lastSpecId = id;
      confirmDelete = false;
    }
  });

  /**
   * Returns whether the embedded runner holds active input, a draft, or an in-flight request.
   */
  export function hasActiveWork(): boolean {
    return runnerRef?.hasActiveWork?.() ?? false;
  }

  /**
   * Cancels any in-flight draft generation in the embedded runner.
   */
  export async function cancelActiveGeneration(): Promise<void> {
    await runnerRef?.cancelActiveGeneration?.();
  }
</script>

<div class="flex h-full flex-col overflow-hidden">
  <header
    class="flex shrink-0 flex-wrap items-start justify-between gap-ui-4 border-b border-border-subtle px-ui-6 py-ui-4"
  >
    <div class="min-w-0 flex-1">
      <div class="flex flex-wrap items-center gap-ui-2">
        <h2 class="truncate text-ui-lg font-semibold text-text-strong">
          {spec.title}
        </h2>
        <Badge
          variant={isJiraHosting(spec.issue_hosting)
            ? BADGE_VARIANT.ACCENT
            : BADGE_VARIANT.HIGHLIGHT}
          size={BADGE_SIZE.SM}
          class="uppercase"
        >
          {spec.issue_hosting}
        </Badge>
      </div>
      <div
        class="mt-ui-1-5 flex flex-wrap items-center gap-ui-2 text-ui-xs text-text-muted"
      >
        <span>
          Project:
          <strong class="font-medium text-text-primary">
            {spec.project_name}
          </strong>
        </span>
        <span aria-hidden="true">·</span>
        {#if isJiraHosting(spec.issue_hosting)}
          <span>
            Target:
            <strong class="font-ui-mono font-medium text-text-primary">
              {spec.jira_project_key}
            </strong>
            ({spec.jira_issue_type})
          </span>
        {:else}
          <span>
            Repo:
            <strong class="font-ui-mono font-medium text-text-primary">
              {spec.github_repo || "auto-detect"}
            </strong>
          </span>
        {/if}
        <span aria-hidden="true">·</span>
        <span>
          Agent:
          <strong class="font-medium text-text-primary">
            {formatAgentLabel(spec.agent_id)}
            {#if spec.agent_model}
              ({spec.agent_model})
            {/if}
          </strong>
        </span>
      </div>
      {#if spec.labels?.length > 0}
        <div class="mt-ui-2 flex flex-wrap gap-ui-1-5">
          {#each spec.labels as label (label)}
            <Badge variant={BADGE_VARIANT.NEUTRAL} size={BADGE_SIZE.SM}>
              {label}
            </Badge>
          {/each}
        </div>
      {/if}
    </div>

    {#if onEdit || onDelete}
      <div class="flex shrink-0 items-center gap-ui-2">
        {#if onEdit}
          <Button
            variant={BUTTON_VARIANT.SECONDARY}
            size={BUTTON_SIZE.SM}
            onclick={() => onEdit?.(spec)}
            disabled={busy}
          >
            Edit
          </Button>
        {/if}
        {#if onDelete}
          {#if confirmDelete}
            <Button
              variant={BUTTON_VARIANT.DANGER}
              size={BUTTON_SIZE.SM}
              onclick={() => onDelete?.(spec.id)}
            >
              Confirm Delete
            </Button>
            <Button
              variant={BUTTON_VARIANT.GHOST}
              size={BUTTON_SIZE.SM}
              onclick={() => (confirmDelete = false)}
            >
              Cancel
            </Button>
          {:else}
            <Button
              variant={BUTTON_VARIANT.DANGER}
              size={BUTTON_SIZE.SM}
              onclick={() => (confirmDelete = true)}
              disabled={busy}
            >
              Delete
            </Button>
          {/if}
        {/if}
      </div>
    {/if}
  </header>

  <div class="min-h-0 flex-1 overflow-hidden">
    <IssueSpecRunner
      bind:this={runnerRef}
      {spec}
      {atlassianConnected}
      {atlassianHasWriteScope}
      {githubConnected}
      {checkVscodeAvailable}
      {openFileInVscode}
      {revealFileInFinder}
      {onOpenSettings}
      {onIssueCreated}
      onBusyChange={(isBusy) => {
        busy = isBusy;
      }}
    />
  </div>
</div>
