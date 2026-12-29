import {
  createPopulatedSeed,
  createTask,
  expect,
  test,
} from "./helpers/fixtures.js";

test.describe("Unified Workflow Graph & Loop Iterations Timeline", () => {
  test("renders loop group retries, per-attempt node runs, multi-branch fan-out, event-labeled edges, and reached end nodes", async ({
    app,
  }) => {
    const graphStep = {
      id: 100,
      task_id: 1,
      step_key: "workflow_graph",
      step_type: "workflow_graph",
      title: "Workflow Graph",
      status: "completed",
      subtitle: null,
      logs: "",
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
              label: "Fix failing test",
              loop_group_key: "fix_loop",
            },
            {
              node_key: "branch_a",
              node_type: "script",
              label: "Build Release",
            },
            {
              node_key: "branch_b",
              node_type: "ai_agent",
              label: "Security Review",
            },
            { node_key: "end_a", node_type: "end", label: "Release Built" },
            { node_key: "end_b", node_type: "end", label: "Audit Passed" },
            { node_key: "end_unused", node_type: "end", label: "Unused End" },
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
              target_node_key: "branch_a",
            },
            {
              source_node_key: "test",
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
            {
              source_node_key: "branch_a",
              event: "failed",
              target_node_key: "end_unused",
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
          branch_a: "workflow_step_4",
          branch_b: "workflow_step_5",
        },
        step_node_keys: {
          workflow_step_1: "test",
          workflow_step_2: "fix",
          workflow_step_3: "test",
          workflow_step_4: "branch_a",
          workflow_step_5: "branch_b",
        },
      }),
      started_at: "2026-12-20T10:00:00Z",
      completed_at: "2026-12-20T10:00:00Z",
      created_at: "2026-12-20T10:00:00Z",
    };

    const steps = [
      {
        id: 10,
        task_id: 1,
        step_key: "worktree_created",
        step_type: "worktree",
        title: "Worktree created",
        status: "completed",
        subtitle: "feat/unified-timeline",
        logs: "",
        config_json: null,
        started_at: "2026-12-20T10:00:00Z",
        completed_at: "2026-12-20T10:00:02Z",
        created_at: "2026-12-20T10:00:00Z",
      },
      graphStep,
      {
        id: 101,
        task_id: 1,
        step_key: "loop_group_fix_loop",
        step_type: "loop_group",
        title: "Fix Loop",
        status: "completed",
        subtitle: "Exited at iteration 2 of 3",
        logs: "[Iteration 1/3] Entering 'test'\n[Iteration 2/3] Entering 'test'\n[Iteration 2/3] Exit edge fired; loop group completed.\n",
        config_json: null,
        started_at: "2026-12-20T10:00:05Z",
        completed_at: "2026-12-20T10:01:20Z",
        created_at: "2026-12-20T10:00:05Z",
      },
      {
        id: 102,
        task_id: 1,
        step_key: "workflow_step_1",
        step_type: "script",
        title: "Cargo test",
        status: "failed",
        subtitle: "cargo test",
        logs: "Attempt 1 failed: test_auth assertion\n",
        config_json: null,
        started_at: "2026-12-20T10:00:06Z",
        completed_at: "2026-12-20T10:00:20Z",
        created_at: "2026-12-20T10:00:06Z",
      },
      {
        id: 103,
        task_id: 1,
        step_key: "workflow_step_2",
        step_type: "ai_agent",
        title: "Fix failing test",
        status: "completed",
        subtitle: "Claude Code",
        logs: "Updated auth assertion.\n",
        config_json: null,
        started_at: "2026-12-20T10:00:21Z",
        completed_at: "2026-12-20T10:01:00Z",
        created_at: "2026-12-20T10:00:21Z",
      },
      {
        id: 104,
        task_id: 1,
        step_key: "workflow_step_3",
        step_type: "script",
        title: "Cargo test",
        status: "completed",
        subtitle: "cargo test",
        logs: "Attempt 2 passed: all tests ok.\n",
        config_json: null,
        started_at: "2026-12-20T10:01:01Z",
        completed_at: "2026-12-20T10:01:20Z",
        created_at: "2026-12-20T10:01:01Z",
      },
      {
        id: 105,
        task_id: 1,
        step_key: "workflow_step_4",
        step_type: "script",
        title: "Build Release",
        status: "completed",
        subtitle: "cargo build --release",
        logs: "Release binary compiled.\n",
        config_json: null,
        started_at: "2026-12-20T10:01:21Z",
        completed_at: "2026-12-20T10:01:40Z",
        created_at: "2026-12-20T10:01:21Z",
      },
      {
        id: 106,
        task_id: 1,
        step_key: "workflow_step_5",
        step_type: "ai_agent",
        title: "Security Review",
        status: "completed",
        subtitle: "Claude Code",
        logs: "No security issues detected.\n",
        config_json: null,
        started_at: "2026-12-20T10:01:21Z",
        completed_at: "2026-12-20T10:01:45Z",
        created_at: "2026-12-20T10:01:21Z",
      },
    ];

    const seed = createPopulatedSeed({
      tasks: [createTask({ id: 1, pr_url: null })],
      stepsByTask: { 1: steps },
      telemetryByTask: {
        1: [
          {
            id: 201,
            task_id: 1,
            step_key: "workflow_step_2",
            claude_session_id: "sess-fix-1",
            cost_usd: 0.18,
            skills: [],
            mcp_used: false,
            base_commit: "abc123",
            diff_snapshot: "",
            updated_at: "2026-12-20T10:01:00Z",
            created_at: "2026-12-20T10:00:21Z",
          },
          {
            id: 202,
            task_id: 1,
            step_key: "workflow_step_5",
            claude_session_id: "sess-sec-1",
            cost_usd: 0.12,
            skills: [],
            mcp_used: false,
            base_commit: "abc123",
            diff_snapshot: "",
            updated_at: "2026-12-20T10:01:45Z",
            created_at: "2026-12-20T10:01:21Z",
          },
        ],
      },
      prDetailsByTask: {},
      prDetailsByUrl: {},
    });

    await app.boot(seed);

    // Manual sub-workflow trigger UI is completely absent
    await expect(
      app.page.getByTestId("timeline-manual-trigger-node"),
    ).toHaveCount(0);
    await expect(
      app.page.getByTestId("timeline-manual-trigger-button"),
    ).toHaveCount(0);

    // Handled retry loop succeeded, so workflow summary shows Completed (not Failed)
    await expect(
      app.timeline.workflowDurationPill.filter({
        hasText: /Duration\s+1m 40s\s+·\s+Completed/,
      }),
    ).toBeVisible();

    // Loop group container displays label, iteration count, exit status, and cost
    await expect(app.timeline.loopGroups).toHaveCount(1);
    await expect(app.timeline.loopGroup(0)).toContainText("Fix Loop");
    await expect(app.timeline.loopGroupIterationCount(0)).toHaveText(
      "2 / 3 iterations",
    );
    await expect(app.timeline.loopGroupExitStatus(0)).toHaveText("Exited");
    await expect(app.timeline.loopGroup(0)).toContainText("$0.18");

    // Per-attempt step cards sit inside the loop group with attempt badges
    await expect(app.timeline.stepAttemptBadge("workflow_step_1")).toHaveText(
      "Attempt 1",
    );
    await expect(app.timeline.stepAttemptBadge("workflow_step_2")).toHaveText(
      "Attempt 1",
    );
    await expect(app.timeline.stepAttemptBadge("workflow_step_3")).toHaveText(
      "Attempt 2",
    );

    const loopBox = await app.timeline.loopGroup(0).boundingBox();
    const try1TestBox = await app.timeline
      .stepByKey("workflow_step_1")
      .boundingBox();
    const try1FixBox = await app.timeline
      .stepByKey("workflow_step_2")
      .boundingBox();
    const try2TestBox = await app.timeline
      .stepByKey("workflow_step_3")
      .boundingBox();
    expect(loopBox).toBeTruthy();
    expect(try1TestBox).toBeTruthy();
    expect(try1FixBox).toBeTruthy();
    expect(try2TestBox).toBeTruthy();
    expect(try1TestBox.y).toBeLessThan(try1FixBox.y);
    expect(try2TestBox.x).toBeGreaterThan(try1TestBox.x + try1TestBox.width);
    expect(try1TestBox.x).toBeGreaterThanOrEqual(loopBox.x);
    expect(try2TestBox.x + try2TestBox.width).toBeLessThanOrEqual(
      loopBox.x + loopBox.width + 1,
    );

    // Multi-branch fan-out from workflow_step_3 lays out branch_a and branch_b side by side
    const branchABox = await app.timeline
      .stepByKey("workflow_step_4")
      .boundingBox();
    const branchBBox = await app.timeline
      .stepByKey("workflow_step_5")
      .boundingBox();
    expect(branchABox).toBeTruthy();
    expect(branchBBox).toBeTruthy();
    expect(Math.abs(branchABox.y - branchBBox.y)).toBeLessThan(10);
    expect(branchABox.x).toBeLessThan(branchBBox.x);

    // Event-labeled edges are hidden by default until hovering an edge or connected node
    await expect(app.timeline.edgeLabels).toHaveCount(0);
    await expect(app.timeline.highlightedEdgePaths()).toHaveCount(0);

    // Hovering a connected node reveals and highlights connected edges (Completed + Failed)
    await app.timeline.hoverStepByKey("workflow_step_1");
    await expect(
      app.timeline.edgeLabels.filter({ hasText: "Failed" }),
    ).toHaveCount(1);
    await expect(
      app.timeline.edgeLabels.filter({ hasText: "Completed" }).first(),
    ).toBeVisible();
    await expect(app.timeline.highlightedEdgeLabels()).toHaveCount(2);
    await expect(app.timeline.highlightedEdgePaths()).toHaveCount(2);

    // Leaving connected node hides labels and clears highlight
    await app.timeline.clearCanvasHover();
    await expect(app.timeline.edgeLabels).toHaveCount(0);
    await expect(app.timeline.highlightedEdgePaths()).toHaveCount(0);

    // Hovering an edge path reveals and highlights it, and moving onto the label keeps it visible
    const failedEdgePath = app.timeline.edgePathByEvent("failed").first();
    await app.timeline.hoverEdgePath(failedEdgePath);
    const failedEdgeLabel = app.timeline.edgeLabels.filter({
      hasText: "Failed",
    });
    await expect(failedEdgeLabel).toHaveCount(1);
    await expect(failedEdgeLabel).toBeVisible();
    await expect(failedEdgePath).toHaveAttribute(
      "data-edge-highlighted",
      "true",
    );

    await failedEdgeLabel.hover();
    await expect(failedEdgeLabel).toBeVisible();
    await expect(failedEdgePath).toHaveAttribute(
      "data-edge-highlighted",
      "true",
    );

    // Leaving the edge label within the canvas hides the label and clears highlight
    await app.timeline.controls.hover();
    await expect(app.timeline.edgeLabels).toHaveCount(0);
    await expect(app.timeline.highlightedEdgePaths()).toHaveCount(0);

    // Only reached end nodes are displayed (end_a and end_b, not end_unused)
    await expect(app.timeline.endNodes).toHaveCount(2);
    await expect(app.timeline.endNode("end_a")).toContainText("Release Built");
    await expect(app.timeline.endNode("end_a")).toContainText("Reached");
    await expect(app.timeline.endNode("end_b")).toContainText("Audit Passed");
    await expect(app.timeline.endNode("end_b")).toContainText("Reached");
    await expect(app.timeline.endNode("end_unused")).toHaveCount(0);

    // Clicking the loop group header opens aggregated loop logs; clicking Attempt 1 opens Attempt 1 logs
    await app.timeline.loopGroupHeader(0).click();
    await expect(app.drawer.logs.root).toBeVisible();
    await expect(app.drawer.logs.output).toContainText(
      "[Iteration 2/3] Exit edge fired",
    );

    await app.timeline.stepByKey("workflow_step_1").click();
    await expect(app.drawer.logs.output).toContainText(
      "Attempt 1 failed: test_auth assertion",
    );

    await app.timeline.stepByKey("workflow_step_3").click();
    await expect(app.drawer.logs.output).toContainText(
      "Attempt 2 passed: all tests ok.",
    );
  });

  test("renders loop limit expiry state without reached end nodes", async ({
    app,
  }) => {
    const steps = [
      {
        id: 10,
        task_id: 1,
        step_key: "worktree_created",
        step_type: "worktree",
        title: "Worktree created",
        status: "completed",
        subtitle: "feat/loop-expired",
        logs: "",
        config_json: null,
        started_at: "2026-12-20T10:00:00Z",
        completed_at: "2026-12-20T10:00:01Z",
        created_at: "2026-12-20T10:00:00Z",
      },
      {
        id: 11,
        task_id: 1,
        step_key: "workflow_graph",
        step_type: "workflow_graph",
        title: "Workflow Graph",
        status: "completed",
        subtitle: null,
        logs: "",
        config_json: JSON.stringify({
          graph: {
            nodes: [
              { node_key: "start", node_type: "start" },
              {
                node_key: "test",
                node_type: "script",
                label: "Run Suite",
                loop_group_key: "ci_loop",
              },
              {
                node_key: "fix",
                node_type: "ai_agent",
                label: "Patch Code",
                loop_group_key: "ci_loop",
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
                target_node_key: "end_ok",
              },
            ],
            loop_groups: [
              {
                group_key: "ci_loop",
                label: "CI Retry Loop",
                iteration_limit: 2,
                entry_node_key: "test",
              },
            ],
          },
          node_step_keys: {},
          step_node_keys: {
            workflow_step_1: "test",
            workflow_step_2: "fix",
            workflow_step_3: "test",
            workflow_step_4: "fix",
          },
        }),
        started_at: "2026-12-20T10:00:01Z",
        completed_at: "2026-12-20T10:00:01Z",
        created_at: "2026-12-20T10:00:01Z",
      },
      {
        id: 12,
        task_id: 1,
        step_key: "loop_group_ci_loop",
        step_type: "loop_group",
        title: "CI Retry Loop",
        status: "failed",
        subtitle: "Iteration limit (2) expired",
        logs: "[Iteration 2/2] Iteration limit expired.\n",
        config_json: null,
        started_at: "2026-12-20T10:00:02Z",
        completed_at: "2026-12-20T10:01:02Z",
        created_at: "2026-12-20T10:00:02Z",
      },
      {
        id: 13,
        task_id: 1,
        step_key: "workflow_step_1",
        step_type: "script",
        title: "Run Suite",
        status: "failed",
        started_at: "2026-12-20T10:00:03Z",
        completed_at: "2026-12-20T10:00:15Z",
        created_at: "2026-12-20T10:00:03Z",
      },
      {
        id: 14,
        task_id: 1,
        step_key: "workflow_step_2",
        step_type: "ai_agent",
        title: "Patch Code",
        status: "completed",
        started_at: "2026-12-20T10:00:16Z",
        completed_at: "2026-12-20T10:00:30Z",
        created_at: "2026-12-20T10:00:16Z",
      },
      {
        id: 15,
        task_id: 1,
        step_key: "workflow_step_3",
        step_type: "script",
        title: "Run Suite",
        status: "failed",
        started_at: "2026-12-20T10:00:31Z",
        completed_at: "2026-12-20T10:00:45Z",
        created_at: "2026-12-20T10:00:31Z",
      },
      {
        id: 16,
        task_id: 1,
        step_key: "workflow_step_4",
        step_type: "ai_agent",
        title: "Patch Code",
        status: "completed",
        started_at: "2026-12-20T10:00:46Z",
        completed_at: "2026-12-20T10:01:02Z",
        created_at: "2026-12-20T10:00:46Z",
      },
    ];

    await app.boot(
      createPopulatedSeed({
        tasks: [createTask({ id: 1, pr_url: null })],
        stepsByTask: { 1: steps },
        telemetryByTask: { 1: [] },
        prDetailsByTask: {},
        prDetailsByUrl: {},
      }),
    );

    await expect(app.timeline.loopGroupIterationCount(0)).toHaveText(
      "2 / 2 iterations",
    );
    await expect(app.timeline.loopGroupExitStatus(0)).toHaveText(
      "Limit expired",
    );
    await expect(app.timeline.endNodes).toHaveCount(0);
    await expect(
      app.timeline.workflowDurationPill.filter({
        hasText: /Duration\s+1m\s+·\s+Failed/,
      }),
    ).toBeVisible();
  });
});
