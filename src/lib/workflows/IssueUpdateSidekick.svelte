<script>
  import { untrack } from "svelte";
  import { listProjectIssueStatuses } from "../api/index.js";
  import {
    ISSUE_HOSTING,
    isGithubHosting,
    isJiraHosting,
  } from "../issueHosting.js";
  import {
    BADGE_SIZE,
    BADGE_VARIANT,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    Badge,
    Button,
  } from "$lib/ui";
  import {
    ISSUE_UPDATE_STATUS_CONDITIONS,
    buildIssueStatusOptions,
    resolveSelectedIssueStatus,
    validateIssueUpdate,
  } from "./stepSchema.js";

  let { localKey, issueUpdate, project, onAttach, onUpdate, onRemove } =
    $props();

  let issueSource = $derived(project?.issue_source ?? ISSUE_HOSTING.JIRA);
  let supportsIssueUpdate = $derived(
    isJiraHosting(issueSource) || isGithubHosting(issueSource),
  );
  let isGithub = $derived(isGithubHosting(issueSource));

  let jiraStatuses = $state([]);
  let loadingStatuses = $state(false);
  let statusesError = $state("");
  let loadedForProjectId = $state(null);

  let statusOptions = $derived(
    buildIssueStatusOptions({
      isGithub,
      jiraStatuses,
      currentStatus: issueUpdate?.status,
    }),
  );

  let selectedStatus = $derived(
    resolveSelectedIssueStatus(statusOptions, issueUpdate?.status),
  );

  let validationError = $derived(validateIssueUpdate(issueUpdate));

  async function loadJiraStatuses(projectId) {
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
    const attached = Boolean(issueUpdate);
    const source = issueSource;
    const projectId = project?.id ?? null;
    if (!attached || !isJiraHosting(source) || !projectId) {
      return;
    }
    const alreadyLoaded = untrack(() => loadedForProjectId === projectId);
    if (!alreadyLoaded) {
      untrack(() => loadJiraStatuses(projectId));
    }
  });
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
        <div class="flex flex-wrap items-center justify-between gap-ui-2">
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

        <div class="mt-ui-3 grid gap-ui-3 sm:grid-cols-2">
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
                onchange={(e) => onUpdate({ status: e.currentTarget.value })}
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
                value={issueUpdate.status}
                oninput={(e) => onUpdate({ status: e.currentTarget.value })}
                placeholder={isGithub
                  ? "open, closed, reopened, completed, not_planned, or duplicate"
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
              Parent Step Status Condition
            </label>
            <select
              id="wf-issue-condition-{localKey}"
              value={issueUpdate.statusCondition}
              onchange={(e) =>
                onUpdate({ statusCondition: e.currentTarget.value })}
              class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-2-5 py-ui-1-5 text-ui-xs text-text-primary focus:border-accent-hover focus:outline-none"
            >
              {#each ISSUE_UPDATE_STATUS_CONDITIONS as cond (cond.value)}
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
              checked={issueUpdate.assignToMe}
              onchange={(e) =>
                onUpdate({ assignToMe: e.currentTarget.checked })}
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
              checked={issueUpdate.skipIfFailed}
              onchange={(e) =>
                onUpdate({ skipIfFailed: e.currentTarget.checked })}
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
      </div>
    {/if}
  </div>
{/if}
