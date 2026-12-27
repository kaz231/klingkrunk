import { describe, expect, it, vi } from "vitest";
import type { IssueSpec } from "./types.js";
import {
  DUPLICATE_TITLE_SUFFIX,
  type DuplicateIssueSpecSource,
  buildDuplicateIssueSpecPayload,
  duplicateIssueSpecRequest,
  formatDuplicateSpecTitle,
} from "./specDuplication.js";

describe("formatDuplicateSpecTitle", () => {
  it("appends ' - Copy' to a standard spec title", () => {
    expect(formatDuplicateSpecTitle("Backend Story")).toBe(
      `Backend Story${DUPLICATE_TITLE_SUFFIX}`,
    );
  });

  it("trims surrounding whitespace before appending suffix", () => {
    expect(formatDuplicateSpecTitle("  Release Checklist  ")).toBe(
      "Release Checklist - Copy",
    );
  });

  it("appends another ' - Copy' when duplicating an already duplicated title", () => {
    expect(formatDuplicateSpecTitle("Backend Story - Copy")).toBe(
      "Backend Story - Copy - Copy",
    );
  });

  it("falls back gracefully for empty or nullish titles", () => {
    expect(formatDuplicateSpecTitle("")).toBe("Issue Spec - Copy");
    expect(formatDuplicateSpecTitle("   ")).toBe("Issue Spec - Copy");
    expect(formatDuplicateSpecTitle(null)).toBe("Issue Spec - Copy");
    expect(formatDuplicateSpecTitle(undefined)).toBe("Issue Spec - Copy");
  });
});

describe("buildDuplicateIssueSpecPayload", () => {
  it("copies all Jira IssueSpecInput fields, clones labels, and strips persistence fields", () => {
    const sourceSpec: IssueSpec = {
      id: 14,
      title: "Backend Story",
      project_id: 7,
      project_name: "klingkrunk",
      project_path: "/Users/dev/klingkrunk",
      issue_hosting: "jira",
      jira_project_key: "ENG",
      jira_issue_type: "Story",
      github_repo: null,
      labels: ["backend", "api"],
      title_spec: "Use imperative mood",
      description_spec: "Include Context and Acceptance Criteria",
      split_subtasks: false,
      split_prompt: "",
      agent_id: "claude",
      agent_model: "sonnet",
      agent_effort: "high",
      updated_at: "2026-12-01T10:00:00Z",
      created_at: "2026-11-30T10:00:00Z",
    };

    const payload = buildDuplicateIssueSpecPayload(sourceSpec);

    expect(payload).toEqual({
      title: "Backend Story - Copy",
      project_id: 7,
      issue_hosting: "jira",
      jira_project_key: "ENG",
      jira_issue_type: "Story",
      github_repo: null,
      labels: ["backend", "api"],
      title_spec: "Use imperative mood",
      description_spec: "Include Context and Acceptance Criteria",
      split_subtasks: false,
      split_prompt: "",
      agent_id: "claude",
      agent_model: "sonnet",
      agent_effort: "high",
    });

    expect(payload).not.toHaveProperty("id");
    expect(payload).not.toHaveProperty("project_name");
    expect(payload).not.toHaveProperty("project_path");
    expect(payload).not.toHaveProperty("updated_at");
    expect(payload).not.toHaveProperty("created_at");

    // Mutating the cloned labels must not mutate the source spec
    payload.labels?.push("security");
    expect(sourceSpec.labels).toEqual(["backend", "api"]);
    expect(sourceSpec.title).toBe("Backend Story");
  });

  it("copies all GitHub IssueSpecInput fields and handles null optional settings", () => {
    const sourceSpec: IssueSpec = {
      id: 22,
      title: "GitHub Bug",
      project_id: 3,
      project_name: "frontend",
      project_path: "/Users/dev/frontend",
      issue_hosting: "github",
      jira_project_key: null,
      jira_issue_type: null,
      github_repo: "acme/frontend",
      labels: ["bug"],
      title_spec: "",
      description_spec: "",
      split_subtasks: false,
      split_prompt: "",
      agent_id: "antigravity",
      agent_model: null,
      agent_effort: null,
      updated_at: "2026-12-01T10:00:00Z",
      created_at: "2026-11-30T10:00:00Z",
    };

    const payload = buildDuplicateIssueSpecPayload(sourceSpec);

    expect(payload).toEqual({
      title: "GitHub Bug - Copy",
      project_id: 3,
      issue_hosting: "github",
      jira_project_key: null,
      jira_issue_type: null,
      github_repo: "acme/frontend",
      labels: ["bug"],
      title_spec: "",
      description_spec: "",
      split_subtasks: false,
      split_prompt: "",
      agent_id: "antigravity",
      agent_model: null,
      agent_effort: null,
    });
  });

  it("clones Proxy-wrapped labels (such as Svelte 5 $state proxies) cleanly", () => {
    const proxiedSpec = new Proxy<DuplicateIssueSpecSource>(
      {
        id: 5,
        title: "Proxied Spec",
        project_id: 1,
        issue_hosting: "github",
        github_repo: "acme/app",
        labels: new Proxy(["triage", "ui"], {}),
        title_spec: "Short title",
        description_spec: "Clear steps",
        agent_id: "claude",
        agent_model: "opus",
        agent_effort: "medium",
      },
      {},
    );

    const payload = buildDuplicateIssueSpecPayload(proxiedSpec);
    expect(payload.labels).toEqual(["triage", "ui"]);
    payload.labels?.push("extra");
    expect(proxiedSpec.labels).toEqual(["triage", "ui"]);
  });

  it("defaults missing optional fields cleanly", () => {
    const payload = buildDuplicateIssueSpecPayload({
      id: 8,
      title: "Minimal",
      project_id: 2,
      issue_hosting: "github",
      agent_id: "claude",
    });

    expect(payload).toEqual({
      title: "Minimal - Copy",
      project_id: 2,
      issue_hosting: "github",
      jira_project_key: null,
      jira_issue_type: null,
      github_repo: null,
      labels: [],
      title_spec: "",
      description_spec: "",
      split_subtasks: false,
      split_prompt: "",
      agent_id: "claude",
      agent_model: null,
      agent_effort: null,
    });
  });
});

