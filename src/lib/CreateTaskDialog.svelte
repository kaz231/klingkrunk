<script>
  import { tick, untrack } from "svelte";
  import { Button, BUTTON_SIZE, BUTTON_VARIANT } from "$lib/ui";
  import CreateTaskBranchStep from "./CreateTaskBranchStep.svelte";
  import CreateTaskIssueStep from "./CreateTaskIssueStep.svelte";
  import CreateTaskProjectStep from "./CreateTaskProjectStep.svelte";
  import MultiStepDialog from "./MultiStepDialog.svelte";
  import {
    formatBranchFromTemplate,
    templateUsesAiTitle,
  } from "./branchTemplate.js";
  import {
    generateAiBranchSlug,
    loadProjectSetup,
    resolveGithubConnectorId,
    searchProviderIssues,
    submitCreateTask,
  } from "./createTaskActions.js";
  import {
    isGithubHosting,
    isJiraHosting,
    normalizeIssueSource,
  } from "./issueHosting.js";
  import { MY_OPEN_JQL, buildCreateTaskWizardSteps } from "./taskPath.js";

  let {
    open = false,
    projects = [],
    connectorStatus = null,
    githubAccounts = [],
    llmModels = [],
    onOpenConnectors,
    onOpenLlmSettings,
    onAddProject,
    onCreated,
    onClose,
  } = $props();

  let stepIndex = $state(0);
  let selectedProjectId = $state(null);
  let workflows = $state([]);
  let loadingWorkflows = $state(false);
  let selectedWorkflowId = $state(null);

  let detectedGithubRepo = $state(null); // [owner, repo] | null
  let selectedGithubConnectorId = $state("");

  let query = $state("");
  let issues = $state([]);
  let loadingIssues = $state(false);
  let issuesError = $state("");
  let hasLoadedJira = $state(false);
  let hasLoadedGithub = $state(false);
  let selectedIssueKey = $state(null);

  let worktreeName = $state("");
  let additionalContext = $state("");
  let advancedOpen = $state(false);
  let branchEditedManually = $state(false);
  let lastGeneratedIssueKey = $state(null);
  let generatingAiTitle = $state(false);
  let aiTitleError = $state("");
  let issueDetailCache = {};
  let creating = $state(false);
  let createError = $state("");

  let dialogEpoch = 0;
  let projectMetaReqSeq = 0;
  let searchReqSeq = 0;
  let aiTitleReqSeq = 0;
  let wasOpen = false;
  let lastConnectorProjectId = null;

  let isOpen = $derived(Boolean(open));
  let isAtlassianConnected = $derived(connectorStatus?.status === "connected");
  let connectedGithubAccounts = $derived(
    githubAccounts.filter((a) => a.status === "connected"),
  );
  let isGithubConnected = $derived(connectedGithubAccounts.length > 0);
  let isLlmInstalled = $derived(
    llmModels.some((m) => m.status === "installed"),
  );

  let selectedProject = $derived(
    projects.find((p) => p.id === selectedProjectId) ?? null,
  );
  let issueProvider = $derived(
    normalizeIssueSource(selectedProject?.issue_source),
  );
  let selectedWorkflow = $derived(
    workflows.find((w) => w.id === selectedWorkflowId) ?? null,
  );
  let selectedIssue = $derived(
    issues.find((issue) => issue.key === selectedIssueKey) ?? null,
  );
  let usesAiTitle = $derived(
    templateUsesAiTitle(selectedWorkflow?.branch_template ?? "{key}-{title}"),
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
    searchReqSeq += 1;
    aiTitleReqSeq += 1;
    loadingWorkflows = false;
    loadingIssues = false;
    generatingAiTitle = false;
    creating = false;
  }

  function handleReset() {
    invalidatePendingRequests();
    lastConnectorProjectId = null;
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
    branchEditedManually = false;
    lastGeneratedIssueKey = null;
    aiTitleError = "";
    issueDetailCache = {};
    creating = false;
    createError = "";
  }

  $effect(() => {
    if (wasOpen && !isOpen) invalidatePendingRequests();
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
      workflows = [];
      selectedWorkflowId = null;
      detectedGithubRepo = null;
      loadingWorkflows = false;
      searchReqSeq += 1;
      loadingIssues = false;
      issues = [];
      selectedIssueKey = null;
      issuesError = "";
      hasLoadedJira = false;
      hasLoadedGithub = false;
      issueDetailCache = {};
      return;
    }

    let cancelled = false;
    const metaSeq = ++projectMetaReqSeq;
    const epoch = dialogEpoch;

    workflows = [];
    selectedWorkflowId = null;
    detectedGithubRepo = null;
    hasLoadedJira = false;
    hasLoadedGithub = false;
    issueDetailCache = {};
    aiTitleReqSeq += 1;
    generatingAiTitle = false;
    searchReqSeq += 1;
    loadingIssues = false;
    issues = [];
    selectedIssueKey = null;
    issuesError = "";
    query = isJiraHosting(provider) ? MY_OPEN_JQL : "";

    loadingWorkflows = true;
    loadProjectSetup({
      project,
      isCurrent: () =>
        !cancelled && metaSeq === projectMetaReqSeq && epoch === dialogEpoch,
      onWorkflows: (list) => {
        workflows = list;
        const def = list.find((w) => w.is_default);
        selectedWorkflowId = def ? def.id : null;
        branchEditedManually = false;
      },
      onRepo: (pair) => {
        detectedGithubRepo = pair;
        hasLoadedGithub = false;
        if (isGithubHosting(provider)) {
          issues = [];
          selectedIssueKey = null;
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
    if (!isOpen || stepIndex !== 1 || loadingIssues) return;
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
      ? isAtlassianConnected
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
    const compositeKey = `${issueProvider}:${selectedIssue.key}`;
    if (compositeKey !== lastGeneratedIssueKey) {
      branchEditedManually = false;
      lastGeneratedIssueKey = compositeKey;
    }
    if (branchEditedManually) {
      generatingAiTitle = false;
      return;
    }

    const template = selectedWorkflow?.branch_template ?? "{key}-{title}";
    worktreeName = formatBranchFromTemplate(template, selectedIssue);
    aiTitleError = "";

    if (!usesAiTitle || !isLlmInstalled || stepIndex !== 2) {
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
      detectedGithubRepo,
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

  async function handleCreate(close) {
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
        detectedGithubRepo,
        selectedGithubConnectorId,
        issueDetailCache,
        worktreeName,
        additionalContext,
        workflowId: selectedWorkflowId,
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
      <CreateTaskProjectStep
        {projects}
        {selectedProjectId}
        {workflows}
        {selectedWorkflowId}
        {selectedWorkflow}
        {selectedProject}
        {loadingWorkflows}
        disabled={creating}
        onSelectProject={(id) => (selectedProjectId = id)}
        onSelectWorkflow={(id) => {
          selectedWorkflowId = id;
          branchEditedManually = false;
        }}
        onAddProject={handleAddProjectInline}
      />
    {:else if currentStep === 1}
      <CreateTaskIssueStep
        {issueProvider}
        {isAtlassianConnected}
        {isGithubConnected}
        {detectedGithubRepo}
        {connectedGithubAccounts}
        {selectedGithubConnectorId}
        selectedProjectName={selectedProject?.name ?? ""}
        {query}
        {issues}
        {loadingIssues}
        {issuesError}
        {selectedIssueKey}
        onChangeGithubConnector={(id) => {
          selectedGithubConnectorId = id;
          hasLoadedGithub = false;
          searchIssues(query);
        }}
        onQueryChange={(val) => (query = val)}
        onSearch={(q) => searchIssues(q)}
        onSelectIssue={(key) => (selectedIssueKey = key)}
        onOpenConnectors={() => {
          onClose?.();
          onOpenConnectors?.();
        }}
      />
    {:else if currentStep === 2}
      <CreateTaskBranchStep
        {selectedIssue}
        {issueProvider}
        {selectedProject}
        {worktreeName}
        {additionalContext}
        bind:advancedOpen
        {generatingAiTitle}
        {usesAiTitle}
        {isLlmInstalled}
        {aiTitleError}
        {createError}
        disabled={creating}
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
