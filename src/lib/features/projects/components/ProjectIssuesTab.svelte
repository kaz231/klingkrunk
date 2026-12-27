<script lang="ts">
  import type { ComponentProps } from "svelte";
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
  } from "$lib/ui";
  import ProjectIssueDetailDrawer from "./ProjectIssueDetailDrawer.svelte";
  import ProjectIssuesList from "./ProjectIssuesList.svelte";
  import {
    RefineIssueDialog,
    type FetchIssueDetailsForRefinementIssue,
    type RefinedIssueDetails,
    type RefinedIssueDraft,
  } from "$lib/features/issue-specs";
  import {
    getAtlassianIssue,
    getGithubIssue,
    getGithubIssueSubtasks,
    searchAtlassianIssues,
    searchGithubIssues,
    type GetGithubIssueParams,
    type GithubAccountStatus,
    type GithubIssueDetail,
    type GithubIssueSummary,
    type JiraIssueDetail,
    type JiraIssueSummary,
  } from "$lib/features/connectors";
  import { detectProjectGithubRepo } from "../api.js";
  import {
    createProjectIssuesController,
    type LoadGithubIssuesParams,
    type LoadGithubIssueSubtasksParams,
    type ProjectIssueSpecSummary,
    type ProjectIssuesConnectorStatus,
  } from "../state/projectIssuesController.svelte.js";
  import type {
    CreatedProjectIssueInput,
    FormattedProjectIssueItem,
    GroupedProjectIssueItem,
    TaskMatchList,
  } from "../projectPageHelpers.js";
  import type { Project } from "../types.js";

  const assignedFilterId = $props.id();

  interface Props {
    project?: Project | null;
    tasks?: TaskMatchList;
    issueSpecs?: readonly ProjectIssueSpecSummary[];
    connectorStatus?: ProjectIssuesConnectorStatus | null;
    resolvedGithubAccount?: GithubAccountStatus | null;
    orchestratorError?: string;
    startingOrchestratorKey?: string | null;
    refreshTrigger?: number;
    createdIssues?: readonly CreatedProjectIssueInput[];
    onCreatedIssuesIndexed?: ((keys: string[]) => void) | undefined;
    onOpenTask?: (taskId: number | null) => void;
    onRunWorkflow?: (issue: FormattedProjectIssueItem["issue"]) => void;
    onRunOrchestrator?: (
      item: GroupedProjectIssueItem<FormattedProjectIssueItem>,
    ) => void;
    onOpenSettings?: () => void;
    onOpenSpecs?: () => void;
    onRefineNoChanges?: (payload: {
      issueKey: string;
      issue: FetchIssueDetailsForRefinementIssue;
    }) => void;
    onStartIssueEdit?: (payload: {
      spec: ProjectIssueSpecSummary;
      editIssue: RefinedIssueDetails;
      refinedDraft: RefinedIssueDraft;
    }) => void;
    detectGithubRepo?: (path: string) => Promise<[string, string] | null>;
    loadGithubIssues?: (
      params: LoadGithubIssuesParams,
    ) => Promise<GithubIssueSummary[]>;
    loadGithubIssueSubtasks?: (
      params: LoadGithubIssueSubtasksParams,
    ) => Promise<GithubIssueSummary[]>;
    loadGithubIssueDetail?: (
      params: GetGithubIssueParams,
    ) => Promise<GithubIssueDetail | null>;
    loadJiraIssues?: (
      jql: string,
      maxResults: number,
    ) => Promise<JiraIssueSummary[]>;
    loadJiraIssueDetail?: (issueKey: string) => Promise<JiraIssueDetail | null>;
    fetchIssueDetails?: ComponentProps<
      typeof RefineIssueDialog
    >["fetchIssueDetails"];
    runRefineIssue?: ComponentProps<typeof RefineIssueDialog>["runRefineIssue"];
    cancelRefineIssue?: ComponentProps<
      typeof RefineIssueDialog
    >["cancelRefineIssue"];
    listenRefineProgress?: ComponentProps<
      typeof RefineIssueDialog
    >["listenRefineProgress"];
  }

  let {
    project = null,
    tasks = [],
    issueSpecs = [],
    connectorStatus = null,
    resolvedGithubAccount = null,
    orchestratorError = "",
    startingOrchestratorKey = null,
    refreshTrigger = 0,
    createdIssues = [],
    onCreatedIssuesIndexed = undefined,
    onOpenTask = undefined,
    onRunWorkflow = undefined,
    onRunOrchestrator = undefined,
    onOpenSettings = undefined,
    onOpenSpecs = undefined,
    onRefineNoChanges = undefined,
    onStartIssueEdit = undefined,
    detectGithubRepo = detectProjectGithubRepo,
    loadGithubIssues = searchGithubIssues,
    loadGithubIssueSubtasks = getGithubIssueSubtasks,
    loadGithubIssueDetail = getGithubIssue,
    loadJiraIssues = searchAtlassianIssues,
    loadJiraIssueDetail = getAtlassianIssue,
    fetchIssueDetails = undefined,
    runRefineIssue = undefined,
    cancelRefineIssue = undefined,
    listenRefineProgress = undefined,
  }: Props = $props();

  const controller = createProjectIssuesController({
    getProject: () => project,
    getTasks: () => tasks,
    getIssueSpecs: () => issueSpecs,
    getConnectorStatus: () => connectorStatus,
    getResolvedGithubAccount: () => resolvedGithubAccount,
    getRefreshTrigger: () => refreshTrigger,
    getCreatedIssues: () => createdIssues,
    getOnCreatedIssuesIndexed: () => onCreatedIssuesIndexed,
    getDetectGithubRepo: () => detectGithubRepo,
    getLoadGithubIssues: () => loadGithubIssues,
    getLoadGithubIssueSubtasks: () => loadGithubIssueSubtasks,
    getLoadGithubIssueDetail: () => loadGithubIssueDetail,
    getLoadJiraIssues: () => loadJiraIssues,
    getLoadJiraIssueDetail: () => loadJiraIssueDetail,
  });
