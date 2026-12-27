<script lang="ts">
  import type { GithubAccountStatus } from "$lib/features/connectors";
  import type { Project } from "$lib/features/projects";
  import CreateTaskIssueStep from "./CreateTaskIssueStep.svelte";
  import { ISSUE_HOSTING } from "$lib/shared/utils/issueHosting.js";
  import type { CreateTaskIssueSummary } from "../createTaskActions.js";

  interface CreateTaskTaskStepProps {
    projects?: Project[];
    selectedProjectId?: number | null;
    selectedProject?: Project | null;
    issueProvider?: string;
    isAtlassianConnected?: boolean;
    isGithubConnected?: boolean;
    detectedGithubRepo?: [string, string] | null;
    connectedGithubAccounts?: GithubAccountStatus[];
    selectedGithubConnectorId?: string;
    query?: string;
    issues?: CreateTaskIssueSummary[];
    loadingIssues?: boolean;
    issuesError?: string;
    selectedIssueKey?: string | null;
    disabled?: boolean;
    onSelectProject?: (projectId: number | null) => void;
    onAddProject?: () => void;
    onChangeGithubConnector?: (connectorId: string) => void;
    onQueryChange?: (query: string) => void;
    onSearch?: (query: string) => void;
    onSelectIssue?: (issueKey: string) => void;
    onOpenConnectors?: () => void;
  }

  let {
    projects = [],
    selectedProjectId = null,
    selectedProject = null,
    issueProvider = ISSUE_HOSTING.JIRA,
    isAtlassianConnected = false,
    isGithubConnected = false,
    detectedGithubRepo = null,
    connectedGithubAccounts = [],
    selectedGithubConnectorId = "",
    query = "",
    issues = [],
    loadingIssues = false,
    issuesError = "",
    selectedIssueKey = null,
    disabled = false,
    onSelectProject,
    onAddProject,
    onChangeGithubConnector,
    onQueryChange,
    onSearch,
    onSelectIssue,
    onOpenConnectors,
  }: CreateTaskTaskStepProps = $props();
</script>

<div class="space-y-ui-4">
  <div>
    <div class="flex items-center justify-between">
      <label
        for="task-project-select"
        class="block text-ui-xs font-medium text-text-secondary"
      >
        Project
      </label>
      <button
        type="button"
        onclick={() => onAddProject?.()}
        {disabled}
        class="cursor-pointer text-ui-xs font-medium text-accent-hover transition hover:text-accent-primary focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
      >
        + Add project
      </button>
    </div>

    {#if projects.length === 0}
      <div
        class="mt-ui-2 rounded-ui-lg border border-dashed border-border-default bg-surface-subtle px-ui-3-5 py-ui-3 text-ui-xs text-text-muted"
      >
        No projects added yet. Click
        <span class="text-accent-hover">+ Add project</span> above to select a local
        git repository.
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
        class="mt-ui-1-5 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-sm text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none disabled:opacity-50"
      >
        {#each projects as project (project.id)}
          <option value={String(project.id)}>
            {project.name}
          </option>
        {/each}
      </select>
    {/if}
  </div>

  {#if selectedProject}
    <div class="border-t border-border-subtle pt-ui-4">
      <CreateTaskIssueStep
        {issueProvider}
        {isAtlassianConnected}
        {isGithubConnected}
        {detectedGithubRepo}
        {connectedGithubAccounts}
        {selectedGithubConnectorId}
        selectedProjectName={selectedProject.name ?? ""}
        {query}
        {issues}
        {loadingIssues}
        {issuesError}
        {selectedIssueKey}
        {onChangeGithubConnector}
        {onQueryChange}
        {onSearch}
        {onSelectIssue}
        {onOpenConnectors}
      />
    </div>
  {/if}
</div>
