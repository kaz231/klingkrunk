<script lang="ts">
  import {
    ActionMenu,
    Alert,
    ALERT_SIZE,
    ALERT_VARIANT,
    Badge,
    BADGE_SIZE,
    BADGE_VARIANT,
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    Tooltip,
  } from "$lib/ui";
  import {
    isGithubHosting,
    isJiraHosting,
  } from "$lib/shared/utils/issueHosting.js";
  import type { IssueSpec } from "../types.js";

  interface Props {
    specs?: IssueSpec[];
    selectedSpecId?: number | null;
    loading?: boolean;
    error?: string;
    disabled?: boolean;
    onSelect?: (id: number) => void;
    onCreateNew?: () => void;
    onDuplicate?: (spec: IssueSpec) => void;
  }

  let {
    specs = [],
    selectedSpecId = null,
    loading = false,
    error = "",
    disabled = false,
    onSelect,
    onCreateNew,
    onDuplicate,
  }: Props = $props();
</script>

<aside
  class="flex w-72 shrink-0 flex-col border-r border-border-subtle bg-surface-subtle"
  aria-label="Issue spec templates"
>
  <div
    class="flex items-center justify-between border-b border-border-subtle p-ui-4"
  >
    <div>
      <h1 class="text-ui-sm font-semibold text-text-strong">Issue Specs</h1>
      <p class="text-caption text-text-muted">
        {specs.length}
        {specs.length === 1 ? "template" : "templates"}
      </p>
    </div>
    <Button
      variant={BUTTON_VARIANT.SUBTLE}
      size={BUTTON_SIZE.SM}
      onclick={() => onCreateNew?.()}
    >
      <span aria-hidden="true">+</span>
      <span>New Spec</span>
    </Button>
  </div>

  <div class="flex-1 space-y-ui-1 overflow-y-auto p-ui-2">
    {#if error}
      <Alert
        variant={ALERT_VARIANT.DANGER}
        size={ALERT_SIZE.SM}
        data-testid="issue-spec-error-banner"
      >
        {error}
      </Alert>
    {/if}

    {#if loading && specs.length === 0}
      <p class="px-ui-3 py-ui-6 text-center text-ui-xs text-text-subtle">
        Loading issue specs...
      </p>
    {:else if specs.length === 0}
      <div
        class="mt-ui-2 rounded-ui-lg border border-dashed border-border-subtle px-ui-3 py-ui-6 text-center"
      >
        <p class="text-ui-xs font-medium text-text-secondary">No specs yet</p>
        <p class="mt-ui-1 text-caption text-text-subtle">
          Create a template pairing a project, Jira or GitHub, and an AI agent.
        </p>
      </div>
    {:else}
      {#each specs as item (item.id)}
        {@const isSelected = selectedSpecId === item.id}
        <div
          data-testid="issue-spec-item"
          data-spec-id={item.id}
          class="relative rounded-ui-lg border transition {isSelected
            ? 'border-accent-border bg-accent-subtle text-text-strong'
            : 'border-transparent text-text-secondary hover:bg-surface-elevated/70 hover:text-text-strong'}"
        >
          <Tooltip
            text={item.title}
            floating
            fullWidth
            tooltipTestId="issue-spec-title-tooltip"
            data-testid="issue-spec-tooltip-wrapper"
          >
            {#snippet children({ tooltipId })}
              <button
                type="button"
                onclick={() => onSelect?.(item.id)}
                aria-current={isSelected ? "true" : undefined}
                aria-describedby={tooltipId}
                class="flex w-full min-w-0 cursor-pointer flex-col gap-ui-1 rounded-ui-lg px-ui-3 py-ui-2-5 pr-ui-10 text-left transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
              >
                <div
                  class="flex w-full min-w-0 items-center justify-between gap-ui-2"
                >
                  <span
                    data-testid="issue-spec-title"
                    class="min-w-0 truncate text-ui-sm font-medium"
                  >
                    {item.title}
                  </span>
                  <Badge
                    variant={isJiraHosting(item.issue_hosting)
                      ? BADGE_VARIANT.ACCENT
                      : BADGE_VARIANT.NEUTRAL}
                    size={BADGE_SIZE.XS}
                    class="shrink-0 uppercase"
                  >
                    {item.issue_hosting}
                  </Badge>
                </div>
                <div
                  class="flex w-full min-w-0 items-center gap-ui-1-5 truncate text-caption text-text-muted"
                >
                  <span class="truncate">{item.project_name}</span>
                  {#if isJiraHosting(item.issue_hosting) && item.jira_project_key}
                    <span aria-hidden="true">·</span>
                    <span class="font-ui-mono">{item.jira_project_key}</span>
                  {:else if isGithubHosting(item.issue_hosting) && item.github_repo}
                    <span aria-hidden="true">·</span>
                    <span class="truncate font-ui-mono">
                      {item.github_repo}
                    </span>
                  {/if}
                </div>
              </button>
            {/snippet}
          </Tooltip>

          <div class="absolute top-ui-2 right-ui-2">
            <ActionMenu
              label="Issue spec actions"
              menuId={`issue-spec-actions-menu-${item.id}`}
              triggerTestId="issue-spec-actions-trigger"
              menuTestId="issue-spec-actions-menu"
              {disabled}
              items={[
                {
                  id: "duplicate",
                  label: "Duplicate",
                  onSelect: () => onDuplicate?.(item),
                },
              ]}
            />
          </div>
        </div>
      {/each}
    {/if}
  </div>
</aside>
