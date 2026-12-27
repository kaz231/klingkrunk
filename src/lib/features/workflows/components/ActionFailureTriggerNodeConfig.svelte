<script lang="ts">
  import type { GithubWorkflowInfo } from "$lib/features/projects";
  import {
    BADGE_SIZE,
    BADGE_VARIANT,
    Badge,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    Button,
    Switch,
  } from "$lib/ui";
  import type { ActionFailureSubWorkflowAny } from "../types.js";

  interface Props {
    actionFailureSubWorkflow?: ActionFailureSubWorkflowAny | null;
    githubWorkflows?: GithubWorkflowInfo[];
    subStepCount?: number;
    onUpdate?: (patch: Partial<ActionFailureSubWorkflowAny>) => void;
    onRemoveSubWorkflow?: () => void;
    onAddActionFailureStep?: () => void;
  }

  let {
    actionFailureSubWorkflow = {
      watchedWorkflows: [],
      autoRetry: false,
      steps: [],
    },
    githubWorkflows = [],
    subStepCount = 0,
    onUpdate,
    onRemoveSubWorkflow,
    onAddActionFailureStep,
  }: Props = $props();

  let watchedKeys = $derived(
    (actionFailureSubWorkflow?.watchedWorkflows ?? []).map((w) =>
      String(w).toLowerCase(),
    ),
  );

  let workflowOptions = $derived.by(() => {
    const known = (Array.isArray(githubWorkflows) ? githubWorkflows : []).map(
      (wf) => ({
        name: wf.name || wf.filename || wf.relative_path,
        relativePath: wf.relative_path,
        missing: false,
      }),
    );
    for (const raw of actionFailureSubWorkflow?.watchedWorkflows ?? []) {
      const trimmed = String(raw ?? "").trim();
      const lower = trimmed.toLowerCase();
      if (
        trimmed &&
        !known.some((wf) => wf.relativePath.toLowerCase() === lower)
      ) {
        known.push({
          name: trimmed,
          relativePath: trimmed,
          missing: true,
        });
      }
    }
    return known;
  });

  function toggleWorkflow(relativePath: string) {
    const current = Array.isArray(actionFailureSubWorkflow?.watchedWorkflows)
      ? actionFailureSubWorkflow.watchedWorkflows
      : [];
    const targetLower = relativePath.toLowerCase();
    const exists = current.some((w) => String(w).toLowerCase() === targetLower);
    const next = exists
      ? current.filter((w) => String(w).toLowerCase() !== targetLower)
      : [...current, relativePath];
    onUpdate?.({ watchedWorkflows: next });
  }
</script>

<div class="space-y-ui-4">
  <div
    class="flex items-center justify-between gap-ui-2 border-b border-border-subtle pb-ui-3"
  >
    <Badge variant={BADGE_VARIANT.DANGER} size={BADGE_SIZE.SM}>
      Auto-generated on Action Failure
    </Badge>
    <Button
      variant={BUTTON_VARIANT.DANGER}
      size={BUTTON_SIZE.SM}
      onclick={() => onRemoveSubWorkflow?.()}
    >
      Remove Sub-Workflow
    </Button>
  </div>

  <p class="text-ui-xs text-text-muted">
    Runs when a watched GitHub Action workflow on the open PR finishes with
    failed or cancelled status.
  </p>

  <div class="space-y-ui-2">
    <p class="text-ui-xs font-medium text-text-secondary">
      Watched GitHub Workflows
    </p>
    {#if workflowOptions.length === 0}
      <p
        data-testid="no-github-workflows-message"
        class="rounded-ui-lg border border-border-subtle bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-muted"
      >
        No GitHub Actions workflows found in
        <span class="font-ui-mono text-text-secondary">.github/workflows</span>.
      </p>
    {:else}
      <div
        class="space-y-ui-1-5 rounded-ui-lg border border-border-subtle bg-surface-canvas p-ui-2"
      >
        {#each workflowOptions as wf (wf.relativePath)}
          {@const isChecked = watchedKeys.includes(
            wf.relativePath.toLowerCase(),
          )}
          <label
            class="flex cursor-pointer items-start gap-ui-2 rounded-ui-md px-ui-2 py-ui-1-5 text-ui-xs transition hover:bg-surface-elevated/60"
          >
            <input
              type="checkbox"
              checked={isChecked}
              onchange={() => toggleWorkflow(wf.relativePath)}
              class="mt-0.5 size-3.5 rounded-ui-sm border-border-strong bg-surface-base text-accent-primary focus:ring-focus-ring"
            />
            <span class="min-w-0 flex-1">
              <span class="block font-medium text-text-primary">{wf.name}</span>
              <span
                class="block truncate font-ui-mono text-caption text-text-muted"
              >
                {wf.relativePath}{wf.missing ? " (not found in repo)" : ""}
              </span>
            </span>
          </label>
        {/each}
      </div>
    {/if}
  </div>

  <div
    class="flex items-center justify-between gap-ui-3 rounded-ui-lg border border-border-subtle bg-surface-canvas px-ui-3 py-ui-2"
  >
    <div class="min-w-0">
      <p class="text-ui-xs font-medium text-text-primary">
        Auto-retry failed workflow once
      </p>
      <p class="text-caption text-text-muted">
        Re-run failed jobs once before starting this sub-workflow if it fails
        again.
      </p>
    </div>
    <Switch
      checked={Boolean(actionFailureSubWorkflow?.autoRetry)}
      ariaLabel="Auto-retry failed workflow once"
      data-testid="action-failure-auto-retry-toggle"
      onclick={() =>
        onUpdate?.({
          autoRetry: !actionFailureSubWorkflow?.autoRetry,
        })}
    />
  </div>

  <div class="flex items-center justify-between gap-ui-2">
    <span class="text-ui-xs text-text-secondary">
      {subStepCount}
      {subStepCount === 1 ? "sub-step" : "sub-steps"} configured
    </span>
    <Button
      variant={BUTTON_VARIANT.PRIMARY}
      size={BUTTON_SIZE.SM}
      onclick={() => onAddActionFailureStep?.()}
    >
      + Add Action Failure Step
    </Button>
  </div>
</div>
