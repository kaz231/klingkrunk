<script>
  import {
    Alert,
    ALERT_SIZE,
    ALERT_VARIANT,
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
  } from "$lib/ui";
  import {
    ISSUE_SOURCE_OPTIONS,
    isJiraHosting,
    normalizeIssueSource,
  } from "./issueHosting.js";
  import { formatSlackAccountOptionLabel } from "./projectPageHelpers.js";

  const baseId = $props.id();
  const issueSourceSelectId = `${baseId}-issue-source`;
  const jiraJqlInputId = `${baseId}-jira-jql`;
  const githubSelectId = `${baseId}-github`;
  const slackSelectId = `${baseId}-slack`;

  let {
    project = null,
    issueSource = normalizeIssueSource(project?.issue_source),
    jiraJql = typeof project?.jira_jql === "string" ? project.jira_jql : "",
    githubAccounts = [],
    slackAccounts = [],
    savingIssueSource = false,
    issueSourceError = "",
    savingJiraJql = false,
    jiraJqlError = "",
    savingGithub = false,
    savingSlack = false,
    connectorError = "",
    onIssueSourceChange,
    onJiraJqlSave,
    onAssignGithubAccount,
    onAssignSlackAccount,
    onOpenSettings,
  } = $props();

  let issueSourceSelectEl = $state(null);
  let githubSelectEl = $state(null);
  let slackSelectEl = $state(null);
  let jiraJqlDraft = $state("");
  let lastSyncedProjectId = null;
  let lastSyncedSavedJql = "";

  let selectedGithubId = $derived(project?.github_connector_id ?? "");
  let selectedSlackId = $derived(project?.slack_connector_id ?? "");
  let isJiraProject = $derived(isJiraHosting(issueSource));
  let normalizedSavedJiraJql = $derived(
    typeof jiraJql === "string" ? jiraJql.trim() : "",
  );
  let jiraJqlDirty = $derived(jiraJqlDraft.trim() !== normalizedSavedJiraJql);

  $effect(() => {
    const projectId = project?.id ?? null;
    const saved = normalizedSavedJiraJql;
    if (
      projectId !== lastSyncedProjectId ||
      (saved !== lastSyncedSavedJql && !savingJiraJql)
    ) {
      lastSyncedProjectId = projectId;
      lastSyncedSavedJql = saved;
      jiraJqlDraft = saved;
    }
  });

  $effect(() => {
    void issueSourceError;
    if (issueSourceSelectEl && !savingIssueSource) {
      issueSourceSelectEl.value = issueSource;
    }
  });

  $effect(() => {
    void connectorError;
    if (githubSelectEl && !savingGithub) {
      githubSelectEl.value = selectedGithubId;
    }
  });

  $effect(() => {
    void connectorError;
    if (slackSelectEl && !savingSlack) {
      slackSelectEl.value = selectedSlackId;
    }
  });
</script>

<div
  class="min-h-0 flex-1 overflow-y-auto px-ui-8 py-ui-6"
  role="tabpanel"
  data-testid="project-settings-panel"