</script>

<div
  class="flex min-h-0 flex-1 overflow-hidden"
  role="tabpanel"
  data-testid="project-issues-panel"
>
  <div class="min-h-0 flex-1 overflow-y-auto px-ui-8 py-ui-6">
    <div class="mx-auto max-w-5xl space-y-ui-4">
      <div class="flex flex-wrap items-center justify-between gap-ui-3">
        <div class="flex flex-wrap items-center gap-ui-2">
          <h2 class="text-ui-sm font-semibold text-text-strong">
            {controller.isJira ? "Jira Issues" : "Open Issues"}
          </h2>
          {#if controller.repoLabel}
            <span
              class="rounded-ui-sm border border-border-subtle bg-surface-base px-ui-2 py-0.5 font-ui-mono text-caption text-text-muted"
              data-testid="project-issues-repo"
            >
              {controller.repoLabel}
            </span>
          {:else if controller.isJira && controller.jiraBaseJql}
            <span
              class="rounded-ui-sm border border-border-subtle bg-surface-base px-ui-2 py-0.5 font-ui-mono text-caption text-text-muted"
              data-testid="project-issues-jql"
            >
              {controller.jiraBaseJql}
            </span>
          {/if}
          {#if controller.isConnected && (controller.isJira || controller.hasRepo) && !controller.loading && !controller.error}
            <Badge
              variant={BADGE_VARIANT.NEUTRAL}
              size={BADGE_SIZE.XS}
              data-testid="project-issues-count"
            >
              {controller.items.length}
            </Badge>
          {/if}
        </div>

        <label
          for={assignedFilterId}
          class="inline-flex cursor-pointer items-center gap-ui-2 text-ui-xs text-text-secondary"
        >
          <input
            id={assignedFilterId}
            type="checkbox"
            checked={controller.assignedToMe}
            disabled={!controller.isConnected}
            onchange={(e) =>
              controller.handleToggleAssignedToMe(e.currentTarget.checked)}
            data-testid="project-issues-assigned-to-me"
            class="size-ui-3-5 rounded-ui-sm border-border-default bg-surface-canvas text-accent-primary focus:ring-focus-ring disabled:cursor-not-allowed disabled:opacity-50"
          />
          <span>Assigned to me</span>
        </label>
      </div>

      {#if orchestratorError}
        <Alert
          variant={ALERT_VARIANT.DANGER}
          size={ALERT_SIZE.SM}
          data-testid="project-issues-orchestrator-error"
        >
          {orchestratorError}
        </Alert>
      {/if}

      {#if !controller.isConnected}
        <div
          class="rounded-ui-xl border border-dashed border-border-default bg-surface-subtle p-ui-8 text-center"
          data-testid="project-issues-disconnected"
        >
          <h3 class="text-ui-sm font-semibold text-text-primary">
            {controller.isJira
              ? "Atlassian MCP v2 not connected"
              : "GitHub account not connected"}
          </h3>
          <p class="mt-ui-1 text-ui-xs text-text-muted">
            {controller.isJira
              ? "Connect an Atlassian account in Settings to view Jira issues for this project."
              : "Connect a GitHub account in Settings to view open issues for this project."}
          </p>
          {#if onOpenSettings}
            <Button
              variant={BUTTON_VARIANT.PRIMARY}
              size={BUTTON_SIZE.SM}
              class="mt-ui-4"
              onclick={() => onOpenSettings?.()}
            >
              Open Connector Settings
            </Button>
          {/if}
        </div>
      {:else if controller.error}
        <Alert
          variant={ALERT_VARIANT.DANGER}
          size={ALERT_SIZE.MD}
          data-testid="project-issues-error"
          class="flex flex-wrap items-center justify-between gap-ui-3"
        >
          <div class="min-w-0 flex-1">
            <p class="font-medium">
              {controller.isJira
                ? "Failed to load Jira issues"
                : "Failed to load GitHub issues"}
            </p>
            <p class="mt-0.5 text-ui-xs opacity-90">{controller.error}</p>
          </div>
          <Button
            variant={BUTTON_VARIANT.SECONDARY}
            size={BUTTON_SIZE.SM}
            onclick={() => controller.fetchProjectIssues()}
          >
            Retry
          </Button>
        </Alert>
      {:else if controller.loading}
        <div
          class="rounded-ui-xl border border-border-subtle bg-surface-subtle p-ui-8 text-center text-ui-xs text-text-muted"
          data-testid="project-issues-loading"
        >
          {controller.isJira
            ? "Loading Jira issues..."
            : "Loading open GitHub issues..."}
        </div>
      {:else if controller.isGithub && !controller.hasRepo}
        <div
          class="rounded-ui-xl border border-dashed border-border-default bg-surface-subtle p-ui-8 text-center"
          data-testid="project-issues-no-repo"
        >
          <h3 class="text-ui-sm font-semibold text-text-primary">
            No GitHub repository detected
          </h3>
          <p class="mt-ui-1 text-ui-xs text-text-muted">
            Add a GitHub
            <code class="font-ui-mono text-text-primary">origin</code>
            remote to this project directory to list open issues.
          </p>
        </div>
      {:else if controller.items.length === 0}
        <div
          class="rounded-ui-xl border border-dashed border-border-default bg-surface-subtle p-ui-8 text-center"
          data-testid="project-issues-empty"
        >
          <h3 class="text-ui-sm font-semibold text-text-primary">
            {#if controller.isJira}
              {controller.assignedToMe
                ? "No Jira issues assigned to you"
                : "No Jira issues found"}
            {:else}
              {controller.assignedToMe
                ? "No open issues assigned to you"
                : "No open issues"}
            {/if}
          </h3>
          <p class="mt-ui-1 text-ui-xs text-text-muted">
            {#if controller.isJira}
              {controller.assignedToMe
                ? "No Jira issues matching your query are assigned to your Atlassian account."
                : controller.jiraBaseJql
                  ? "No Jira issues matched the configured base JQL query."
                  : "There are no Jira issues available for this Atlassian connection."}
            {:else}
              {controller.assignedToMe
                ? "No open GitHub issues in this repository are assigned to your GitHub account."
                : "There are no open GitHub issues for this project repository."}
            {/if}
          </p>
        </div>
      {:else}
        <ProjectIssuesList
          groupedItems={controller.displayGroupedItems}
          isJira={controller.isJira}
          expandedParentKeys={controller.expandedParentKeys}
          loadingSubtaskKeys={controller.loadingSubtaskKeys}
          subtaskErrorByParentKey={controller.subtaskErrorByParentKey}
          {startingOrchestratorKey}
          selectedIssueKey={controller.selectedIssueItem?.key ?? null}
          onSelectIssue={(rowItem) =>
            void controller.loadSelectedIssueDetail(rowItem)}
          onToggleParent={controller.toggleParentExpanded}
          onRetrySubtasks={(item) =>
            void controller.fetchParentSubtasks(item.key)}
          {onOpenTask}
          {onRunWorkflow}
          onRefineIssue={(issue) => {
            controller.refineTargetIssue = issue;
          }}
          {onRunOrchestrator}
        />
      {/if}
    </div>
  </div>

  <ProjectIssueDetailDrawer
    open={Boolean(controller.selectedIssueItem)}
    isJira={controller.isJira}
    selectedItem={controller.renderedDrawerItem}
    detail={controller.issueDetail}
    loading={controller.detailLoading}
    error={controller.detailError}
    onClose={controller.closeIssueDrawer}
    onAfterClose={controller.handleDrawerAfterClose}
    onRetry={() => {
      if (controller.selectedIssueItem) {
        void controller.loadSelectedIssueDetail(controller.selectedIssueItem);
      }
    }}
  />

  {#if controller.refineTargetIssue}
    <RefineIssueDialog
      open={Boolean(controller.refineTargetIssue)}
      issue={controller.refineTargetIssue}
      {project}
      isJira={controller.isJira}
      matchingSpecs={controller.matchingSpecs}
      atlassianConnected={controller.atlassianConnected}
      atlassianHasWriteScope={controller.atlassianHasWriteScope}
      githubConnected={controller.githubConnected}
      {resolvedGithubAccount}
      {fetchIssueDetails}
      {runRefineIssue}
      {cancelRefineIssue}
      {listenRefineProgress}
      onClose={() => {
        controller.refineTargetIssue = null;
      }}
      {onOpenSettings}
      {onOpenSpecs}
      onNoChanges={(payload) => onRefineNoChanges?.(payload)}
      onNeedsRefinement={(payload) => onStartIssueEdit?.(payload)}
    />
  {/if}
</div>
