<script lang="ts">
  import type { Project } from "$lib/features/projects";
  import {
    orderWorkflowPreviewNodes,
    type Workflow,
  } from "$lib/features/workflows";
  import {
    Alert,
    ALERT_SIZE,
    ALERT_VARIANT,
    Badge,
    BADGE_SIZE,
    BADGE_VARIANT,
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    SearchableSelect,
  } from "$lib/ui";
  import { filterBranchOptions, type BranchOption } from "../branchSelector.js";
  import type { CreateTaskIssueSummary } from "../createTaskActions.js";
  import { ISSUE_HOSTING } from "$lib/shared/utils/issueHosting.js";
  import {
    ADDITIONAL_CONTEXT_PLACEHOLDER,
    DEFAULT_ADDITIONAL_CONTEXT,
    formatWorktreePreviewPath,
  } from "../taskPath.js";

  interface CreateTaskWorkflowStepProps {
    selectedIssue?: CreateTaskIssueSummary | null;
    issueProvider?: string;
    selectedProject?: Project | null;
    workflows?: Workflow[];
    selectedWorkflowId?: number | null;
    selectedWorkflow?: Workflow | null;
    loadingWorkflows?: boolean;
    branchOptions?: BranchOption[];
    selectedBaseBranch?: string;
    loadingBranches?: boolean;
    branchLoadError?: string;
    worktreeName?: string;
    additionalContext?: string;
    advancedOpen?: boolean;
    generatingAiTitle?: boolean;
    usesAiTitle?: boolean;
    isLlmInstalled?: boolean;
    aiTitleError?: string;
    createError?: string;
    disabled?: boolean;
    onSelectWorkflow?: (workflowId: number | null) => void;
    onOpenBranchSelector?: () => void;
    onSelectBaseBranch?: (branch: string) => void;
    onWorktreeNameInput?: (value: string) => void;
    onAdditionalContextInput?: (value: string) => void;
    onOpenLlmSettings?: () => void;
  }

  let {
    selectedIssue = null,
    issueProvider = ISSUE_HOSTING.JIRA,
    selectedProject = null,
    workflows = [],
    selectedWorkflowId = null,
    selectedWorkflow = null,
    loadingWorkflows = false,
    branchOptions = [],
    selectedBaseBranch = "",
    loadingBranches = false,
    branchLoadError = "",
    worktreeName = "",
    additionalContext = "",
    advancedOpen = $bindable(false),
    generatingAiTitle = false,
    usesAiTitle = false,
    isLlmInstalled = false,
    aiTitleError = "",
    createError = "",
    disabled = false,
    onSelectWorkflow,
    onOpenBranchSelector,
    onSelectBaseBranch,
    onWorktreeNameInput,
    onAdditionalContextInput,
    onOpenLlmSettings,
  }: CreateTaskWorkflowStepProps = $props();

  let previewPath = $derived(
    formatWorktreePreviewPath(selectedProject?.path, worktreeName),
  );
</script>

