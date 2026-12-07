<script>
  import { BADGE_SIZE, BADGE_VARIANT, Badge } from "$lib/ui";
  import * as schema from "./stepSchema.js";

  let {
    branchTemplate = "",
    baseBranch = "",
    remoteBranches = [],
    onUpdate,
  } = $props();

  let previewBranch = $derived(
    schema.formatSampleBranchPreview(branchTemplate),
  );
</script>

<div class="space-y-ui-4">
  <div class="flex items-center gap-ui-2">
    <Badge variant={BADGE_VARIANT.ACCENT} size={BADGE_SIZE.SM}>
      Fixed First Step
    </Badge>
    <span class="text-ui-xs text-text-muted">
      Always runs first to create the task git worktree.
    </span>
  </div>

  <div>
    <div class="flex flex-wrap items-center justify-between gap-ui-2">
      <label
        for="wf-branch-template"
        class="block text-ui-xs font-medium text-text-secondary"
      >
        Branch Naming Template
      </label>
      <div class="flex flex-wrap items-center gap-ui-1-5">
        <span class="text-caption text-text-subtle">Placeholders:</span>
        {#each schema.BRANCH_PLACEHOLDERS as token (token)}
          <button
            type="button"
            onclick={() =>
              onUpdate?.({
                branchTemplate: schema.appendBranchPlaceholder(
                  branchTemplate,
                  token,
                ),
              })}
            title={token === "{ai-title}"
              ? "Generate a short branch title using the optional local LLM"
              : undefined}
            class="cursor-pointer rounded-ui-sm border border-border-default bg-surface-canvas px-ui-1-5 py-0.5 font-ui-mono text-caption text-accent-hover transition hover:border-accent-border hover:bg-surface-base"
          >
            {token}
          </button>
        {/each}
      </div>
    </div>

    <input
      id="wf-branch-template"
      type="text"
      value={branchTemplate}
      oninput={(e) => onUpdate?.({ branchTemplate: e.currentTarget.value })}
      placeholder={"e.g. feat/{key}-{title}"}
      class="mt-ui-1-5 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-sm text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
    />

    <p class="mt-ui-1-5 text-caption text-text-muted">
      Preview for
      <span class="font-ui-mono text-text-secondary">PROJ-123</span>
      ("Add user login flow"):
      <span
        data-testid="branch-preview"
        class="ml-ui-1 rounded-ui-sm bg-surface-canvas px-ui-1-5 py-0.5 font-ui-mono text-accent-hover"
      >
        {previewBranch || "—"}
      </span>
    </p>
  </div>

  <div>
    <label
      for="wf-base-branch"
      class="block text-ui-xs font-medium text-text-secondary"
    >
      Base Branch <span class="text-text-subtle">(optional)</span>
    </label>
    <select
      id="wf-base-branch"
      value={baseBranch}
      onchange={(e) => onUpdate?.({ baseBranch: e.currentTarget.value })}
      class="mt-ui-1-5 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-sm text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
    >
      <option value="">Current HEAD (default)</option>
      {#if baseBranch && !remoteBranches.includes(baseBranch)}
        <option value={baseBranch}>
          {baseBranch} (not in remote refs)
        </option>
      {/if}
      {#each remoteBranches as branch (branch)}
        <option value={branch}>{branch}</option>
      {/each}
    </select>
  </div>
</div>