>
  <div class="mx-auto max-w-4xl space-y-ui-4">
    <section
      class="rounded-ui-xl border border-border-subtle bg-surface-subtle p-ui-6"
    >
      <h2 class="text-ui-sm font-semibold text-text-strong">Issue Source</h2>
      <p class="mt-ui-1 text-ui-xs text-text-muted">
        Choose whether issues and tasks for this project use Jira or GitHub.
      </p>

      {#if issueSourceError}
        <Alert
          variant={ALERT_VARIANT.DANGER}
          size={ALERT_SIZE.SM}
          class="mt-ui-4"
          data-testid="project-issue-source-error"
        >
          {issueSourceError}
        </Alert>
      {/if}

      <div class="mt-ui-5 flex flex-wrap items-center justify-between gap-ui-3">
        <label
          for={issueSourceSelectId}
          class="text-ui-xs font-medium text-text-primary"
        >
          Issue source
        </label>
        <select
          bind:this={issueSourceSelectEl}
          id={issueSourceSelectId}
          data-testid="project-page-issue-source"
          value={issueSource}
          disabled={savingIssueSource || !project?.id}
          onchange={(event) =>
            onIssueSourceChange?.(
              normalizeIssueSource(event.currentTarget.value),
            )}
          class="min-w-56 cursor-pointer rounded-ui-md border border-border-default bg-surface-base px-ui-2-5 py-ui-1-5 text-ui-xs text-text-primary transition focus:border-accent-primary focus:ring-2 focus:ring-focus-ring focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
        >
          {#each ISSUE_SOURCE_OPTIONS as option (option.value)}
            <option value={option.value}>{option.label}</option>
          {/each}
        </select>
      </div>

      {#if isJiraProject}
        <div class="mt-ui-5 border-t border-border-subtle pt-ui-5">
          {#if jiraJqlError}
            <Alert
              variant={ALERT_VARIANT.DANGER}
              size={ALERT_SIZE.SM}
              class="mb-ui-4"
              data-testid="project-settings-jira-jql-error"
            >
              {jiraJqlError}
            </Alert>
          {/if}

          <form
            onsubmit={(event) => {
              event.preventDefault();
              onJiraJqlSave?.(jiraJqlDraft.trim());
            }}
            class="space-y-ui-2"
          >
            <div class="flex flex-wrap items-baseline justify-between gap-ui-2">
              <label
                for={jiraJqlInputId}
                class="text-ui-xs font-medium text-text-primary"
              >
                Base JQL query
              </label>
              <span class="text-caption text-text-muted">
                Leave empty to show all Jira issues.
              </span>
            </div>
            <div class="flex flex-wrap items-center gap-ui-2">
              <input
                id={jiraJqlInputId}
                type="text"
                bind:value={jiraJqlDraft}
                data-testid="project-settings-jira-jql"
                placeholder="e.g. project = ENG AND status != Done ORDER BY updated DESC"
                disabled={savingJiraJql || !project?.id}
                class="min-w-0 flex-1 rounded-ui-md border border-border-default bg-surface-base px-ui-2-5 py-ui-1-5 font-ui-mono text-ui-xs text-text-primary transition placeholder:text-text-subtle focus:border-accent-primary focus:ring-2 focus:ring-focus-ring focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
              />
              <Button
                type="submit"
                variant={BUTTON_VARIANT.SECONDARY}
                size={BUTTON_SIZE.SM}
                data-testid="project-settings-jira-jql-save"
                disabled={savingJiraJql || !project?.id || !jiraJqlDirty}
              >
                {savingJiraJql ? "Saving..." : "Save"}
              </Button>
            </div>
          </form>
        </div>
      {/if}
    </section>

    <section
      class="rounded-ui-xl border border-border-subtle bg-surface-subtle p-ui-6"
    >
      <h2 class="text-ui-sm font-semibold text-text-strong">
        Connector Settings
      </h2>
      <p class="mt-ui-1 text-ui-xs text-text-muted">
        Assign a GitHub account and Slack workspace used by workflows and issue
        specs for this project.
      </p>

      {#if connectorError}
        <Alert
          variant={ALERT_VARIANT.DANGER}
          size={ALERT_SIZE.SM}
          class="mt-ui-4"
          data-testid="project-settings-connector-error"
        >
          {connectorError}
        </Alert>
      {/if}

      <div class="mt-ui-5 space-y-ui-4">
        <div class="flex flex-wrap items-center justify-between gap-ui-3">
          <label
            for={githubSelectId}
            class="text-ui-xs font-medium text-text-primary"
          >
            GitHub Account
          </label>
          {#if githubAccounts.length > 0}
            <select
              bind:this={githubSelectEl}
              id={githubSelectId}
              data-testid="project-settings-github-select"
              value={selectedGithubId}
              disabled={savingGithub || !project?.id}
              onchange={(e) =>
                onAssignGithubAccount?.(e.currentTarget.value || null)}
              class="min-w-56 cursor-pointer rounded-ui-md border border-border-default bg-surface-base px-ui-2-5 py-ui-1-5 text-ui-xs text-text-primary transition focus:border-accent-primary focus:ring-2 focus:ring-focus-ring focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
            >
              <option value="">None (unassigned)</option>
              {#each githubAccounts as acc (acc.id)}
                <option value={acc.id}>
                  {acc.account_name ?? acc.id}
                </option>
              {/each}
            </select>
          {:else}
            <button
              type="button"
              data-testid="project-settings-connect-github"
              onclick={() => onOpenSettings?.()}
              class="cursor-pointer rounded-ui-sm text-ui-xs text-accent-hover underline transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
            >
              Connect a GitHub account in Settings
            </button>
          {/if}
        </div>

        <div class="flex flex-wrap items-center justify-between gap-ui-3">
          <label
            for={slackSelectId}
            class="text-ui-xs font-medium text-text-primary"
          >
            Slack Workspace
          </label>
          {#if slackAccounts.length > 0}
            <select
              bind:this={slackSelectEl}
              id={slackSelectId}
              data-testid="project-settings-slack-select"
              value={selectedSlackId}
              disabled={savingSlack || !project?.id}
              onchange={(e) =>
                onAssignSlackAccount?.(e.currentTarget.value || null)}
              class="min-w-56 cursor-pointer rounded-ui-md border border-border-default bg-surface-base px-ui-2-5 py-ui-1-5 text-ui-xs text-text-primary transition focus:border-accent-primary focus:ring-2 focus:ring-focus-ring focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
            >
              <option value="">None (unassigned)</option>
              {#each slackAccounts as acc (acc.id)}
                <option value={acc.id}>
                  {formatSlackAccountOptionLabel(acc)}
                </option>
              {/each}
            </select>
          {:else}
            <button
              type="button"
              data-testid="project-settings-connect-slack"
              onclick={() => onOpenSettings?.()}
              class="cursor-pointer rounded-ui-sm text-ui-xs text-accent-hover underline transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
            >
              Connect a Slack workspace in Settings
            </button>
          {/if}
        </div>
      </div>
    </section>
  </div>
</div>
