import { beforeEach, describe, expect, it, vi } from "vitest";
import type { IssueSpec, IssueSpecInput } from "../types.js";
import { createIssueSpecsStore } from "./issueSpecsStore.svelte.js";

const mockListIssueSpecs = vi.fn();
const mockCreateIssueSpec = vi.fn();
const mockUpdateIssueSpec = vi.fn();
const mockDeleteIssueSpec = vi.fn();

vi.mock("../api.js", () => ({
  listIssueSpecs: (...args: unknown[]) => mockListIssueSpecs(...args),
  createIssueSpec: (...args: unknown[]) => mockCreateIssueSpec(...args),
  updateIssueSpec: (...args: unknown[]) => mockUpdateIssueSpec(...args),
  deleteIssueSpec: (...args: unknown[]) => mockDeleteIssueSpec(...args),
}));

const SPEC_1: IssueSpec = {
  id: 1,
  title: "Jira Story",
  project_id: 10,
  project_name: "demo",
  project_path: "/tmp/demo",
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
  agent_model: null,
  agent_effort: null,
  updated_at: "2026-12-01T10:00:00Z",
  created_at: "2026-12-01T10:00:00Z",
};

describe("createIssueSpecsStore", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("refreshes, creates, updates, and removes issue specs", async () => {
    mockListIssueSpecs.mockResolvedValue([SPEC_1]);
    mockCreateIssueSpec.mockResolvedValue({
      ...SPEC_1,
      id: 2,
      title: "GH Bug",
    });
    mockUpdateIssueSpec.mockResolvedValue({
      ...SPEC_1,
      id: 2,
      title: "GH Bug v2",
    });
    mockDeleteIssueSpec.mockResolvedValue(true);

    const store = createIssueSpecsStore();
    await store.refresh();
    expect(store.specs).toHaveLength(1);
    expect(store.specs[0].title).toBe("Jira Story");

    const created = await store.create({
      title: "GH Bug",
    } as IssueSpecInput);
    expect(created.id).toBe(2);
    expect(store.specs.map((s) => s.id)).toEqual([2, 1]);

    const updated = await store.update(2, {
      title: "GH Bug v2",
    } as IssueSpecInput);
    expect(updated.title).toBe("GH Bug v2");
    expect(store.specs[0].title).toBe("GH Bug v2");

    await store.remove(2);
    expect(store.specs.map((s) => s.id)).toEqual([1]);

    store.destroy();
  });

  it("captures errors on refresh failure", async () => {
    mockListIssueSpecs.mockRejectedValue(new Error("DB offline"));
    const store = createIssueSpecsStore();
    await store.refresh();
    expect(store.error).toContain("DB offline");
    expect(store.loading).toBe(false);
    store.destroy();
  });
});
