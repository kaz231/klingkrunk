<script>
  import { onDestroy, untrack } from "svelte";
  import {
    listAtlassianIssueTypes,
    listAtlassianProjects,
  } from "../api/issueSpecs.js";
  import { detectProjectGithubRepo } from "../api/projects.js";
  import {
    ISSUE_HOSTING,
    isGithubHosting,
    isJiraHosting,
  } from "../issueHosting.js";
  import { CLAUDE_EFFORTS, CLAUDE_MODELS } from "../workflows/stepSchema.js";

  let {
    spec = null,
    projects = [],
    detectedAgents = [],
    atlassianConnected = false,
    atlassianHasWriteScope = false,
    githubConnected = false,
    saving = false,
    onSave,
    onCancel,
    onOpenSettings,
  } = $props();

  let title = $state("");
  let projectId = $state("");
  let issueHosting = $state(ISSUE_HOSTING.JIRA);
  let jiraProjectKey = $state("");
  let jiraIssueType = $state("");
  let githubRepo = $state("");
  let labelsText = $state("");
  let titleSpec = $state("");
  let descriptionSpec = $state("");
  let agentId = $state("claude");
  let agentModel = $state("");
  let agentEffort = $state("");
  let formError = $state("");

  let jiraProjects = $state([]);
  let loadingJiraProjects = $state(false);
  let jiraProjectsError = $state("");

  let jiraIssueTypes = $state([]);
  let loadingJiraTypes = $state(false);
  let jiraTypesError = $state("");

  let detectingRepo = $state(false);

  let disposed = false;
  let projectsReqSeq = 0;
  let typesReqSeq = 0;
  let repoReqSeq = 0;

  onDestroy(() => {
    disposed = true;
  });

  // Initialize form whenever `spec` changes
  $effect(() => {
    const s = spec;
    const defaultProjectId = untrack(() => projects[0]?.id ?? "");
    const defaultAgent = untrack(() => detectedAgents[0]?.id ?? "claude");
    title = s?.title ?? "";
    projectId = s?.project_id ? String(s.project_id) : String(defaultProjectId);
    issueHosting =
      s?.issue_hosting ??
      (atlassianConnected ? ISSUE_HOSTING.JIRA : ISSUE_HOSTING.GITHUB);
    jiraProjectKey = s?.jira_project_key ?? "";
    jiraIssueType = s?.jira_issue_type ?? "";
    githubRepo = s?.github_repo ?? "";
    labelsText = (s?.labels ?? []).join(", ");
    titleSpec = s?.title_spec ?? "";
    descriptionSpec = s?.description_spec ?? "";
    agentId = s?.agent_id ?? defaultAgent;
    agentModel = s?.agent_model ?? "";
    agentEffort = s?.agent_effort ?? "";
    formError = "";
  });

  // Load Jira projects when Jira hosting is selected and Atlassian is connected
  $effect(() => {
    if (!isJiraHosting(issueHosting) || !atlassianConnected) return;
    if (untrack(() => jiraProjects.length > 0)) return;
    loadJiraProjects();
  });

  // Load Jira issue types whenever jiraProjectKey changes
  $effect(() => {
    const key = jiraProjectKey.trim();
    if (!isJiraHosting(issueHosting) || !atlassianConnected || !key) {
      jiraIssueTypes = [];
      jiraTypesError = "";
      return;
    }
    loadJiraIssueTypes(key);
  });

  // Auto-detect GitHub repo when project changes under GitHub hosting (if repo is empty or new spec)
  $effect(() => {
    if (!isGithubHosting(issueHosting) || !projectId) return;
    const proj = projects.find((p) => String(p.id) === String(projectId));
    if (!proj) return;
    const existingRepo = untrack(() => githubRepo.trim());
    const editingSameProject = untrack(
      () => spec && String(spec.project_id) === String(projectId),
    );
    if (existingRepo && editingSameProject) return;
    autoDetectGithubRepo(proj.path);
  });

  async function loadJiraProjects() {
    const seq = ++projectsReqSeq;
    loadingJiraProjects = true;
    jiraProjectsError = "";
    try {
      const list = await listAtlassianProjects();
      if (disposed || seq !== projectsReqSeq) return;
      jiraProjects = list;
    } catch (err) {
      if (disposed || seq !== projectsReqSeq) return;
      jiraProjectsError = String(err);
    } finally {
      if (!disposed && seq === projectsReqSeq) {
        loadingJiraProjects = false;
      }
    }
  }

  async function loadJiraIssueTypes(key) {
    const seq = ++typesReqSeq;
    loadingJiraTypes = true;
    jiraTypesError = "";
    try {
      const list = await listAtlassianIssueTypes(key);
      if (disposed || seq !== typesReqSeq) return;
      jiraIssueTypes = list;
    } catch (err) {
      if (disposed || seq !== typesReqSeq) return;
      jiraTypesError = String(err);
      jiraIssueTypes = [];
    } finally {
      if (!disposed && seq === typesReqSeq) {
        loadingJiraTypes = false;
      }
    }
  }

  async function autoDetectGithubRepo(projectPath) {
    const seq = ++repoReqSeq;
    detectingRepo = true;
    try {
      const pair = await detectProjectGithubRepo(projectPath);
      if (disposed || seq !== repoReqSeq) return;
      if (pair && pair.length === 2) {
        githubRepo = `${pair[0]}/${pair[1]}`;
      }
    } catch {
      // Ignore detection failures; user can enter owner/repo manually
    } finally {
      if (!disposed && seq === repoReqSeq) {
        detectingRepo = false;
      }
    }
  }

  function parseLabels(raw) {
    return raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }

  async function handleSubmit(event) {
    event.preventDefault();
    formError = "";

    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      formError = "Please enter a spec title.";
      return;
    }
    const numericProjectId = Number(projectId);
    if (!numericProjectId) {
      formError = "Please select a KlingKrunk project.";
      return;
    }
    if (isJiraHosting(issueHosting)) {
      if (!jiraProjectKey.trim()) {
        formError = "Jira project key is required.";
        return;
      }
      if (!jiraIssueType.trim()) {
        formError = "Jira issue type is required.";
        return;
      }
    } else if (githubRepo.trim() && !githubRepo.trim().includes("/")) {
      formError = "GitHub repository must be in owner/repo format.";
      return;
    }
    if (!agentId.trim()) {
      formError = "Please select an AI agent.";
      return;
    }

    try {
      await onSave?.({
        title: trimmedTitle,
        project_id: numericProjectId,
        issue_hosting: issueHosting,
        jira_project_key: isJiraHosting(issueHosting)
          ? jiraProjectKey.trim()
          : null,
        jira_issue_type: isJiraHosting(issueHosting)
          ? jiraIssueType.trim()
          : null,
        github_repo: isGithubHosting(issueHosting)
          ? githubRepo.trim() || null
          : null,
        labels: parseLabels(labelsText),
        title_spec: titleSpec.trim(),
        description_spec: descriptionSpec.trim(),
        agent_id: agentId.trim(),
        agent_model: agentModel.trim() || null,
        agent_effort: agentEffort.trim() || null,
      });
    } catch (err) {
      formError = String(err);
    }
  }

  let agentDetected = $derived(detectedAgents.some((a) => a.id === agentId));
