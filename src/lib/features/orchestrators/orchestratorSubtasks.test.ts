import { describe, expect, it } from "vitest";
import {
  indexSubtasksByKey,
  isSubtaskBlockedByFailedParent,
  summarizeOrchestratorProgress,
  usesDependencyGraph,
  type SubtaskSummaryInput,
} from "./orchestratorSubtasks.js";

describe("orchestratorSubtasks helpers", () => {
  it("detects dependency graph mode and summarizes parallel counts", () => {
    const legacy: SubtaskSummaryInput[] = [
      { issue_key: "SF-1", status: "running", depends_on: null },
      { issue_key: "SF-2", status: "pending", depends_on: null },
    ];
    expect(usesDependencyGraph(legacy)).toBe(false);

    const dag: SubtaskSummaryInput[] = [
      { issue_key: "SF-1", status: "running", depends_on: [], pr_url: null },
      { issue_key: "SF-2", status: "running", depends_on: [], pr_url: null },
      { issue_key: "SF-3", status: "failed", depends_on: [], pr_url: null },
      {
        issue_key: "SF-4",
        status: "pending",
        depends_on: ["SF-3"],
        pr_url: null,
      },
      {
        issue_key: "SF-5",
        status: "completed",
        depends_on: ["SF-1"],
        pr_url: "https://github.com/acme/web/pull/5",
      },
      {
        issue_key: "SF-6",
        status: "archived",
        depends_on: [],
        pr_url: "https://github.com/acme/web/pull/6",
      },
    ];
    expect(usesDependencyGraph(dag)).toBe(true);
    expect(summarizeOrchestratorProgress(dag)).toEqual({
      total: 6,
      running: 2,
      completed: 2,
      archived: 1,
      failed: 1,
      blocked: 1,
      usesDag: true,
    });
  });

  it("blocks dependent subtask only when parent failed without a PR", () => {
    const subtasks: SubtaskSummaryInput[] = [
      { issue_key: "A", status: "failed", depends_on: [], pr_url: null },
      {
        issue_key: "B",
        status: "failed",
        depends_on: [],
        pr_url: "https://github.com/acme/web/pull/1",
      },
      { issue_key: "C", status: "pending", depends_on: ["a"], pr_url: null },
      { issue_key: "D", status: "pending", depends_on: ["B"], pr_url: null },
      { issue_key: "E", status: "pending", depends_on: [], pr_url: null },
    ];
    const byKey = indexSubtasksByKey(subtasks);

    expect(isSubtaskBlockedByFailedParent(subtasks[2], byKey)).toBe(true);
    expect(isSubtaskBlockedByFailedParent(subtasks[3], byKey)).toBe(false);
    expect(isSubtaskBlockedByFailedParent(subtasks[4], byKey)).toBe(false);
  });
});
