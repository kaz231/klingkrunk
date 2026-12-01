<script>
  import {
    ADDITIONAL_CONTEXT_PLACEHOLDER,
    DEFAULT_ADDITIONAL_CONTEXT,
    formatWorktreePreviewPath,
  } from "./taskPath.js";

  let {
    selectedIssue = null,
    issueProvider = "jira",
    selectedProject = null,
    worktreeName = "",
    additionalContext = "",
    advancedOpen = $bindable(false),
    generatingAiTitle = false,
    usesAiTitle = false,
    isLlmInstalled = false,
    aiTitleError = "",
    createError = "",
    disabled = false,
    onWorktreeNameInput,
    onAdditionalContextInput,
    onOpenLlmSettings,
  } = $props();

  let previewPath = $derived(
    formatWorktreePreviewPath(selectedProject?.path, worktreeName),
  );
</script>

<div class="space-y-5">
  {#if selectedIssue}
    <div
      class="rounded-lg border border-slate-800 bg-slate-950/60 px-3.5 py-2.5"
    >
      <div class="flex items-center gap-2">
        <span
          class="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-300 uppercase"
        >
          {issueProvider}
        </span>
        <span class="font-mono text-xs font-semibold text-sky-400">
          {selectedIssue.key}
        </span>
        {#if selectedIssue.status}
          <span
            class="rounded-full bg-slate-800 px-2 py-0.5 text-[10px] text-slate-300"
          >
            {selectedIssue.status}
          </span>
        {/if}
      </div>
      <p class="mt-1 text-sm font-medium text-slate-200">
        {selectedIssue.summary}
      </p>
    </div>
  {/if}

  <div>
    <div class="flex items-center justify-between gap-2">
      <label
        for="task-worktree-name"
        class="block text-xs font-medium text-slate-300"
      >
        Branch &amp; Worktree Name
      </label>
      {#if generatingAiTitle}
        <span class="inline-flex items-center gap-1.5 text-[11px] text-sky-400">
          <span
            class="h-2.5 w-2.5 animate-spin rounded-full border border-sky-400 border-t-transparent"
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
      placeholder="e.g. feat/PROJ-123-fix-login"
      class="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none disabled:opacity-50"
    />
    {#if usesAiTitle && !isLlmInstalled}
      <div
        class="mt-2 flex items-center justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
      >
        <span>
          This workflow uses <span class="font-mono text-amber-100">
            {"{ai-title}"}
          </span>, but no local LLM is installed. Using
          <span class="font-mono text-amber-100">{"{title}"}</span> as fallback.
        </span>
        {#if onOpenLlmSettings}
          <button
            type="button"
            onclick={() => onOpenLlmSettings()}
            class="shrink-0 cursor-pointer rounded border border-amber-400/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-medium text-amber-100 transition hover:bg-amber-500/25"
          >
            Open LLMs
          </button>
        {/if}
      </div>
    {:else if aiTitleError}
      <p class="mt-1.5 text-[11px] text-amber-300">
        AI branch title generation failed ({aiTitleError}). Using fallback
        title.
      </p>
    {/if}
    {#if previewPath}
      <p class="mt-1.5 font-mono text-[11px] break-all text-slate-500">
        Worktree path:
        <span class="text-slate-400">
          {previewPath}
        </span>
      </p>
    {/if}
  </div>

  <div class="border-t border-slate-800/80 pt-3">
    <button
      type="button"
      aria-expanded={advancedOpen}
      aria-controls="task-advanced-section"
      onclick={() => (advancedOpen = !advancedOpen)}
      class="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-slate-400 transition hover:text-slate-200 focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none"
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
        class="h-3.5 w-3.5 transition-transform {advancedOpen
          ? 'rotate-90'
          : ''}"
      >
        <path d="m9 18 6-6-6-6" />
      </svg>
      Advanced
    </button>

    {#if advancedOpen}
      <div
        id="task-advanced-section"
        class="mt-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3.5"
      >
        <label
          for="task-additional-context"
          class="block text-xs font-medium text-slate-300"
        >
          Additional context <span class="text-slate-500">(optional)</span>
        </label>
        <textarea
          id="task-additional-context"
          rows="3"
          value={additionalContext}
          oninput={(e) => onAdditionalContextInput?.(e.currentTarget.value)}
          {disabled}
          placeholder="Extra instructions or constraints for task prompts"
          class="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none disabled:opacity-50"
        ></textarea>
        <p class="mt-1.5 text-[11px] text-slate-500">
          Available in prompt templates as
          <span class="font-mono text-slate-400">
            {ADDITIONAL_CONTEXT_PLACEHOLDER}
          </span>
          (defaults to
          <span class="font-mono text-slate-400">
            {DEFAULT_ADDITIONAL_CONTEXT}
          </span> when empty).
        </p>
      </div>
    {/if}
  </div>

  {#if createError}
    <div
      class="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
    >
      {createError}
    </div>
  {/if}
</div>
