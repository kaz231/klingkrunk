import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  TRANSPORT_ERROR_CODE,
  TRANSPORT_ERROR_KIND,
  isTransportError,
} from "../../transport/errors.js";

const { invokeMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

import * as workflowsApi from "./api.js";
import {
  WORKFLOW_GRAPH_NODE_TYPE,
  WORKFLOW_NODE_EVENT,
  WORKFLOW_VALIDATION_ERROR_KIND,
  type WorkflowEdgeInput,
  type WorkflowLoopGroupInput,
  type WorkflowNodeInput,
} from "./types.js";

beforeEach(() => {
  invokeMock.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("features/workflows/api.ts", () => {
  const workflowNodes: WorkflowNodeInput[] = [
    {
      node_key: "start",
      node_type: WORKFLOW_GRAPH_NODE_TYPE.START,
      start_config: {},
    },
    {
      node_key: "test",
      node_type: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
      label: "Run tests",
      command: "pnpm test",
      loop_group_key: "retry_loop",
      retry_limit: 2,
    },
    {
      node_key: "fix",
      node_type: WORKFLOW_GRAPH_NODE_TYPE.AI_AGENT,
      label: "Fix tests",
      loop_group_key: "retry_loop",
      config: {
        agent: "claude",
        model: "sonnet",
        effort: null,
        permission_mode: "default",
        sandbox: true,
        interactive: false,
        prompt: "Fix failing tests",
      },
    },
    {
      node_key: "end",
      node_type: WORKFLOW_GRAPH_NODE_TYPE.END,
      end_config: {},
    },
  ];

  const workflowEdges: WorkflowEdgeInput[] = [
    {
      source_node_key: "start",
      event: WORKFLOW_NODE_EVENT.COMPLETED,
      target_node_key: "test",
    },
    {
      source_node_key: "test",
      event: WORKFLOW_NODE_EVENT.COMPLETED,
      target_node_key: "end",
    },
    {
      source_node_key: "test",
      event: WORKFLOW_NODE_EVENT.FAILED,
      target_node_key: "fix",
    },
    {
      source_node_key: "fix",
      event: WORKFLOW_NODE_EVENT.COMPLETED,
      target_node_key: "test",
    },
  ];

  const workflowLoopGroups: WorkflowLoopGroupInput[] = [
    {
      group_key: "retry_loop",
      label: "Retry Tests",
      iteration_limit: 2,
      entry_node_key: "test",
    },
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
          nodes: workflowNodes,
          edges: workflowEdges,
          loopGroups: workflowLoopGroups,
        }),
      "create_project_workflow",
      {
        projectId: 1,
        name: "Default",
        isDefault: true,
        branchTemplate: "{key}-{title}",
        baseBranch: "main",
        nodes: workflowNodes,
        edges: workflowEdges,
        loopGroups: workflowLoopGroups,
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
          nodes: workflowNodes,
          edges: workflowEdges,
          loopGroups: workflowLoopGroups,
        }),
      "update_project_workflow",
      {
        workflowId: 2,
        name: "Updated",
        isDefault: false,
        branchTemplate: "{key}",
        baseBranch: null,
        nodes: workflowNodes,
        edges: workflowEdges,
        loopGroups: workflowLoopGroups,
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

  it("normalizes structured loop group validation errors from createProjectWorkflow", async () => {
    invokeMock.mockRejectedValueOnce({
      code: TRANSPORT_ERROR_CODE.INVALID_INPUT,
      rawCode: "invalid_loop_group",
      message: "Loop group 'retry_loop' iteration limit cannot be negative",
      details: {
        kind: WORKFLOW_VALIDATION_ERROR_KIND.LOOP_GROUP,
        group_key: "retry_loop",
      },
    });

    await expect(
      workflowsApi.createProjectWorkflow({
        projectId: 1,
        name: "Invalid Loop",
        isDefault: false,
        branchTemplate: "{key}",
        nodes: workflowNodes,
        edges: workflowEdges,
        loopGroups: [
          {
            group_key: "retry_loop",
            label: "Retry",
            iteration_limit: -1,
            entry_node_key: "test",
          },
        ],
      }),
    ).rejects.toSatisfy((err: unknown) => {
      expect(isTransportError(err)).toBe(true);
      if (!isTransportError(err)) return false;
      expect(err.kind).toBe(TRANSPORT_ERROR_KIND.COMMAND);
      expect(err.code).toBe(TRANSPORT_ERROR_CODE.INVALID_INPUT);
      expect(err.target).toBe("create_project_workflow");
      expect(err.rawCode).toBe("invalid_loop_group");
      expect(err.details).toEqual({
        kind: WORKFLOW_VALIDATION_ERROR_KIND.LOOP_GROUP,
        group_key: "retry_loop",
      });
      expect(String(err)).toBe(
        "Loop group 'retry_loop' iteration limit cannot be negative",
      );
      return true;
    });
  });

  it("normalizes structured graph topology validation errors from updateProjectWorkflow", async () => {
    invokeMock.mockRejectedValueOnce({
      code: TRANSPORT_ERROR_CODE.INVALID_INPUT,
      rawCode: "invalid_workflow_graph",
      message: "Workflow graph must contain at least one end node",
      details: {
        kind: WORKFLOW_VALIDATION_ERROR_KIND.GRAPH,
      },
    });

    await expect(
      workflowsApi.updateProjectWorkflow({
        workflowId: 5,
        name: "Broken Graph",
        isDefault: false,
        branchTemplate: "{key}",
        nodes: [
          {
            node_key: "start",
            node_type: WORKFLOW_GRAPH_NODE_TYPE.START,
            start_config: {},
          },
        ],
        edges: [],
        loopGroups: [],
      }),
    ).rejects.toSatisfy((err: unknown) => {
      expect(isTransportError(err)).toBe(true);
      if (!isTransportError(err)) return false;
      expect(err.code).toBe(TRANSPORT_ERROR_CODE.INVALID_INPUT);
      expect(err.target).toBe("update_project_workflow");
      expect(err.rawCode).toBe("invalid_workflow_graph");
      expect(err.details).toEqual({
        kind: WORKFLOW_VALIDATION_ERROR_KIND.GRAPH,
      });
      return true;
    });
  });
});
