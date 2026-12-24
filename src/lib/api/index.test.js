import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { invokeMock, listenMock, openMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
  listenMock: vi.fn(),
  openMock: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: listenMock,
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: openMock,
}));

import * as apiIndex from "./index.js";
import * as projectsApi from "./projects.js";
import * as tasksApi from "./tasks.js";
import * as workflowsApi from "./workflows.js";
import * as connectorsApi from "./connectors.js";
import * as llmApi from "./llm.js";
import * as terminalApi from "./terminal.js";
import * as notificationsApi from "./notifications.js";
import * as osApi from "./os.js";
import * as systemApi from "./system.js";
import * as eventsApi from "./events.js";
import * as issueSpecsApi from "./issueSpecs.js";
import * as personasApi from "./personas.js";
import * as approvalsApi from "./approvals.js";
import * as orchestratorsApi from "./orchestrators.js";

beforeEach(() => {
  invokeMock.mockReset();
  listenMock.mockReset();
  openMock.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("src/lib/api/ command wrappers", () => {
  const createTaskPayload = {
    projectId: 1,
    issueProvider: "github",
    issueRepo: "org/repo",
    issueKey: "GH-12",
    issueSummary: "Fix bug",
    issueStatus: "open",
    issuePriority: "high",
    issueType: "bug",
    issueAssignee: "alice",
    issueDescription: "Details",
    issueUrl: "https://github.com/org/repo/issues/12",
    worktreeName: "gh-12-fix-bug",
    additionalContext: "Check OAuth timeout",
    workflowId: 3,
    baseBranch: null,
  };

  const workflowSteps = [{ step_type: "script", command: "pnpm test" }];

  /** @type {Array<[string, () => Promise<unknown>, string, Record<string, unknown> | undefined]>} */
  const commandCases = [
    // projects.js (12 commands)
    [
      "listProjects",
      () => projectsApi.listProjects(),
      "list_projects",
      undefined,
    ],
    [
      "addProject",
      () => projectsApi.addProject("/tmp/proj"),
      "add_project",
      { path: "/tmp/proj" },
    ],
    [
      "removeProject",
      () => projectsApi.removeProject(7),
      "remove_project",
      { id: 7 },
    ],
    [
      "renameProject",
      () => projectsApi.renameProject(7, "  Custom Name  "),
      "rename_project",
      { projectId: 7, name: "Custom Name" },
    ],
    [
      "renameProject (whitespace)",
      () => projectsApi.renameProject(7, "   "),
      "rename_project",
      { projectId: 7, name: "" },
    ],
    [
      "openProjectFolder",
      () => projectsApi.openProjectFolder("/tmp/proj"),
      "open_project_folder",
      { path: "/tmp/proj" },
    ],
    [
      "openProjectInVscode",
      () => projectsApi.openProjectInVscode("/tmp/proj"),
      "open_project_in_vscode",
      { path: "/tmp/proj" },
    ],
    [
      "readProjectFile",
      () => projectsApi.readProjectFile("/tmp/proj", "src/main.js"),
      "read_project_file",
      { projectPath: "/tmp/proj", relativePath: "src/main.js" },
    ],
    [
      "openProjectFileInVscode",
      () => projectsApi.openProjectFileInVscode("/tmp/proj", "src/main.js"),
      "open_project_file_in_vscode",
      { projectPath: "/tmp/proj", relativePath: "src/main.js" },
    ],
    [
      "revealProjectFileInFinder",
      () => projectsApi.revealProjectFileInFinder("/tmp/proj", "src/main.js"),
      "reveal_project_file_in_finder",
      { projectPath: "/tmp/proj", relativePath: "src/main.js" },
    ],
    [
      "getGitInfo",
      () => projectsApi.getGitInfo("/tmp/wt"),
      "get_git_info",
      { path: "/tmp/wt" },
    ],
    [
      "detectProjectTechnologies",
      () => projectsApi.detectProjectTechnologies("/tmp/proj"),
      "detect_project_technologies",
      { path: "/tmp/proj" },
    ],
    [
      "detectProjectGithubRepo",
      () => projectsApi.detectProjectGithubRepo("/tmp/proj"),
      "detect_project_github_repo",
      { projectPath: "/tmp/proj" },
    ],
    [
      "listProjectGithubRepos",
      () => projectsApi.listProjectGithubRepos(),
      "list_project_github_repos",
      undefined,
    ],
    [
      "listProjectPrTemplates",
      () => projectsApi.listProjectPrTemplates(4),
      "list_project_pr_templates",
      { projectId: 4 },
    ],
    [
      "listProjectGithubWorkflows",
      () => projectsApi.listProjectGithubWorkflows(4),
      "list_project_github_workflows",
      { projectId: 4 },
    ],
    [
      "fetchProjectOrigin",
      () => projectsApi.fetchProjectOrigin(4),
      "fetch_project_origin",
      { projectId: 4 },
    ],
    [
      "listProjectRemoteBranches",
      () => projectsApi.listProjectRemoteBranches(4),
      "list_project_remote_branches",
      { projectId: 4 },
    ],
    [
      "listProjectLocalBranches",
      () => projectsApi.listProjectLocalBranches(4),
      "list_project_local_branches",
      { projectId: 4 },
    ],
    [
      "getProjectPullStatus",
      () => projectsApi.getProjectPullStatus(4),
      "get_project_pull_status",
      { projectId: 4 },
    ],
    [
      "switchProjectBranch",
      () => projectsApi.switchProjectBranch(4, "feature/x"),
      "switch_project_branch",
      { projectId: 4, branch: "feature/x" },
    ],
    [
      "pullProjectBranch",
      () => projectsApi.pullProjectBranch(4),
      "pull_project_branch",
      { projectId: 4 },
    ],
    [
      "setProjectGithubAccount",
      () => projectsApi.setProjectGithubAccount(4, "gh-1"),
      "set_project_github_account",
      { projectId: 4, connectorId: "gh-1" },
    ],
    [
      "setProjectGithubAccount (null)",
      () => projectsApi.setProjectGithubAccount(4),
      "set_project_github_account",
      { projectId: 4, connectorId: null },
    ],
    [
      "setProjectIssueSource",
      () => projectsApi.setProjectIssueSource(4, "github"),
      "set_project_issue_source",
      { projectId: 4, issueSource: "github" },
    ],
    [
      "setProjectJiraJql",
      () => projectsApi.setProjectJiraJql(4, "  project = SF  "),
      "set_project_jira_jql",
      { projectId: 4, jiraJql: "project = SF" },
    ],
    [
      "setProjectJiraJql (empty)",
      () => projectsApi.setProjectJiraJql(4, "   "),
      "set_project_jira_jql",
      { projectId: 4, jiraJql: null },
    ],
    [
      "setProjectSlackAccount",
      () => projectsApi.setProjectSlackAccount(4, "sl-1"),
      "set_project_slack_account",
      { projectId: 4, connectorId: "sl-1" },
    ],
    [
      "setProjectSlackAccount (null)",
      () => projectsApi.setProjectSlackAccount(4, ""),
      "set_project_slack_account",
      { projectId: 4, connectorId: null },
    ],

    // tasks.js (13 commands)
    ["listTasks", () => tasksApi.listTasks(), "list_tasks", undefined],
    [
      "listProjectArchivedTasks",
      () => tasksApi.listProjectArchivedTasks(4),
      "list_project_archived_tasks",
      { projectId: 4 },
    ],
    [
      "createTask",
      () => tasksApi.createTask(createTaskPayload),
      "create_task",
      createTaskPayload,
    ],
    [
      "createTask (null additionalContext)",
      () =>
        tasksApi.createTask({
          ...createTaskPayload,
          additionalContext: undefined,
          baseBranch: undefined,
        }),
      "create_task",
      { ...createTaskPayload, additionalContext: null, baseBranch: null },
    ],
    [
      "createTask (with baseBranch)",
      () =>
        tasksApi.createTask({
          ...createTaskPayload,
          baseBranch: "origin/develop",
        }),
      "create_task",
      { ...createTaskPayload, baseBranch: "origin/develop" },
    ],
    [
      "deleteTask",
      () =>
        tasksApi.deleteTask({
          id: 9,
          removeWorktree: true,
          forceWorktree: true,
        }),
      "delete_task",
      { id: 9, removeWorktree: true, forceWorktree: true },
    ],
    [
      "archiveTask (default)",
      () => tasksApi.archiveTask(9),
      "archive_task",
      { taskId: 9, forceWorktree: false },
    ],
    [
      "archiveTask (force)",
      () => tasksApi.archiveTask(9, true),
      "archive_task",
      { taskId: 9, forceWorktree: true },
    ],
    [
      "refreshTaskIssue",
      () => tasksApi.refreshTaskIssue(9),
      "refresh_task_issue",
      { id: 9 },
    ],
    [
      "listTaskSteps",
      () => tasksApi.listTaskSteps(9),
      "list_task_steps",
      { taskId: 9 },
    ],
    [
      "listTaskTelemetry",
      () => tasksApi.listTaskTelemetry(9),
      "list_task_telemetry",
      { taskId: 9 },
    ],
    [
      "getTaskBlackboard",
      () => tasksApi.getTaskBlackboard(9),
      "get_task_blackboard",
      { taskId: 9 },
    ],
    [
      "rerunTaskSetup",
      () => tasksApi.rerunTaskSetup(9),
      "rerun_task_setup",
      { taskId: 9 },
    ],
    [
      "retryTaskWorkflow (default)",
      () => tasksApi.retryTaskWorkflow(9),
      "retry_task_workflow",
      { taskId: 9, stepKey: null },
    ],
    [
      "retryTaskWorkflow (step)",
      () => tasksApi.retryTaskWorkflow(9, "step_2"),
      "retry_task_workflow",
      { taskId: 9, stepKey: "step_2" },
    ],
    [
      "retrySlackNotificationStep",
      () => tasksApi.retrySlackNotificationStep(9, "step_2"),
      "retry_slack_notification_step",
      { taskId: 9, stepKey: "step_2" },
    ],
    [
      "getTaskPrDetails",
      () => tasksApi.getTaskPrDetails(1, "https://github.com/org/repo/pull/5"),
      "get_task_pr_details",
      { projectId: 1, prUrl: "https://github.com/org/repo/pull/5" },
    ],
    [
      "getTaskPrDetails (forceRefresh)",
      () =>
        tasksApi.getTaskPrDetails(1, "https://github.com/org/repo/pull/5", {
          forceRefresh: true,
        }),
      "get_task_pr_details",
      {
        projectId: 1,
        prUrl: "https://github.com/org/repo/pull/5",
        forceRefresh: true,
      },
    ],
    [
      "getTrackedPrStatuses",
      () => tasksApi.getTrackedPrStatuses(),
      "get_tracked_pr_statuses",
      undefined,
    ],
    [
      "getTaskPrDiff",
      () => tasksApi.getTaskPrDiff(4, "main", "feat/x"),
      "get_task_pr_diff",
      { taskId: 4, baseRef: "main", headRef: "feat/x" },
    ],
    [
      "getPrPollStatus",
      () => tasksApi.getPrPollStatus(),
      "get_pr_poll_status",
      undefined,
    ],
    [
      "refreshTrackedPrs",
      () => tasksApi.refreshTrackedPrs(),
      "refresh_tracked_prs",
      undefined,
    ],

    // workflows.js (5 commands)
    [
      "listProjectWorkflows",
      () => workflowsApi.listProjectWorkflows(1),
      "list_project_workflows",
      { projectId: 1 },
    ],
    [
      "createProjectWorkflow",
      () =>
        workflowsApi.createProjectWorkflow({
          projectId: 1,
          name: "Default",
          isDefault: true,
          branchTemplate: "{key}-{title}",
          baseBranch: "main",
          steps: workflowSteps,
        }),
      "create_project_workflow",
      {
        projectId: 1,
        name: "Default",
        isDefault: true,
        branchTemplate: "{key}-{title}",
        baseBranch: "main",
        steps: workflowSteps,
      },
    ],
    [
      "updateProjectWorkflow",
      () =>
        workflowsApi.updateProjectWorkflow({
          workflowId: 2,
          name: "Updated",
          isDefault: false,
          branchTemplate: "{key}",
          baseBranch: null,
          steps: workflowSteps,
        }),
      "update_project_workflow",
      {
        workflowId: 2,
        name: "Updated",
        isDefault: false,
        branchTemplate: "{key}",
        baseBranch: null,
        steps: workflowSteps,
      },
    ],
    [
      "deleteProjectWorkflow",
      () => workflowsApi.deleteProjectWorkflow(2),
      "delete_project_workflow",
      { workflowId: 2 },
    ],
    [
      "detectCodingAgents",
      () => workflowsApi.detectCodingAgents(),
      "detect_coding_agents",
      undefined,
    ],
    [
      "listCodingAgentModels",
      () => workflowsApi.listCodingAgentModels("antigravity"),
      "list_coding_agent_models",
      { agentId: "antigravity" },
    ],
    [
      "listProjectBlackboardExamples",
      () => workflowsApi.listProjectBlackboardExamples(1),
      "list_project_blackboard_examples",
      { projectId: 1 },
    ],

    // connectors.js (14 commands)
    [
      "getAtlassianConnectorStatus",
      () => connectorsApi.getAtlassianConnectorStatus(),
      "get_atlassian_connector_status",
      undefined,
    ],
    [
      "connectAtlassianMcp",
      () => connectorsApi.connectAtlassianMcp(),
      "connect_atlassian_mcp",
      undefined,
    ],
    [
      "disconnectAtlassianMcp",
      () => connectorsApi.disconnectAtlassianMcp(),
      "disconnect_atlassian_mcp",
      undefined,
    ],
    [
      "searchAtlassianIssues",
      () => connectorsApi.searchAtlassianIssues("PROJ-1", 10),
      "search_atlassian_issues",
      { query: "PROJ-1", maxResults: 10 },
    ],
    [
      "getAtlassianIssue",
      () => connectorsApi.getAtlassianIssue("PROJ-1"),
      "get_atlassian_issue",
      { issueKey: "PROJ-1" },
    ],
    [
      "listGithubAccounts",
      () => connectorsApi.listGithubAccounts(),
      "list_github_accounts",
      undefined,
    ],
    [
      "startGithubDeviceFlow (default)",
      () => connectorsApi.startGithubDeviceFlow(),
      "start_github_device_flow",
      { clientId: null },
    ],
    [
      "startGithubDeviceFlow (custom)",
      () => connectorsApi.startGithubDeviceFlow("cid-1"),
      "start_github_device_flow",
      { clientId: "cid-1" },
    ],
    [
      "pollGithubDeviceFlow",
      () => connectorsApi.pollGithubDeviceFlow("dc-1", "cid-1"),
      "poll_github_device_flow",
      { deviceCode: "dc-1", clientId: "cid-1" },
    ],
    [
      "disconnectGithubAccount",
      () => connectorsApi.disconnectGithubAccount("gh-1", true),
      "disconnect_github_account",
      { connectorId: "gh-1", force: true },
    ],
    [
      "searchGithubIssues",
      () =>
        connectorsApi.searchGithubIssues({
          owner: "org",
          repo: "repo",
          query: "is:open",
          connectorId: "gh-1",
          projectId: 1,
          maxResults: 25,
        }),
      "search_github_issues",
      {
        owner: "org",
        repo: "repo",
        query: "is:open",
        connectorId: "gh-1",
        projectId: 1,
        maxResults: 25,
      },
    ],
    [
      "getGithubIssue",
      () =>
        connectorsApi.getGithubIssue({
          owner: "org",
          repo: "repo",
          issueNumber: 12,
          connectorId: null,
          projectId: 1,
        }),
      "get_github_issue",
      {
        owner: "org",
        repo: "repo",
        issueNumber: 12,
        connectorId: null,
        projectId: 1,
      },
    ],
    [
      "getGithubIssueSubtasks",
      () =>
        connectorsApi.getGithubIssueSubtasks({
          owner: "org",
          repo: "repo",
          issueNumber: 12,
          connectorId: "gh-1",
          projectId: 1,
        }),
      "get_github_issue_subtasks",
      {
        owner: "org",
        repo: "repo",
        issueNumber: 12,
        connectorId: "gh-1",
        projectId: 1,
      },
    ],
    [
      "listSlackAccounts",
      () => connectorsApi.listSlackAccounts(),
      "list_slack_accounts",
      undefined,
    ],
    [
      "connectSlackMcp (default)",
      () => connectorsApi.connectSlackMcp(),
      "connect_slack_mcp",
      { clientId: null, clientSecret: null, redirectUri: null },
    ],
    [
      "connectSlackMcp (custom)",
      () =>
        connectorsApi.connectSlackMcp({
          clientId: "sid",
          clientSecret: "sec",
          redirectUri: "http://localhost/cb",
        }),
      "connect_slack_mcp",
      {
        clientId: "sid",
        clientSecret: "sec",
        redirectUri: "http://localhost/cb",
      },
    ],
    [
      "disconnectSlackAccount",
      () => connectorsApi.disconnectSlackAccount("sl-1", true),
      "disconnect_slack_account",
      { connectorId: "sl-1", force: true },
    ],

    // llm.js (7 commands)
    [
      "listLlmModels",
      () => llmApi.listLlmModels(),
      "list_llm_models",
      undefined,
    ],
    [
      "downloadLlmModel",
      () => llmApi.downloadLlmModel("qwen3"),
      "download_llm_model",
      { modelId: "qwen3" },
    ],
    [
      "cancelLlmDownload",
      () => llmApi.cancelLlmDownload("qwen3"),
      "cancel_llm_download",
      { modelId: "qwen3" },
    ],
    [
      "deleteLlmModel",
      () => llmApi.deleteLlmModel("qwen3"),
      "delete_llm_model",
      { modelId: "qwen3" },
    ],
    [
      "generateBranchTitle",
      () => llmApi.generateBranchTitle("Add tests", "Body"),
      "generate_branch_title",
      { title: "Add tests", description: "Body" },
    ],
    [
      "listLlmUsageLogs",
      () => llmApi.listLlmUsageLogs(50),
      "list_llm_usage_logs",
      { limit: 50 },
    ],
    [
      "clearLlmUsageLogs",
      () => llmApi.clearLlmUsageLogs(),
      "clear_llm_usage_logs",
      undefined,
    ],

    // terminal.js (5 commands)
    [
      "spawnTerminal",
      () =>
        terminalApi.spawnTerminal({
          id: "t-1",
          cwd: "/tmp/wt",
          cols: 120,
          rows: 40,
        }),
      "spawn_terminal",
      { id: "t-1", cwd: "/tmp/wt", cols: 120, rows: 40 },
    ],
    [
      "attachTerminal",
      () => terminalApi.attachTerminal("t-1"),
      "attach_terminal",
      { id: "t-1" },
    ],
    [
      "writeTerminal",
      () => terminalApi.writeTerminal("t-1", "ls\n"),
      "write_terminal",
      { id: "t-1", data: "ls\n" },
    ],
    [
      "resizeTerminal",
      () => terminalApi.resizeTerminal("t-1", 100, 30),
      "resize_terminal",
      { id: "t-1", cols: 100, rows: 30 },
    ],
    [
      "closeTerminal",
      () => terminalApi.closeTerminal("t-1"),
      "close_terminal",
      { id: "t-1" },
    ],

    // notifications.js (5 commands)
    [
      "getPrReadyNotificationsEnabled",
      () => notificationsApi.getPrReadyNotificationsEnabled(),
      "get_pr_ready_notifications_enabled",
      undefined,
    ],
    [
      "setPrReadyNotificationsEnabled",
      () => notificationsApi.setPrReadyNotificationsEnabled(false),
      "set_pr_ready_notifications_enabled",
      { enabled: false },
    ],
    [
      "getPrMergedNotificationsEnabled",
      () => notificationsApi.getPrMergedNotificationsEnabled(),
      "get_pr_merged_notifications_enabled",
      undefined,
    ],
    [
      "setPrMergedNotificationsEnabled",
      () => notificationsApi.setPrMergedNotificationsEnabled(true),
      "set_pr_merged_notifications_enabled",
      { enabled: true },
    ],
    [
      "sendTestNotification",
      () => notificationsApi.sendTestNotification(),
      "send_test_notification",
      undefined,
    ],

    // os.js (4 commands)
    [
      "getPreventSystemSleepEnabled",
      () => osApi.getPreventSystemSleepEnabled(),
      "get_prevent_system_sleep_enabled",
      undefined,
    ],
    [
      "setPreventSystemSleepEnabled",
      () => osApi.setPreventSystemSleepEnabled(true),
      "set_prevent_system_sleep_enabled",
      { enabled: true },
    ],
    [
      "getPreventDisplaySleepEnabled",
      () => osApi.getPreventDisplaySleepEnabled(),
      "get_prevent_display_sleep_enabled",
      undefined,
    ],
    [
      "setPreventDisplaySleepEnabled",
      () => osApi.setPreventDisplaySleepEnabled(false),
      "set_prevent_display_sleep_enabled",
      { enabled: false },
    ],

    // system.js (2 commands)
    [
      "isVscodeAvailable",
      () => systemApi.isVscodeAvailable(),
      "is_vscode_available",
      undefined,
    ],
    [
      "openExternalUrl",
      () => systemApi.openExternalUrl("https://example.com"),
      "open_external_url",
      { url: "https://example.com" },
    ],

    // personas.js (3 commands)
    [
      "listPersonas",
      () => personasApi.listPersonas(),
      "list_personas",
      undefined,
    ],
    [
      "createPersona",
      () =>
        personasApi.createPersona({
          name: "Reviewer",
          prompt: "Review carefully.",
        }),
      "create_persona",
      { input: { name: "Reviewer", prompt: "Review carefully." } },
    ],
    [
      "updatePersona",
      () =>
        personasApi.updatePersona(4, {
          name: "QA",
          prompt: "Verify edge cases.",
        }),
      "update_persona",
      { id: 4, input: { name: "QA", prompt: "Verify edge cases." } },
    ],

    // issueSpecs.js (refine & update content)
    [
      "refineIssueDraft",
      () =>
        issueSpecsApi.refineIssueDraft({
          requestId: "req-1",
          specId: 5,
          issueKey: "#42",
          currentTitle: "Old title",
          currentDescription: "Old desc",
          previousDraft: { title: "Prev", description: "Prev body" },
          feedback: "Make shorter",
        }),
      "refine_issue_draft",
      {
        requestId: "req-1",
        specId: 5,
        issueKey: "#42",
        currentTitle: "Old title",
        currentDescription: "Old desc",
        previousDraft: { title: "Prev", description: "Prev body" },
        feedback: "Make shorter",
      },
    ],
    [
      "updateAtlassianIssueContent",
      () =>
        issueSpecsApi.updateAtlassianIssueContent({
          issueKey: "ENG-42",
          summary: "New title",
          description: "New body",
        }),
      "update_atlassian_issue_content",
      {
        issueKey: "ENG-42",
        summary: "New title",
        description: "New body",
      },
    ],
    [
      "updateGithubIssueContent",
      () =>
        issueSpecsApi.updateGithubIssueContent({
          owner: "acme",
          repo: "web",
          issueNumber: 42,
          title: "New GH title",
          body: "New GH body",
          connectorId: "gh-1",
          projectId: 3,
        }),
      "update_github_issue_content",
      {
        owner: "acme",
        repo: "web",
        issueNumber: 42,
        title: "New GH title",
        body: "New GH body",
        connectorId: "gh-1",
        projectId: 3,
      },
    ],

    // orchestrators.js
    [
      "archiveOrchestrator (default)",
      () => orchestratorsApi.archiveOrchestrator(12),
      "archive_orchestrator",
      { orchestratorId: 12, forceWorktree: false },
    ],
    [
      "archiveOrchestrator (force)",
      () => orchestratorsApi.archiveOrchestrator(12, true),
      "archive_orchestrator",
      { orchestratorId: 12, forceWorktree: true },
    ],

    // approvals.js (local IPC)
    [
      "resolveLocalIpcApproval (allow)",
      () => approvalsApi.resolveLocalIpcApproval("ipc-req-1", "allow"),
      "resolve_local_ipc_approval",
      { requestId: "ipc-req-1", decision: "allow", reason: null },
    ],
    [
      "resolveLocalIpcApproval (deny with trimmed reason)",
      () =>
        approvalsApi.resolveLocalIpcApproval(
          "ipc-req-2",
          "deny",
          "  Not now  ",
        ),
      "resolve_local_ipc_approval",
      { requestId: "ipc-req-2", decision: "deny", reason: "Not now" },
    ],
  ];

  it.each(commandCases)(
    "%s invokes %s with exact args and passes through return value",
    async (_label, callFn, expectedCmd, expectedArgs) => {
      const sentinel = { ok: expectedCmd };
      invokeMock.mockResolvedValueOnce(sentinel);

      const res = await callFn();
      expect(res).toBe(sentinel);
      expect(invokeMock).toHaveBeenCalledTimes(1);

      if (expectedArgs === undefined) {
        expect(invokeMock.mock.calls[0]).toHaveLength(1);
        expect(invokeMock).toHaveBeenCalledWith(expectedCmd);
      } else {
        expect(invokeMock).toHaveBeenCalledWith(expectedCmd, expectedArgs);
      }
    },
  );

  it("normalizes invoke() rejections into plain serializable TransportError objects", async () => {
    invokeMock.mockRejectedValueOnce("backend error");
    await expect(tasksApi.listTasks()).rejects.toEqual({
      name: "TransportError",
      kind: "command",
      code: "command_failed",
      message: "backend error",
      source: "tauri",
      target: "list_tasks",
      rawCode: null,
      details: null,
      retryable: false,
    });
  });

  it("isOrchestratorArchived detects archived status or archived_at timestamp", () => {
    expect(orchestratorsApi.isOrchestratorArchived(null)).toBe(false);
    expect(orchestratorsApi.isOrchestratorArchived(undefined)).toBe(false);
    expect(
      orchestratorsApi.isOrchestratorArchived({
        status: "running",
        archived_at: null,
      }),
    ).toBe(false);
    expect(
      orchestratorsApi.isOrchestratorArchived({
        status: "archived",
        archived_at: null,
      }),
    ).toBe(true);
    expect(
      orchestratorsApi.isOrchestratorArchived({
        status: "running",
        archived_at: "2026-12-18T12:00:00Z",
      }),
    ).toBe(true);
  });

  it("buildStartOrchestratorInput reads top-level priority, issue_type, and description when no nested issue object exists", () => {
    const githubProject = { id: 7, issue_source: "github" };
    const payload = orchestratorsApi.buildStartOrchestratorInput(
      githubProject,
      {
        key: "#200",
        summary: "Parent Epic",
        status: "open",
        priority: "High",
        issue_type: "Epic",
        assignee: "octocat",
        description: "Top-level parent description",
        url: "https://github.com/acme/web/issues/200",
        repo: "acme/web",
        subtasks: [
          {
            key: "#201",
            summary: "First child",
            status: "open",
            priority: "Medium",
            issue_type: "Task",
            assignee: "alice",
            description: "Top-level subtask description",
            url: "https://github.com/acme/web/issues/201",
          },
          {
            key: "#202",
            summary: "Nested child",
            status: "open",
            issue: {
              priority: "Low",
              issue_type: "Bug",
              assignee: "bob",
              description: "Nested subtask description",
              url: "https://github.com/acme/web/issues/202",
            },
          },
        ],
      },
    );

    expect(payload).toEqual({
      project_id: 7,
      issue_provider: "github",
      issue_repo: "acme/web",
      key: "#200",
      summary: "Parent Epic",
      status: "open",
      priority: "High",
      issue_type: "Epic",
      assignee: "octocat",
      description: "Top-level parent description",
      url: "https://github.com/acme/web/issues/200",
      subtasks: [
        {
          issue_provider: "github",
          issue_repo: "acme/web",
          key: "#201",
          summary: "First child",
          status: "open",
          priority: "Medium",
          issue_type: "Task",
          assignee: "alice",
          description: "Top-level subtask description",
          url: "https://github.com/acme/web/issues/201",
        },
        {
          issue_provider: "github",
          issue_repo: "acme/web",
          key: "#202",
          summary: "Nested child",
          status: "open",
          priority: "Low",
          issue_type: "Bug",
          assignee: "bob",
          description: "Nested subtask description",
          url: "https://github.com/acme/web/issues/202",
        },
      ],
    });
  });

  it("openDirectoryDialog wraps plugin-dialog open() and normalizes non-string/empty results to null", async () => {
    openMock.mockResolvedValueOnce("/Users/dev/project");
    await expect(
      systemApi.openDirectoryDialog({ title: "Select Project Folder" }),
    ).resolves.toBe("/Users/dev/project");
    expect(openMock).toHaveBeenCalledWith({
      directory: true,
      multiple: false,
      title: "Select Project Folder",
    });

    openMock.mockResolvedValueOnce(null);
    await expect(systemApi.openDirectoryDialog()).resolves.toBeNull();
    expect(openMock).toHaveBeenLastCalledWith({
      directory: true,
      multiple: false,
    });

    openMock.mockResolvedValueOnce("");
    await expect(systemApi.openDirectoryDialog()).resolves.toBeNull();

    openMock.mockResolvedValueOnce(["/a", "/b"]);
    await expect(systemApi.openDirectoryDialog()).resolves.toBeNull();

    openMock.mockRejectedValueOnce(new Error("dialog cancelled abnormally"));
    await expect(systemApi.openDirectoryDialog()).rejects.toThrow(
      "dialog cancelled abnormally",
    );
  });

  it("index.js re-exports every runtime function from all 13 api modules identically", () => {
    const modules = [
      projectsApi,
      tasksApi,
      workflowsApi,
      connectorsApi,
      llmApi,
      terminalApi,
      notificationsApi,
      osApi,
      systemApi,
      eventsApi,
      issueSpecsApi,
      personasApi,
      approvalsApi,
      orchestratorsApi,
    ];

    const expectedKeys = [];
    for (const mod of modules) {
      for (const [key, value] of Object.entries(mod)) {
        expectedKeys.push(key);
        expect(apiIndex[key]).toBe(value);
      }
    }

    expect(Object.keys(apiIndex).sort()).toEqual(expectedKeys.sort());
  });
});
