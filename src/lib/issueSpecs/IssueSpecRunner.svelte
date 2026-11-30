<script>
  import { onDestroy } from "svelte";
  import { onIssueDraftProgress } from "../api/events.js";
  import {
    cancelIssueDraft,
    createAtlassianIssue,
    createGithubIssue,
    generateIssueDraft,
  } from "../api/issueSpecs.js";
  import { detectProjectGithubRepo } from "../api/projects.js";
  import { ISSUE_HOSTING, isJiraHosting } from "../issueHosting.js";

  let {
    spec,
    atlassianConnected = false,
    atlassianHasWriteScope = false,
    githubConnected = false,
    onEdit,
    onDelete,
    onOpenSettings,
    onIssueCreated,
  } = $props();

  let userDescription = $state("");
  let reviewDraftFirst = $state(true);

  let generating = $state(false);
  let activeRequestId = $state(null);
  let progressLog = $state([]);
  let showProgressDetails = $state(true);

  let draft = $state(null);
  let draftTitle = $state("");
  let draftDescription = $state("");
  let regenFeedback = $state("");

  let creating = $state(false);
  let errorMsg = $state("");
  let confirmDelete = $state(false);

  let disposed = false;

  const unlistenProgress = onIssueDraftProgress((payload) => {
    if (
      disposed ||
      !activeRequestId ||
      payload.request_id !== activeRequestId
    ) {
      return;
    }
    progressLog = [...progressLog.slice(-49), payload];
  });

  onDestroy(() => {
    disposed = true;
    unlistenProgress();
  });

  // Reset runner state when switching to a different spec
  let lastSpecId = null;
  $effect(() => {
    const id = spec?.id ?? null;
    if (id !== lastSpecId) {
      lastSpecId = id;
      userDescription = "";
      draft = null;
      draftTitle = "";
      draftDescription = "";
      regenFeedback = "";
      errorMsg = "";
      progressLog = [];
      confirmDelete = false;
    }
  });

  let mcpBlockedReason = $derived.by(() => {
    if (!spec) return null;
    if (isJiraHosting(spec.issue_hosting)) {
      if (!atlassianConnected) {
        return "Atlassian MCP is not connected. Connect it in Settings to create Jira issues.";
      }
      if (!atlassianHasWriteScope) {
        return "Atlassian MCP needs Jira write permission. Reconnect Atlassian in Settings to create issues.";
      }
    } else if (!githubConnected) {
      return "No GitHub account is connected. Connect GitHub in Settings to create GitHub issues.";
    }
    return null;
  });

  function makeRequestId() {
    if (
      typeof crypto !== "undefined" &&
      typeof crypto.randomUUID === "function"
    ) {
      return crypto.randomUUID();
    }
    return `draft-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }

  async function resolveGithubOwnerRepo() {
    let full = spec.github_repo?.trim() ?? "";
    if (!full && spec.project_path) {
      const detected = await detectProjectGithubRepo(spec.project_path);
      if (detected && detected.length === 2) {
        full = `${detected[0]}/${detected[1]}`;
      }
    }
    const parts = full
      .split("/")
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length !== 2) {
      throw new Error(
        "Could not determine GitHub repository (owner/repo). Edit this spec to set the repository.",
      );
    }
    return { owner: parts[0], repo: parts[1] };
  }

  async function submitIssueToHosting(title, description) {
    if (mcpBlockedReason) {
      throw new Error(mcpBlockedReason);
    }
    creating = true;
    errorMsg = "";
    try {
      if (isJiraHosting(spec.issue_hosting)) {
        const created = await createAtlassianIssue({
          projectKey: spec.jira_project_key,
          issueTypeName: spec.jira_issue_type,
          summary: title,
          description,
          labels: spec.labels ?? [],
        });
        if (disposed) return;
        onIssueCreated?.({
          hosting: ISSUE_HOSTING.JIRA,
          key: created.key,
          url: created.url,
          title: created.summary || title,
        });
      } else {
        const { owner, repo } = await resolveGithubOwnerRepo();
        const created = await createGithubIssue({
          owner,
          repo,
          title,
          body: description,
          labels: spec.labels ?? [],
          projectId: spec.project_id,
        });
        if (disposed) return;
        onIssueCreated?.({
          hosting: ISSUE_HOSTING.GITHUB,
          key: created.key,
          url: created.url,
          title: created.title || title,
        });
      }
      draft = null;
      draftTitle = "";
      draftDescription = "";
      regenFeedback = "";
      userDescription = "";
      progressLog = [];
    } finally {
      if (!disposed) {
        creating = false;
      }
    }
  }

  async function runGeneration({ isRegenerate = false } = {}) {
    if (!userDescription.trim()) {
      errorMsg = "Please describe the task before generating.";
      return;
    }
    const reqId = makeRequestId();
    activeRequestId = reqId;
    generating = true;
    errorMsg = "";
    progressLog = [];

    try {
      const result = await generateIssueDraft({
        requestId: reqId,
        specId: spec.id,
        userDescription: userDescription.trim(),
        previousDraft: isRegenerate
          ? { title: draftTitle, description: draftDescription }
          : null,
        feedback: isRegenerate ? regenFeedback.trim() || null : null,
      });
      if (disposed) return;

      if (reviewDraftFirst || isRegenerate) {
        draft = result;
        draftTitle = result.title;
        draftDescription = result.description;
        regenFeedback = "";
      } else {
        await submitIssueToHosting(result.title, result.description);
      }
    } catch (err) {
      if (!disposed) {
        errorMsg = String(err);
      }
    } finally {
      if (!disposed) {
        generating = false;
        activeRequestId = null;
      }
    }
  }

  async function handleCancelGeneration() {
    if (!activeRequestId) return;
    try {
      await cancelIssueDraft(activeRequestId);
    } catch {
      // Ignore cancellation errors
    }
  }

  async function handleApproveDraft() {
    if (!draftTitle.trim()) {
      errorMsg = "Issue title cannot be empty.";
      return;
    }
    try {
      await submitIssueToHosting(draftTitle.trim(), draftDescription);
    } catch (err) {
      if (!disposed) {
        errorMsg = String(err);
      }
    }
  }

  function handleFormSubmit(event) {
    event.preventDefault();
    runGeneration({ isRegenerate: false });
  }
</script>

<div class="flex h-full flex-col overflow-hidden">
  <header
    class="flex shrink-0 flex-wrap items-start justify-between gap-4 border-b border-slate-800 px-6 py-4"
  >
    <div class="min-w-0 flex-1">
      <div class="flex flex-wrap items-center gap-2">
        <h2 class="truncate text-lg font-semibold text-white">{spec.title}</h2>
        <span
          class="rounded-full px-2 py-0.5 text-[11px] font-medium uppercase {isJiraHosting(
            spec.issue_hosting,
          )
            ? 'bg-blue-500/15 text-blue-300 ring-1 ring-blue-500/30'
            : 'bg-purple-500/15 text-purple-300 ring-1 ring-purple-500/30'}"
        >
          {spec.issue_hosting}
        </span>
      </div>
      <div
        class="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-400"
      >
        <span>
          Project: <strong class="font-medium text-slate-200">
            {spec.project_name}
          </strong>
        </span>
        <span aria-hidden="true">·</span>
        {#if isJiraHosting(spec.issue_hosting)}
          <span>
            Target:
            <strong class="font-mono font-medium text-slate-200">
              {spec.jira_project_key}
            </strong>
            ({spec.jira_issue_type})
          </span>
        {:else}
          <span>
            Repo:
            <strong class="font-mono font-medium text-slate-200">
              {spec.github_repo || "auto-detect"}
            </strong>
          </span>
        {/if}
        <span aria-hidden="true">·</span>
        <span>
          Agent:
          <strong class="font-medium text-slate-200">
            {spec.agent_id === "claude" ? "Claude Code" : spec.agent_id}
            {#if spec.agent_model}
              ({spec.agent_model})
            {/if}
          </strong>
        </span>
      </div>
      {#if spec.labels?.length > 0}
        <div class="mt-2 flex flex-wrap gap-1.5">
          {#each spec.labels as label (label)}
            <span
              class="rounded-md bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300"
            >
              {label}
            </span>
          {/each}
        </div>
      {/if}
    </div>

    <div class="flex shrink-0 items-center gap-2">
      <button
        type="button"
        onclick={() => onEdit?.(spec)}
        disabled={generating || creating}
        class="cursor-pointer rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:opacity-50"
      >
        Edit
      </button>
      {#if confirmDelete}
        <button
          type="button"
          onclick={() => onDelete?.(spec.id)}
          class="cursor-pointer rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-rose-500"
        >
          Confirm Delete
        </button>
        <button
          type="button"
          onclick={() => (confirmDelete = false)}
          class="cursor-pointer rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs text-slate-400 hover:text-white"
        >
          Cancel
        </button>
      {:else}
        <button
          type="button"
          onclick={() => (confirmDelete = true)}
          disabled={generating || creating}
          class="cursor-pointer rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-rose-300 transition hover:border-rose-500/40 hover:bg-rose-500/10 disabled:opacity-50"
        >
          Delete
        </button>
      {/if}
    </div>
  </header>

  <div class="flex-1 space-y-5 overflow-y-auto px-6 py-5">
    {#if mcpBlockedReason}
      <div
        class="flex items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200"
      >
        <span>{mcpBlockedReason}</span>
        <button
          type="button"
          onclick={() => onOpenSettings?.()}
          class="shrink-0 cursor-pointer rounded-md bg-amber-500/20 px-2.5 py-1 font-semibold text-amber-200 ring-1 ring-amber-500/40 transition hover:bg-amber-500/30"
        >
          Connector Settings
        </button>
      </div>
    {/if}

    {#if errorMsg}
      <div
        role="alert"
        class="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200"
      >
        {errorMsg}
      </div>
    {/if}

    <form onsubmit={handleFormSubmit} class="space-y-3">
      <div>
        <label
          for="issue-spec-task-desc"
          class="block text-xs font-medium text-slate-300"
        >
          Describe the task
        </label>
        <textarea
          id="issue-spec-task-desc"
          rows="5"
          bind:value={userDescription}
          disabled={generating || creating}
          placeholder="Describe what needs to be built, fixed, or changed..."
          class="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none disabled:opacity-60"
        ></textarea>
      </div>

      <div class="flex flex-wrap items-center justify-between gap-3">
        <label
          class="flex cursor-pointer items-center gap-2 text-xs text-slate-300"
        >
          <input
            type="checkbox"
            bind:checked={reviewDraftFirst}
            disabled={generating || creating}
            class="h-3.5 w-3.5 rounded border-slate-700 bg-slate-950 text-sky-500 focus:ring-sky-500"
          />
          <span>See a draft first before creating the issue</span>
        </label>

        <button
          type="submit"
          disabled={generating ||
            creating ||
            !userDescription.trim() ||
            (!reviewDraftFirst && Boolean(mcpBlockedReason))}
          class="cursor-pointer rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {#if generating}
            Generating...
          {:else if creating}
            Creating Issue...
          {:else if reviewDraftFirst}
            Generate Draft
          {:else}
            Generate & Create Issue
          {/if}
        </button>
      </div>
    </form>

    {#if generating}
      <div class="rounded-xl border border-sky-500/30 bg-sky-500/5 p-4 text-xs">
        <div class="flex items-center justify-between gap-3">
          <div class="flex items-center gap-2.5">
            <span class="h-2.5 w-2.5 animate-pulse rounded-full bg-sky-400"
            ></span>
            <span class="font-medium text-sky-200">
              {progressLog.at(-1)?.message || "Generating issue draft..."}
            </span>
          </div>
          <div class="flex items-center gap-2">
            {#if progressLog.length > 0}
              <button
                type="button"
                onclick={() => (showProgressDetails = !showProgressDetails)}
                class="cursor-pointer text-[11px] text-slate-400 hover:text-slate-200"
              >
                {showProgressDetails ? "Hide activity" : "Show activity"}
              </button>
            {/if}
            <button
              type="button"
              onclick={handleCancelGeneration}
              class="cursor-pointer rounded-md border border-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:border-rose-500/40 hover:text-rose-200"
            >
              Cancel
            </button>
          </div>
        </div>

        {#if showProgressDetails && progressLog.length > 0}
          <ul
            class="mt-3 max-h-36 space-y-1 overflow-y-auto border-t border-slate-800/80 pt-2.5 font-mono text-[11px] text-slate-400"
          >
            {#each progressLog as entry, idx (idx)}
              <li class="truncate">
                <span class="text-slate-600">›</span>
                {entry.message}
              </li>
            {/each}
          </ul>
        {/if}
      </div>
    {/if}

    {#if draft && !generating}
      <section
        aria-label="Issue Draft Preview"
        class="space-y-4 rounded-xl border border-slate-700/80 bg-slate-900/60 p-5"
      >
        <div class="flex items-center justify-between gap-2">
          <h3 class="text-sm font-semibold text-white">Draft Preview</h3>
          <span class="text-[11px] text-slate-400">
            Review and edit before creating
          </span>
        </div>

        <div>
          <label
            for="draft-issue-title"
            class="block text-xs font-medium text-slate-300"
          >
            Issue Title
          </label>
          <input
            id="draft-issue-title"
            type="text"
            bind:value={draftTitle}
            disabled={creating}
            class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
          />
        </div>

        <div>
          <label
            for="draft-issue-description"
            class="block text-xs font-medium text-slate-300"
          >
            Issue Description (Markdown)
          </label>
          <textarea
            id="draft-issue-description"
            rows="10"
            bind:value={draftDescription}
            disabled={creating}
            class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs leading-relaxed text-slate-100 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
          ></textarea>
        </div>

        <div
          class="flex flex-wrap items-center gap-2 border-t border-slate-800 pt-3"
        >
          <input
            type="text"
            bind:value={regenFeedback}
            disabled={creating}
            placeholder="Optional feedback to regenerate (e.g. 'add edge cases', 'make shorter')..."
            class="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
          />
          <button
            type="button"
            onclick={() => runGeneration({ isRegenerate: true })}
            disabled={creating}
            class="cursor-pointer rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:opacity-50"
          >
            Regenerate
          </button>
        </div>

        <div class="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onclick={() => {
              draft = null;
              errorMsg = "";
            }}
            disabled={creating}
            class="cursor-pointer rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-300 transition hover:bg-slate-800 hover:text-white disabled:opacity-50"
          >
            Discard
          </button>
          <button
            type="button"
            onclick={handleApproveDraft}
            disabled={creating ||
              Boolean(mcpBlockedReason) ||
              !draftTitle.trim()}
            class="cursor-pointer rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {creating ? "Creating Issue..." : "Approve & Create Issue"}
          </button>
        </div>
      </section>
    {/if}
  </div>
</div>
