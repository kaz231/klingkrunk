import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { invokeMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

import * as workflowsApi from "./api.js";
import type { WorkflowStepInput } from "./types.js";

beforeEach(() => {
  invokeMock.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("features/workflows/api.ts", () => {
  const workflowSteps: WorkflowStepInput[] = [
    { step_type: "script", command: "pnpm test" },
  ];

  it.each<
    [
      string,
      () => Promise<unknown>,
      string,
      Record<string, unknown> | undefined,
    ]
  >([
    [
      "listProjectWorkflows",
      () => workflowsApi.listProjectWorkflows(1),
      "list_project_workflows",
      { projectId: 1 },
    ],
    [
      "createProjectWorkflow",
      () =>
        workflowsApi.createProjectWorkflow({
          projectId: 1,
          name: "Default",
          isDefault: true,
          branchTemplate: "{key}-{title}",
          baseBranch: "main",
          steps: workflowSteps,
        }),
      "create_project_workflow",
      {
        projectId: 1,
        name: "Default",
        isDefault: true,
        branchTemplate: "{key}-{title}",
        baseBranch: "main",
        steps: workflowSteps,
      },
    ],
    [
      "updateProjectWorkflow",
      () =>
        workflowsApi.updateProjectWorkflow({
          workflowId: 2,
          name: "Updated",
          isDefault: false,
          branchTemplate: "{key}",
          baseBranch: null,
          steps: workflowSteps,
        }),
      "update_project_workflow",
      {
        workflowId: 2,
        name: "Updated",
        isDefault: false,
        branchTemplate: "{key}",
        baseBranch: null,
        steps: workflowSteps,
      },
    ],
    [
      "deleteProjectWorkflow",
      () => workflowsApi.deleteProjectWorkflow(2),
      "delete_project_workflow",
      { workflowId: 2 },
    ],
    [
      "detectCodingAgents",
      () => workflowsApi.detectCodingAgents(),
      "detect_coding_agents",
      undefined,
    ],
    [
      "listCodingAgentModels",
      () => workflowsApi.listCodingAgentModels("antigravity"),
      "list_coding_agent_models",
      { agentId: "antigravity" },
    ],
    [
      "listProjectBlackboardExamples",
      () => workflowsApi.listProjectBlackboardExamples(1),
      "list_project_blackboard_examples",
      { projectId: 1 },
    ],
  ])("%s invokes %s with exact args", async (_label, callFn, cmd, args) => {
    const sentinel = { ok: cmd };
    invokeMock.mockResolvedValueOnce(sentinel);

    const res = await callFn();
    expect(res).toBe(sentinel);
    expect(invokeMock).toHaveBeenCalledTimes(1);

    if (args === undefined) {
      expect(invokeMock.mock.calls[0]).toHaveLength(1);
      expect(invokeMock).toHaveBeenCalledWith(cmd);
    } else {
      expect(invokeMock).toHaveBeenCalledWith(cmd, args);
    }
  });
});
