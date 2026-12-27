import type { IssueHosting } from "$lib/shared/utils/issueHosting.js";

export const PULL_SYNC_ERROR_KIND = Object.freeze({
  DETACHED_HEAD: "detached_head",
  MISSING_UPSTREAM: "missing_upstream",
  FETCH_ERROR: "fetch_error",
} as const);

export type PullSyncErrorKind =
  (typeof PULL_SYNC_ERROR_KIND)[keyof typeof PULL_SYNC_ERROR_KIND];

export interface Project {
  id: number;
  name: string;
  path: string;
  issue_source?: IssueHosting;
  jira_jql?: string | null;
  github_connector_id: string | null;
  slack_connector_id: string | null;
  orchestrator_agent_id?: string;
  orchestrator_model?: string;
  orchestrator_workflow_id?: number | null;
  updated_at: string;
  created_at: string;
}

export interface GitInfo {
  is_repo: boolean;
  branch: string | null;
  is_detached: boolean;
}

export interface PullStatus {
  has_uncommitted_changes: boolean;
  uncommitted_files: string[];
  behind_count?: number;
  sync_error_kind?: PullSyncErrorKind | null;
  sync_error?: string | null;
}

export interface JsScriptEntry {
  name: string;
  command: string;
}

export interface JsInstallTarget {
  cwd: string;
  name: string | null;
  package_manager: string;
}

export interface JsPackageInfo {
  cwd: string;
  name: string | null;
  package_manager: string;
  scripts: JsScriptEntry[];
}

export interface JavascriptTechInfo {
  detected: boolean;
  primary_package_manager: string;
  packages: JsPackageInfo[];
  install_targets: JsInstallTarget[];
}

export interface MakefileInfo {
  cwd: string;
  filename: string;
  targets: string[];
}

export interface GoTechInfo {
  detected: boolean;
  makefiles: MakefileInfo[];
}

export interface ProjectTechnologies {
  javascript: JavascriptTechInfo | null;
  go?: GoTechInfo | null;
}

export interface ProjectGithubRepo {
  project_id: number;
  project_name: string;
  owner: string;
  repo: string;
  full_name: string;
  github_connector_id: string | null;
}

export interface PrTemplateInfo {
  name: string;
  relative_path: string;
}

export interface ProjectFileContent {
  relative_path: string;
  content: string;
}

export interface GithubWorkflowInfo {
  name: string;
  relative_path: string;
  filename: string;
}

export interface ProjectNote {
  id: number;
  project_id: number;
  content: string;
  updated_at: string;
  created_at: string;
}

export interface ProjectOrchestratorSettings {
  agentId: string;
  model: string;
  workflowId: number | null;
}
