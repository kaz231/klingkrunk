import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { invokeMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

import * as issueSpecsApi from "./api.js";

beforeEach(() => {
  invokeMock.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("issue-specs/api.ts", () => {
  const commandCases: Array<
    [
      string,
      () => Promise<unknown>,
      string,
      Record<string, unknown> | undefined,
    ]
  > = [
    [
      "listIssueSpecs",
      () => issueSpecsApi.listIssueSpecs(),
      "list_issue_specs",
      undefined,
    ],
    [
      "refineIssueDraft",
      () =>
        issueSpecsApi.refineIssueDraft({
          requestId: "req-1",
          specId: 5,
          issueKey: "#42",
          currentTitle: "Old title",
          currentDescription: "Old desc",
          previousDraft: { title: "Prev", description: "Prev body" },
          feedback: "Make shorter",
        }),
      "refine_issue_draft",
      {
        requestId: "req-1",
        specId: 5,
        issueKey: "#42",
        currentTitle: "Old title",
        currentDescription: "Old desc",
        previousDraft: { title: "Prev", description: "Prev body" },
        feedback: "Make shorter",
      },
    ],
    [
      "updateAtlassianIssueContent",
      () =>
        issueSpecsApi.updateAtlassianIssueContent({
          issueKey: "ENG-42",
          summary: "New title",
          description: "New body",
        }),
      "update_atlassian_issue_content",
      {
        issueKey: "ENG-42",
        summary: "New title",
        description: "New body",
      },
    ],
    [
      "updateGithubIssueContent",
      () =>
        issueSpecsApi.updateGithubIssueContent({
          owner: "acme",
          repo: "web",
          issueNumber: 42,
          title: "New GH title",
          body: "New GH body",
          connectorId: "gh-1",
          projectId: 3,
        }),
      "update_github_issue_content",
      {
        owner: "acme",
        repo: "web",
        issueNumber: 42,
        title: "New GH title",
        body: "New GH body",
        connectorId: "gh-1",
        projectId: 3,
      },
    ],
  ];

  it.each(commandCases)(
    "%s invokes %s with exact args",
    async (_label, callFn, expectedCmd, expectedArgs) => {
      const sentinel = { ok: expectedCmd };
      invokeMock.mockResolvedValueOnce(sentinel);

      const res = await callFn();
      expect(res).toBe(sentinel);
      if (expectedArgs === undefined) {
        expect(invokeMock).toHaveBeenCalledWith(expectedCmd);
      } else {
        expect(invokeMock).toHaveBeenCalledWith(expectedCmd, expectedArgs);
      }
    },
  );
});
