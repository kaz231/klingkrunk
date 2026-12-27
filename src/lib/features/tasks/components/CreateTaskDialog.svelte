<script lang="ts">
  import { tick, untrack } from "svelte";
  import {
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    MultiStepDialog,
  } from "$lib/ui";
  import type { Project } from "$lib/features/projects";
  import CreateTaskTaskStep from "./CreateTaskTaskStep.svelte";
  import CreateTaskWorkflowStep from "./CreateTaskWorkflowStep.svelte";
  import {
    resolveDefaultBaseBranch,
    type BranchOption,
  } from "../branchSelector.js";
  import {
    DEFAULT_BRANCH_TEMPLATE,
    formatBranchFromTemplate,
    templateUsesAiTitle,
    type Workflow,
  } from "$lib/features/workflows";
  import {
    isConnectorConnected,
    type GithubAccountStatus,
    type LlmModelInfo,
  } from "$lib/features/connectors";
  import {
    generateAiBranchSlug,
    loadProjectBranches,
    loadProjectSetup,
    resolveGithubConnectorId,
    resolvePrefillRepoPair,
    searchProviderIssues,
    submitCreateTask,
    type CreateTaskIssueDetail,
    type CreateTaskIssueSummary,
    type CreateTaskPrefill,
  } from "../createTaskActions.js";
  import {
    isGithubHosting,
    isJiraHosting,
    normalizeIssueSource,
  } from "$lib/shared/utils/issueHosting.js";
  import { MY_OPEN_JQL, buildCreateTaskWizardSteps } from "../taskPath.js";
  import type { Task } from "../types.js";

  export interface CreateTaskDialogPrefill extends CreateTaskPrefill {
    stepIndex?: number;
  }

  interface CreateTaskDialogProps {
    open?: boolean;
    projects?: Project[];
    connectorStatus?: { status?: string } | null;
    githubAccounts?: GithubAccountStatus[];
    llmModels?: LlmModelInfo[];
    prefill?: CreateTaskDialogPrefill | null;
    onOpenConnectors?: () => void;
    onOpenLlmSettings?: () => void;
    onAddProject?: () =>
      Promise<Project | null | undefined> | Project | null | undefined;
    onCreated?: (task: Task) => Promise<void> | void;
    onClose?: () => void;
  }

  let {
    open = false,
    projects = [],
    connectorStatus = null,
    githubAccounts = [],
    llmModels = [],
    prefill = null,
    onOpenConnectors,
    onOpenLlmSettings,
    onAddProject,
    onCreated,
    onClose,
  }: CreateTaskDialogProps = $props();

  let stepIndex = $state(0);
  let selectedProjectId = $state<number | null>(null);
  let workflows = $state<Workflow[]>([]);
  let loadingWorkflows = $state(false);
  let selectedWorkflowId = $state<number | null>(null);
  let branchOptions = $state<BranchOption[]>([]);
  let loadingBranches = $state(false);
  let branchLoadError = $state("");
  let selectedBaseBranch = $state("");
  let baseBranchEditedManually = $state(false);

  let detectedGithubRepo = $state<[string, string] | null>(null);
  let selectedGithubConnectorId = $state("");

  let query = $state("");
  let issues = $state<CreateTaskIssueSummary[]>([]);
  let loadingIssues = $state(false);
  let issuesError = $state("");
  let hasLoadedJira = $state(false);
  let hasLoadedGithub = $state(false);
  let selectedIssueKey = $state<string | null>(null);

  let worktreeName = $state("");
  let additionalContext = $state("");
  let advancedOpen = $state(false);
  let branchEditedManually = $state(false);
  let lastGeneratedIssueKey = $state<string | null>(null);
  let generatingAiTitle = $state(false);
  let aiTitleError = $state("");
  let issueDetailCache: Record<string, CreateTaskIssueDetail> = {};
  let creating = $state(false);
  let createError = $state("");

  let dialogEpoch = 0;
  let projectMetaReqSeq = 0;
  let branchReqSeq = 0;
  let searchReqSeq = 0;
  let aiTitleReqSeq = 0;
  let wasOpen = false;
  let lastConnectorProjectId: number | null = null;
  let activePrefill = $state<CreateTaskDialogPrefill | null>(null);

  let isOpen = $derived(Boolean(open));
  let isAtlassianConnected = $derived(isConnectorConnected(connectorStatus));
  let connectedGithubAccounts = $derived(
    githubAccounts.filter(isConnectorConnected),
  );
  let isGithubConnected = $derived(connectedGithubAccounts.length > 0);
  let isLlmInstalled = $derived(
    llmModels.some((m) => m.status === "installed"),
  );

  let selectedProject = $derived(
    projects.find((p) => p.id === selectedProjectId) ?? null,
  );
  let isPrefilledIssueActive = $derived(
    Boolean(
      activePrefill?.issue &&
      selectedProjectId === activePrefill.projectId &&
      selectedIssueKey === activePrefill.issue.key,
    ),
  );
  let issueProvider = $derived(
    isPrefilledIssueActive && activePrefill?.issueProvider
      ? normalizeIssueSource(activePrefill.issueProvider)
      : normalizeIssueSource(selectedProject?.issue_source),
  );
  let selectedWorkflow = $derived(
    workflows.find((w) => w.id === selectedWorkflowId) ?? null,
  );
  let selectedIssue = $derived<CreateTaskIssueSummary | null>(
    issues.find((issue) => issue.key === selectedIssueKey) ??
      (isPrefilledIssueActive
        ? ((activePrefill?.issue as CreateTaskIssueSummary | undefined) ?? null)
        : null),
  );
  let effectiveGithubRepo = $derived(
    (isPrefilledIssueActive ? resolvePrefillRepoPair(activePrefill) : null) ??
      detectedGithubRepo,
  );
  let usesAiTitle = $derived(
    templateUsesAiTitle(
      selectedWorkflow?.branch_template ?? DEFAULT_BRANCH_TEMPLATE,
    ),
  );

  let steps = $derived(
    buildCreateTaskWizardSteps({
      selectedProject,
      selectedIssue,
      worktreeName,
      creating,
    }),
  );

  function invalidatePendingRequests() {
    dialogEpoch += 1;
    projectMetaReqSeq += 1;
    branchReqSeq += 1;
    searchReqSeq += 1;
    aiTitleReqSeq += 1;
    loadingWorkflows = false;
    loadingBranches = false;
    loadingIssues = false;
    generatingAiTitle = false;
    creating = false;
  }

  function applyPrefill(nextPrefill: CreateTaskDialogPrefill | null) {
    if (!nextPrefill?.issue?.key) return;
    if (!projects.some((p) => p.id === nextPrefill.projectId)) return;
    const prefillIssue = nextPrefill.issue as CreateTaskIssueSummary;
    activePrefill = nextPrefill;
    selectedProjectId = nextPrefill.projectId ?? null;
    issues = [prefillIssue];
    selectedIssueKey = prefillIssue.key;
    stepIndex = nextPrefill.stepIndex ?? 1;
  }

  interface ResetProjectStateOptions {
    fallbackRepoPair?: [string, string] | null;
    prefillIssue?: CreateTaskIssueSummary | null;
    clearBranch?: boolean;
    nextQuery?: string | null;
  }

  function resetProjectState({
    fallbackRepoPair = null,
    prefillIssue = null,
    clearBranch = false,
    nextQuery = null,
  }: ResetProjectStateOptions = {}) {
    workflows = [];
    selectedWorkflowId = null;
    branchOptions = [];
    branchReqSeq += 1;
    loadingBranches = false;
    branchLoadError = "";
    selectedBaseBranch = "";
    baseBranchEditedManually = false;
    detectedGithubRepo = fallbackRepoPair;
    hasLoadedJira = false;
    hasLoadedGithub = false;
    issueDetailCache = {};
    searchReqSeq += 1;
    loadingIssues = false;
    issues = prefillIssue ? [prefillIssue] : [];
    selectedIssueKey = prefillIssue ? prefillIssue.key : null;
    issuesError = "";
    if (clearBranch) {
      worktreeName = "";
      branchEditedManually = false;
      lastGeneratedIssueKey = null;
      aiTitleError = "";
      createError = "";
      aiTitleReqSeq += 1;
      generatingAiTitle = false;
    }
    if (nextQuery !== null) query = nextQuery;
  }

  function handleReset() {
    invalidatePendingRequests();
    lastConnectorProjectId = null;
    activePrefill = null;
    selectedProjectId = null;
    stepIndex = 0;
    query = "";
    issues = [];
    issuesError = "";
    hasLoadedJira = false;
    hasLoadedGithub = false;
    selectedIssueKey = null;
    worktreeName = "";
    additionalContext = "";
    advancedOpen = false;
    branchOptions = [];
    loadingBranches = false;
    branchLoadError = "";
    selectedBaseBranch = "";
    baseBranchEditedManually = false;
    branchEditedManually = false;
    lastGeneratedIssueKey = null;
    aiTitleError = "";
    issueDetailCache = {};
    creating = false;
    createError = "";
  }

  $effect(() => {
    if (wasOpen && !isOpen) {
      handleReset();
    } else if (!wasOpen && isOpen) {
      applyPrefill(untrack(() => prefill));
    }
    wasOpen = isOpen;
  });

  $effect(() => {
    if (
      isOpen &&
      projects.length > 0 &&
      !projects.some((p) => p.id === selectedProjectId)
    ) {
      selectedProjectId = projects[0].id;
    }
  });

  // Load workflows & detect GitHub repo whenever selectedProject or its issue source changes
  $effect(() => {
    const project = selectedProject;
    const provider = issueProvider;
    if (!isOpen || !project) {
      loadingWorkflows = false;
      resetProjectState();
      return;
    }

    let cancelled = false;
    const metaSeq = ++projectMetaReqSeq;
    const epoch = dialogEpoch;
    const currentPrefill = untrack(() => activePrefill);
    const keepPrefill = Boolean(
      currentPrefill?.issue && project.id === currentPrefill.projectId,
    );
    const fallbackRepoPair = keepPrefill
      ? resolvePrefillRepoPair(currentPrefill)
      : null;

    resetProjectState({
      fallbackRepoPair,
      prefillIssue: keepPrefill
        ? ((currentPrefill?.issue as CreateTaskIssueSummary | undefined) ??
          null)
        : null,
      clearBranch: true,
      nextQuery: isJiraHosting(provider) ? MY_OPEN_JQL : "",
    });

    loadingWorkflows = true;
    loadProjectSetup({
      project,
      isCurrent: () =>
        !cancelled && metaSeq === projectMetaReqSeq && epoch === dialogEpoch,
      onWorkflows: (list) => {
        const nextWorkflows = list as unknown as Workflow[];
        workflows = nextWorkflows;
        const def = nextWorkflows.find((w) => w.is_default);
        selectedWorkflowId = def ? def.id : null;
        branchEditedManually = false;
      },
      onRepo: (pair) => {
        detectedGithubRepo = pair ?? fallbackRepoPair;
        hasLoadedGithub = false;
        if (isGithubHosting(provider) && !keepPrefill) {
          issues = [];
          selectedIssueKey = null;
        }
      },
      onGitInfo: (info) => {
        if (!baseBranchEditedManually) {
          selectedBaseBranch = resolveDefaultBaseBranch(info);
        }
      },
      onDone: () => {
        loadingWorkflows = false;
      },
    });

    return () => {
      cancelled = true;
    };
  });

  async function handleOpenBranchSelector() {
    const project = selectedProject;
    if (!project) return;
    const reqSeq = ++branchReqSeq;
    const epoch = dialogEpoch;
    const projectId = project.id;
    loadingBranches = true;
    branchLoadError = "";
    try {
      const { options, error } = await loadProjectBranches(projectId);
      if (
        reqSeq !== branchReqSeq ||
        epoch !== dialogEpoch ||
        selectedProjectId !== projectId
      ) {
        return;
      }
      branchOptions = options;
      branchLoadError = error;
    } catch (err) {
      if (
        reqSeq === branchReqSeq &&
        epoch === dialogEpoch &&
        selectedProjectId === projectId
      ) {
        branchLoadError = err instanceof Error ? err.message : String(err);
      }
    } finally {
      if (reqSeq === branchReqSeq && epoch === dialogEpoch) {
        loadingBranches = false;
      }
    }
  }

  $effect(() => {
    const project = selectedProject;
    const accounts = connectedGithubAccounts;
    if (!isOpen || !project) return;
    const isNewProject = project.id !== lastConnectorProjectId;
    lastConnectorProjectId = project.id;
    selectedGithubConnectorId = resolveGithubConnectorId({
      project,
      accounts,
      currentConnectorId: untrack(() => selectedGithubConnectorId),
      isNewProject,
    });
  });

  $effect(() => {
    if (!isOpen || stepIndex !== 0 || !selectedProject || loadingIssues) return;
    if (
      isJiraHosting(issueProvider) &&
      isAtlassianConnected &&
      !hasLoadedJira
    ) {
      query = MY_OPEN_JQL;
      searchIssues(MY_OPEN_JQL);
    } else if (
      isGithubHosting(issueProvider) &&
      isGithubConnected &&
      detectedGithubRepo &&
      !hasLoadedGithub
    ) {
      query = "";
      searchIssues("");
    }
  });

  async function searchIssues(searchQuery = query) {
    const canSearch = isJiraHosting(issueProvider)
      ? Boolean(selectedProject && isAtlassianConnected)
      : Boolean(isGithubConnected && detectedGithubRepo && selectedProject);
    if (!canSearch) return;

    const reqSeq = ++searchReqSeq;
    const epoch = dialogEpoch;
    const isCurrent = () => reqSeq === searchReqSeq && epoch === dialogEpoch;
    loadingIssues = true;
    issuesError = "";
    if (isJiraHosting(issueProvider)) hasLoadedJira = true;
    else hasLoadedGithub = true;

    try {
      const result = await searchProviderIssues({
        issueProvider,
        query: searchQuery,
        isAtlassianConnected,
        isGithubConnected,
        detectedGithubRepo,
        selectedProject,
        selectedGithubConnectorId,
      });
      if (result && isCurrent()) issues = result;
    } catch (err) {
      if (isCurrent()) issuesError = String(err);
    } finally {
      if (isCurrent()) loadingIssues = false;
    }
  }

  $effect(() => {
    if (!selectedIssue) {
      generatingAiTitle = false;
      return;
    }
    const compositeKey = `${selectedProject?.id ?? ""}:${issueProvider}:${selectedIssue.key}`;
    if (compositeKey !== lastGeneratedIssueKey) {
      branchEditedManually = false;
      lastGeneratedIssueKey = compositeKey;
    }
    if (branchEditedManually) {
      generatingAiTitle = false;
      return;
    }

    const template =
      selectedWorkflow?.branch_template ?? DEFAULT_BRANCH_TEMPLATE;
    worktreeName = formatBranchFromTemplate(template, selectedIssue);
    aiTitleError = "";

    if (!usesAiTitle || !isLlmInstalled || stepIndex !== 1) {
      generatingAiTitle = false;
      return;
    }

    let cancelled = false;
    const aiSeq = ++aiTitleReqSeq;
    const epoch = dialogEpoch;
    const isStale = () =>
      cancelled ||
      branchEditedManually ||
      aiSeq !== aiTitleReqSeq ||
      epoch !== dialogEpoch;
    generatingAiTitle = true;

    generateAiBranchSlug({
      issue: selectedIssue,
      issueProvider,
      detectedGithubRepo: effectiveGithubRepo,
      selectedProject,
      selectedGithubConnectorId,
      issueDetailCache,
      onDetailCached: (key, detail) => {
        issueDetailCache = { ...issueDetailCache, [key]: detail };
      },
      isStale,
    })
      .then((aiSlug) => {
        if (aiSlug != null && !isStale()) {
          worktreeName = formatBranchFromTemplate(
            template,
            selectedIssue,
            aiSlug,
          );
        }
      })
      .catch((err) => {
        if (!cancelled && aiSeq === aiTitleReqSeq && epoch === dialogEpoch) {
          aiTitleError = String(err);
        }
      })
      .finally(() => {
        if (!cancelled && aiSeq === aiTitleReqSeq && epoch === dialogEpoch) {
          generatingAiTitle = false;
        }
      });

    return () => {
      cancelled = true;
    };
  });

  async function handleAddProjectInline() {
    const added = await onAddProject?.();
    if (added?.id) {
      selectedProjectId = added.id;
    }
  }

  async function handleCreate(close: () => void) {
    if (!selectedIssue || !selectedProject || !worktreeName.trim() || creating)
      return;
    const epoch = dialogEpoch;
    creating = true;
    createError = "";
    try {
      const task = await submitCreateTask({
        project: selectedProject,
        issue: selectedIssue,
        issueProvider,
        detectedGithubRepo: effectiveGithubRepo,
        selectedGithubConnectorId,
        issueDetailCache,
        worktreeName,
        additionalContext,
        workflowId: selectedWorkflowId,
        baseBranch: selectedBaseBranch || null,
        onDetailCached: (key, detail) => {
          issueDetailCache = { ...issueDetailCache, [key]: detail };
        },
        isStale: () => epoch !== dialogEpoch,
      });
      if (!task || epoch !== dialogEpoch) return;

      await onCreated?.(task);
      if (epoch !== dialogEpoch) return;
      creating = false;
      await tick();
      handleReset();
      close();
    } catch (err) {
      if (epoch === dialogEpoch) createError = String(err);
    } finally {
      if (epoch === dialogEpoch) creating = false;
    }
  }
