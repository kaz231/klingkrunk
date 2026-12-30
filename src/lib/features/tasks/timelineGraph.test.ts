// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  deriveTimelineModel,
  STEP_KEY_WORKFLOW_GRAPH,
  STEP_TYPE_LOOP_GROUP,
  STEP_TYPE_WORKFLOW_GRAPH,
} from "./timeline.js";
import {
  ARCHIVE_NODE_ID,
  buildTimelineGraph,
  layoutTimelineGraph,
  START_NODE_ID,
  TIMELINE_EDGE_MARKER,
  TIMELINE_EDGE_TYPE,
  TIMELINE_FLOW_LAYOUT,
  TIMELINE_GRAPH_LAYOUT,
  TIMELINE_HANDLE,
  TIMELINE_NODE_TYPE,
  type BuildTimelineGraphParams,
  type LayoutTimelineGraphOptions,
  type TimelineGraphNode,
} from "./timelineGraph.js";

function rectsOverlap(a: TimelineGraphNode, b: TimelineGraphNode): boolean {
  const aLeft = a.position.x;
  const aRight = a.position.x + a.width;
  const aTop = a.position.y;
  const aBottom = a.position.y + a.height;

  const bLeft = b.position.x;
  const bRight = b.position.x + b.width;
  const bTop = b.position.y;
  const bBottom = b.position.y + b.height;

  return aLeft < bRight && aRight > bLeft && aTop < bBottom && aBottom > bTop;
}

function isContainedInside(
  inner: TimelineGraphNode,
  container: TimelineGraphNode,
): boolean {
  return (
    inner.position.x >= container.position.x &&
    inner.position.y >= container.position.y &&
    inner.position.x + inner.width <= container.position.x + container.width &&
    inner.position.y + inner.height <= container.position.y + container.height
  );
}

function assertNoUnexpectedOverlaps(nodes: TimelineGraphNode[]): void {
  for (let i = 0; i < nodes.length; i += 1) {
    for (let j = i + 1; j < nodes.length; j += 1) {
      const a = nodes[i];
      const b = nodes[j];
      const aOwnedByB =
        b.type === TIMELINE_NODE_TYPE.LOOP_GROUP &&
        (a.data.loopContainerId === b.id ||
          nodes.some(
            (parent) =>
              parent.id === a.data.parentStepKey &&
              parent.data.loopContainerId === b.id,
          ));
      const bOwnedByA =
        a.type === TIMELINE_NODE_TYPE.LOOP_GROUP &&
        (b.data.loopContainerId === a.id ||
          nodes.some(
            (parent) =>
              parent.id === b.data.parentStepKey &&
              parent.data.loopContainerId === a.id,
          ));
      if (aOwnedByB || bOwnedByA) {
        continue;
      }
      expect(
        rectsOverlap(a, b),
        `nodes ${a.id} and ${b.id} must not overlap`,
      ).toBe(false);
    }
  }
}

