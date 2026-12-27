// @vitest-environment node
import { describe, expect, it } from "vitest";
import { deriveTimelineModel } from "./timeline.js";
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

describe("timelineGraph", () => {
  it("generates main step spine, Slack notifications, review branches, and archive step with wired edges", () => {
    const task = {
      id: 42,
      issue_key: "SF-42",
      issue_summary: "Add timeline graph start node",
      issue_provider: "jira",
      worktree_name: "feat/timeline-graph",
      worktree_path: "/tmp/wt/42",
      created_at: "2026-12-01T10:00:00Z",
      pr_url: "https://github.com/acme/app/pull/19",
      archived_at: null,
    };
    const steps = [
      {
        step_key: "workflow_step_1",
        step_type: "ai_agent",
        title: "Implement feature",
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
        step_type: "create_pull_request",
        title: "Create Pull Request",
        status: "completed",
      },
      {
        step_key: "review_701_step_0",
        step_type: "pr_review",
        title: "PR Review · @alice",
        status: "completed",
        config_json: JSON.stringify({
          parent_step_key: "workflow_step_2",
          github_review_id: 701,
          review_type: "request_changes",
          reviewer_login: "alice",
          comment_count: 2,
          submitted_at: "2026-12-01T10:05:00Z",
        }),
      },
      {
        step_key: "review_701_step_1",
        step_type: "ai_agent",
        title: "Address review",
        status: "completed",
        started_at: "2026-12-01T10:05:10Z",
        completed_at: "2026-12-01T10:06:10Z",
      },
      {
        step_key: "review_701_step_2",
        step_type: "commit_push",
        title: "Push fixes",
        status: "completed",
        started_at: "2026-12-01T10:06:15Z",
        completed_at: "2026-12-01T10:06:25Z",
      },
    ];
    const telemetryByStep = {
      workflow_step_1: { cost_usd: 0.35 },
      review_701_step_1: { cost_usd: 0.15 },
    };

    const result = buildTimelineGraph({
      task,
      steps,
      telemetryByStep,
      prDetails: { state: "merged" },
    });

    const nodeById = new Map(result.nodes.map((n) => [n.id, n]));
    expect(Array.from(nodeById.keys())).toEqual([
      START_NODE_ID,
      "worktree_created",
      "workflow_step_1",
      "workflow_step_1_notify",
      "workflow_step_2",
      "review_701_step_0",
      "review_701_step_1",
      "review_701_step_2",
      ARCHIVE_NODE_ID,
    ]);

    expect(nodeById.get(START_NODE_ID)?.type).toBe(TIMELINE_NODE_TYPE.START);
    expect(nodeById.get(START_NODE_ID)?.data.issueKey).toBe("SF-42");
    expect(nodeById.get(START_NODE_ID)?.data.issueSummary).toBe(
      "Add timeline graph start node",
    );
    expect(nodeById.get(START_NODE_ID)?.data.issueProvider).toBe("jira");
    expect(nodeById.get("worktree_created")?.type).toBe(
      TIMELINE_NODE_TYPE.STEP,
    );
    expect(nodeById.get("worktree_created")?.data.isWorktree).toBe(true);
    expect(nodeById.get("workflow_step_1")?.data.telemetry).toEqual({
      cost_usd: 0.35,
    });
    expect(nodeById.get("workflow_step_1_notify")?.type).toBe(
      TIMELINE_NODE_TYPE.SLACK_NOTIFICATION,
    );
    expect(nodeById.get("workflow_step_2")?.data.isPrStep).toBe(true);
    expect(nodeById.get("review_701_step_0")?.type).toBe(
      TIMELINE_NODE_TYPE.REVIEW_ENTRY,
    );
    expect(nodeById.get("review_701_step_1")?.type).toBe(
      TIMELINE_NODE_TYPE.REVIEW_STEP,
    );
    expect(nodeById.get("review_701_step_1")?.data.telemetry).toEqual({
      cost_usd: 0.15,
    });
    expect(nodeById.get(ARCHIVE_NODE_ID)?.type).toBe(
      TIMELINE_NODE_TYPE.ARCHIVE,
    );
    expect(nodeById.get(ARCHIVE_NODE_ID)?.data.isPrMerged).toBe(true);
    expect(nodeById.get(ARCHIVE_NODE_ID)?.data.isArchived).toBe(false);

    expect(result.edges.map((e) => [e.source, e.target, e.type])).toEqual([
      [START_NODE_ID, "worktree_created", TIMELINE_EDGE_TYPE.SEQUENCE],
      ["worktree_created", "workflow_step_1", TIMELINE_EDGE_TYPE.SEQUENCE],
      [
        "workflow_step_1",
        "workflow_step_1_notify",
        TIMELINE_EDGE_TYPE.NOTIFICATION,
      ],
      ["workflow_step_1", "workflow_step_2", TIMELINE_EDGE_TYPE.SEQUENCE],
      [
        "workflow_step_2",
        "review_701_step_0",
        TIMELINE_EDGE_TYPE.REVIEW_BRANCH,
      ],
      [
        "review_701_step_0",
        "review_701_step_1",
        TIMELINE_EDGE_TYPE.REVIEW_SEQUENCE,
      ],
      [
        "review_701_step_1",
        "review_701_step_2",
        TIMELINE_EDGE_TYPE.REVIEW_SEQUENCE,
      ],
      ["workflow_step_2", ARCHIVE_NODE_ID, TIMELINE_EDGE_TYPE.ARCHIVE],
    ]);

    expect(result.bounds.width).toBeGreaterThan(
      TIMELINE_GRAPH_LAYOUT.stepWidth,
    );
    expect(result.bounds.height).toBeGreaterThan(
      TIMELINE_GRAPH_LAYOUT.stepHeight,
    );
  });

  it("computes non-overlapping layout coordinates across main steps, sidekick notifications, and multiple review branches", () => {
    const steps = [
      {
        step_key: "workflow_step_1",
        step_type: "create_pull_request",
        title: "Create PR",
        status: "completed",
      },
      {
        step_key: "workflow_step_1_notify",
        step_type: "slack_notification",
        title: "Notify PR",
        status: "completed",
      },
      {
        step_key: "workflow_step_2",
        step_type: "script",
        title: "Post-PR check",
        status: "completed",
      },
      {
        step_key: "review_801_step_0",
        step_type: "pr_review",
        title: "PR Review 1",
        status: "completed",
        config_json: JSON.stringify({
          parent_step_key: "workflow_step_1",
          github_review_id: 801,
          submitted_at: "2026-12-01T10:01:00Z",
        }),
      },
      {
        step_key: "review_801_step_1",
        step_type: "ai_agent",
        title: "Fix 1",
        status: "completed",
      },
      {
        step_key: "review_802_step_0",
        step_type: "pr_review",
        title: "PR Review 2",
        status: "completed",
        config_json: JSON.stringify({
          parent_step_key: "workflow_step_1",
          github_review_id: 802,
          submitted_at: "2026-12-01T10:02:00Z",
        }),
      },
      {
        step_key: "review_802_step_1",
        step_type: "ai_agent",
        title: "Fix 2",
        status: "in_progress",
      },
    ];

    const { nodes } = buildTimelineGraph({ steps });
    const byId = new Map(nodes.map((n) => [n.id, n]));

    // Main spine shares mainX and advances monotonically downward
    const mainNodes = [
      byId.get("worktree_created")!,
      byId.get("workflow_step_1")!,
      byId.get("workflow_step_2")!,
    ];
    for (const n of mainNodes) {
      expect(n.position.x).toBe(TIMELINE_GRAPH_LAYOUT.mainX);
    }
    expect(mainNodes[0].position.y).toBeLessThan(mainNodes[1].position.y);
    expect(mainNodes[1].position.y).toBeLessThan(mainNodes[2].position.y);

    // Side items sit to the right of main spine
    const notifyNode = byId.get("workflow_step_1_notify")!;
    const r1Entry = byId.get("review_801_step_0")!;
    const r1Sub = byId.get("review_801_step_1")!;
    const r2Entry = byId.get("review_802_step_0")!;
    const r2Sub = byId.get("review_802_step_1")!;

    expect(notifyNode.position.x).toBe(
      TIMELINE_GRAPH_LAYOUT.stepWidth + TIMELINE_GRAPH_LAYOUT.horizontalGap,
    );
    expect(r1Entry.position.x).toBe(notifyNode.position.x);
    expect(r2Entry.position.x).toBe(notifyNode.position.x);

    // Within each review branch, nodes share y and advance horizontally
    expect(r1Entry.position.y).toBe(r1Sub.position.y);
    expect(r1Entry.position.x).toBeLessThan(r1Sub.position.x);
    expect(r2Entry.position.y).toBe(r2Sub.position.y);
    expect(r2Entry.position.x).toBeLessThan(r2Sub.position.x);

    // Second branch sits below first branch, and workflow_step_2 sits below second branch
    expect(r1Entry.position.y).toBeGreaterThan(
      notifyNode.position.y + notifyNode.height,
    );
    expect(r2Entry.position.y).toBeGreaterThan(
      r1Entry.position.y + r1Entry.height,
    );
    expect(byId.get("workflow_step_2")!.position.y).toBeGreaterThan(
      r2Entry.position.y + r2Entry.height,
    );

    // Exhaustive pairwise non-overlap check
    for (let i = 0; i < nodes.length; i += 1) {
      for (let j = i + 1; j < nodes.length; j += 1) {
        expect(rectsOverlap(nodes[i], nodes[j])).toBe(false);
      }
    }
  });

  it("maps deriveTimelineModel output directly via layoutTimelineGraph and supports custom layout overrides", () => {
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
    expect(graph.nodes[3].data.isArchived).toBe(true);
    expect(graph.edges.map((e) => e.type)).toEqual([
      TIMELINE_EDGE_TYPE.SEQUENCE,
      TIMELINE_EDGE_TYPE.SEQUENCE,
      TIMELINE_EDGE_TYPE.ARCHIVE,
    ]);
  });

  it("handles empty step arrays, missing optional fields, orphan review branches, and null/invalid inputs without throwing", () => {
    expect(() => buildTimelineGraph()).not.toThrow();
    expect(() => buildTimelineGraph(null)).not.toThrow();
    expect(() =>
      buildTimelineGraph("invalid" as unknown as BuildTimelineGraphParams),
    ).not.toThrow();
    expect(() =>
      buildTimelineGraph({
        task: null,
        steps: [],
        telemetryByStep: null,
        prDetails: null,
      }),
    ).not.toThrow();

    const emptyStepsGraph = buildTimelineGraph({ steps: [] });
    expect(emptyStepsGraph.nodes).toHaveLength(1);
    expect(emptyStepsGraph.nodes[0].id).toBe("worktree_created");
    expect(emptyStepsGraph.edges).toEqual([]);

    // Null / malformed model passed directly to layoutTimelineGraph
    expect(layoutTimelineGraph(null)).toEqual({
      nodes: [],
      edges: [],
      bounds: { width: 0, height: 0 },
    });
    expect(layoutTimelineGraph(undefined)).toEqual({
      nodes: [],
      edges: [],
      bounds: { width: 0, height: 0 },
    });
    expect(
      layoutTimelineGraph({ timelineSteps: [], showFinalArchiveStep: false }),
    ).toEqual({
      nodes: [],
      edges: [],
      bounds: { width: 0, height: 0 },
    });

    // Malformed entries and orphan review branch without a matching parent step
    const malformedGraph = layoutTimelineGraph({
      timelineSteps: [null as never, { title: "Missing key" }],
      slackNotifyByParent: { missing_parent: null as never },
      reviewBranchesByParent: {
        missing_parent: [
          null as never,
          { reviewId: 900, reviewStep: null } as never,
          {
            reviewId: 901,
            reviewStep: { step_key: "review_901_step_0", title: "Orphan" },
            steps: [null as never, { title: "Orphan child missing key" }],
          } as never,
        ],
      },
      showFinalArchiveStep: true,
    });
    const ids = malformedGraph.nodes.map((n) => n.id);
    expect(ids).toEqual([
      "step_0",
      "review_901_step_0",
      "review_901_step_1",
      ARCHIVE_NODE_ID,
    ]);

    // Every edge must reference existing source and target nodes (no dangling edges)
    const idSet = new Set(ids);
    for (const edge of malformedGraph.edges) {
      expect(idSet.has(edge.source)).toBe(true);
      expect(idSet.has(edge.target)).toBe(true);
    }

    // Duplicate step keys are deduplicated cleanly without collisions
    const duplicateGraph = layoutTimelineGraph({
      timelineSteps: [
        { step_key: "workflow_step_1", title: "First" },
        { step_key: "workflow_step_1", title: "Second" },
      ],
    });
    expect(duplicateGraph.nodes.map((n) => n.id)).toEqual([
      "workflow_step_1",
      "workflow_step_1__2",
    ]);
    expect(duplicateGraph.edges).toHaveLength(1);
    expect(duplicateGraph.edges[0].source).toBe("workflow_step_1");
    expect(duplicateGraph.edges[0].target).toBe("workflow_step_1__2");

    // Null or invalid options passed to layoutTimelineGraph do not throw
    expect(() =>
      layoutTimelineGraph({ timelineSteps: [{ step_key: "s1" }] }, null),
    ).not.toThrow();
    expect(() =>
      layoutTimelineGraph(
        { timelineSteps: [{ step_key: "s1" }] },
        "invalid" as unknown as LayoutTimelineGraphOptions,
      ),
    ).not.toThrow();

    // Invalid layout override numbers fall back to TIMELINE_GRAPH_LAYOUT defaults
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
    expect(invalidLayoutGraph.nodes[0].height).toBe(
      TIMELINE_GRAPH_LAYOUT.stepHeight,
    );

    // Malformed step entries passed to buildTimelineGraph do not throw
    expect(() =>
      buildTimelineGraph({
        steps: [null as never, undefined as never, "bad" as never, {}],
      }),
    ).not.toThrow();
  });

  it("assigns vertical and horizontal handles, directed markers, animation state, branch indices, and PR step extra height", () => {
    const task = {
      id: 9,
      worktree_name: "feat/xyflow",
      worktree_path: "/tmp/wt/9",
      pr_url: "https://github.com/acme/app/pull/99",
    };
    const steps = [
      {
        step_key: "workflow_step_1",
        step_type: "create_pull_request",
        title: "Create PR",
        status: "completed",
      },
      {
        step_key: "workflow_step_1_notify",
        step_type: "slack_notification",
        title: "Notify PR",
        status: "in_progress",
      },
      {
        step_key: "review_10_step_0",
        step_type: "pr_review",
        title: "PR Review 1",
        status: "completed",
        config_json: JSON.stringify({
          parent_step_key: "workflow_step_1",
          github_review_id: 10,
          submitted_at: "2026-12-01T10:01:00Z",
        }),
      },
      {
        step_key: "review_10_step_1",
        step_type: "ai_agent",
        title: "Fix review",
        status: "in_progress",
      },
      {
        step_key: "review_11_step_0",
        step_type: "pr_review",
        title: "PR Review 2",
        status: "completed",
        config_json: JSON.stringify({
          parent_step_key: "workflow_step_1",
          github_review_id: 11,
          submitted_at: "2026-12-01T10:02:00Z",
        }),
      },
    ];

    const { nodes, edges } = buildTimelineGraph({
      task,
      steps,
      prDetails: { state: "merged" },
      layout: TIMELINE_FLOW_LAYOUT,
    });

    const nodeById = new Map(nodes.map((n) => [n.id, n]));
    expect(nodeById.get("workflow_step_1")?.height).toBe(
      TIMELINE_FLOW_LAYOUT.stepHeight + TIMELINE_FLOW_LAYOUT.prStepExtraHeight,
    );
    expect(nodeById.get("review_10_step_0")?.data.branchIndex).toBe(0);
    expect(nodeById.get("review_10_step_1")?.data.branchIndex).toBe(0);
    expect(nodeById.get("review_11_step_0")?.data.branchIndex).toBe(1);

    const seqEdge = edges.find((e) => e.type === TIMELINE_EDGE_TYPE.SEQUENCE);
    expect(seqEdge?.sourceHandle).toBe(TIMELINE_HANDLE.BOTTOM);
    expect(seqEdge?.targetHandle).toBe(TIMELINE_HANDLE.TOP);
    expect(seqEdge?.markerEnd).toEqual(TIMELINE_EDGE_MARKER);
    expect(seqEdge?.animated).toBe(false);

    const archiveEdge = edges.find(
      (e) => e.type === TIMELINE_EDGE_TYPE.ARCHIVE,
    );
    expect(archiveEdge?.sourceHandle).toBe(TIMELINE_HANDLE.BOTTOM);
    expect(archiveEdge?.targetHandle).toBe(TIMELINE_HANDLE.TOP);

    const notifyEdge = edges.find(
      (e) => e.type === TIMELINE_EDGE_TYPE.NOTIFICATION,
    );
    expect(notifyEdge?.sourceHandle).toBe(TIMELINE_HANDLE.RIGHT);
    expect(notifyEdge?.targetHandle).toBe(TIMELINE_HANDLE.LEFT);
    expect(notifyEdge?.animated).toBe(true);

    const reviewBranchEdge = edges.find((e) => e.target === "review_10_step_0");
    expect(reviewBranchEdge?.sourceHandle).toBe(TIMELINE_HANDLE.RIGHT);
    expect(reviewBranchEdge?.targetHandle).toBe(TIMELINE_HANDLE.LEFT);
    expect(reviewBranchEdge?.animated).toBe(true);

    const reviewSeqEdge = edges.find((e) => e.target === "review_10_step_1");
    expect(reviewSeqEdge?.sourceHandle).toBe(TIMELINE_HANDLE.RIGHT);
    expect(reviewSeqEdge?.targetHandle).toBe(TIMELINE_HANDLE.LEFT);
    expect(reviewSeqEdge?.animated).toBe(true);
  });

  it("renders a manual trigger node only for PR steps with at least one manual sub-workflow and lays out executed manual branches", () => {
    const task = {
      id: 12,
      worktree_name: "feat/manual",
      worktree_path: "/tmp/wt/12",
      pr_url: "https://github.com/acme/app/pull/12",
    };

    const prWithoutManual = {
      step_key: "workflow_step_1",
      step_type: "create_pull_request",
      title: "Create PR",
      status: "completed",
      config_json: JSON.stringify({
        agent: "claude",
        manual_sub_workflows: [],
      }),
    };
    const graphWithout = buildTimelineGraph({
      task,
      steps: [prWithoutManual],
    });
    expect(
      graphWithout.nodes.some(
        (n) => n.type === TIMELINE_NODE_TYPE.MANUAL_TRIGGER,
      ),
    ).toBe(false);

    const prWithManual = {
      ...prWithoutManual,
      config_json: JSON.stringify({
        agent: "claude",
        manual_sub_workflows: [
          { id: "fix_lint", name: "Fix Lint", steps: [] },
          { id: "add_tests", name: "Add Tests", steps: [] },
        ],
      }),
    };
    const manualEntry = {
      step_key: "manual_1_step_0",
      step_type: "pr_manual",
      title: "Fix Lint",
      status: "completed",
      subtitle: "Fix eslint warnings",
      config_json: JSON.stringify({
        parent_step_key: "workflow_step_1",
        manual_run_id: 1,
        sub_workflow_id: "fix_lint",
        sub_workflow_name: "Fix Lint",
        prompt: "Fix eslint warnings",
      }),
    };
    const manualChild = {
      step_key: "manual_1_step_1",
      step_type: "ai_agent",
      title: "Apply Fix",
      status: "in_progress",
    };

    const graphWith = buildTimelineGraph({
      task,
      steps: [prWithManual, manualEntry, manualChild],
    });
    const triggerNode = graphWith.nodes.find(
      (n) => n.type === TIMELINE_NODE_TYPE.MANUAL_TRIGGER,
    );
    expect(triggerNode).toBeTruthy();
    expect(triggerNode?.data.parentStepKey).toBe("workflow_step_1");
    expect(triggerNode?.data.manualSubWorkflows).toHaveLength(2);
    expect(
      graphWith.edges.some(
        (e) =>
          e.source === "workflow_step_1" &&
          e.target === triggerNode?.id &&
          e.type === TIMELINE_EDGE_TYPE.MANUAL_TRIGGER,
      ),
    ).toBe(true);
    expect(graphWith.nodes.some((n) => n.id === "manual_1_step_0")).toBe(true);
    expect(graphWith.nodes.some((n) => n.id === "manual_1_step_1")).toBe(true);
  });

  it("lays out failure sub-workflow entry nodes with try counts and child steps", () => {
    const task = {
      id: 44,
      worktree_name: "feat/failure-loop",
      worktree_path: "/tmp/wt/44",
    };
    const steps = [
      {
        step_key: "workflow_step_1",
        step_type: "script",
        title: "Cargo test",
        status: "completed",
      },
      {
        step_key: "failure_workflow_step_1_step_0",
        step_type: "failure_sub_workflow",
        title: "Failure Sub-Workflow",
        status: "completed",
        config_json: JSON.stringify({
          parent_step_key: "workflow_step_1",
          try_count: 2,
          retry_limit: 3,
          script_output: "assertion failed at test_foo",
        }),
      },
      {
        step_key: "failure_workflow_step_1_step_1",
        step_type: "ai_agent",
        title: "Fix test_foo",
        status: "completed",
      },
    ];

    const graph = buildTimelineGraph({ task, steps });
    const entryNode = graph.nodes.find(
      (n) => n.type === TIMELINE_NODE_TYPE.FAILURE_ENTRY,
    );
    expect(entryNode).toBeTruthy();
    expect(entryNode?.id).toBe("failure_workflow_step_1_step_0");
    expect(entryNode?.data.tryCount).toBe(2);
    expect(entryNode?.data.retryLimit).toBe(3);

    const subNode = graph.nodes.find(
      (n) => n.id === "failure_workflow_step_1_step_1",
    );
    expect(subNode?.type).toBe(TIMELINE_NODE_TYPE.REVIEW_STEP);
    expect(subNode?.data.isFailureSubWorkflow).toBe(true);

    expect(
      graph.edges.some(
        (e) =>
          e.source === "workflow_step_1" &&
          e.target === "failure_workflow_step_1_step_0" &&
          e.type === TIMELINE_EDGE_TYPE.FAILURE_BRANCH,
      ),
    ).toBe(true);
    expect(
      graph.edges.some(
        (e) =>
          e.source === "failure_workflow_step_1_step_0" &&
          e.target === "failure_workflow_step_1_step_1" &&
          e.type === TIMELINE_EDGE_TYPE.FAILURE_SEQUENCE,
      ),
    ).toBe(true);

    // No overlapping nodes
    for (let i = 0; i < graph.nodes.length; i += 1) {
      for (let j = i + 1; j < graph.nodes.length; j += 1) {
        expect(rectsOverlap(graph.nodes[i], graph.nodes[j])).toBe(false);
      }
    }
  });

  it("renders standalone issue_update steps as main timeline nodes while preserving side-step issue_update nodes", () => {
    const task = {
      id: 15,
      worktree_name: "feat/issue",
      worktree_path: "/tmp/wt/15",
    };
    const steps = [
      {
        step_key: "workflow_step_1",
        step_type: "script",
        title: "Test",
        status: "completed",
      },
      {
        step_key: "workflow_step_1_issue_update",
        step_type: "issue_update",
        title: "Issue → In Progress",
        status: "completed",
        config_json: JSON.stringify({
          status: "In Progress",
          parent_step_key: "workflow_step_1",
        }),
      },
      {
        step_key: "workflow_step_2",
        step_type: "issue_update",
        title: "Issue → Done",
        status: "completed",
        subtitle: "Done",
        config_json: JSON.stringify({
          status: "Done",
          parent_step_key: "",
        }),
      },
    ];

    const graph = buildTimelineGraph({ task, steps });
    const mainStepNode = graph.nodes.find((n) => n.id === "workflow_step_2");
    expect(mainStepNode).toBeTruthy();
    expect(mainStepNode?.type).toBe(TIMELINE_NODE_TYPE.STEP);
    expect(mainStepNode?.position.x).toBe(TIMELINE_GRAPH_LAYOUT.mainX);

    const sidekickNode = graph.nodes.find(
      (n) => n.id === "workflow_step_1_issue_update",
    );
    expect(sidekickNode).toBeTruthy();
    expect(sidekickNode?.type).toBe(TIMELINE_NODE_TYPE.ISSUE_UPDATE);

    const seqEdge = graph.edges.find(
      (e) =>
        e.source === "workflow_step_1" &&
        e.target === "workflow_step_2" &&
        e.type === TIMELINE_EDGE_TYPE.SEQUENCE,
    );
    expect(seqEdge).toBeTruthy();
  });

  it("lays out conflict sub-workflow branches with conflict entry, sub-steps, and mergeability check edges", () => {
    const task = {
      id: 21,
      worktree_name: "feat/conflict",
      worktree_path: "/tmp/wt/21",
      pr_url: "https://github.com/acme/app/pull/21",
    };

    const steps = [
      {
        step_key: "workflow_step_1",
        step_type: "create_pull_request",
        title: "Create PR",
        status: "completed",
      },
      {
        step_key: "conflict_1_step_0",
        step_type: "pr_conflict",
        title: "Merge Conflict · deadbee",
        status: "completed",
        config_json: JSON.stringify({
          parent_step_key: "workflow_step_1",
          conflict_run_id: 1,
          head_sha: "deadbeef1234",
          base_branch: "main",
          pr_number: 21,
        }),
      },
      {
        step_key: "conflict_1_step_1",
        step_type: "ai_agent",
        title: "Resolve Conflicts",
        status: "completed",
      },
      {
        step_key: "conflict_1_step_2",
        step_type: "mergeability_check",
        title: "Check Mergeability",
        status: "completed",
      },
    ];

    const { nodes, edges } = buildTimelineGraph({
      task,
      steps,
      telemetryByStep: { conflict_1_step_1: { cost_usd: 0.15 } },
    });
    const nodeById = new Map(nodes.map((n) => [n.id, n]));

    expect(nodeById.get("conflict_1_step_0")?.type).toBe(
      TIMELINE_NODE_TYPE.CONFLICT_ENTRY,
    );
    expect(nodeById.get("conflict_1_step_1")?.type).toBe(
      TIMELINE_NODE_TYPE.REVIEW_STEP,
    );
    expect(nodeById.get("conflict_1_step_2")?.type).toBe(
      TIMELINE_NODE_TYPE.REVIEW_STEP,
    );
    expect(nodeById.get("conflict_1_step_2")?.data.step.step_type).toBe(
      "mergeability_check",
    );

    const branchEdge = edges.find((e) => e.target === "conflict_1_step_0");
    expect(branchEdge?.source).toBe("workflow_step_1");
    expect(branchEdge?.type).toBe(TIMELINE_EDGE_TYPE.CONFLICT_BRANCH);

    const seqEdge1 = edges.find((e) => e.target === "conflict_1_step_1");
    expect(seqEdge1?.source).toBe("conflict_1_step_0");
    expect(seqEdge1?.type).toBe(TIMELINE_EDGE_TYPE.CONFLICT_SEQUENCE);

    const seqEdge2 = edges.find((e) => e.target === "conflict_1_step_2");
    expect(seqEdge2?.source).toBe("conflict_1_step_1");
    expect(seqEdge2?.type).toBe(TIMELINE_EDGE_TYPE.CONFLICT_SEQUENCE);
  });

  it("lays out PR merged sub-workflow entry nodes and allowed child steps in order", () => {
    const task = {
      id: 49,
      worktree_name: "gh-149",
      pr_url: "https://github.com/acme/web/pull/149",
    };
    const steps = [
      {
        step_key: "workflow_step_1",
        step_type: "create_pull_request",
        title: "Create PR",
        status: "completed",
      },
      {
        step_key: "merged_1_step_0",
        step_type: "pr_merged",
        title: "PR Merged · #149",
        status: "completed",
        config_json: JSON.stringify({
          parent_step_key: "workflow_step_1",
          merged_run_id: 1,
          pr_url: "https://github.com/acme/web/pull/149",
          pr_number: 149,
          pr_title: "Add merged sub-workflow",
          base_branch: "main",
          head_branch: "gh-149",
          merged_at: "2026-12-13T12:00:00Z",
        }),
      },
      {
        step_key: "merged_1_step_1",
        step_type: "issue_update",
        title: "Close Issue",
        status: "completed",
        logs: "Updated #149 to Done",
      },
      {
        step_key: "merged_1_step_2",
        step_type: "slack_notification",
        title: "Notify Slack",
        status: "in_progress",
        logs: "Sending Slack notification...",
      },
      {
        step_key: "merged_1_step_3",
        step_type: "script",
        title: "Post-merge script",
        status: "pending",
      },
    ];

    const { nodes, edges } = buildTimelineGraph({ task, steps });
    const nodeById = new Map(nodes.map((n) => [n.id, n]));

    expect(nodeById.get("merged_1_step_0")?.type).toBe(
      TIMELINE_NODE_TYPE.MERGED_ENTRY,
    );
    expect(nodeById.get("merged_1_step_0")?.data.isInProgress).toBe(true);
    expect(nodeById.get("merged_1_step_1")?.data.step.step_type).toBe(
      "issue_update",
    );
    expect(nodeById.get("merged_1_step_2")?.data.step.step_type).toBe(
      "slack_notification",
    );
    expect(nodeById.get("merged_1_step_3")?.data.step.step_type).toBe("script");

    const branchEdge = edges.find((e) => e.target === "merged_1_step_0");
    expect(branchEdge?.source).toBe("workflow_step_1");
    expect(branchEdge?.type).toBe(TIMELINE_EDGE_TYPE.MERGED_BRANCH);
    expect(branchEdge?.animated).toBe(true);

    const seqEdge1 = edges.find((e) => e.target === "merged_1_step_1");
    expect(seqEdge1?.source).toBe("merged_1_step_0");
    expect(seqEdge1?.type).toBe(TIMELINE_EDGE_TYPE.MERGED_SEQUENCE);

    const seqEdge2 = edges.find((e) => e.target === "merged_1_step_2");
    expect(seqEdge2?.source).toBe("merged_1_step_1");
    expect(seqEdge2?.animated).toBe(true);
  });

  it("renders horizontal GitHub Action failure sub-workflow entry and child nodes with animated branch edges", () => {
    const task = {
      id: 88,
      worktree_name: "feat/action-failure-timeline",
      worktree_path: "/tmp/wt/88",
      created_at: "2026-12-15T10:00:00Z",
    };
    const steps = [
      {
        step_key: "workflow_step_1",
        step_type: "create_pull_request",
        title: "Create PR",
        status: "completed",
      },
      {
        step_key: "action_failure_1_step_0",
        step_type: "pr_action_failure",
        title: "CI Failed",
        status: "completed",
        config_json: JSON.stringify({
          parent_step_key: "workflow_step_1",
          github_run_id: 9012,
          workflow: "CI",
          workflow_path: ".github/workflows/ci.yml",
          status: "failed",
          step: "Run unit tests",
          logs: "Assertion failed",
        }),
      },
      {
        step_key: "action_failure_1_step_1",
        step_type: "ai_agent",
        title: "Fix CI",
        status: "in_progress",
      },
    ];

    const { nodes, edges } = buildTimelineGraph({ task, steps });
    const nodeById = new Map(nodes.map((n) => [n.id, n]));

    expect(nodeById.get("action_failure_1_step_0")?.type).toBe(
      TIMELINE_NODE_TYPE.ACTION_FAILURE_ENTRY,
    );
    expect(nodeById.get("action_failure_1_step_0")?.data.isInProgress).toBe(
      true,
    );
    expect(nodeById.get("action_failure_1_step_1")?.data.step.step_type).toBe(
      "ai_agent",
    );

    const branchEdge = edges.find(
      (e) => e.target === "action_failure_1_step_0",
    );
    expect(branchEdge?.source).toBe("workflow_step_1");
    expect(branchEdge?.type).toBe(TIMELINE_EDGE_TYPE.ACTION_FAILURE_BRANCH);
    expect(branchEdge?.animated).toBe(true);

    const seqEdge = edges.find((e) => e.target === "action_failure_1_step_1");
    expect(seqEdge?.source).toBe("action_failure_1_step_0");
    expect(seqEdge?.type).toBe(TIMELINE_EDGE_TYPE.ACTION_FAILURE_SEQUENCE);
    expect(seqEdge?.animated).toBe(true);
  });

  it("places the start node above the first step with layout metadata and a downward connecting edge", () => {
    const task = {
      id: 101,
      issue_provider: "github",
      issue_key: " #218 ",
      issue_summary: "  Add start node for input task  ",
      worktree_name: "feat/218-start-node",
      worktree_path: "/tmp/wt/218",
    };
    const steps = [
      {
        step_key: "worktree_created",
        step_type: "worktree",
        title: "Worktree created",
        status: "in_progress",
      },
      {
        step_key: "workflow_step_1",
        step_type: "ai_agent",
        title: "Implement start node",
        status: "pending",
      },
    ];

    const { nodes, edges } = buildTimelineGraph({
      task,
      steps,
      layout: TIMELINE_FLOW_LAYOUT,
    });

    const startNode = nodes.find((n) => n.id === START_NODE_ID);
    const firstStepNode = nodes.find((n) => n.id === "worktree_created");
    expect(startNode).toBeTruthy();
    expect(firstStepNode).toBeTruthy();

    expect(startNode?.type).toBe(TIMELINE_NODE_TYPE.START);
    expect(startNode?.position).toEqual({
      x: TIMELINE_FLOW_LAYOUT.mainX,
      y: TIMELINE_FLOW_LAYOUT.startY,
    });
    expect(startNode?.width).toBe(TIMELINE_FLOW_LAYOUT.startWidth);
    expect(startNode?.height).toBe(TIMELINE_FLOW_LAYOUT.startHeight);
    expect(startNode?.data).toEqual({
      task,
      issueKey: "#218",
      issueSummary: "Add start node for input task",
      issueProvider: "github",
    });

    expect(firstStepNode?.position).toEqual({
      x: TIMELINE_FLOW_LAYOUT.mainX,
      y:
        TIMELINE_FLOW_LAYOUT.startY +
        TIMELINE_FLOW_LAYOUT.startHeight +
        TIMELINE_FLOW_LAYOUT.verticalGap,
    });
    expect(startNode!.position.y + startNode!.height).toBeLessThan(
      firstStepNode!.position.y,
    );

    const startEdge = edges.find(
      (e) => e.source === START_NODE_ID && e.target === "worktree_created",
    );
    expect(startEdge).toBeTruthy();
    expect(startEdge?.sourceHandle).toBe(TIMELINE_HANDLE.BOTTOM);
    expect(startEdge?.targetHandle).toBe(TIMELINE_HANDLE.TOP);
    expect(startEdge?.type).toBe(TIMELINE_EDGE_TYPE.SEQUENCE);
    expect(startEdge?.animated).toBe(true);
    expect(startEdge?.markerEnd).toEqual(TIMELINE_EDGE_MARKER);

    for (let i = 0; i < nodes.length; i += 1) {
      for (let j = i + 1; j < nodes.length; j += 1) {
        expect(rectsOverlap(nodes[i], nodes[j])).toBe(false);
      }
    }
  });
});
