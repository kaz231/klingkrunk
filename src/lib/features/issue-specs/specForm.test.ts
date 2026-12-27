import { describe, expect, it } from "vitest";
import { CODING_AGENT } from "$lib/shared/utils/codingAgents.js";
import { ISSUE_HOSTING } from "$lib/shared/utils/issueHosting.js";
import {
  type SpecFormFields,
  parseLabels,
  validateAndBuildSpecInput,
} from "./specForm.js";

const BASE_JIRA_FIELDS: SpecFormFields = {
  title: "Backend Story",
  projectId: "10",
  issueHosting: ISSUE_HOSTING.JIRA,
  jiraProjectKey: "ENG",
  jiraIssueType: "Story",
  githubRepo: "",
  labelsText: "backend, api,  ",
  titleSpec: "Use imperative mood",
  descriptionSpec: "Include AC",
  agentId: CODING_AGENT.CLAUDE,
  agentModel: "sonnet",
  agentEffort: "medium",
};

describe("specForm helpers", () => {
  it("parseLabels trims, splits on commas, and drops empty items", () => {
    expect(parseLabels(" backend , , api , ui ")).toEqual([
      "backend",
      "api",
      "ui",
    ]);
    expect(parseLabels("")).toEqual([]);
    expect(parseLabels(null)).toEqual([]);
  });

  it("validates required fields and returns clear errors", () => {
    expect(
      validateAndBuildSpecInput({ ...BASE_JIRA_FIELDS, title: "   " }),
    ).toEqual({ error: "Please enter a spec title." });

    expect(
      validateAndBuildSpecInput({ ...BASE_JIRA_FIELDS, projectId: "" }),
    ).toEqual({ error: "Please select a KlingKrunk project." });

    expect(
      validateAndBuildSpecInput({ ...BASE_JIRA_FIELDS, jiraProjectKey: "  " }),
    ).toEqual({ error: "Jira project key is required." });

    expect(
      validateAndBuildSpecInput({ ...BASE_JIRA_FIELDS, jiraIssueType: "" }),
    ).toEqual({ error: "Jira issue type is required." });

    expect(
      validateAndBuildSpecInput({
        ...BASE_JIRA_FIELDS,
        issueHosting: ISSUE_HOSTING.GITHUB,
        githubRepo: "invalid-repo-format",
      }),
    ).toEqual({ error: "GitHub repository must be in owner/repo format." });

    expect(
      validateAndBuildSpecInput({ ...BASE_JIRA_FIELDS, agentId: " " }),
    ).toEqual({ error: "Please select an AI agent." });

    expect(
      validateAndBuildSpecInput({
        ...BASE_JIRA_FIELDS,
        splitSubtasks: true,
        splitPrompt: "   ",
      }),
    ).toEqual({
      error: "Split prompt is required when splitting into sub-tasks.",
    });
  });

  it("builds normalized Jira and GitHub payloads and clears unused hosting fields", () => {
    const jiraResult = validateAndBuildSpecInput({
      ...BASE_JIRA_FIELDS,
      title: "  Backend Story  ",
      jiraProjectKey: " ENG ",
      jiraIssueType: " Story ",
      githubRepo: "ignored/repo",
    });

    expect(jiraResult).toEqual({
      payload: {
        title: "Backend Story",
        project_id: 10,
        issue_hosting: ISSUE_HOSTING.JIRA,
        jira_project_key: "ENG",
        jira_issue_type: "Story",
        github_repo: null,
        labels: ["backend", "api"],
        title_spec: "Use imperative mood",
        description_spec: "Include AC",
        split_subtasks: false,
        split_prompt: "",
        agent_id: CODING_AGENT.CLAUDE,
        agent_model: "sonnet",
        agent_effort: "medium",
      },
    });

    const githubResult = validateAndBuildSpecInput({
      ...BASE_JIRA_FIELDS,
      issueHosting: ISSUE_HOSTING.GITHUB,
      githubRepo: " acme/web ",
      agentModel: "",
      agentEffort: " ",
    });

    expect(githubResult).toEqual({
      payload: {
        title: "Backend Story",
        project_id: 10,
        issue_hosting: ISSUE_HOSTING.GITHUB,
        jira_project_key: null,
        jira_issue_type: null,
        github_repo: "acme/web",
        labels: ["backend", "api"],
        title_spec: "Use imperative mood",
        description_spec: "Include AC",
        split_subtasks: false,
        split_prompt: "",
        agent_id: CODING_AGENT.CLAUDE,
        agent_model: null,
        agent_effort: null,
      },
    });

    const antigravityResult = validateAndBuildSpecInput({
      ...BASE_JIRA_FIELDS,
      agentId: CODING_AGENT.ANTIGRAVITY,
      agentModel: "gemini-4-neon-high",
      agentEffort: "high",
    });

    expect(antigravityResult).toEqual({
      payload: {
        title: "Backend Story",
        project_id: 10,
        issue_hosting: ISSUE_HOSTING.JIRA,
        jira_project_key: "ENG",
        jira_issue_type: "Story",
        github_repo: null,
        labels: ["backend", "api"],
        title_spec: "Use imperative mood",
        description_spec: "Include AC",
        split_subtasks: false,
        split_prompt: "",
        agent_id: CODING_AGENT.ANTIGRAVITY,
        agent_model: "gemini-4-neon-high",
        agent_effort: null,
      },
    });

    const codexResult = validateAndBuildSpecInput({
      ...BASE_JIRA_FIELDS,
      agentId: CODING_AGENT.CODEX,
      agentModel: "gpt-6.2-sol",
      agentEffort: "xhigh",
    });

    expect(codexResult).toEqual({
      payload: {
        title: "Backend Story",
        project_id: 10,
        issue_hosting: ISSUE_HOSTING.JIRA,
        jira_project_key: "ENG",
        jira_issue_type: "Story",
        github_repo: null,
        labels: ["backend", "api"],
        title_spec: "Use imperative mood",
        description_spec: "Include AC",
        split_subtasks: false,
        split_prompt: "",
        agent_id: CODING_AGENT.CODEX,
        agent_model: "gpt-6.2-sol",
        agent_effort: "xhigh",
      },
    });

    const splitResult = validateAndBuildSpecInput({
      ...BASE_JIRA_FIELDS,
      splitSubtasks: true,
      splitPrompt: "  Break into backend and frontend sub-tasks  ",
    });

    expect(splitResult).toEqual({
      payload: {
        title: "Backend Story",
        project_id: 10,
        issue_hosting: ISSUE_HOSTING.JIRA,
        jira_project_key: "ENG",
        jira_issue_type: "Story",
        github_repo: null,
        labels: ["backend", "api"],
        title_spec: "Use imperative mood",
        description_spec: "Include AC",
        split_subtasks: true,
        split_prompt: "Break into backend and frontend sub-tasks",
        agent_id: CODING_AGENT.CLAUDE,
        agent_model: "sonnet",
        agent_effort: "medium",
      },
    });
  });
});
