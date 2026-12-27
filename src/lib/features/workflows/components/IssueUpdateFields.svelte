<script lang="ts">
  import { untrack } from "svelte";
  import { listProjectIssueStatuses } from "$lib/features/projects";
  import {
    ISSUE_HOSTING,
    isGithubHosting,
    isJiraHosting,
  } from "$lib/shared/utils/issueHosting.js";
  import {
    ISSUE_UPDATE_STATUS_CONDITIONS,
    buildIssueStatusOptions,
    resolveSelectedIssueStatus,
    validateIssueUpdate,
  } from "../stepSchema.js";
  import type { IssueUpdateDraft, WorkflowProjectLike } from "../types.js";

  interface StatusConditionOption {
    readonly value: string;
    readonly label: string;
  }

  interface Props {
    localKey: number | string;
    value: Partial<IssueUpdateDraft> | null | undefined;
    project?: WorkflowProjectLike;
    active?: boolean;
    conditionLabel?: string;
    statusConditions?: readonly StatusConditionOption[];
    onUpdate?: (patch: Partial<IssueUpdateDraft>) => void;
  }

  let {
    localKey,
    value,
    project = null,
    active = true,
    conditionLabel = "Parent Step Status Condition",
    statusConditions = ISSUE_UPDATE_STATUS_CONDITIONS,
    onUpdate,
  }: Props = $props();

  let issueSource = $derived(project?.issue_source ?? ISSUE_HOSTING.JIRA);
  let isGithub = $derived(isGithubHosting(issueSource));

  let jiraStatuses = $state<string[]>([]);
  let loadingStatuses = $state(false);
  let statusesError = $state("");
  let loadedForProjectId = $state<number | null>(null);

  let statusOptions = $derived(
    buildIssueStatusOptions({
      isGithub,
      jiraStatuses,
      currentStatus: value?.status,
    }),
  );

  let selectedStatus = $derived(
    resolveSelectedIssueStatus(statusOptions, value?.status),
  );

  let validationError = $derived(validateIssueUpdate(value));

  async function loadJiraStatuses(projectId: number | null | undefined) {
    if (!projectId) return;
    loadingStatuses = true;
    statusesError = "";
    try {
      const list = await listProjectIssueStatuses(projectId);
      jiraStatuses = Array.isArray(list) ? list : [];
      loadedForProjectId = projectId;
    } catch (err) {
      statusesError = String(err);
      jiraStatuses = [];
    } finally {
      loadingStatuses = false;
    }
  }

  $effect(() => {
    const isEnabled = Boolean(active && value);
    const source = issueSource;
    const projectId = project?.id ?? null;
    if (!isEnabled || !isJiraHosting(source) || !projectId) {
      return;
    }
    const alreadyLoaded = untrack(() => loadedForProjectId === projectId);
    if (!alreadyLoaded) {
      untrack(() => loadJiraStatuses(projectId));
    }
  });
</script>

<div class="grid gap-ui-3 sm:grid-cols-2">
  <div>
    <div class="flex items-center justify-between gap-ui-2">
      <label
        for="wf-issue-status-{localKey}"
        class="block text-caption font-medium text-text-secondary"
      >
        Target Status
      </label>
      {#if !isGithub && project?.id}
        <button
          type="button"
          onclick={() => loadJiraStatuses(project.id)}
          disabled={loadingStatuses}
          class="cursor-pointer text-caption text-accent-hover hover:underline disabled:opacity-50"
        >
          {loadingStatuses ? "Loading..." : "Refresh statuses"}
        </button>
      {/if}
    </div>

    {#if statusOptions.length > 0}
      <select
        id="wf-issue-status-{localKey}"
        value={selectedStatus}
        onchange={(e) => onUpdate?.({ status: e.currentTarget.value })}
        class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-2-5 py-ui-1-5 text-ui-xs text-text-primary focus:border-accent-hover focus:outline-none"
      >
        <option value="">Select status...</option>
        {#each statusOptions as opt (opt.value)}
          <option value={opt.value}>{opt.label}</option>
        {/each}
      </select>
    {:else}
      <input
        id="wf-issue-status-{localKey}"
        type="text"
        value={value?.status ?? ""}
        oninput={(e) => onUpdate?.({ status: e.currentTarget.value })}
        placeholder={isGithub
          ? "Backlog, Todo, In progress, In review, or Done"
          : "e.g. In Progress"}
        class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-2-5 py-ui-1-5 text-ui-xs text-text-primary placeholder:text-text-muted focus:border-accent-hover focus:outline-none"
      />
    {/if}

    {#if statusesError}
      <p class="mt-ui-1 text-caption text-status-danger-text">
        Could not load Jira statuses: {statusesError}
      </p>
    {/if}
  </div>

  <div>
    <label
      for="wf-issue-condition-{localKey}"
      class="block text-caption font-medium text-text-secondary"
    >
      {conditionLabel}
    </label>
    <select
      id="wf-issue-condition-{localKey}"
      value={value?.statusCondition ?? ""}
      onchange={(e) => onUpdate?.({ statusCondition: e.currentTarget.value })}
      class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-2-5 py-ui-1-5 text-ui-xs text-text-primary focus:border-accent-hover focus:outline-none"
    >
      {#each statusConditions as cond (cond.value)}
        <option value={cond.value}>{cond.label}</option>
      {/each}
    </select>
  </div>
</div>

<div class="mt-ui-3 flex flex-wrap items-center gap-ui-4">
  <label
    for="wf-issue-assign-{localKey}"
    class="inline-flex cursor-pointer items-center gap-ui-2 text-ui-xs text-text-secondary"
  >
    <input
      id="wf-issue-assign-{localKey}"
      type="checkbox"
      checked={Boolean(value?.assignToMe)}
      onchange={(e) => onUpdate?.({ assignToMe: e.currentTarget.checked })}
      class="rounded-ui-sm border border-border-default bg-surface-canvas"
    />
    <span>Assign to me</span>
  </label>

  <label
    for="wf-issue-skip-{localKey}"
    class="inline-flex cursor-pointer items-center gap-ui-2 text-ui-xs text-text-secondary"
  >
    <input
      id="wf-issue-skip-{localKey}"
      type="checkbox"
      checked={Boolean(value?.skipIfFailed)}
      onchange={(e) => onUpdate?.({ skipIfFailed: e.currentTarget.checked })}
      class="rounded-ui-sm border border-border-default bg-surface-canvas"
    />
    <span>Skip if failed</span>
  </label>
</div>

{#if validationError}
  <p class="mt-ui-2 text-caption text-status-danger-text" role="alert">
    {validationError}
  </p>
{/if}
