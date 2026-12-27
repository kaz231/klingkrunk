import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { invokeMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

import * as orchestratorsApi from "./api.js";

beforeEach(() => {
  invokeMock.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("features/orchestrators/api.ts", () => {
  it.each([
    [
      "listOrchestrators",
      () => orchestratorsApi.listOrchestrators(true),
      "list_orchestrators",
      { includeArchived: true },
    ],
    [
      "getOrchestrator",
      () => orchestratorsApi.getOrchestrator(42),
      "get_orchestrator",
      { orchestratorId: 42 },
    ],
    [
      "startOrchestrator",
      () =>
        orchestratorsApi.startOrchestrator({
          project_id: 1,
          key: "SF-1",
          summary: "Parent",
          subtasks: [],
        }),
      "start_orchestrator",
      {
        input: {
          project_id: 1,
          key: "SF-1",
          summary: "Parent",
          subtasks: [],
        },
      },
    ],
    [
      "retryOrchestratorSubtask",
      () => orchestratorsApi.retryOrchestratorSubtask(42, 7),
      "retry_orchestrator_subtask",
      { orchestratorId: 42, subtaskId: 7 },
    ],
    [
      "archiveOrchestrator (default)",
      () => orchestratorsApi.archiveOrchestrator(12),
      "archive_orchestrator",
      { orchestratorId: 12, forceWorktree: false },
    ],
    [
      "archiveOrchestrator (force)",
      () => orchestratorsApi.archiveOrchestrator(12, true),
      "archive_orchestrator",
      { orchestratorId: 12, forceWorktree: true },
    ],
  ])("%s invokes %s with exact args", async (_label, callFn, cmd, args) => {
    const sentinel = { ok: cmd };
    invokeMock.mockResolvedValueOnce(sentinel);

    const res = await callFn();
    expect(res).toBe(sentinel);
    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledWith(cmd, args);
  });

  it("isOrchestratorArchived detects archived status or archived_at timestamp", () => {
    expect(orchestratorsApi.isOrchestratorArchived(null)).toBe(false);
    expect(orchestratorsApi.isOrchestratorArchived(undefined)).toBe(false);
    expect(
      orchestratorsApi.isOrchestratorArchived({
        status: "running",
        archived_at: null,
      }),
    ).toBe(false);
    expect(
      orchestratorsApi.isOrchestratorArchived({
        status: "archived",
        archived_at: null,
      }),
    ).toBe(true);
    expect(
      orchestratorsApi.isOrchestratorArchived({
        status: "running",
        archived_at: "2026-12-18T12:00:00Z",
      }),
    ).toBe(true);
  });

  it("buildStartOrchestratorInput reads top-level priority, issue_type, and description when no nested issue object exists", () => {
    const githubProject = { id: 7, issue_source: "github" as const };
    const payload = orchestratorsApi.buildStartOrchestratorInput(
      githubProject,
      {
        key: "#200",
        summary: "Parent Epic",
        status: "open",
        priority: "High",
        issue_type: "Epic",
        assignee: "octocat",
        description: "Top-level parent description",
        url: "https://github.com/acme/web/issues/200",
        repo: "acme/web",
        subtasks: [
          {
            key: "#201",
            summary: "First child",
            status: "open",
            priority: "Medium",
            issue_type: "Task",
            assignee: "alice",
            description: "Top-level subtask description",
            url: "https://github.com/acme/web/issues/201",
          },
          {
            key: "#202",
            summary: "Nested child",
            status: "open",
            issue: {
              priority: "Low",
              issue_type: "Bug",
              assignee: "bob",
              description: "Nested subtask description",
              url: "https://github.com/acme/web/issues/202",
            },
          },
        ],
      },
    );

    expect(payload).toEqual({
      project_id: 7,
      issue_provider: "github",
      issue_repo: "acme/web",
      key: "#200",
      summary: "Parent Epic",
      status: "open",
      priority: "High",
      issue_type: "Epic",
      assignee: "octocat",
      description: "Top-level parent description",
      url: "https://github.com/acme/web/issues/200",
      subtasks: [
        {
          issue_provider: "github",
          issue_repo: "acme/web",
          key: "#201",
          summary: "First child",
          status: "open",
          priority: "Medium",
          issue_type: "Task",
          assignee: "alice",
          description: "Top-level subtask description",
          url: "https://github.com/acme/web/issues/201",
        },
        {
          issue_provider: "github",
          issue_repo: "acme/web",
          key: "#202",
          summary: "Nested child",
          status: "open",
          priority: "Low",
          issue_type: "Bug",
          assignee: "bob",
          description: "Nested subtask description",
          url: "https://github.com/acme/web/issues/202",
        },
      ],
    });
  });
});
