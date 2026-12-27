import type { IssueHosting } from "$lib/shared/utils/issueHosting.js";

export const ISSUE_SPECS_PANEL_MODE = Object.freeze({
  RUN: "run",
  CREATE: "create",
  EDIT: "edit",
} as const);

export type IssueSpecsPanelMode =
  (typeof ISSUE_SPECS_PANEL_MODE)[keyof typeof ISSUE_SPECS_PANEL_MODE];

export interface IssueSpec {
  id: number;
  title: string;
  project_id: number;
  project_name: string;
  project_path: string;
  issue_hosting: IssueHosting;
  jira_project_key: string | null;
  jira_issue_type: string | null;
  github_repo: string | null;
  labels: string[];
  title_spec: string;
  description_spec: string;
  split_subtasks?: boolean;
  split_prompt?: string;
  agent_id: string;
  agent_model: string | null;
  agent_effort: string | null;
  updated_at: string;
  created_at: string;
}

export interface IssueSpecInput {
  title: string;
  project_id: number;
  issue_hosting: IssueHosting;
  jira_project_key?: string | null;
  jira_issue_type?: string | null;
  github_repo?: string | null;
  labels?: string[];
  title_spec?: string;
  description_spec?: string;
  split_subtasks?: boolean;
  split_prompt?: string;
  agent_id: string;
  agent_model?: string | null;
  agent_effort?: string | null;
}

export interface SubtaskDraft {
  title: string;
  description: string;
}

export interface DraftMentionedFile {
  name: string;
  path: string;
  lines?: string | null;
}

export interface GeneratedIssueDraft {
  title: string;
  description: string;
  subtasks?: SubtaskDraft[];
  files?: DraftMentionedFile[];
}

export interface RefinedIssueDraft {
  needs_refinement: boolean;
  title: string;
  description: string;
}

export interface UpdatedJiraIssue {
  key: string;
  summary: string;
  url: string | null;
}

export interface UpdatedGithubIssue {
  number: number;
  key: string;
  repo: string;
  title: string;
  url: string | null;
}

export interface FailedSubtaskCreation {
  index: number;
  title: string;
  error: string;
}

export interface CreatedJiraIssue {
  key: string;
  id: string | null;
  summary: string;
  url: string | null;
}

export interface CreatedGithubIssue {
  number: number;
  key: string;
  repo: string;
  title: string;
  url: string | null;
}

export interface CreatedJiraIssueWithSubtasks {
  main_issue: CreatedJiraIssue;
  subtasks: CreatedJiraIssue[];
  failed_subtasks: FailedSubtaskCreation[];
}

export interface CreatedGithubIssueWithSubtasks {
  main_issue: CreatedGithubIssue;
  subtasks: CreatedGithubIssue[];
  failed_subtasks: FailedSubtaskCreation[];
}

export interface JiraProject {
  id: string;
  key: string;
  name: string;
}

export interface JiraIssueType {
  id: string;
  name: string;
  description: string | null;
}

export interface IssueDraftProgressEvent {
  request_id: string;
  message: string;
  kind: string;
}