describe("duplicateIssueSpecRequest", () => {
  it("calls createSpec with the built duplicate payload and returns the created spec", async () => {
    const created = { id: 99, title: "Backend Story - Copy" } as IssueSpec;
    const createSpec = vi.fn().mockResolvedValue(created);

    const result = await duplicateIssueSpecRequest(createSpec, {
      id: 1,
      title: "Backend Story",
      project_id: 10,
      project_name: "demo-app",
      project_path: "/tmp/demo-app",
      issue_hosting: "jira",
      jira_project_key: "ENG",
      jira_issue_type: "Story",
      github_repo: null,
      labels: ["backend"],
      title_spec: "Imperative",
      description_spec: "Include AC",
      agent_id: "claude",
      agent_model: "sonnet",
      agent_effort: "medium",
    });

    expect(result).toBe(created);
    expect(createSpec).toHaveBeenCalledTimes(1);
    expect(createSpec).toHaveBeenCalledWith({
      title: "Backend Story - Copy",
      project_id: 10,
      issue_hosting: "jira",
      jira_project_key: "ENG",
      jira_issue_type: "Story",
      github_repo: null,
      labels: ["backend"],
      title_spec: "Imperative",
      description_spec: "Include AC",
      split_subtasks: false,
      split_prompt: "",
      agent_id: "claude",
      agent_model: "sonnet",
      agent_effort: "medium",
    });
  });

  it("preserves split_subtasks and split_prompt when duplicating", () => {
    const payload = buildDuplicateIssueSpecPayload({
      id: 9,
      title: "Split Story",
      project_id: 2,
      issue_hosting: "github",
      split_subtasks: true,
      split_prompt: "Split by service",
      agent_id: "claude",
    });

    expect(payload.split_subtasks).toBe(true);
    expect(payload.split_prompt).toBe("Split by service");
  });
});