describe("timelineGraph", () => {
  it("does not expose legacy sub-workflow entry node types", () => {
    expect(Object.values(TIMELINE_NODE_TYPE)).toEqual([
      "task_start",
      "timeline_step",
      "slack_notification",
      "issue_update",
      "loop_group",
      "workflow_end",
      "archive_step",
    ]);
    expect(Object.values(TIMELINE_EDGE_TYPE)).toEqual([
      "sequence",
      "event",
      "notification",
      "archive",
    ]);
  });

  it("renders unified workflow graph nodes, event-labeled edges, multi-branch fan-out, and reached end nodes", () => {
    const task = {
      id: 42,
      issue_key: "SF-42",
      issue_summary: "Unified graph fan-out",
      issue_provider: "jira",
      worktree_name: "feat/unified-fanout",
      worktree_path: "/tmp/wt/42",
      created_at: "2026-12-01T10:00:00Z",
      archived_at: null,
    };

    const steps = [
      {
        step_key: STEP_KEY_WORKFLOW_GRAPH,
        step_type: STEP_TYPE_WORKFLOW_GRAPH,
        status: "completed",
        config_json: JSON.stringify({
          graph: {
            nodes: [
              { node_key: "start", node_type: "start" },
              { node_key: "prep", node_type: "script", label: "Prepare" },
              {
                node_key: "branch_a",
                node_type: "script",
                label: "Lint Check",
              },
              {
                node_key: "branch_b",
                node_type: "ai_agent",
                label: "Security Audit",
              },
              { node_key: "end_a", node_type: "end", label: "Lint Done" },
              { node_key: "end_b", node_type: "end", label: "Audit Done" },
            ],
            edges: [
              {
                source_node_key: "start",
                event: "completed",
                target_node_key: "prep",
              },
              {
                source_node_key: "prep",
                event: "completed",
                target_node_key: "branch_a",
              },
              {
                source_node_key: "prep",
                event: "completed",
                target_node_key: "branch_b",
              },
              {
                source_node_key: "branch_a",
                event: "completed",
                target_node_key: "end_a",
              },
              {
                source_node_key: "branch_b",
                event: "completed",
                target_node_key: "end_b",
              },
            ],
            loop_groups: [],
          },
          node_step_keys: {
            prep: "workflow_step_1",
            branch_a: "workflow_step_2",
            branch_b: "workflow_step_3",
          },
          step_node_keys: {
            workflow_step_1: "prep",
            workflow_step_2: "branch_a",
            workflow_step_3: "branch_b",
          },
        }),
      },
      {
        step_key: "workflow_step_1",
        step_type: "script",
        title: "Prepare",
        status: "completed",
      },
      {
        step_key: "workflow_step_1_notify",
        step_type: "slack_notification",
        title: "Notify #dev",
        status: "completed",
      },
      {
        step_key: "workflow_step_2",
        step_type: "script",
        title: "Lint Check",
        status: "completed",
      },
      {
        step_key: "workflow_step_3",
        step_type: "ai_agent",
        title: "Security Audit",
        status: "completed",
      },
    ];

    const result = buildTimelineGraph({
      task,
      steps,
      telemetryByStep: { workflow_step_3: { cost_usd: 0.25 } },
      prDetails: { state: "merged" },
    });

    const nodeById = new Map(result.nodes.map((n) => [n.id, n]));
    expect(nodeById.get(START_NODE_ID)?.type).toBe(TIMELINE_NODE_TYPE.START);
    expect(nodeById.get("worktree_created")?.type).toBe(
      TIMELINE_NODE_TYPE.STEP,
    );
    expect(nodeById.get("workflow_step_1")?.type).toBe(TIMELINE_NODE_TYPE.STEP);
    expect(nodeById.get("workflow_step_1_notify")?.type).toBe(
      TIMELINE_NODE_TYPE.SLACK_NOTIFICATION,
    );
    expect(nodeById.get("workflow_step_2")?.type).toBe(TIMELINE_NODE_TYPE.STEP);
    expect(nodeById.get("workflow_step_3")?.type).toBe(TIMELINE_NODE_TYPE.STEP);
    expect(nodeById.get("end:end_a")?.type).toBe(TIMELINE_NODE_TYPE.END);
    expect(nodeById.get("end:end_a")?.data.label).toBe("Lint Done");
    expect(nodeById.get("end:end_b")?.type).toBe(TIMELINE_NODE_TYPE.END);
    expect(nodeById.get("end:end_b")?.data.label).toBe("Audit Done");
    expect(nodeById.get(ARCHIVE_NODE_ID)?.type).toBe(
      TIMELINE_NODE_TYPE.ARCHIVE,
    );

    // Multi-branch fan-out from workflow_step_1 places branch_a left of branch_b in the same layer
    const b1 = nodeById.get("workflow_step_2")!;
    const b2 = nodeById.get("workflow_step_3")!;
    expect(b1.position.y).toBe(b2.position.y);
    expect(b1.position.x).toBeLessThan(b2.position.x);

    const endA = nodeById.get("end:end_a")!;
    const endB = nodeById.get("end:end_b")!;
    expect(endA.position.y).toBeGreaterThan(b1.position.y + b1.height);
    expect(endA.position.x).toBeLessThan(endB.position.x);

    expect(
      result.edges.map((e) => [e.source, e.target, e.type, e.label ?? null]),
    ).toEqual([
      [
        "workflow_step_1",
        "workflow_step_1_notify",
        TIMELINE_EDGE_TYPE.NOTIFICATION,
        null,
      ],
      [START_NODE_ID, "worktree_created", TIMELINE_EDGE_TYPE.SEQUENCE, null],
      [
        "worktree_created",
        "workflow_step_1",
        TIMELINE_EDGE_TYPE.EVENT,
        "Completed",
      ],
      [
        "workflow_step_1",
        "workflow_step_2",
        TIMELINE_EDGE_TYPE.EVENT,
        "Completed",
      ],
      [
        "workflow_step_1",
        "workflow_step_3",
        TIMELINE_EDGE_TYPE.EVENT,
        "Completed",
      ],
      ["workflow_step_2", "end:end_a", TIMELINE_EDGE_TYPE.EVENT, "Completed"],
      ["workflow_step_3", "end:end_b", TIMELINE_EDGE_TYPE.EVENT, "Completed"],
      ["end:end_a", ARCHIVE_NODE_ID, TIMELINE_EDGE_TYPE.ARCHIVE, null],
      ["end:end_b", ARCHIVE_NODE_ID, TIMELINE_EDGE_TYPE.ARCHIVE, null],
    ]);

    assertNoUnexpectedOverlaps(result.nodes);
  });

  it("lays out loop group containers with per-attempt columns, internal/loop-back/exit event edges, and non-overlapping bounds", () => {
    const task = {
      id: 44,
      worktree_name: "feat/loop-graph",
      worktree_path: "/tmp/wt/44",
    };

    const steps = [
      {
        step_key: STEP_KEY_WORKFLOW_GRAPH,
        step_type: STEP_TYPE_WORKFLOW_GRAPH,
        status: "completed",
        config_json: JSON.stringify({
          graph: {
            nodes: [
              { node_key: "start", node_type: "start" },
              {
                node_key: "test",
                node_type: "script",
                label: "Cargo test",
                loop_group_key: "fix_loop",
              },
              {
                node_key: "fix",
                node_type: "ai_agent",
                label: "Fix test",
                loop_group_key: "fix_loop",
              },
              {
                node_key: "after_loop",
                node_type: "commit_push",
                label: "Commit & Push",
              },
              { node_key: "end_ok", node_type: "end", label: "Completed" },
            ],
            edges: [
              {
                source_node_key: "start",
                event: "completed",
                target_node_key: "test",
              },
              {
                source_node_key: "test",
                event: "failed",
                target_node_key: "fix",
              },
              {
                source_node_key: "fix",
                event: "completed",
                target_node_key: "test",
              },
              {
                source_node_key: "test",
                event: "completed",
                target_node_key: "after_loop",
              },
              {
                source_node_key: "after_loop",
                event: "completed",
                target_node_key: "end_ok",
              },
            ],
            loop_groups: [
              {
                group_key: "fix_loop",
                label: "Fix Loop",
                iteration_limit: 3,
                entry_node_key: "test",
              },
            ],
          },
          node_step_keys: {
            test: "workflow_step_3",
            fix: "workflow_step_2",
            after_loop: "workflow_step_4",
          },
          step_node_keys: {
            workflow_step_1: "test",
            workflow_step_2: "fix",
            workflow_step_3: "test",
            workflow_step_4: "after_loop",
          },
        }),
      },
      {
        step_key: "loop_group_fix_loop",
        step_type: STEP_TYPE_LOOP_GROUP,
        title: "Fix Loop",
        status: "completed",
        subtitle: "Exited at iteration 2 of 3",
        started_at: "2026-12-20T10:00:00Z",
        completed_at: "2026-12-20T10:01:00Z",
      },
      {
        step_key: "workflow_step_1",
        step_type: "script",
        title: "Cargo test",
        status: "failed",
      },
      {
        step_key: "workflow_step_2",
        step_type: "ai_agent",
        title: "Fix test",
        status: "completed",
      },
      {
        step_key: "workflow_step_3",
        step_type: "script",
        title: "Cargo test",
        status: "completed",
      },
      {
        step_key: "workflow_step_4",
        step_type: "commit_push",
        title: "Commit & Push",
        status: "completed",
      },
    ];

    const graph = buildTimelineGraph({
      task,
      steps,
      telemetryByStep: { workflow_step_2: { cost_usd: 0.12 } },
      layout: TIMELINE_FLOW_LAYOUT,
    });

    const byId = new Map(graph.nodes.map((n) => [n.id, n]));
    const loopNode = byId.get("loop_group_fix_loop")!;
    expect(loopNode).toBeTruthy();
    expect(loopNode.type).toBe(TIMELINE_NODE_TYPE.LOOP_GROUP);
    expect(loopNode.data.iterationCount).toBe(2);
    expect(loopNode.data.iterationLimit).toBe(3);
    expect(loopNode.data.exitStatus).toBe("exited");
    expect(loopNode.data.totalCost).toBeCloseTo(0.12);

    const attempt1Test = byId.get("workflow_step_1")!;
    const attempt1Fix = byId.get("workflow_step_2")!;
    const attempt2Test = byId.get("workflow_step_3")!;
    const afterLoop = byId.get("workflow_step_4")!;
    const endNode = byId.get("end:end_ok")!;

    expect(attempt1Test.data.iterationNumber).toBe(1);
    expect(attempt1Fix.data.iterationNumber).toBe(1);
    expect(attempt2Test.data.iterationNumber).toBe(2);
    expect(afterLoop.data.iterationNumber).toBeUndefined();

    // Inner attempt steps sit strictly inside the loop group container
    expect(isContainedInside(attempt1Test, loopNode)).toBe(true);
    expect(isContainedInside(attempt1Fix, loopNode)).toBe(true);
    expect(isContainedInside(attempt2Test, loopNode)).toBe(true);

    // Attempt 1 stacks test -> fix vertically; Attempt 2 sits to the right of Attempt 1
    expect(attempt1Test.position.x).toBe(attempt1Fix.position.x);
    expect(attempt1Test.position.y).toBeLessThan(attempt1Fix.position.y);
    expect(attempt2Test.position.x).toBeGreaterThan(
      attempt1Test.position.x + attempt1Test.width,
    );
    expect(attempt2Test.position.y).toBe(attempt1Test.position.y);

    // After loop sits below the loop group container
    expect(afterLoop.position.y).toBeGreaterThan(
      loopNode.position.y + loopNode.height,
    );
    expect(endNode.position.y).toBeGreaterThan(
      afterLoop.position.y + afterLoop.height,
    );

    // Loop-back edge from attempt 1 fix -> attempt 2 test routes horizontally (RIGHT -> LEFT)
    const loopBackEdge = graph.edges.find(
      (e) => e.source === "workflow_step_2" && e.target === "workflow_step_3",
    );
    expect(loopBackEdge?.sourceHandle).toBe(TIMELINE_HANDLE.RIGHT);
    expect(loopBackEdge?.targetHandle).toBe(TIMELINE_HANDLE.LEFT);
    expect(loopBackEdge?.label).toBe("Completed");

    const failEdge = graph.edges.find(
      (e) => e.source === "workflow_step_1" && e.target === "workflow_step_2",
    );
    expect(failEdge?.label).toBe("Failed");
    expect(failEdge?.sourceHandle).toBe(TIMELINE_HANDLE.BOTTOM);
    expect(failEdge?.targetHandle).toBe(TIMELINE_HANDLE.TOP);

    const exitEdge = graph.edges.find(
      (e) => e.source === "workflow_step_3" && e.target === "workflow_step_4",
    );
    expect(exitEdge?.label).toBe("Completed");
    expect(exitEdge?.sourceHandle).toBe(TIMELINE_HANDLE.BOTTOM);
    expect(exitEdge?.targetHandle).toBe(TIMELINE_HANDLE.TOP);

    assertNoUnexpectedOverlaps(graph.nodes);
  });

  it("renders a zero-iteration expired loop group container without inner nodes", () => {
    const graph = buildTimelineGraph({
      task: { id: 55, worktree_name: "wt-zero" },
      steps: [
        {
          step_key: STEP_KEY_WORKFLOW_GRAPH,
          step_type: STEP_TYPE_WORKFLOW_GRAPH,
          status: "completed",
          config_json: JSON.stringify({
            graph: {
              nodes: [
                { node_key: "start", node_type: "start" },
                {
                  node_key: "test",
                  node_type: "script",
                  label: "Test",
                  loop_group_key: "zero_loop",
                },
                { node_key: "end_ok", node_type: "end", label: "Done" },
              ],
              edges: [
                {
                  source_node_key: "start",
                  event: "completed",
                  target_node_key: "test",
                },
                {
                  source_node_key: "test",
                  event: "completed",
                  target_node_key: "end_ok",
                },
              ],
              loop_groups: [
                {
                  group_key: "zero_loop",
                  label: "Zero Loop",
                  iteration_limit: 0,
                  entry_node_key: "test",
                },
              ],
            },
            node_step_keys: {},
            step_node_keys: {},
          }),
        },
        {
          step_key: "loop_group_zero_loop",
          step_type: STEP_TYPE_LOOP_GROUP,
          title: "Zero Loop",
          status: "failed",
          subtitle: "Iteration limit (0) expired",
        },
      ],
    });

    const loopNode = graph.nodes.find(
      (n) => n.type === TIMELINE_NODE_TYPE.LOOP_GROUP,
    );
    expect(loopNode).toBeTruthy();
    expect(loopNode?.data.iterationCount).toBe(0);
    expect(loopNode?.data.iterationLimit).toBe(0);
    expect(loopNode?.data.exitStatus).toBe("limit_expired");
    expect(graph.nodes.some((n) => n.type === TIMELINE_NODE_TYPE.END)).toBe(
      false,
    );
    expect(
      graph.edges.some(
        (e) =>
          e.source === "worktree_created" &&
          e.target === "loop_group_zero_loop" &&
          e.label === "Completed",
      ),
    ).toBe(true);
    assertNoUnexpectedOverlaps(graph.nodes);
  });

  it("lays out legacy linear tasks and legacy sub-workflow branches using unified STEP nodes and EVENT edges", () => {
    const model = deriveTimelineModel({
      task: {
        worktree_name: "wt-legacy",
        archived_at: "2026-12-01T12:00:00Z",
      },
      steps: [
        {
          step_key: "project_setup",
          step_type: "script",
          title: "Setup",
          status: "completed",
        },
      ],
    });

    const graph = layoutTimelineGraph(model, {
      task: {
        id: 7,
        issue_key: "SF-7",
        issue_summary: "Legacy task",
        archived_at: "2026-12-01T12:00:00Z",
      },
      layout: {
        mainX: 100,
        startY: 50,
        startHeight: 60,
        verticalGap: 20,
        stepHeight: 80,
      },
    });

    expect(graph.nodes.map((n) => n.id)).toEqual([
      START_NODE_ID,
      "worktree_created",
      "project_setup",
      ARCHIVE_NODE_ID,
    ]);
    expect(graph.nodes[0].position).toEqual({ x: 100, y: 50 });
    expect(graph.nodes[1].position).toEqual({ x: 100, y: 130 });
    expect(graph.nodes[2].position).toEqual({ x: 100, y: 230 });
    expect(graph.nodes[3].position).toEqual({ x: 100, y: 330 });
    expect(graph.edges.map((e) => e.type)).toEqual([
      TIMELINE_EDGE_TYPE.SEQUENCE,
      TIMELINE_EDGE_TYPE.SEQUENCE,
      TIMELINE_EDGE_TYPE.ARCHIVE,
    ]);

    const legacyReviewGraph = buildTimelineGraph({
      task: { id: 8, worktree_name: "wt-rev" },
      steps: [
        {
          step_key: "workflow_step_1",
          step_type: "create_pull_request",
          title: "Open PR",
          status: "completed",
        },
        {
          step_key: "review_10_step_0",
          step_type: "pr_review",
          title: "PR Review · @alice",
          status: "completed",
          config_json: JSON.stringify({
            parent_step_key: "workflow_step_1",
            github_review_id: 10,
            reviewer_login: "alice",
            review_type: "request_changes",
            comment_count: 1,
          }),
        },
        {
          step_key: "review_10_step_1",
          step_type: "ai_agent",
          title: "Fix review",
          status: "in_progress",
        },
      ],
    });
    expect(
      legacyReviewGraph.nodes.every((n) =>
        [TIMELINE_NODE_TYPE.START, TIMELINE_NODE_TYPE.STEP].includes(
          n.type as never,
        ),
      ),
    ).toBe(true);
    const revEdge = legacyReviewGraph.edges.find(
      (e) => e.target === "review_10_step_0",
    );
    expect(revEdge?.type).toBe(TIMELINE_EDGE_TYPE.EVENT);
    expect(revEdge?.label).toBe("Code review");
    expect(revEdge?.animated).toBe(true);
    assertNoUnexpectedOverlaps(legacyReviewGraph.nodes);

    const readyGraph = buildTimelineGraph({
      task: { id: 102, worktree_name: "gh-365" },
      steps: [
        {
          step_key: "workflow_step_1",
          step_type: "create_pull_request",
          title: "Open PR",
          status: "completed",
        },
        {
          step_key: "ready_for_review_1_step_0",
          step_type: "pr_ready_for_review",
          title: "PR Ready for Review · #365",
          status: "completed",
          config_json: JSON.stringify({
            parent_step_key: "workflow_step_1",
            ready_for_review_run_id: 1,
            pr_number: 365,
          }),
        },
        {
          step_key: "ready_for_review_1_step_1",
          step_type: "slack_notification",
          title: "Notify Reviewers",
          status: "completed",
        },
      ],
    });
    const readyEdge = readyGraph.edges.find(
      (e) => e.target === "ready_for_review_1_step_0",
    );
    expect(readyEdge?.type).toBe(TIMELINE_EDGE_TYPE.EVENT);
    expect(readyEdge?.label).toBe("Ready for review");
    assertNoUnexpectedOverlaps(readyGraph.nodes);
  });

  it("handles empty step arrays, missing optional fields, and null/invalid inputs without throwing", () => {
    expect(() => buildTimelineGraph()).not.toThrow();
    expect(() => buildTimelineGraph(null)).not.toThrow();
    expect(() =>
      buildTimelineGraph("invalid" as unknown as BuildTimelineGraphParams),
    ).not.toThrow();
    expect(() => layoutTimelineGraph(null)).not.toThrow();
    expect(layoutTimelineGraph(null)).toEqual({
      nodes: [],
      edges: [],
      bounds: { width: 0, height: 0 },
    });
    expect(() =>
      layoutTimelineGraph(
        { timelineSteps: [{ step_key: "s1" }] },
        "invalid" as unknown as LayoutTimelineGraphOptions,
      ),
    ).not.toThrow();

    const invalidLayoutGraph = layoutTimelineGraph(
      { timelineSteps: [{ step_key: "s1" }] },
      {
        layout: {
          mainX: Number.NaN,
          stepWidth: -50,
          stepHeight: 0,
          verticalGap: -10,
        },
      },
    );
    expect(invalidLayoutGraph.nodes[0].position).toEqual({
      x: TIMELINE_GRAPH_LAYOUT.mainX,
      y: TIMELINE_GRAPH_LAYOUT.startY,
    });
    expect(invalidLayoutGraph.nodes[0].width).toBe(
      TIMELINE_GRAPH_LAYOUT.stepWidth,
    );

    const startGraph = buildTimelineGraph({
      task: {
        id: 101,
        issue_provider: "github",
        issue_key: " #218 ",
        issue_summary: "  Add start node  ",
      },
      steps: [
        {
          step_key: "worktree_created",
          step_type: "worktree",
          title: "Worktree created",
          status: "in_progress",
        },
      ],
      layout: TIMELINE_FLOW_LAYOUT,
    });
    const startEdge = startGraph.edges.find(
      (e) => e.source === START_NODE_ID && e.target === "worktree_created",
    );
    expect(startEdge?.animated).toBe(true);
    expect(startEdge?.markerEnd).toEqual(TIMELINE_EDGE_MARKER);
  });
});
