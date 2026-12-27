import { agentSupportsEffort } from "$lib/shared/utils/codingAgents.js";
import {
  isGithubHosting,
  isJiraHosting,
  type IssueHosting,
} from "$lib/shared/utils/issueHosting.js";
import type { IssueSpecInput } from "./types.js";

export interface SpecFormFields {
  title: string;
  projectId: string | number;
  issueHosting: IssueHosting | string;
  jiraProjectKey: string;
  jiraIssueType: string;
  githubRepo: string;
  labelsText: string;
  titleSpec: string;
  descriptionSpec: string;
  splitSubtasks?: boolean;
  splitPrompt?: string;
  agentId: string;
  agentModel: string;
  agentEffort: string;
}

export type SpecFormValidationResult =
  { error: string } | { payload: IssueSpecInput };

export function parseLabels(raw: string | null | undefined): string[] {
  return String(raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Validates form fields and builds an IssueSpecInput payload.
 */
export function validateAndBuildSpecInput(
  fields: SpecFormFields,
): SpecFormValidationResult {
  const trimmedTitle = fields.title.trim();
  if (!trimmedTitle) {
    return { error: "Please enter a spec title." };
  }
  const numericProjectId = Number(fields.projectId);
  if (!numericProjectId) {
    return { error: "Please select a KlingKrunk project." };
  }
  if (isJiraHosting(fields.issueHosting)) {
    if (!fields.jiraProjectKey.trim()) {
      return { error: "Jira project key is required." };
    }
    if (!fields.jiraIssueType.trim()) {
      return { error: "Jira issue type is required." };
    }
  } else if (
    fields.githubRepo.trim() &&
    !fields.githubRepo.trim().includes("/")
  ) {
    return { error: "GitHub repository must be in owner/repo format." };
  }
  const splitSubtasks = Boolean(fields.splitSubtasks);
  const trimmedSplitPrompt = String(fields.splitPrompt ?? "").trim();
  if (splitSubtasks && !trimmedSplitPrompt) {
    return {
      error: "Split prompt is required when splitting into sub-tasks.",
    };
  }
  if (!fields.agentId.trim()) {
    return { error: "Please select an AI agent." };
  }

  return {
    payload: {
      title: trimmedTitle,
      project_id: numericProjectId,
      issue_hosting: fields.issueHosting as IssueHosting,
      jira_project_key: isJiraHosting(fields.issueHosting)
        ? fields.jiraProjectKey.trim()
        : null,
      jira_issue_type: isJiraHosting(fields.issueHosting)
        ? fields.jiraIssueType.trim()
        : null,
      github_repo: isGithubHosting(fields.issueHosting)
        ? fields.githubRepo.trim() || null
        : null,
      labels: parseLabels(fields.labelsText),
      title_spec: fields.titleSpec.trim(),
      description_spec: fields.descriptionSpec.trim(),
      split_subtasks: splitSubtasks,
      split_prompt: splitSubtasks ? trimmedSplitPrompt : "",
      agent_id: fields.agentId.trim(),
      agent_model: fields.agentModel.trim() || null,
      agent_effort: agentSupportsEffort(fields.agentId.trim())
        ? fields.agentEffort.trim() || null
        : null,
    },
  };
}
