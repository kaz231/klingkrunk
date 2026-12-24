import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { invokeMock, listenMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
  listenMock: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: listenMock,
}));

import * as apiIndex from "./index.js";
import * as connectorsApi from "./connectors.js";
import * as llmApi from "./llm.js";
import * as eventsApi from "./events.js";
import * as issueSpecsApi from "./issueSpecs.js";
import * as personasApi from "./personas.js";
import * as approvalsApi from "./approvals.js";

beforeEach(() => {
  invokeMock.mockReset();
  listenMock.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("src/lib/api/ command wrappers", () => {
  /** @type {Array<[string, () => Promise<unknown>, string, Record<string, unknown> | undefined]>} */
  const commandCases = [
    // connectors.js (14 commands)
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

    // llm.js (7 commands)
    [
      "listLlmModels",
      () => llmApi.listLlmModels(),
      "list_llm_models",
      undefined,
    ],
    [
      "downloadLlmModel",
      () => llmApi.downloadLlmModel("qwen3"),
      "download_llm_model",
      { modelId: "qwen3" },
    ],
    [
      "cancelLlmDownload",
      () => llmApi.cancelLlmDownload("qwen3"),
      "cancel_llm_download",
      { modelId: "qwen3" },
    ],
    [
      "deleteLlmModel",
      () => llmApi.deleteLlmModel("qwen3"),
      "delete_llm_model",
      { modelId: "qwen3" },
    ],
    [
      "generateBranchTitle",
      () => llmApi.generateBranchTitle("Add tests", "Body"),
      "generate_branch_title",
      { title: "Add tests", description: "Body" },
    ],
    [
      "listLlmUsageLogs",
      () => llmApi.listLlmUsageLogs(50),
      "list_llm_usage_logs",
      { limit: 50 },
    ],
    [
      "clearLlmUsageLogs",
      () => llmApi.clearLlmUsageLogs(),
      "clear_llm_usage_logs",
      undefined,
    ],

    // personas.js (3 commands)
    [
      "listPersonas",
      () => personasApi.listPersonas(),
      "list_personas",
      undefined,
    ],
    [
      "createPersona",
      () =>
        personasApi.createPersona({
          name: "Reviewer",
          prompt: "Review carefully.",
        }),
      "create_persona",
      { input: { name: "Reviewer", prompt: "Review carefully." } },
    ],
    [
      "updatePersona",
      () =>
        personasApi.updatePersona(4, {
          name: "QA",
          prompt: "Verify edge cases.",
        }),
      "update_persona",
      { id: 4, input: { name: "QA", prompt: "Verify edge cases." } },
    ],

    // issueSpecs.js (refine & update content)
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

    // approvals.js (local IPC)
    [
      "resolveLocalIpcApproval (allow)",
      () => approvalsApi.resolveLocalIpcApproval("ipc-req-1", "allow"),
      "resolve_local_ipc_approval",
      { requestId: "ipc-req-1", decision: "allow", reason: null },
    ],
    [
      "resolveLocalIpcApproval (deny with trimmed reason)",
      () =>
        approvalsApi.resolveLocalIpcApproval(
          "ipc-req-2",
          "deny",
          "  Not now  ",
        ),
      "resolve_local_ipc_approval",
      { requestId: "ipc-req-2", decision: "deny", reason: "Not now" },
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

  it("normalizes invoke() rejections into plain serializable TransportError objects", async () => {
    invokeMock.mockRejectedValueOnce("backend error");
    await expect(personasApi.listPersonas()).rejects.toEqual({
      name: "TransportError",
      kind: "command",
      code: "command_failed",
      message: "backend error",
      source: "tauri",
      target: "list_personas",
      rawCode: null,
      details: null,
      retryable: false,
    });
  });

  it("index.js re-exports every runtime function from all remaining api modules identically", () => {
    const modules = [
      connectorsApi,
      llmApi,
      eventsApi,
      issueSpecsApi,
      personasApi,
      approvalsApi,
    ];

    const expectedKeys = [];
    for (const mod of modules) {
      for (const [key, value] of Object.entries(mod)) {
        expectedKeys.push(key);
        expect(apiIndex[key]).toBe(value);
      }
    }

    expect(Object.keys(apiIndex).sort()).toEqual(expectedKeys.sort());
  });
});
