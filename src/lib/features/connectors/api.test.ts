import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { invokeMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

import * as connectorsApi from "./api.js";

beforeEach(() => {
  invokeMock.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("connectors/api.ts command wrappers", () => {
  const commandCases: Array<
    [
      string,
      () => Promise<unknown>,
      string,
      Record<string, unknown> | undefined,
    ]
  > = [
    [
      "getAtlassianConnectorStatus",
      () => connectorsApi.getAtlassianConnectorStatus(),
      "get_atlassian_connector_status",
      undefined,
    ],
    [
      "connectAtlassianMcp",
      () => connectorsApi.connectAtlassianMcp(),
      "connect_atlassian_mcp",
      undefined,
    ],
    [
      "disconnectAtlassianMcp",
      () => connectorsApi.disconnectAtlassianMcp(),
      "disconnect_atlassian_mcp",
      undefined,
    ],
    [
      "searchAtlassianIssues",
      () => connectorsApi.searchAtlassianIssues("PROJ-1", 10),
      "search_atlassian_issues",
      { query: "PROJ-1", maxResults: 10 },
    ],
    [
      "getAtlassianIssue",
      () => connectorsApi.getAtlassianIssue("PROJ-1"),
      "get_atlassian_issue",
      { issueKey: "PROJ-1" },
    ],
    [
      "listGithubAccounts",
      () => connectorsApi.listGithubAccounts(),
      "list_github_accounts",
      undefined,
    ],
    [
      "startGithubDeviceFlow (default)",
      () => connectorsApi.startGithubDeviceFlow(),
      "start_github_device_flow",
      { clientId: null },
    ],
    [
      "startGithubDeviceFlow (custom)",
      () => connectorsApi.startGithubDeviceFlow("cid-1"),
      "start_github_device_flow",
      { clientId: "cid-1" },
    ],
    [
      "pollGithubDeviceFlow",
      () => connectorsApi.pollGithubDeviceFlow("dc-1", "cid-1"),
      "poll_github_device_flow",
      { deviceCode: "dc-1", clientId: "cid-1" },
    ],
    [
      "disconnectGithubAccount",
      () => connectorsApi.disconnectGithubAccount("gh-1", true),
      "disconnect_github_account",
      { connectorId: "gh-1", force: true },
    ],
    [
      "searchGithubIssues",
      () =>
        connectorsApi.searchGithubIssues({
          owner: "org",
          repo: "repo",
          query: "is:open",
          connectorId: "gh-1",
          projectId: 1,
          maxResults: 25,
        }),
      "search_github_issues",
      {
        owner: "org",
        repo: "repo",
        query: "is:open",
        connectorId: "gh-1",
        projectId: 1,
        maxResults: 25,
      },
    ],
    [
      "getGithubIssue",
      () =>
        connectorsApi.getGithubIssue({
          owner: "org",
          repo: "repo",
          issueNumber: 12,
          connectorId: null,
          projectId: 1,
        }),
      "get_github_issue",
      {
        owner: "org",
        repo: "repo",
        issueNumber: 12,
        connectorId: null,
        projectId: 1,
      },
    ],
    [
      "getGithubIssueSubtasks",
      () =>
        connectorsApi.getGithubIssueSubtasks({
          owner: "org",
          repo: "repo",
          issueNumber: 12,
          connectorId: "gh-1",
          projectId: 1,
        }),
      "get_github_issue_subtasks",
      {
        owner: "org",
        repo: "repo",
        issueNumber: 12,
        connectorId: "gh-1",
        projectId: 1,
      },
    ],
    [
      "listSlackAccounts",
      () => connectorsApi.listSlackAccounts(),
      "list_slack_accounts",
      undefined,
    ],
    [
      "connectSlackMcp (default)",
      () => connectorsApi.connectSlackMcp(),
      "connect_slack_mcp",
      { clientId: null, clientSecret: null, redirectUri: null },
    ],
    [
      "connectSlackMcp (custom)",
      () =>
        connectorsApi.connectSlackMcp({
          clientId: "sid",
          clientSecret: "sec",
          redirectUri: "http://localhost/cb",
        }),
      "connect_slack_mcp",
      {
        clientId: "sid",
        clientSecret: "sec",
        redirectUri: "http://localhost/cb",
      },
    ],
    [
      "disconnectSlackAccount",
      () => connectorsApi.disconnectSlackAccount("sl-1", true),
      "disconnect_slack_account",
      { connectorId: "sl-1", force: true },
    ],
    [
      "listLlmModels",
      () => connectorsApi.listLlmModels(),
      "list_llm_models",
      undefined,
    ],
    [
      "downloadLlmModel",
      () => connectorsApi.downloadLlmModel("qwen3"),
      "download_llm_model",
      { modelId: "qwen3" },
    ],
    [
      "cancelLlmDownload",
      () => connectorsApi.cancelLlmDownload("qwen3"),
      "cancel_llm_download",
      { modelId: "qwen3" },
    ],
    [
      "deleteLlmModel",
      () => connectorsApi.deleteLlmModel("qwen3"),
      "delete_llm_model",
      { modelId: "qwen3" },
    ],
    [
      "generateBranchTitle",
      () => connectorsApi.generateBranchTitle("Add tests", "Body"),
      "generate_branch_title",
      { title: "Add tests", description: "Body" },
    ],
    [
      "listLlmUsageLogs",
      () => connectorsApi.listLlmUsageLogs(50),
      "list_llm_usage_logs",
      { limit: 50 },
    ],
    [
      "clearLlmUsageLogs",
      () => connectorsApi.clearLlmUsageLogs(),
      "clear_llm_usage_logs",
      undefined,
    ],
  ];

  it.each(commandCases)(
    "%s invokes %s with exact args and passes through return value",
    async (_label, callFn, expectedCmd, expectedArgs) => {
      const sentinel = { ok: expectedCmd };
      invokeMock.mockResolvedValueOnce(sentinel);

      const res = await callFn();
      expect(res).toBe(sentinel);
      expect(invokeMock).toHaveBeenCalledTimes(1);

      if (expectedArgs === undefined) {
        expect(invokeMock.mock.calls[0]).toHaveLength(1);
        expect(invokeMock).toHaveBeenCalledWith(expectedCmd);
      } else {
        expect(invokeMock).toHaveBeenCalledWith(expectedCmd, expectedArgs);
      }
    },
  );
});
