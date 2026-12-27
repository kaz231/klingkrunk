<script lang="ts">
  import type { BlackboardTreeNode } from "../blackboardContext.js";
  import { GITHUB_MCP_TOOLS, GITHUB_REVIEW_EVENTS } from "../stepSchema.js";
  import type { GithubMcpStepDraft } from "../types.js";
  import AddContextButton from "./AddContextButton.svelte";
  import PlaceholderWarning from "./PlaceholderWarning.svelte";

  interface Props {
    step: GithubMcpStepDraft;
    blackboardTree?: BlackboardTreeNode[];
    projectId?: number | null;
    onUpdate: (patch: Partial<GithubMcpStepDraft>) => void;
  }

  let {
    step,
    blackboardTree = [],
    projectId = null,
    onUpdate,
  }: Props = $props();

  function handleNumberInput(
    field: "pullNumber" | "issueNumber" | "runId" | "jobId",
    rawValue: string,
  ) {
    onUpdate({ [field]: rawValue === "" ? "" : Number(rawValue) });
  }
</script>

<div class="grid gap-ui-3 sm:grid-cols-2">
  <div>
    <label
      for="wf-step-label-{step.localKey}"
      class="block text-ui-xs font-medium text-text-secondary"
    >
      Label <span class="text-text-subtle">(optional)</span>
    </label>
    <input
      id="wf-step-label-{step.localKey}"
      type="text"
      value={step.label}
      oninput={(e) => onUpdate({ label: e.currentTarget.value })}
      placeholder="e.g. Open Pull Request"
      class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
    />
  </div>

  <div>
    <label
      for="wf-gh-tool-{step.localKey}"
      class="block text-ui-xs font-medium text-text-secondary"
    >
      GitHub MCP Tool
    </label>
    <select
      id="wf-gh-tool-{step.localKey}"
      value={step.tool}
      onchange={(e) => onUpdate({ tool: e.currentTarget.value })}
      class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
    >
      {#each GITHUB_MCP_TOOLS as t (t.id)}
        <option value={t.id}>{t.label} ({t.id})</option>
      {/each}
    </select>
  </div>
</div>

<div class="grid gap-ui-3 sm:grid-cols-2">
  <div>
    <label class="block text-ui-xs font-medium text-text-secondary">
      Owner <span class="text-text-subtle">(auto-detected if blank)</span>
      <input
        type="text"
        value={step.owner}
        oninput={(e) => onUpdate({ owner: e.currentTarget.value })}
        placeholder="auto from git origin"
        class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
      />
    </label>
  </div>
  <div>
    <label class="block text-ui-xs font-medium text-text-secondary">
      Repo <span class="text-text-subtle">(auto-detected if blank)</span>
      <input
        type="text"
        value={step.repo}
        oninput={(e) => onUpdate({ repo: e.currentTarget.value })}
        placeholder="auto from git origin"
        class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
      />
    </label>
  </div>
</div>

{#if step.tool === "create_pull_request"}
  <div class="grid gap-ui-3 sm:grid-cols-2">
    <div>
      <div class="flex items-center justify-between gap-ui-2">
        <label
          for="wf-gh-pr-title-{step.localKey}"
          class="block text-ui-xs font-medium text-text-secondary"
        >
          PR Title
        </label>
        <AddContextButton
          tree={blackboardTree}
          {projectId}
          value={step.title}
          testId="add-context-gh-title"
          onAppend={(title) => onUpdate({ title })}
        />
      </div>
      <input
        id="wf-gh-pr-title-{step.localKey}"
        type="text"
        value={step.title}
        oninput={(e) => onUpdate({ title: e.currentTarget.value })}
        placeholder={"{task.key}: {task.title}"}
        class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
      />
      <PlaceholderWarning
        value={step.title}
        tree={blackboardTree}
        testId="unresolved-placeholder-gh-title"
      />
    </div>
    <div class="grid grid-cols-2 gap-ui-2">
      <label class="block text-ui-xs font-medium text-text-secondary">
        Head <span class="text-text-subtle">(auto)</span>
        <input
          type="text"
          value={step.head}
          oninput={(e) => onUpdate({ head: e.currentTarget.value })}
          placeholder="current branch"
          class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-2-5 py-ui-2 font-ui-mono text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:outline-none"
        />
      </label>
      <label class="block text-ui-xs font-medium text-text-secondary">
        Base
        <input
          type="text"
          value={step.base}
          oninput={(e) => onUpdate({ base: e.currentTarget.value })}
          placeholder="main"
          class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-2-5 py-ui-2 font-ui-mono text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:outline-none"
        />
      </label>
    </div>
  </div>
  <label
    class="inline-flex items-center gap-ui-2 text-ui-xs text-text-secondary"
  >
    <input
      type="checkbox"
      checked={step.draft}
      onchange={(e) => onUpdate({ draft: e.currentTarget.checked })}
      class="rounded-ui-sm border-border-default bg-surface-canvas"
    />
    <span>Create as Draft Pull Request</span>
  </label>
{:else if step.tool === "pull_request_read" || step.tool === "pull_request_review_write" || step.tool === "add_comment_to_pending_review"}
  <div class="grid gap-ui-3 sm:grid-cols-2">
    <label class="block text-ui-xs font-medium text-text-secondary">
      Pull Request #
      <input
        type="number"
        value={step.pullNumber ?? ""}
        oninput={(e) => handleNumberInput("pullNumber", e.currentTarget.value)}
        placeholder="e.g. 42"
        class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:outline-none"
      />
    </label>
    {#if step.tool === "pull_request_review_write"}
      <label class="block text-ui-xs font-medium text-text-secondary">
        Review Event
        <select
          value={step.event}
          onchange={(e) => onUpdate({ event: e.currentTarget.value })}
          class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary focus:border-accent-primary focus:outline-none"
        >
          {#each GITHUB_REVIEW_EVENTS as ev (ev)}
            <option value={ev}>{ev}</option>
          {/each}
        </select>
      </label>
    {/if}
  </div>
{:else if step.tool === "add_issue_comment"}
  <label class="block text-ui-xs font-medium text-text-secondary">
    Issue / PR #
    <input
      type="number"
      value={step.issueNumber ?? ""}
      oninput={(e) => handleNumberInput("issueNumber", e.currentTarget.value)}
      placeholder="e.g. 42"
      class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:outline-none"
    />
  </label>
{:else if step.tool === "actions_list" || step.tool === "actions_run_trigger"}
  <div class="grid gap-ui-3 sm:grid-cols-2">
    <label class="block text-ui-xs font-medium text-text-secondary">
      Workflow ID / Filename
      <input
        type="text"
        value={step.workflowId}
        oninput={(e) => onUpdate({ workflowId: e.currentTarget.value })}
        placeholder="e.g. ci.yml"
        class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:outline-none"
      />
    </label>
    {#if step.tool === "actions_run_trigger"}
      <label class="block text-ui-xs font-medium text-text-secondary">
        Git Ref <span class="text-text-subtle">(auto branch if blank)</span>
        <input
          type="text"
          value={step.refName}
          oninput={(e) => onUpdate({ refName: e.currentTarget.value })}
          placeholder="current branch"
          class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:outline-none"
        />
      </label>
    {/if}
  </div>
{:else if step.tool === "actions_get" || step.tool === "get_job_logs"}
  <div class="grid gap-ui-3 sm:grid-cols-2">
    <label class="block text-ui-xs font-medium text-text-secondary">
      Run ID
      <input
        type="number"
        value={step.runId ?? ""}
        oninput={(e) => handleNumberInput("runId", e.currentTarget.value)}
        placeholder="e.g. 123456789"
        class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:outline-none"
      />
    </label>
    {#if step.tool === "get_job_logs"}
      <label class="block text-ui-xs font-medium text-text-secondary">
        Job ID <span class="text-text-subtle">(optional)</span>
        <input
          type="number"
          value={step.jobId ?? ""}
          oninput={(e) => handleNumberInput("jobId", e.currentTarget.value)}
          placeholder="e.g. 987654321"
          class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:outline-none"
        />
      </label>
    {/if}
  </div>
{/if}

{#if step.tool === "create_pull_request" || step.tool === "add_issue_comment" || step.tool === "pull_request_review_write" || step.tool === "add_comment_to_pending_review"}
  <div>
    <div class="flex items-center justify-between gap-ui-2">
      <label
        for="wf-gh-body-{step.localKey}"
        class="block text-ui-xs font-medium text-text-secondary"
      >
        Body
      </label>
      <AddContextButton
        tree={blackboardTree}
        {projectId}
        value={step.body}
        testId="add-context-gh-body"
        onAppend={(body) => onUpdate({ body })}
      />
    </div>
    <textarea
      id="wf-gh-body-{step.localKey}"
      rows="3"
      value={step.body}
      oninput={(e) => onUpdate({ body: e.currentTarget.value })}
      placeholder="Optional description or comment text..."
      class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
    ></textarea>
    <PlaceholderWarning
      value={step.body}
      tree={blackboardTree}
      testId="unresolved-placeholder-gh-body"
    />
  </div>
{/if}

<label class="block text-ui-xs font-medium text-text-secondary">
  Extra JSON Arguments <span class="text-text-subtle">(optional override)</span>
  <input
    type="text"
    value={step.extraArgsJson}
    oninput={(e) => onUpdate({ extraArgsJson: e.currentTarget.value })}
    placeholder={'e.g. {"method": "get_diff"}'}
    class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 font-ui-mono text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:outline-none"
  />
</label>
