<script>
  let {
    projects = [],
    selectedProjectId = null,
    workflows = [],
    selectedWorkflowId = null,
    selectedWorkflow = null,
    selectedProject = null,
    loadingWorkflows = false,
    disabled = false,
    onSelectProject,
    onSelectWorkflow,
    onAddProject,
  } = $props();
</script>

<div class="space-y-5">
  <div>
    <div class="flex items-center justify-between">
      <label
        for="task-project-select"
        class="block text-xs font-medium text-slate-300"
      >
        Project
      </label>
      <button
        type="button"
        onclick={() => onAddProject?.()}
        class="cursor-pointer text-xs font-medium text-sky-400 transition hover:text-sky-300"
      >
        + Add project
      </button>
    </div>

    {#if projects.length === 0}
      <div
        class="mt-2 rounded-lg border border-dashed border-slate-700 bg-slate-950/40 px-3.5 py-3 text-xs text-slate-400"
      >
        No projects added yet. Click <span class="text-sky-400">
          + Add project
        </span> above to select a local git repository.
      </div>
    {:else}
      <select
        id="task-project-select"
        value={selectedProjectId === null ? "" : String(selectedProjectId)}
        onchange={(e) => {
          const val = e.currentTarget.value;
          onSelectProject?.(val ? Number(val) : null);
        }}
        {disabled}
        class="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none disabled:opacity-50"
      >
        {#each projects as project (project.id)}
          <option value={String(project.id)}>
            {project.name}
          </option>
        {/each}
      </select>
    {/if}
  </div>

  <div>
    <div class="flex items-center justify-between">
      <label
        for="task-workflow-select"
        class="block text-xs font-medium text-slate-300"
      >
        Workflow
      </label>
      {#if loadingWorkflows}
        <span class="text-[11px] text-slate-500">Loading...</span>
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
      class="mt-1.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none disabled:opacity-50"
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
        class="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400"
      >
        <span
          class="rounded border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-sky-300"
        >
          Worktree{selectedWorkflow.base_branch
            ? ` (${selectedWorkflow.base_branch})`
            : ""}
        </span>
        {#each selectedWorkflow.steps as step (step.id)}
          <span class="text-slate-600">→</span>
          <span
            class="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-slate-300"
          >
            {step.label || step.command}
          </span>
        {/each}
      </div>
    {/if}
  </div>
</div>
