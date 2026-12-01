<script>
  import {
    GITHUB_MCP_TOOLS,
    GITHUB_REVIEW_EVENTS,
    PROMPT_PLACEHOLDERS,
  } from "./stepSchema.js";

  let { step, onUpdate } = $props();

  function handleNumberInput(field, rawValue) {
    onUpdate({ [field]: rawValue === "" ? "" : Number(rawValue) });
  }
</script>

<div class="grid gap-3 sm:grid-cols-2">
  <div>
    <label
      for="wf-step-label-{step.localKey}"
      class="block text-xs font-medium text-slate-300"
    >
      Label <span class="text-slate-500">(optional)</span>
    </label>
    <input
      id="wf-step-label-{step.localKey}"
      type="text"
      value={step.label}
      oninput={(e) => onUpdate({ label: e.currentTarget.value })}
      placeholder="e.g. Open Pull Request"
      class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
    />
  </div>

  <div>
    <label
      for="wf-gh-tool-{step.localKey}"
      class="block text-xs font-medium text-slate-300"
    >
      GitHub MCP Tool
    </label>
    <select
      id="wf-gh-tool-{step.localKey}"
      value={step.tool}
      onchange={(e) => onUpdate({ tool: e.currentTarget.value })}
      class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
    >
      {#each GITHUB_MCP_TOOLS as t (t.id)}
        <option value={t.id}>{t.label} ({t.id})</option>
      {/each}
    </select>
  </div>
</div>

<div class="grid gap-3 sm:grid-cols-2">
  <div>
    <label class="block text-xs font-medium text-slate-300">
      Owner <span class="text-slate-500">(auto-detected if blank)</span>
      <input
        type="text"
        value={step.owner}
        oninput={(e) => onUpdate({ owner: e.currentTarget.value })}
        placeholder="auto from git origin"
        class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
      />
    </label>
  </div>
  <div>
    <label class="block text-xs font-medium text-slate-300">
      Repo <span class="text-slate-500">(auto-detected if blank)</span>
      <input
        type="text"
        value={step.repo}
        oninput={(e) => onUpdate({ repo: e.currentTarget.value })}
        placeholder="auto from git origin"
        class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
      />
    </label>
  </div>
</div>

{#if step.tool === "create_pull_request"}
  <div class="grid gap-3 sm:grid-cols-2">
    <div>
      <label class="block text-xs font-medium text-slate-300">
        PR Title <span class="text-slate-500">({"{key}"}, {"{title}"})</span>
        <input
          type="text"
          value={step.title}
          oninput={(e) => onUpdate({ title: e.currentTarget.value })}
          placeholder={"{key}: {title}"}
          class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
        />
      </label>
    </div>
    <div class="grid grid-cols-2 gap-2">
      <label class="block text-xs font-medium text-slate-300">
        Head <span class="text-slate-500">(auto)</span>
        <input
          type="text"
          value={step.head}
          oninput={(e) => onUpdate({ head: e.currentTarget.value })}
          placeholder="current branch"
          class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 font-mono text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
        />
      </label>
      <label class="block text-xs font-medium text-slate-300">
        Base
        <input
          type="text"
          value={step.base}
          oninput={(e) => onUpdate({ base: e.currentTarget.value })}
          placeholder="main"
          class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 font-mono text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
        />
      </label>
    </div>
  </div>
  <label class="inline-flex items-center gap-2 text-xs text-slate-300">
    <input
      type="checkbox"
      checked={step.draft}
      onchange={(e) => onUpdate({ draft: e.currentTarget.checked })}
      class="rounded border-slate-700 bg-slate-950"
    />
    <span>Create as Draft Pull Request</span>
  </label>
{:else if step.tool === "pull_request_read" || step.tool === "pull_request_review_write" || step.tool === "add_comment_to_pending_review"}
  <div class="grid gap-3 sm:grid-cols-2">
    <label class="block text-xs font-medium text-slate-300">
      Pull Request #
      <input
        type="number"
        value={step.pullNumber ?? ""}
        oninput={(e) => handleNumberInput("pullNumber", e.currentTarget.value)}
        placeholder="e.g. 42"
        class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
      />
    </label>
    {#if step.tool === "pull_request_review_write"}
      <label class="block text-xs font-medium text-slate-300">
        Review Event
        <select
          value={step.event}
          onchange={(e) => onUpdate({ event: e.currentTarget.value })}
          class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
        >
          {#each GITHUB_REVIEW_EVENTS as ev (ev)}
            <option value={ev}>{ev}</option>
          {/each}
        </select>
      </label>
    {/if}
  </div>
{:else if step.tool === "add_issue_comment"}
  <label class="block text-xs font-medium text-slate-300">
    Issue / PR #
    <input
      type="number"
      value={step.issueNumber ?? ""}
      oninput={(e) => handleNumberInput("issueNumber", e.currentTarget.value)}
      placeholder="e.g. 42"
      class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
    />
  </label>
{:else if step.tool === "actions_list" || step.tool === "actions_run_trigger"}
  <div class="grid gap-3 sm:grid-cols-2">
    <label class="block text-xs font-medium text-slate-300">
      Workflow ID / Filename
      <input
        type="text"
        value={step.workflowId}
        oninput={(e) => onUpdate({ workflowId: e.currentTarget.value })}
        placeholder="e.g. ci.yml"
        class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
      />
    </label>
    {#if step.tool === "actions_run_trigger"}
      <label class="block text-xs font-medium text-slate-300">
        Git Ref <span class="text-slate-500">(auto branch if blank)</span>
        <input
          type="text"
          value={step.refName}
          oninput={(e) => onUpdate({ refName: e.currentTarget.value })}
          placeholder="current branch"
          class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
        />
      </label>
    {/if}
  </div>
{:else if step.tool === "actions_get" || step.tool === "get_job_logs"}
  <div class="grid gap-3 sm:grid-cols-2">
    <label class="block text-xs font-medium text-slate-300">
      Run ID
      <input
        type="number"
        value={step.runId ?? ""}
        oninput={(e) => handleNumberInput("runId", e.currentTarget.value)}
        placeholder="e.g. 123456789"
        class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
      />
    </label>
    {#if step.tool === "get_job_logs"}
      <label class="block text-xs font-medium text-slate-300">
        Job ID <span class="text-slate-500">(optional)</span>
        <input
          type="number"
          value={step.jobId ?? ""}
          oninput={(e) => handleNumberInput("jobId", e.currentTarget.value)}
          placeholder="e.g. 987654321"
          class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
        />
      </label>
    {/if}
  </div>
{/if}

{#if step.tool === "create_pull_request" || step.tool === "add_issue_comment" || step.tool === "pull_request_review_write" || step.tool === "add_comment_to_pending_review"}
  <label class="block text-xs font-medium text-slate-300">
    Body <span class="text-slate-500">
      (supports {PROMPT_PLACEHOLDERS.join(", ")})
    </span>
    <textarea
      rows="3"
      value={step.body}
      oninput={(e) => onUpdate({ body: e.currentTarget.value })}
      placeholder="Optional description or comment text..."
      class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
    ></textarea>
  </label>
{/if}

<label class="block text-xs font-medium text-slate-300">
  Extra JSON Arguments <span class="text-slate-500">(optional override)</span>
  <input
    type="text"
    value={step.extraArgsJson}
    oninput={(e) => onUpdate({ extraArgsJson: e.currentTarget.value })}
    placeholder={'e.g. {"method": "get_diff"}'}
    class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:outline-none"
  />
</label>
