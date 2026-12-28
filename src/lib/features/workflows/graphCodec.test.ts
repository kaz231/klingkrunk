import { describe, expect, it } from "vitest";
import {
  cloneWorkflowForGraphInput,
  createMinimalGraphDraft,
  deserializeWorkflowToFormGraph,
  orderWorkflowPreviewNodes,
  serializeFormGraphToInput,
} from "./graphCodec.js";
import {
  allocLocalKey,
  loadWorkflowNode,
  makeAiAgentStep,
  makeCreatePrStep,
  makeIssueUpdateStep,
  makeScriptStep,
  makeSlackNotificationStep,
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

  it("creates a minimal valid graph draft", () => {
    const minimal = createMinimalGraphDraft(allocLocalKey);
    expect(minimal.nodes.map((n) => [n.nodeKey, n.nodeType])).toEqual([
      ["start", WORKFLOW_GRAPH_NODE_TYPE.START],
      ["end", WORKFLOW_GRAPH_NODE_TYPE.END],
    ]);
    expect(minimal.edges).toEqual([
      expect.objectContaining({
        sourceNodeKey: "start",
        event: WORKFLOW_NODE_EVENT.COMPLETED,
        targetNodeKey: "end",
      }),
    ]);
    expect(minimal.loopGroups).toEqual([]);
  });

  it("serializes and deserializes multi-branch edges, loop groups, and multiple end nodes", () => {
    const graphInput = serializeFormGraphToInput(
      {
        nodes: [
          {
            localKey: 1,
            nodeKey: "start",
            nodeType: WORKFLOW_GRAPH_NODE_TYPE.START,
            label: "Input Task",
            loopGroupKey: null,
            step: null,
          },
          {
            localKey: 2,
            nodeKey: "test",
            nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
            label: "Run tests",
            loopGroupKey: "retry_loop",
            step: makeScriptStep("Run tests", "pnpm test", { localKey: 2 }),
          },
          {
            localKey: 3,
            nodeKey: "fix",
            nodeType: WORKFLOW_GRAPH_NODE_TYPE.AI_AGENT,
            label: "Fix tests",
            loopGroupKey: "retry_loop",
            step: makeAiAgentStep(
              "Fix tests",
              { agent: "claude", prompt: "Fix failures" },
              { localKey: 3 },
            ),
          },
          {
            localKey: 4,
            nodeKey: "pr",
            nodeType: WORKFLOW_GRAPH_NODE_TYPE.CREATE_PULL_REQUEST,
            label: "Open PR",
            loopGroupKey: null,
            step: makeCreatePrStep(
              "Open PR",
              { agent: "claude", custom_template: "Body" },
              { localKey: 4 },
            ),
          },
          {
            localKey: 5,
            nodeKey: "notify_merged",
            nodeType: WORKFLOW_GRAPH_NODE_TYPE.SLACK_NOTIFICATION,
            label: "Notify Slack",
            loopGroupKey: null,
            step: makeSlackNotificationStep(
              "Notify Slack",
              { channel_id: "C123", message_template: "Merged!" },
              { localKey: 5 },
            ),
          },
          {
            localKey: 6,
            nodeKey: "mark_done",
            nodeType: WORKFLOW_GRAPH_NODE_TYPE.ISSUE_UPDATE,
            label: "Mark Done",
            loopGroupKey: null,
            step: makeIssueUpdateStep(
              "Mark Done",
              { status: "Done" },
              { localKey: 6 },
            ),
          },
          {
            localKey: 7,
            nodeKey: "end_done",
            nodeType: WORKFLOW_GRAPH_NODE_TYPE.END,
            label: "Done",
            loopGroupKey: null,
            step: null,
          },
          {
            localKey: 8,
            nodeKey: "end_failed",
            nodeType: WORKFLOW_GRAPH_NODE_TYPE.END,
            label: "Failed",
            loopGroupKey: null,
            step: null,
          },
        ],
        edges: [
          {
            localKey: 10,
            sourceNodeKey: "start",
            event: WORKFLOW_NODE_EVENT.COMPLETED,
            targetNodeKey: "test",
          },
          {
            localKey: 11,
            sourceNodeKey: "test",
            event: WORKFLOW_NODE_EVENT.FAILED,
            targetNodeKey: "fix",
          },
          {
            localKey: 12,
            sourceNodeKey: "fix",
            event: WORKFLOW_NODE_EVENT.COMPLETED,
            targetNodeKey: "test",
          },
          {
            localKey: 13,
            sourceNodeKey: "test",
            event: WORKFLOW_NODE_EVENT.COMPLETED,
            targetNodeKey: "pr",
          },
          {
            localKey: 14,
            sourceNodeKey: "fix",
            event: WORKFLOW_NODE_EVENT.FAILED,
            targetNodeKey: "end_failed",
          },
          {
            localKey: 15,
            sourceNodeKey: "pr",
            event: WORKFLOW_NODE_EVENT.MERGED,
            targetNodeKey: "notify_merged",
          },
          {
            localKey: 16,
            sourceNodeKey: "pr",
            event: WORKFLOW_NODE_EVENT.MERGED,
            targetNodeKey: "mark_done",
          },
          {
            localKey: 17,
            sourceNodeKey: "notify_merged",
            event: WORKFLOW_NODE_EVENT.COMPLETED,
            targetNodeKey: "end_done",
          },
          {
            localKey: 18,
            sourceNodeKey: "mark_done",
            event: WORKFLOW_NODE_EVENT.COMPLETED,
            targetNodeKey: "end_done",
          },
        ],
        loopGroups: [
          {
            localKey: 20,
            groupKey: "retry_loop",
            label: "Retry Tests",
            iterationLimit: 4,
            entryNodeKey: "test",
          },
        ],
      },
      serializeStepDraftToNodeInput,
    );

    expect(graphInput.nodes).toHaveLength(8);
    expect(graphInput.loop_groups).toEqual([
      {
        group_key: "retry_loop",
        label: "Retry Tests",
        iteration_limit: 4,
        entry_node_key: "test",
      },
    ]);
    expect(
      graphInput.edges.filter(
        (e) =>
          e.source_node_key === "pr" && e.event === WORKFLOW_NODE_EVENT.MERGED,
      ),
    ).toHaveLength(2);

    const savedWorkflow: Workflow = {
      id: 42,
      project_id: 1,
      name: "Unified Flow",
      is_default: true,
      branch_template: "{key}",
      base_branch: "main",
      created_at: "",
      updated_at: "",
      nodes: graphInput.nodes.map((n, idx) => ({
        id: idx + 1,
        workflow_id: 42,
        node_key: n.node_key,
        node_type: n.node_type as WorkflowNode["node_type"],
        label: n.label ?? null,
        command: n.command ?? "",
        loop_group_key: n.loop_group_key ?? null,
        start_config: n.start_config ?? null,
        end_config: n.end_config ?? null,
        config: n.config ?? null,
        github_config: n.github_config ?? null,
        commit_push_config: n.commit_push_config ?? null,
        create_pr_config: n.create_pr_config ?? null,
        update_pr_description_config: n.update_pr_description_config ?? null,
        js_script_config: n.js_script_config ?? null,
        js_install_config: n.js_install_config ?? null,
        makefile_config: n.makefile_config ?? null,
        slack_notification: n.slack_notification ?? null,
        issue_update: n.issue_update ?? null,
        retry_limit: typeof n.retry_limit === "number" ? n.retry_limit : null,
      })),
      edges: graphInput.edges.map((e, idx) => ({
        id: idx + 1,
        workflow_id: 42,
        source_node_key: e.source_node_key,
        event: e.event,
        target_node_key: e.target_node_key,
        edge_order: idx + 1,
      })),
      loop_groups: graphInput.loop_groups.map((g, idx) => ({
        id: idx + 1,
        workflow_id: 42,
        group_key: g.group_key,
        label: g.label ?? null,
        iteration_limit: g.iteration_limit,
        entry_node_key: g.entry_node_key,
      })),
    };

    const hydrated = deserializeWorkflowToFormGraph(
      savedWorkflow,
      (node) => loadWorkflowNode(node),
      allocLocalKey,
    );
    expect(hydrated.nodes.map((n) => n.nodeKey)).toEqual([
      "start",
      "test",
      "fix",
      "pr",
      "notify_merged",
      "mark_done",
      "end_done",
      "end_failed",
    ]);
    expect(hydrated.nodes[1].loopGroupKey).toBe("retry_loop");
    expect(hydrated.nodes[6].label).toBe("Done");
    expect(hydrated.nodes[7].label).toBe("Failed");
    expect(hydrated.loopGroups).toEqual([
      expect.objectContaining({
        groupKey: "retry_loop",
        label: "Retry Tests",
        iterationLimit: 4,
        entryNodeKey: "test",
      }),
    ]);

    const cloned = cloneWorkflowForGraphInput(savedWorkflow);
    expect(cloned).toEqual(graphInput);
  });

  it("falls back to minimal graph when deserializing an empty workflow", () => {
    const emptyHydrated = deserializeWorkflowToFormGraph(
      { nodes: [], edges: [], loop_groups: [] },
      (node) => loadWorkflowNode(node),
      allocLocalKey,
    );
    expect(emptyHydrated.nodes.map((n) => n.nodeType)).toEqual([
      WORKFLOW_GRAPH_NODE_TYPE.START,
      WORKFLOW_GRAPH_NODE_TYPE.END,
    ]);
    expect(emptyHydrated.edges).toHaveLength(1);
  });
});
