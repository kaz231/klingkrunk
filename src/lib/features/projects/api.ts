import type { IssueHosting } from "$lib/shared/utils/issueHosting.js";
import { transport } from "../../transport/index.js";
import { ProjectName } from "./projectName.js";
import {
  PULL_SYNC_ERROR_KIND,
  type GitInfo,
  type GithubWorkflowInfo,
  type GoTechInfo,
  type JavascriptTechInfo,
  type JsInstallTarget,
  type JsPackageInfo,
  type JsScriptEntry,
  type MakefileInfo,
  type PrTemplateInfo,
  type Project,
  type ProjectFileContent,
  type ProjectGithubRepo,
  type ProjectNote,
  type ProjectOrchestratorSettings,
  type ProjectTechnologies,
  type PullStatus,
  type PullSyncErrorKind,
} from "./types.js";

export { PULL_SYNC_ERROR_KIND };
export type {
  GitInfo,
  GithubWorkflowInfo,
  GoTechInfo,
  JavascriptTechInfo,
  JsInstallTarget,
  JsPackageInfo,
  JsScriptEntry,
  MakefileInfo,
  PrTemplateInfo,
  Project,
  ProjectFileContent,
  ProjectGithubRepo,
  ProjectNote,
  ProjectOrchestratorSettings,
  ProjectTechnologies,
  PullStatus,
  PullSyncErrorKind,
};

export function listProjects(): Promise<Project[]> {
  return transport.request<Project[]>("list_projects");
}

export function addProject(path: string): Promise<Project> {
  return transport.request<Project>("add_project", { path });
}

export function removeProject(id: number): Promise<void> {
  return transport.request<void>("remove_project", { id });
}

export function renameProject(
  projectId: number,
  name: string,
): Promise<Project> {
  return transport.request<Project>("rename_project", {
    projectId,
    name: ProjectName.normalize(name),
  });
}

export function openProjectFolder(path: string): Promise<void> {
  return transport.request<void>("open_project_folder", { path });
}

export function openProjectInVscode(path: string): Promise<void> {
  return transport.request<void>("open_project_in_vscode", { path });
}

export function readProjectFile(
  projectPath: string,
  relativePath: string,
): Promise<ProjectFileContent> {
  return transport.request<ProjectFileContent>("read_project_file", {
    projectPath,
    relativePath,
  });
}

export function openProjectFileInVscode(
  projectPath: string,
  relativePath: string,
): Promise<void> {
  return transport.request<void>("open_project_file_in_vscode", {
    projectPath,
    relativePath,
  });
}

export function revealProjectFileInFinder(
  projectPath: string,
  relativePath: string,
): Promise<void> {
  return transport.request<void>("reveal_project_file_in_finder", {
    projectPath,
    relativePath,
  });
}

export function getGitInfo(path: string): Promise<GitInfo> {
  return transport.request<GitInfo>("get_git_info", { path });
}

export function detectProjectTechnologies(
  path: string,
): Promise<ProjectTechnologies> {
  return transport.request<ProjectTechnologies>("detect_project_technologies", {
    path,
  });
}

export function detectProjectGithubRepo(
  projectPath: string,
): Promise<[string, string] | null> {
  return transport.request<[string, string] | null>(
    "detect_project_github_repo",
    { projectPath },
  );
}

export function listProjectGithubRepos(): Promise<ProjectGithubRepo[]> {
  return transport.request<ProjectGithubRepo[]>("list_project_github_repos");
}

export function listProjectPrTemplates(
  projectId: number,
): Promise<PrTemplateInfo[]> {
  return transport.request<PrTemplateInfo[]>("list_project_pr_templates", {
    projectId,
  });
}

export function listProjectGithubWorkflows(
  projectId: number,
): Promise<GithubWorkflowInfo[]> {
  return transport.request<GithubWorkflowInfo[]>(
    "list_project_github_workflows",
    { projectId },
  );
}

export function fetchProjectOrigin(projectId: number): Promise<void> {
  return transport.request<void>("fetch_project_origin", { projectId });
}

export function listProjectRemoteBranches(
  projectId: number,
): Promise<string[]> {
  return transport.request<string[]>("list_project_remote_branches", {
    projectId,
  });
}

export function listProjectLocalBranches(projectId: number): Promise<string[]> {
  return transport.request<string[]>("list_project_local_branches", {
    projectId,
  });
}

export function getProjectPullStatus(projectId: number): Promise<PullStatus> {
  return transport.request<PullStatus>("get_project_pull_status", {
    projectId,
  });
}

export function switchProjectBranch(
  projectId: number,
  branch: string,
): Promise<void> {
  return transport.request<void>("switch_project_branch", {
    projectId,
    branch,
  });
}

export function pullProjectBranch(projectId: number): Promise<string> {
  return transport.request<string>("pull_project_branch", { projectId });
}

export function setProjectGithubAccount(
  projectId: number,
  connectorId: string | null = null,
): Promise<Project> {
  return transport.request<Project>("set_project_github_account", {
    projectId,
    connectorId: connectorId || null,
  });
}

export function setProjectIssueSource(
  projectId: number,
  issueSource: IssueHosting,
): Promise<Project> {
  return transport.request<Project>("set_project_issue_source", {
    projectId,
    issueSource,
  });
}

export function setProjectJiraJql(
  projectId: number,
  jiraJql: string | null = null,
): Promise<Project> {
  const normalized = typeof jiraJql === "string" ? jiraJql.trim() : "";
  return transport.request<Project>("set_project_jira_jql", {
    projectId,
    jiraJql: normalized || null,
  });
}

export function setProjectSlackAccount(
  projectId: number,
  connectorId: string | null = null,
): Promise<Project> {
  return transport.request<Project>("set_project_slack_account", {
    projectId,
    connectorId: connectorId || null,
  });
}

export function setProjectOrchestratorSettings(
  projectId: number,
  { agentId, model, workflowId }: ProjectOrchestratorSettings,
): Promise<Project> {
  return transport.request<Project>("set_project_orchestrator_settings", {
    projectId,
    agentId: typeof agentId === "string" ? agentId.trim() : "",
    model: typeof model === "string" ? model.trim() : "",
    workflowId: workflowId ?? null,
  });
}

export function listProjectIssueStatuses(projectId: number): Promise<string[]> {
  return transport.request<string[]>("list_project_issue_statuses", {
    projectId,
  });
}

export function listProjectNotes(projectId: number): Promise<ProjectNote[]> {
  return transport.request<ProjectNote[]>("list_project_notes", { projectId });
}

export function createProjectNote(
  projectId: number,
  content = "",
): Promise<ProjectNote> {
  return transport.request<ProjectNote>("create_project_note", {
    projectId,
    content: typeof content === "string" ? content : "",
  });
}

export function updateProjectNote(
  noteId: number,
  content = "",
): Promise<ProjectNote> {
  return transport.request<ProjectNote>("update_project_note", {
    noteId,
    content: typeof content === "string" ? content : "",
  });
}

export function deleteProjectNote(noteId: number): Promise<void> {
  return transport.request<void>("delete_project_note", { noteId });
}