</script>

<MultiStepDialog
  {open}
  {steps}
  bind:stepIndex
  preventClose={creating}
  class="max-w-2xl"
  onReset={handleReset}
  {onClose}
>
  {#snippet children({ stepIndex: currentStep })}
    {#if currentStep === 0}
      <CreateTaskTaskStep
        {projects}
        {selectedProjectId}
        {selectedProject}
        {issueProvider}
        {isAtlassianConnected}
        {isGithubConnected}
        {detectedGithubRepo}
        {connectedGithubAccounts}
        {selectedGithubConnectorId}
        {query}
        {issues}
        {loadingIssues}
        {issuesError}
        {selectedIssueKey}
        disabled={creating}
        onSelectProject={(id) => {
          activePrefill = null;
          selectedProjectId = id;
        }}
        onAddProject={handleAddProjectInline}
        onChangeGithubConnector={(id) => {
          selectedGithubConnectorId = id;
          hasLoadedGithub = false;
          searchIssues(query);
        }}
        onQueryChange={(val) => (query = val)}
        onSearch={(q) => searchIssues(q)}
        onSelectIssue={(key) => {
          if (key !== activePrefill?.issue?.key) {
            activePrefill = null;
          }
          selectedIssueKey = key;
        }}
        onOpenConnectors={() => {
          onClose?.();
          onOpenConnectors?.();
        }}
      />
    {:else if currentStep === 1}
      <CreateTaskWorkflowStep
        {selectedIssue}
        {issueProvider}
        {selectedProject}
        {workflows}
        {selectedWorkflowId}
        {selectedWorkflow}
        {loadingWorkflows}
        {branchOptions}
        {selectedBaseBranch}
        {loadingBranches}
        {branchLoadError}
        {worktreeName}
        {additionalContext}
        bind:advancedOpen
        {generatingAiTitle}
        {usesAiTitle}
        {isLlmInstalled}
        {aiTitleError}
        {createError}
        disabled={creating}
        onSelectWorkflow={(id) => {
          selectedWorkflowId = id;
          branchEditedManually = false;
        }}
        onOpenBranchSelector={handleOpenBranchSelector}
        onSelectBaseBranch={(branch) => {
          selectedBaseBranch = branch;
          baseBranchEditedManually = true;
        }}
        onWorktreeNameInput={(val) => {
          worktreeName = val;
          branchEditedManually = true;
        }}
        onAdditionalContextInput={(val) => (additionalContext = val)}
        {onOpenLlmSettings}
      />
    {/if}
  {/snippet}

  {#snippet finalActions({ close })}
    <Button
      variant={BUTTON_VARIANT.PRIMARY}
      size={BUTTON_SIZE.MD}
      onclick={() => handleCreate(close)}
      disabled={!selectedProject ||
        !selectedIssue ||
        !worktreeName.trim() ||
        creating}
    >
      {creating ? "Creating Task..." : "Create Task"}
    </Button>
  {/snippet}
</MultiStepDialog>