<div class="space-y-ui-5">
  {#if selectedIssue}
    <div
      class="rounded-ui-lg border border-border-subtle bg-surface-subtle px-ui-3-5 py-ui-2-5"
    >
      <div class="flex items-center gap-ui-2">
        <Badge
          variant={BADGE_VARIANT.NEUTRAL}
          size={BADGE_SIZE.XS}
          class="uppercase"
        >
          {issueProvider}
        </Badge>
        <span class="font-ui-mono text-ui-xs font-semibold text-accent-hover">
          {selectedIssue.key}
        </span>
        {#if selectedIssue.status}
          <Badge variant={BADGE_VARIANT.NEUTRAL} size={BADGE_SIZE.SM}>
            {selectedIssue.status}
          </Badge>
        {/if}
      </div>
      <p class="mt-ui-1 text-ui-sm font-medium text-text-primary">
        {selectedIssue.summary}
      </p>
    </div>
  {/if}

  <div>
    <div class="flex items-center justify-between">
      <label
        for="task-workflow-select"
        class="block text-ui-xs font-medium text-text-secondary"
      >
        Workflow
      </label>
      {#if loadingWorkflows}
        <span class="text-caption text-text-subtle">Loading...</span>
      {/if}
    </div>

    <select
      id="task-workflow-select"
      value={selectedWorkflowId === null ? "" : String(selectedWorkflowId)}
      onchange={(e) => {
        const val = e.currentTarget.value;
        onSelectWorkflow?.(val ? Number(val) : null);
      }}
      disabled={disabled || !selectedProject}
      class="mt-ui-1-5 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-sm text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none disabled:opacity-50"
    >
      <option value="">Worktree only (default)</option>
      {#each workflows as wf (wf.id)}
        <option value={String(wf.id)}>
          {wf.name}{wf.is_default ? " (Default)" : ""}
        </option>
      {/each}
    </select>

    {#if selectedWorkflow}
      <div
        class="mt-ui-2 flex flex-wrap items-center gap-ui-1-5 text-caption text-text-muted"
      >
        <Badge variant={BADGE_VARIANT.ACCENT} size={BADGE_SIZE.XS}>
          Worktree{selectedBaseBranch ? ` (${selectedBaseBranch})` : ""}
        </Badge>
        {#each orderWorkflowPreviewNodes(selectedWorkflow) as node (node.id)}
          <span class="text-text-subtle">→</span>
          <Badge
            variant={BADGE_VARIANT.NEUTRAL}
            size={BADGE_SIZE.XS}
            class="border border-border-default font-ui-mono"
          >
            {node.label || node.command || node.node_type}
          </Badge>
        {/each}
      </div>
    {/if}

    <div class="mt-ui-3">
      <div class="flex items-center justify-between">
        <label
          for="task-base-branch"
          class="block text-ui-xs font-medium text-text-secondary"
        >
          Base Branch
        </label>
        {#if loadingBranches}
          <span
            data-testid="task-base-branch-loading-label"
            class="text-caption text-text-subtle"
          >
            Loading branches...
          </span>
        {/if}
      </div>
      <SearchableSelect
        id="task-base-branch"
        value={selectedBaseBranch}
        options={branchOptions}
        filterOptions={filterBranchOptions}
        loading={loadingBranches}
        loadingText="Loading branches..."
        error={branchLoadError}
        disabled={disabled || !selectedProject}
        placeholder="Current HEAD (select branch...)"
        searchPlaceholder="Filter branches (e.g. main, origin/develop)..."
        searchLabel="Filter branches"
        listboxLabel="Base branches"
        emptyText="No branches available"
        noMatchesText="No matching branches"
        triggerTestId="task-base-branch-trigger"
        panelTestId="task-base-branch-panel"
        searchInputTestId="task-base-branch-search"
        loadingTestId="task-base-branch-loading"
        errorTestId="task-base-branch-error"
        valueClass="font-ui-mono"
        class="mt-ui-1-5"
        onOpen={() => onOpenBranchSelector?.()}
        onSelect={(val) => onSelectBaseBranch?.(val)}
      />
    </div>
  </div>

  <div>
    <div class="flex items-center justify-between gap-ui-2">
      <label
        for="task-worktree-name"
        class="block text-ui-xs font-medium text-text-secondary"
      >
        Branch &amp; Worktree Name
      </label>
      {#if generatingAiTitle}
        <span
          class="inline-flex items-center gap-ui-1-5 text-caption text-accent-hover"
        >
          <span
            class="size-2.5 animate-spin rounded-ui-full border border-accent-hover border-t-transparent"
          ></span>
          Generating AI branch title...
        </span>
      {/if}
    </div>
    <input
      id="task-worktree-name"
      type="text"
      value={worktreeName}
      oninput={(e) => onWorktreeNameInput?.(e.currentTarget.value)}
      {disabled}
      autocorrect="off"
      autocapitalize="none"
      spellcheck="false"
      placeholder="e.g. feat/PROJ-123-fix-login"
      class="mt-ui-1-5 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-sm text-text-primary placeholder-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none disabled:opacity-50"
    />
    {#if usesAiTitle && !isLlmInstalled}
      <Alert
        variant={ALERT_VARIANT.WARNING}
        size={ALERT_SIZE.SM}
        class="mt-ui-2 flex items-center justify-between gap-ui-3"
      >
        <span>
          This workflow uses <span class="font-ui-mono text-text-strong">
            {"{ai-title}"}
          </span>, but no local LLM is installed. Using
          <span class="font-ui-mono text-text-strong">{"{title}"}</span> as fallback.
        </span>
        {#if onOpenLlmSettings}
          <Button
            variant={BUTTON_VARIANT.WARNING}
            size={BUTTON_SIZE.SM}
            onclick={() => onOpenLlmSettings()}
            class="shrink-0"
          >
            Open LLMs
          </Button>
        {/if}
      </Alert>
    {:else if aiTitleError}
      <p class="mt-ui-1-5 text-caption text-status-warning-text">
        AI branch title generation failed ({aiTitleError}). Using fallback
        title.
      </p>
    {/if}
    {#if previewPath}
      <p class="mt-ui-1-5 font-ui-mono text-caption break-all text-text-subtle">
        Worktree path:
        <span class="text-text-muted">
          {previewPath}
        </span>
      </p>
    {/if}
  </div>

  <div class="border-t border-border-subtle pt-ui-3">
    <button
      type="button"
      aria-expanded={advancedOpen}
      aria-controls="task-advanced-section"
      onclick={() => (advancedOpen = !advancedOpen)}
      class="inline-flex cursor-pointer items-center gap-ui-1-5 text-ui-xs font-medium text-text-muted transition hover:text-text-primary focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
        class="size-3.5 transition-transform {advancedOpen ? 'rotate-90' : ''}"
      >
        <path d="m9 18 6-6-6-6" />
      </svg>
      Advanced
    </button>

    {#if advancedOpen}
      <div
        id="task-advanced-section"
        class="mt-ui-3 rounded-ui-lg border border-border-subtle bg-surface-subtle p-ui-3-5"
      >
        <label
          for="task-additional-context"
          class="block text-ui-xs font-medium text-text-secondary"
        >
          Additional context <span class="text-text-subtle">(optional)</span>
        </label>
        <textarea
          id="task-additional-context"
          rows="3"
          value={additionalContext}
          oninput={(e) => onAdditionalContextInput?.(e.currentTarget.value)}
          {disabled}
          placeholder="Extra instructions or constraints for task prompts"
          class="mt-ui-1-5 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary placeholder-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none disabled:opacity-50"
        ></textarea>
        <p class="mt-ui-1-5 text-caption text-text-subtle">
          Available in prompt templates as
          <span class="font-ui-mono text-text-muted">
            {ADDITIONAL_CONTEXT_PLACEHOLDER}
          </span>
          (defaults to
          <span class="font-ui-mono text-text-muted">
            {DEFAULT_ADDITIONAL_CONTEXT}
          </span> when empty).
        </p>
      </div>
    {/if}
  </div>

  {#if createError}
    <Alert variant={ALERT_VARIANT.DANGER} size={ALERT_SIZE.SM}>
      {createError}
    </Alert>
  {/if}
</div>
