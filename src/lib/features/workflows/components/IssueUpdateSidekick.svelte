<script lang="ts">
  import {
    ISSUE_HOSTING,
    isGithubHosting,
    isJiraHosting,
  } from "$lib/shared/utils/issueHosting.js";
  import {
    BADGE_SIZE,
    BADGE_VARIANT,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    Badge,
    Button,
  } from "$lib/ui";
  import type { IssueUpdateDraft, WorkflowProjectLike } from "../types.js";
  import IssueUpdateFields from "./IssueUpdateFields.svelte";

  interface Props {
    localKey: number | string;
    issueUpdate: IssueUpdateDraft | null | undefined;
    project?: WorkflowProjectLike;
    onAttach?: () => void;
    onUpdate?: (patch: Partial<IssueUpdateDraft>) => void;
    onRemove?: () => void;
  }

  let {
    localKey,
    issueUpdate,
    project = null,
    onAttach,
    onUpdate,
    onRemove,
  }: Props = $props();

  let issueSource = $derived(project?.issue_source ?? ISSUE_HOSTING.JIRA);
  let supportsIssueUpdate = $derived(
    isJiraHosting(issueSource) || isGithubHosting(issueSource),
  );
  let isGithub = $derived(isGithubHosting(issueSource));
</script>

{#if supportsIssueUpdate}
  <div
    class="relative mt-ui-2 ml-ui-4 pl-ui-5"
    data-testid="issue-update-sidekick"
  >
    {#if !issueUpdate}
      <Button
        variant={BUTTON_VARIANT.SUBTLE}
        size={BUTTON_SIZE.SM}
        onclick={onAttach}
        class="border-dashed border-accent-hover/40 text-accent-hover"
      >
        <span aria-hidden="true">+</span>
        <span>
          Add {isGithub ? "GitHub" : "Jira"} Issue Update Sub-step
        </span>
      </Button>
    {:else}
      <div
        class="rounded-ui-xl border border-accent-hover/30 bg-surface-subtle p-ui-3-5 shadow-sm"
      >
        <div
          class="mb-ui-3 flex flex-wrap items-center justify-between gap-ui-2"
        >
          <div class="flex items-center gap-ui-2">
            <Badge variant={BADGE_VARIANT.ACCENT} size={BADGE_SIZE.SM}>
              Sub-step
            </Badge>
            <span class="text-ui-xs font-semibold text-text-primary">
              {isGithub ? "GitHub Issue Update" : "Jira Issue Update"}
            </span>
          </div>
          <Button
            variant={BUTTON_VARIANT.SUBTLE}
            size={BUTTON_SIZE.SM}
            onclick={onRemove}
          >
            Remove
          </Button>
        </div>

        <IssueUpdateFields
          {localKey}
          value={issueUpdate}
          {project}
          active={Boolean(issueUpdate)}
          {onUpdate}
        />
      </div>
    {/if}
  </div>
{/if}
