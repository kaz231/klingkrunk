import { transport } from "$lib/transport/index.js";
import type {
  CreatedGithubIssue,
  CreatedGithubIssueWithSubtasks,
  CreatedJiraIssue,
  CreatedJiraIssueWithSubtasks,
  GeneratedIssueDraft,
  IssueSpec,
  IssueSpecInput,
  JiraIssueType,
  JiraProject,
  RefinedIssueDraft,
  SubtaskDraft,
  UpdatedGithubIssue,
  UpdatedJiraIssue,
} from "./types.js";

export interface GenerateIssueDraftParams {
  requestId: string;
  specId: number;
  userDescription: string;
  previousDraft?: GeneratedIssueDraft | null;
  feedback?: string | null;
}

export interface RefineIssueDraftParams {
  requestId: string;
  specId: number;
  issueKey: string;
  currentTitle: string;
  currentDescription: string;
  previousDraft?: GeneratedIssueDraft | null;
  feedback?: string | null;
}

export interface CreateAtlassianIssueParams {
  projectKey: string;
  issueTypeName: string;
  summary: string;
  description: string;
  labels?: string[];
}

export interface CreateAtlassianIssueWithSubtasksParams extends CreateAtlassianIssueParams {
  subtasks: SubtaskDraft[];
}

export interface CreateGithubIssueParams {
  owner: string;
  repo: string;
  title: string;
  body: string;
  labels?: string[];
  connectorId?: string | null;
  projectId?: number | null;
}

export interface CreateGithubIssueWithSubtasksParams extends CreateGithubIssueParams {
  subtasks: SubtaskDraft[];
}

export interface UpdateAtlassianIssueContentParams {
  issueKey: string;
  summary: string;
  description: string;
}

export interface UpdateGithubIssueContentParams {
  owner: string;
  repo: string;
  issueNumber: number;
  title: string;
  body: string;
  connectorId?: string | null;
  projectId?: number | null;
}

export function listIssueSpecs(): Promise<IssueSpec[]> {
  return transport.request<IssueSpec[]>("list_issue_specs");
}

export function createIssueSpec(input: IssueSpecInput): Promise<IssueSpec> {
  return transport.request<IssueSpec>("create_issue_spec", { input });
}

export function updateIssueSpec(
  id: number,
  input: IssueSpecInput,
): Promise<IssueSpec> {
  return transport.request<IssueSpec>("update_issue_spec", { id, input });
}

export function deleteIssueSpec(id: number): Promise<boolean> {
  return transport.request<boolean>("delete_issue_spec", { id });
}

export function generateIssueDraft({
  requestId,
  specId,
  userDescription,
  previousDraft = null,
  feedback = null,
}: GenerateIssueDraftParams): Promise<GeneratedIssueDraft> {
  return transport.request<GeneratedIssueDraft>("generate_issue_draft", {
    requestId,
    specId,
    userDescription,
    previousDraft,
    feedback,
  });
}

export function refineIssueDraft({
  requestId,
  specId,
  issueKey,
  currentTitle,
  currentDescription,
  previousDraft = null,
  feedback = null,
}: RefineIssueDraftParams): Promise<RefinedIssueDraft> {
  return transport.request<RefinedIssueDraft>("refine_issue_draft", {
    requestId,
    specId,
    issueKey,
    currentTitle,
    currentDescription,
    previousDraft,
    feedback,
  });
}

export function cancelIssueDraft(requestId: string): Promise<boolean> {
  return transport.request<boolean>("cancel_issue_draft", { requestId });
}

export function listAtlassianProjects(): Promise<JiraProject[]> {
  return transport.request<JiraProject[]>("list_atlassian_projects");
}

export function listAtlassianIssueTypes(
  projectKey: string,
): Promise<JiraIssueType[]> {
  return transport.request<JiraIssueType[]>("list_atlassian_issue_types", {
    projectKey,
  });
}

export function createAtlassianIssue({
  projectKey,
  issueTypeName,
  summary,
  description,
  labels = [],
}: CreateAtlassianIssueParams): Promise<CreatedJiraIssue> {
  return transport.request<CreatedJiraIssue>("create_atlassian_issue", {
    projectKey,
    issueTypeName,
    summary,
    description,
    labels,
  });
}

export function createAtlassianIssueWithSubtasks({
  projectKey,
  issueTypeName,
  summary,
  description,
  labels = [],
  subtasks = [],
}: CreateAtlassianIssueWithSubtasksParams): Promise<CreatedJiraIssueWithSubtasks> {
  return transport.request<CreatedJiraIssueWithSubtasks>(
    "create_atlassian_issue_with_subtasks",
    {
      projectKey,
      issueTypeName,
      summary,
      description,
      labels,
      subtasks,
    },
  );
}

export function createGithubIssue({
  owner,
  repo,
  title,
  body,
  labels = [],
  connectorId = null,
  projectId = null,
}: CreateGithubIssueParams): Promise<CreatedGithubIssue> {
  return transport.request<CreatedGithubIssue>("create_github_issue", {
    owner,
    repo,
    title,
    body,
    labels,
    connectorId,
    projectId,
  });
}

export function createGithubIssueWithSubtasks({
  owner,
  repo,
  title,
  body,
  labels = [],
  subtasks = [],
  connectorId = null,
  projectId = null,
}: CreateGithubIssueWithSubtasksParams): Promise<CreatedGithubIssueWithSubtasks> {
  return transport.request<CreatedGithubIssueWithSubtasks>(
    "create_github_issue_with_subtasks",
    {
      owner,
      repo,
      title,
      body,
      labels,
      subtasks,
      connectorId,
      projectId,
    },
  );
}

export function updateAtlassianIssueContent({
  issueKey,
  summary,
  description,
}: UpdateAtlassianIssueContentParams): Promise<UpdatedJiraIssue> {
  return transport.request<UpdatedJiraIssue>("update_atlassian_issue_content", {
    issueKey,
    summary,
    description,
  });
}

export function updateGithubIssueContent({
  owner,
  repo,
  issueNumber,
  title,
  body,
  connectorId = null,
  projectId = null,
}: UpdateGithubIssueContentParams): Promise<UpdatedGithubIssue> {
  return transport.request<UpdatedGithubIssue>("update_github_issue_content", {
    owner,
    repo,
    issueNumber,
    title,
    body,
    connectorId,
    projectId,
  });
}
