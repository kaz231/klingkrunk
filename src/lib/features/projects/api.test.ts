import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { invokeMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

import * as projectsApi from "./api.js";

beforeEach(() => {
  invokeMock.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("features/projects/api.ts", () => {
  it.each<[string, () => Promise<unknown>, string, unknown]>([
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
    [
      "setProjectOrchestratorSettings",
      () =>
        projectsApi.setProjectOrchestratorSettings(4, {
          agentId: " claude ",
          model: " sonnet ",
          workflowId: 9,
        }),
      "set_project_orchestrator_settings",
      { projectId: 4, agentId: "claude", model: "sonnet", workflowId: 9 },
    ],
    [
      "listProjectIssueStatuses",
      () => projectsApi.listProjectIssueStatuses(4),
      "list_project_issue_statuses",
      { projectId: 4 },
    ],
    [
      "listProjectNotes",
      () => projectsApi.listProjectNotes(4),
      "list_project_notes",
      { projectId: 4 },
    ],
    [
      "createProjectNote",
      () => projectsApi.createProjectNote(4, "# Draft"),
      "create_project_note",
      { projectId: 4, content: "# Draft" },
    ],
    [
      "createProjectNote (empty default)",
      () => projectsApi.createProjectNote(4),
      "create_project_note",
      { projectId: 4, content: "" },
    ],
    [
      "updateProjectNote",
      () => projectsApi.updateProjectNote(9, "Updated note"),
      "update_project_note",
      { noteId: 9, content: "Updated note" },
    ],
    [
      "deleteProjectNote",
      () => projectsApi.deleteProjectNote(9),
      "delete_project_note",
      { noteId: 9 },
    ],
  ])("%s invokes %s with exact args", async (_label, callFn, cmd, args) => {
    const sentinel = { ok: cmd };
    invokeMock.mockResolvedValueOnce(sentinel);

    const res = await callFn();
    expect(res).toBe(sentinel);
    expect(invokeMock).toHaveBeenCalledTimes(1);

    if (args === undefined) {
      expect(invokeMock.mock.calls[0]).toHaveLength(1);
      expect(invokeMock).toHaveBeenCalledWith(cmd);
    } else {
      expect(invokeMock).toHaveBeenCalledWith(cmd, args);
    }
  });
});
