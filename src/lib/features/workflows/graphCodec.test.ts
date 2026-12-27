import { describe, expect, it } from "vitest";
import {
  cloneWorkflowForGraphInput,
  deserializeWorkflowToDraftSteps,
  orderWorkflowPreviewNodes,
  serializeDraftStepsToGraph,
} from "./graphCodec.js";
import {
  loadWorkflowNode,
  serializeStepDraftToNodeInput,
} from "./stepSchema.js";
import {
  WORKFLOW_GRAPH_NODE_TYPE,
  WORKFLOW_NODE_EVENT,
  type Workflow,
  type WorkflowNode,
} from "./types.js";

function makeNode(
  partial: Partial<WorkflowNode> & Pick<WorkflowNode, "node_key" | "node_type">,
): WorkflowNode {
  return {
    id: 1,
    workflow_id: 10,
    label: null,
    command: "",
    loop_group_key: null,
    start_config: null,
    end_config: null,
    config: null,
    github_config: null,
    commit_push_config: null,
    create_pr_config: null,
    update_pr_description_config: null,
    js_script_config: null,
    js_install_config: null,
    makefile_config: null,
    slack_notification: null,
    issue_update: null,
    retry_limit: null,
    ...partial,
  };
}

describe("graphCodec", () => {
  it("orders preview nodes along the completed path and excludes start/end", () => {
    const wf: Pick<Workflow, "nodes" | "edges"> = {
      nodes: [
        makeNode({ id: 4, node_key: "end", node_type: "end", end_config: {} }),
        makeNode({
          id: 3,
          node_key: "test",
          node_type: "script",
          label: "Test",
          command: "pnpm test",
        }),
        makeNode({
          id: 1,
          node_key: "start",
          node_type: "start",
          start_config: {},
        }),
        makeNode({
          id: 2,
          node_key: "lint",
          node_type: "script",
          label: "Lint",
          command: "pnpm lint",
        }),
        makeNode({
          id: 5,
          node_key: "on_review",
          node_type: "ai_agent",
          label: "Review",
        }),
      ],
      edges: [
        {
          id: 1,
          workflow_id: 10,
          source_node_key: "start",
          event: "completed",
          target_node_key: "lint",
          edge_order: 1,
        },
        {
          id: 2,
          workflow_id: 10,
          source_node_key: "lint",
          event: "completed",
          target_node_key: "test",
          edge_order: 2,
        },
        {
          id: 3,
          workflow_id: 10,
          source_node_key: "test",
          event: "completed",
          target_node_key: "end",
          edge_order: 3,
        },
      ],
    };

    expect(orderWorkflowPreviewNodes(wf).map((n) => n.node_key)).toEqual([
      "lint",
      "test",
      "on_review",
    ]);
  });

  it("serializes and deserializes failure loop groups and PR event branches", () => {
    const graph = serializeDraftStepsToGraph(
      [
        {
          stepType: "script",
          label: "Run tests",
          command: "pnpm test",
          retryLimit: 2,
          failureSubWorkflow: [
            {
              stepType: "ai_agent",
              label: "Fix tests",
              agent: "claude",
              model: "sonnet",
              permissionMode: "default",
              prompt: "Fix failing tests",
            },
          ],
        },
        {
          stepType: "create_pull_request",
          label: "Open PR",
          agent: "claude",
          customTemplate: "Body",
          prompt: "Summarize",
          reviewSubWorkflow: [
            {
              stepType: "script",
              label: "Check review",
              command: "pnpm check",
            },
          ],
          conflictSubWorkflow: [
            {
              stepType: "ai_agent",
              label: "Resolve conflict",
              agent: "claude",
              prompt: "Resolve",
            },
          ],
          mergedSubWorkflow: [
            {
              stepType: "slack_notification",
              label: "Announce",
              channelId: "C123",
              messageTemplate: "Merged",
            },
          ],
          actionFailureSubWorkflow: {
            watchedWorkflows: [],
            autoRetry: false,
            steps: [
              {
                stepType: "script",
                label: "Retry CI",
                command: "echo retry",
              },
            ],
          },
        },
      ],
      serializeStepDraftToNodeInput,
    );

    expect(graph.loop_groups).toEqual([
      {
        group_key: "loop_step_1",
        label: "Run tests",
        iteration_limit: 2,
        entry_node_key: "step_1",
      },
    ]);
    expect(graph.edges).toEqual(
      expect.arrayContaining([
        {
          source_node_key: "start",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          target_node_key: "step_1",
        },
        {
          source_node_key: "step_1",
          event: WORKFLOW_NODE_EVENT.FAILED,
          target_node_key: "step_1_failure_1",
        },
        {
          source_node_key: "step_1_failure_1",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          target_node_key: "step_1",
        },
        {
          source_node_key: "step_2",
          event: WORKFLOW_NODE_EVENT.CODE_REVIEW_ASSIGNED,
          target_node_key: "step_2_review_1",
        },
        {
          source_node_key: "step_2",
          event: WORKFLOW_NODE_EVENT.PR_CONFLICT,
          target_node_key: "step_2_conflict_1",
        },
        {
          source_node_key: "step_2",
          event: WORKFLOW_NODE_EVENT.MERGED,
          target_node_key: "step_2_merged_1",
        },
        {
          source_node_key: "step_2",
          event: WORKFLOW_NODE_EVENT.PR_ACTION_FAILED,
          target_node_key: "step_2_action_failure_1",
        },
      ]),
    );

    const savedWorkflow: Workflow = {
      id: 1,
      project_id: 2,
      name: "Graph",
      is_default: true,
      branch_template: "{key}",
      base_branch: "main",
      updated_at: "",
      created_at: "",
      nodes: graph.nodes.map((n, idx) =>
        makeNode({
          ...n,
          id: idx + 1,
          workflow_id: 1,
          node_type: n.node_type as WorkflowNode["node_type"],
        }),
      ),
      edges: graph.edges.map((e, idx) => ({
        ...e,
        id: idx + 1,
        workflow_id: 1,
        edge_order: idx + 1,
      })),
      loop_groups: graph.loop_groups.map((g, idx) => ({
        ...g,
        id: idx + 1,
        workflow_id: 1,
        label: g.label ?? null,
      })),
    };

    const hydrated = deserializeWorkflowToDraftSteps(savedWorkflow, (node) =>
      loadWorkflowNode(node),
    );
    expect(hydrated).toHaveLength(2);
    expect(hydrated[0].stepType).toBe(WORKFLOW_GRAPH_NODE_TYPE.SCRIPT);
    if (hydrated[0].stepType === "script") {
      expect(hydrated[0].retryLimit).toBe(2);
      expect(hydrated[0].failureSubWorkflow).toHaveLength(1);
      expect(hydrated[0].failureSubWorkflow[0].label).toBe("Fix tests");
    }
    if (hydrated[1].stepType === "create_pull_request") {
      expect(hydrated[1].reviewSubWorkflow).toHaveLength(1);
      expect(hydrated[1].conflictSubWorkflow).toHaveLength(1);
      expect(hydrated[1].mergedSubWorkflow).toHaveLength(1);
      expect(hydrated[1].actionFailureSubWorkflow?.steps).toHaveLength(1);
    }

    const cloned = cloneWorkflowForGraphInput(savedWorkflow);
    expect(cloned.nodes).toHaveLength(graph.nodes.length);
    expect(cloned.nodes[0]).not.toHaveProperty("id");
    expect(cloned.edges).toEqual(graph.edges);
    expect(cloned.loop_groups).toEqual(graph.loop_groups);
  });
});