</script>

<form
  onsubmit={handleSubmit}
  class="flex h-full flex-col overflow-hidden"
  aria-label={spec ? "Edit Issue Spec" : "New Issue Spec"}
>
  <header
    class="flex shrink-0 items-center justify-between gap-4 border-b border-slate-800 px-6 py-4"
  >
    <div>
      <h2 class="text-base font-semibold text-white">
        {spec ? "Edit Issue Spec" : "New Issue Spec"}
      </h2>
      <p class="mt-0.5 text-xs text-slate-400">
        Define a reusable template for generating Jira or GitHub issues with an
        AI agent.
      </p>
    </div>
    <div class="flex items-center gap-2">
      <button
        type="button"
        onclick={() => onCancel?.()}
        class="cursor-pointer rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-slate-800 hover:text-white"
      >
        Cancel
      </button>
      <button
        type="submit"
        disabled={saving}
        class="cursor-pointer rounded-lg bg-sky-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {saving ? "Saving..." : spec ? "Save Changes" : "Create Spec"}
      </button>
    </div>
  </header>

  <div class="flex-1 space-y-5 overflow-y-auto px-6 py-5">
    {#if formError}
      <div
        role="alert"
        class="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200"
      >
        {formError}
      </div>
    {/if}

    <div class="grid gap-4 sm:grid-cols-2">
      <div>
        <label
          for="issue-spec-title"
          class="block text-xs font-medium text-slate-300"
        >
          Spec Title
        </label>
        <input
          id="issue-spec-title"
          type="text"
          bind:value={title}
          placeholder="e.g. Backend Feature Story"
          class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
        />
      </div>

      <div>
        <label
          for="issue-spec-project"
          class="block text-xs font-medium text-slate-300"
        >
          KlingKrunk Project
        </label>
        {#if projects.length === 0}
          <p
            class="mt-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300"
          >
            Add a project in Projects first.
          </p>
        {:else}
          <select
            id="issue-spec-project"
            bind:value={projectId}
            class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
          >
            {#each projects as p (p.id)}
              <option value={String(p.id)}>{p.name}</option>
            {/each}
          </select>
        {/if}
      </div>
    </div>

    <div>
      <span class="block text-xs font-medium text-slate-300">
        Issue Hosting
      </span>
      <div class="mt-1.5 flex gap-2">
        <button
          type="button"
          onclick={() => (issueHosting = ISSUE_HOSTING.JIRA)}
          class="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition {isJiraHosting(
            issueHosting,
          )
            ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
            : 'border-slate-700 bg-slate-950 text-slate-400 hover:border-slate-600 hover:text-slate-200'}"
        >
          <span>Jira (Atlassian MCP)</span>
          <span
            class="h-2 w-2 rounded-full {atlassianConnected
              ? 'bg-emerald-400'
              : 'bg-slate-600'}"
          ></span>
        </button>
        <button
          type="button"
          onclick={() => (issueHosting = ISSUE_HOSTING.GITHUB)}
          class="flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition {isGithubHosting(
            issueHosting,
          )
            ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
            : 'border-slate-700 bg-slate-950 text-slate-400 hover:border-slate-600 hover:text-slate-200'}"
        >
          <span>GitHub (GitHub MCP)</span>
          <span
            class="h-2 w-2 rounded-full {githubConnected
              ? 'bg-emerald-400'
              : 'bg-slate-600'}"
          ></span>
        </button>
      </div>

      {#if isJiraHosting(issueHosting) && !atlassianConnected}
        <div
          class="mt-2 flex items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
        >
          <span>
            Connect Atlassian MCP in Settings to fetch projects and create Jira
            issues.
          </span>
          <button
            type="button"
            onclick={() => onOpenSettings?.()}
            class="shrink-0 cursor-pointer font-semibold text-amber-300 underline hover:text-amber-100"
          >
            Connector Settings
          </button>
        </div>
      {:else if isJiraHosting(issueHosting) && atlassianConnected && !atlassianHasWriteScope}
        <div
          class="mt-2 flex items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
        >
          <span>
            Atlassian MCP needs write access to create issues. Reconnect
            Atlassian in Settings.
          </span>
          <button
            type="button"
            onclick={() => onOpenSettings?.()}
            class="shrink-0 cursor-pointer font-semibold text-amber-300 underline hover:text-amber-100"
          >
            Reconnect
          </button>
        </div>
      {:else if isGithubHosting(issueHosting) && !githubConnected}
        <div
          class="mt-2 flex items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
        >
          <span>
            Connect a GitHub account in Settings to create GitHub issues.
          </span>
          <button
            type="button"
            onclick={() => onOpenSettings?.()}
            class="shrink-0 cursor-pointer font-semibold text-amber-300 underline hover:text-amber-100"
          >
            Connector Settings
          </button>
        </div>
      {/if}
    </div>

    {#if isJiraHosting(issueHosting)}
      <div
        class="space-y-3 rounded-xl border border-slate-800 bg-slate-900/40 p-4"
      >
        <div class="grid gap-3 sm:grid-cols-2">
          <div>
            <div class="flex items-center justify-between">
              <label
                for="issue-spec-jira-project"
                class="block text-xs font-medium text-slate-300"
              >
                Jira Project
              </label>
              {#if atlassianConnected}
                <button
                  type="button"
                  onclick={() => loadJiraProjects()}
                  disabled={loadingJiraProjects}
                  class="cursor-pointer text-[11px] text-sky-400 hover:text-sky-300 disabled:opacity-50"
                >
                  {loadingJiraProjects ? "Loading..." : "Refresh"}
                </button>
              {/if}
            </div>
            {#if jiraProjects.length > 0}
              <select
                id="issue-spec-jira-project"
                bind:value={jiraProjectKey}
                class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
              >
                <option value="">Select Jira project...</option>
                {#each jiraProjects as jp (jp.key)}
                  <option value={jp.key}>{jp.key} — {jp.name}</option>
                {/each}
                {#if jiraProjectKey && !jiraProjects.some((jp) => jp.key === jiraProjectKey)}
                  <option value={jiraProjectKey}>{jiraProjectKey}</option>
                {/if}
              </select>
            {:else}
              <input
                id="issue-spec-jira-project"
                type="text"
                bind:value={jiraProjectKey}
                placeholder="e.g. ENG"
                class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
              />
            {/if}
            {#if jiraProjectsError}
              <p class="mt-1 text-[11px] text-amber-400">
                Using manual input ({jiraProjectsError})
              </p>
            {/if}
          </div>

          <div>
            <label
              for="issue-spec-jira-type"
              class="block text-xs font-medium text-slate-300"
            >
              Issue Type
              {#if loadingJiraTypes}
                <span class="ml-1 text-[11px] text-slate-500">
                  (loading...)
                </span>
              {/if}
            </label>
            {#if jiraIssueTypes.length > 0}
              <select
                id="issue-spec-jira-type"
                bind:value={jiraIssueType}
                class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
              >
                <option value="">Select issue type...</option>
                {#each jiraIssueTypes as jt (jt.id)}
                  <option value={jt.name}>{jt.name}</option>
                {/each}
                {#if jiraIssueType && !jiraIssueTypes.some((jt) => jt.name === jiraIssueType)}
                  <option value={jiraIssueType}>{jiraIssueType}</option>
                {/if}
              </select>
            {:else}
              <input
                id="issue-spec-jira-type"
                type="text"
                bind:value={jiraIssueType}
                placeholder="e.g. Story, Bug, Task"
                class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
              />
            {/if}
            {#if jiraTypesError}
              <p class="mt-1 text-[11px] text-amber-400">
                Using manual input ({jiraTypesError})
              </p>
            {/if}
          </div>
        </div>

        <div>
          <label
            for="issue-spec-labels"
            class="block text-xs font-medium text-slate-300"
          >
            Labels <span class="text-slate-500">
              (comma-separated, optional)
            </span>
          </label>
          <input
            id="issue-spec-labels"
            type="text"
            bind:value={labelsText}
            placeholder="e.g. backend, api, q4"
            class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
          />
        </div>
      </div>
    {:else}
      <div
        class="grid gap-3 rounded-xl border border-slate-800 bg-slate-900/40 p-4 sm:grid-cols-2"
      >
        <div>
          <label
            for="issue-spec-github-repo"
            class="block text-xs font-medium text-slate-300"
          >
            GitHub Repository
            {#if detectingRepo}
              <span class="ml-1 text-[11px] text-slate-500">
                (detecting...)
              </span>
            {/if}
          </label>
          <input
            id="issue-spec-github-repo"
            type="text"
            bind:value={githubRepo}
            placeholder="owner/repo (auto-detected from project)"
            class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
          />
        </div>

        <div>
          <label
            for="issue-spec-gh-labels"
            class="block text-xs font-medium text-slate-300"
          >
            Labels <span class="text-slate-500">
              (comma-separated, optional)
            </span>
          </label>
          <input
            id="issue-spec-gh-labels"
            type="text"
            bind:value={labelsText}
            placeholder="e.g. enhancement, frontend"
            class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
          />
        </div>
      </div>
    {/if}

    <div class="space-y-3">
      <div>
        <label
          for="issue-spec-title-spec"
          class="block text-xs font-medium text-slate-300"
        >
          Title Spec
        </label>
        <textarea
          id="issue-spec-title-spec"
          rows="2"
          bind:value={titleSpec}
          placeholder="e.g. Imperative mood, max 72 chars, prefix with component name in brackets."
          class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
        ></textarea>
      </div>

      <div>
        <label
          for="issue-spec-desc-spec"
          class="block text-xs font-medium text-slate-300"
        >
          Description Spec
        </label>
        <textarea
          id="issue-spec-desc-spec"
          rows="5"
          bind:value={descriptionSpec}
          placeholder="e.g. Include ## Context, ## Technical Notes (reference exact files from the repo), and ## Acceptance Criteria as a checklist."
          class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
        ></textarea>
      </div>
    </div>

    <div
      class="space-y-3 rounded-xl border border-slate-800 bg-slate-900/40 p-4"
    >
      <div class="grid gap-3 sm:grid-cols-3">
        <div>
          <label
            for="issue-spec-agent"
            class="block text-xs font-medium text-slate-300"
          >
            AI Agent
          </label>
          <select
            id="issue-spec-agent"
            bind:value={agentId}
            class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
          >
            {#each detectedAgents as ag (ag.id)}
              <option value={ag.id}>{ag.name}</option>
            {/each}
            {#if !agentDetected}
              <option value={agentId}>
                {agentId === "claude" ? "Claude Code" : agentId} (not detected)
              </option>
            {/if}
          </select>
        </div>

        {#if agentId === "claude"}
          <div>
            <label
              for="issue-spec-model"
              class="block text-xs font-medium text-slate-300"
            >
              Model
            </label>
            <select
              id="issue-spec-model"
              bind:value={agentModel}
              class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
            >
              {#each CLAUDE_MODELS as opt (opt.value)}
                <option value={opt.value}>{opt.label}</option>
              {/each}
            </select>
          </div>

          <div>
            <label
              for="issue-spec-effort"
              class="block text-xs font-medium text-slate-300"
            >
              Effort
            </label>
            <select
              id="issue-spec-effort"
              bind:value={agentEffort}
              class="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 focus:outline-none"
            >
              {#each CLAUDE_EFFORTS as opt (opt.value)}
                <option value={opt.value}>{opt.label}</option>
              {/each}
            </select>
          </div>
        {/if}
      </div>
      <p class="text-[11px] text-slate-500">
        The agent runs read-only inside the selected project directory so it can
        inspect the codebase when drafting the issue.
      </p>
    </div>
  </div>
</form>
