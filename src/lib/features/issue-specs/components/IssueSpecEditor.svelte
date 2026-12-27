<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import type { Project } from "$lib/features/projects";
  import { detectProjectGithubRepo } from "$lib/features/projects";
  import {
    agentSupportsEffort,
    buildAgentModelOptions,
    CODING_AGENT,
    type DetectedCodingAgent,
    type DynamicModelsByAgent,
    formatAgentLabel,
    getEffortOptionsForAgent,
    isCodingAgentWithModels,
  } from "$lib/shared/utils/codingAgents.js";
  import {
    Alert,
    ALERT_SIZE,
    ALERT_VARIANT,
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
  } from "$lib/ui";
  import {
    ISSUE_HOSTING,
    type IssueHosting,
    isGithubHosting,
    isJiraHosting,
    normalizeIssueSource,
  } from "$lib/shared/utils/issueHosting.js";
  import { listAtlassianIssueTypes, listAtlassianProjects } from "../api.js";
  import { validateAndBuildSpecInput } from "../specForm.js";
  import type {
    IssueSpec,
    IssueSpecInput,
    JiraIssueType,
    JiraProject,
  } from "../types.js";
  import IssueSpecHostingFields from "./IssueSpecHostingFields.svelte";

  export interface IssueSpecEditorProjectRef {
    id: number;
    name: string;
    path?: string | null;
    issue_source?: string | null;
  }

  interface Props {
    spec?: (Partial<IssueSpec> & Pick<IssueSpec, "id">) | null;
    projects?: Array<Project | IssueSpecEditorProjectRef>;
    lockedProject?: Project | IssueSpecEditorProjectRef | null;
    showBackButton?: boolean;
    detectedAgents?: DetectedCodingAgent[];
    agentModels?: DynamicModelsByAgent;
    atlassianConnected?: boolean;
    atlassianHasWriteScope?: boolean;
    githubConnected?: boolean;
    saving?: boolean;
    detectGithubRepo?: (path: string) => Promise<[string, string] | null>;
    onSave?: (input: IssueSpecInput) => Promise<unknown> | void;
    onCancel?: () => void;
    onOpenSettings?: () => void;
  }

  let {
    spec = null,
    projects = [],
    lockedProject = null,
    showBackButton = false,
    detectedAgents = [],
    agentModels = {},
    atlassianConnected = false,
    atlassianHasWriteScope = false,
    githubConnected = false,
    saving = false,
    detectGithubRepo = detectProjectGithubRepo,
    onSave,
    onCancel,
    onOpenSettings,
  }: Props = $props();

  let title = $state("");
  let projectId = $state("");
  let issueHosting = $state<IssueHosting>(ISSUE_HOSTING.JIRA);
  let jiraProjectKey = $state("");
  let jiraIssueType = $state("");
  let githubRepo = $state("");
  let labelsText = $state("");
  let titleSpec = $state("");
  let descriptionSpec = $state("");
  let splitSubtasks = $state(false);
  let splitPrompt = $state("");
  let agentId = $state<string>(CODING_AGENT.CLAUDE);
  let agentModel = $state("");
  let agentEffort = $state("");
  let formError = $state("");

  let jiraProjects = $state<JiraProject[]>([]);
  let loadingJiraProjects = $state(false);
  let jiraProjectsError = $state("");

  let jiraIssueTypes = $state<JiraIssueType[]>([]);
  let loadingJiraTypes = $state(false);
  let jiraTypesError = $state("");

  let detectingRepo = $state(false);

  let disposed = false;
  let projectsReqSeq = 0;
  let typesReqSeq = 0;
  let repoReqSeq = 0;

  let lockProjectContext = $derived(Boolean(lockedProject));
  let lockedProjectId = $derived(lockedProject?.id ?? null);
  let lockedIssueSource = $derived(lockedProject?.issue_source ?? null);
  let availableProjects = $derived(
    lockedProject
      ? projects.some((p) => p.id === lockedProject.id)
        ? projects
        : [lockedProject, ...projects]
      : projects,
  );
  let selectedProjectPath = $derived(
    availableProjects.find((p) => String(p.id) === String(projectId))?.path ??
      "",
  );

  onDestroy(() => {
    disposed = true;
  });

  $effect(() => {
    const s = spec;
    const lockedId = lockedProjectId;
    const lockedSource = lockedIssueSource;
    const defaultProjectId = untrack(() =>
      lockedId != null ? lockedId : (projects[0]?.id ?? ""),
    );
    const defaultHosting = untrack(() =>
      lockedId != null
        ? normalizeIssueSource(lockedSource)
        : atlassianConnected
          ? ISSUE_HOSTING.JIRA
          : ISSUE_HOSTING.GITHUB,
    );
    const defaultAgent = untrack(
      () => detectedAgents[0]?.id ?? CODING_AGENT.CLAUDE,
    );
    title = s?.title ?? "";
    projectId = s?.project_id ? String(s.project_id) : String(defaultProjectId);
    issueHosting = s?.issue_hosting ?? defaultHosting;
    jiraProjectKey = s?.jira_project_key ?? "";
    jiraIssueType = s?.jira_issue_type ?? "";
    githubRepo = s?.github_repo ?? "";
    labelsText = (s?.labels ?? []).join(", ");
    titleSpec = s?.title_spec ?? "";
    descriptionSpec = s?.description_spec ?? "";
    splitSubtasks = Boolean(s?.split_subtasks);
    splitPrompt = s?.split_prompt ?? "";
    agentId = s?.agent_id ?? defaultAgent;
    agentModel = s?.agent_model ?? "";
    agentEffort = s?.agent_effort ?? "";
    formError = "";
  });

  $effect(() => {
    if (!isJiraHosting(issueHosting) || !atlassianConnected) return;
    if (untrack(() => jiraProjects.length > 0)) return;
    loadJiraProjects();
  });

  $effect(() => {
    const key = jiraProjectKey.trim();
    if (!isJiraHosting(issueHosting) || !atlassianConnected || !key) {
      jiraIssueTypes = [];
      jiraTypesError = "";
      return;
    }
    loadJiraIssueTypes(key);
  });

  $effect(() => {
    if (!isGithubHosting(issueHosting) || !projectId || !selectedProjectPath) {
      return;
    }
    const existingRepo = untrack(() => githubRepo.trim());
    const editingSameProject = untrack(
      () => spec && String(spec.project_id) === String(projectId),
    );
    if (existingRepo && editingSameProject) return;
    autoDetectGithubRepo(selectedProjectPath);
  });

  async function loadJiraProjects(): Promise<void> {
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

  async function loadJiraIssueTypes(key: string): Promise<void> {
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

  async function autoDetectGithubRepo(projectPath: string): Promise<void> {
    const seq = ++repoReqSeq;
    detectingRepo = true;
    try {
      const pair = await detectGithubRepo(projectPath);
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

  async function handleSubmit(event: Event): Promise<void> {
    event.preventDefault();
    formError = "";

    const validated = validateAndBuildSpecInput({
      title,
      projectId,
      issueHosting,
      jiraProjectKey,
      jiraIssueType,
      githubRepo,
      labelsText,
      titleSpec,
      descriptionSpec,
      splitSubtasks,
      splitPrompt,
      agentId,
      agentModel,
      agentEffort,
    });
    if ("error" in validated) {
      formError = validated.error;
      return;
    }

    try {
      await onSave?.(validated.payload);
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
    class="flex shrink-0 items-center justify-between gap-ui-4 border-b border-border-subtle px-ui-6 py-ui-4"
  >
    <div class="flex min-w-0 items-center gap-ui-3">
      {#if showBackButton}
        <Button
          variant={BUTTON_VARIANT.SECONDARY}
          size={BUTTON_SIZE.SM}
          data-testid="project-spec-editor-back"
          onclick={() => onCancel?.()}
        >
          <span aria-hidden="true">&larr;</span>
          <span>Back</span>
        </Button>
      {/if}
      <div class="min-w-0">
        <h2 class="text-ui-base font-semibold text-text-strong">
          {spec ? "Edit Issue Spec" : "New Issue Spec"}
        </h2>
        <p class="mt-0.5 text-ui-xs text-text-muted">
          Define a reusable template for generating Jira or GitHub issues with
          an AI agent.
        </p>
      </div>
    </div>
    <div class="flex shrink-0 items-center gap-ui-2">
      {#if !showBackButton}
        <Button
          variant={BUTTON_VARIANT.SECONDARY}
          size={BUTTON_SIZE.SM}
          onclick={() => onCancel?.()}
        >
          Cancel
        </Button>
      {/if}
      <Button
        type="submit"
        variant={BUTTON_VARIANT.PRIMARY}
        size={BUTTON_SIZE.SM}
        disabled={saving}
      >
        {saving ? "Saving..." : spec ? "Save Changes" : "Create Spec"}
      </Button>
    </div>
  </header>

  <div class="flex-1 space-y-ui-5 overflow-y-auto px-ui-6 py-ui-5">
    {#if formError}
      <Alert variant={ALERT_VARIANT.DANGER} size={ALERT_SIZE.SM}>
        {formError}
      </Alert>
    {/if}

    <div class="grid gap-ui-4 {lockProjectContext ? '' : 'sm:grid-cols-2'}">
      <div>
        <label
          for="issue-spec-title"
          class="block text-ui-xs font-medium text-text-secondary"
        >
          Spec Title
        </label>
        <input
          id="issue-spec-title"
          type="text"
          bind:value={title}
          placeholder="e.g. Backend Feature Story"
          class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
        />
      </div>

      {#if !lockProjectContext}
        <div>
          <label
            for="issue-spec-project"
            class="block text-ui-xs font-medium text-text-secondary"
          >
            KlingKrunk Project
          </label>
          {#if availableProjects.length === 0}
            <Alert
              variant={ALERT_VARIANT.WARNING}
              size={ALERT_SIZE.SM}
              class="mt-ui-1"
            >
              Add a project in Projects first.
            </Alert>
          {:else}
            <select
              id="issue-spec-project"
              bind:value={projectId}
              class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
            >
              {#each availableProjects as p (p.id)}
                <option value={String(p.id)}>{p.name}</option>
              {/each}
            </select>
          {/if}
        </div>
      {/if}
    </div>

    <IssueSpecHostingFields
      bind:issueHosting
      bind:jiraProjectKey
      bind:jiraIssueType
      bind:githubRepo
      bind:labelsText
      {lockProjectContext}
      {atlassianConnected}
      {atlassianHasWriteScope}
      {githubConnected}
      {jiraProjects}
      {loadingJiraProjects}
      {jiraProjectsError}
      {jiraIssueTypes}
      {loadingJiraTypes}
      {jiraTypesError}
      {detectingRepo}
      onRefreshJiraProjects={loadJiraProjects}
      {onOpenSettings}
    />

    <div class="space-y-ui-3">
      <div>
        <label
          for="issue-spec-title-spec"
          class="block text-ui-xs font-medium text-text-secondary"
        >
          Title Spec
        </label>
        <textarea
          id="issue-spec-title-spec"
          rows="2"
          bind:value={titleSpec}
          placeholder="e.g. Imperative mood, max 72 chars, prefix with component name in brackets."
          class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
        ></textarea>
      </div>

      <div>
        <label
          for="issue-spec-desc-spec"
          class="block text-ui-xs font-medium text-text-secondary"
        >
          Description Spec
        </label>
        <textarea
          id="issue-spec-desc-spec"
          rows="5"
          bind:value={descriptionSpec}
          placeholder="e.g. Include ## Context, ## Technical Notes (reference exact files from the repo), and ## Acceptance Criteria as a checklist."
          class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
        ></textarea>
      </div>

      <div
        class="space-y-ui-3 rounded-ui-xl border border-border-subtle bg-surface-subtle p-ui-4"
      >
        <label
          for="issue-spec-split-subtasks"
          class="flex cursor-pointer items-center gap-ui-2 text-ui-xs font-medium text-text-secondary"
        >
          <input
            id="issue-spec-split-subtasks"
            type="checkbox"
            bind:checked={splitSubtasks}
            class="size-3.5 rounded-ui-sm border-border-default bg-surface-canvas text-accent-primary focus:ring-focus-ring"
          />
          <span>Split into sub-tasks</span>
        </label>

        {#if splitSubtasks}
          <div>
            <label
              for="issue-spec-split-prompt"
              class="block text-ui-xs font-medium text-text-secondary"
            >
              Split Prompt
              <span class="text-status-danger-text" aria-hidden="true">*</span>
            </label>
            <textarea
              id="issue-spec-split-prompt"
              rows="3"
              aria-required="true"
              bind:value={splitPrompt}
              placeholder="e.g. Split into backend API, database migration, and frontend UI sub-tasks with clear acceptance criteria."
              class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
            ></textarea>
          </div>
        {/if}
      </div>
    </div>

    <div
      class="space-y-ui-3 rounded-ui-xl border border-border-subtle bg-surface-subtle p-ui-4"
    >
      <div class="grid gap-ui-3 sm:grid-cols-3">
        <div>
          <label
            for="issue-spec-agent"
            class="block text-ui-xs font-medium text-text-secondary"
          >
            AI Agent
          </label>
          <select
            id="issue-spec-agent"
            value={agentId}
            onchange={(e) => {
              agentId = e.currentTarget.value;
              agentModel = "";
              agentEffort = "";
            }}
            class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
          >
            {#each detectedAgents as ag (ag.id)}
              <option value={ag.id}>{ag.name}</option>
            {/each}
            {#if !agentDetected}
              <option value={agentId}>
                {formatAgentLabel(agentId)} (not detected)
              </option>
            {/if}
          </select>
        </div>

        {#if isCodingAgentWithModels(agentId)}
          <div>
            <label
              for="issue-spec-model"
              class="block text-ui-xs font-medium text-text-secondary"
            >
              Model
            </label>
            <select
              id="issue-spec-model"
              bind:value={agentModel}
              class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
            >
              {#each buildAgentModelOptions(agentId, agentModels, agentModel) as opt (opt.value)}
                <option value={opt.value}>{opt.label}</option>
              {/each}
            </select>
          </div>

          {#if agentSupportsEffort(agentId)}
            <div>
              <label
                for="issue-spec-effort"
                class="block text-ui-xs font-medium text-text-secondary"
              >
                Effort
              </label>
              <select
                id="issue-spec-effort"
                bind:value={agentEffort}
                class="mt-ui-1 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
              >
                {#each getEffortOptionsForAgent(agentId) as opt (opt.value)}
                  <option value={opt.value}>{opt.label}</option>
                {/each}
              </select>
            </div>
          {/if}
        {/if}
      </div>
      <p class="text-caption text-text-subtle">
        The agent runs read-only inside the selected project directory so it can
        inspect the codebase when drafting the issue.
      </p>
    </div>
  </div>
</form>
