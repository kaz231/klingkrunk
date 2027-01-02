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
    await expect(app.timeline.loopGroupRetryButton(0)).toHaveCount(0);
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
    await expect(app.timeline.loopGroupRetryButton(0)).toBeVisible();
    await expect(app.timeline.retryFromHereButton).toHaveCount(0);
    await expect(app.timeline.endNodes).toHaveCount(0);
    await expect(
      app.timeline.workflowDurationPill.filter({
        hasText: /Duration\s+1m\s+·\s+Failed/,
      }),
    ).toBeVisible();
  });

  test("retries a failed loop group from the timeline header and updates to exited when completed", async ({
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
        subtitle: "feat/retry-loop",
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
        subtitle: "Failed at iteration 1 of 2",
        logs: "[Iteration 1/2] Inner node failed without matching handler.\n",
        config_json: null,
        started_at: "2026-12-20T10:00:02Z",
        completed_at: "2026-12-20T10:00:30Z",
        created_at: "2026-12-20T10:00:02Z",
      },
      {
        id: 13,
        task_id: 1,
        step_key: "workflow_step_1",
        step_type: "script",
        title: "Run Suite",
        status: "failed",
        logs: "Test failed\n",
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
        status: "failed",
        logs: "Fix interrupted\n",
        started_at: "2026-12-20T10:00:16Z",
        completed_at: "2026-12-20T10:00:30Z",
        created_at: "2026-12-20T10:00:16Z",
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

    await expect(app.timeline.loopGroupExitStatus(0)).toHaveText("Failed");
    await expect(app.timeline.loopGroupRetryButton(0)).toBeVisible();

    await app.timeline.loopGroupRetryButton(0).click();

    await expect
      .poll(async () => (await app.getCalls("retry_task_workflow")).length)
      .toBe(1);
    expect((await app.getCalls("retry_task_workflow"))[0].args).toEqual({
      taskId: 1,
      stepKey: "loop_group_ci_loop",
    });

    await expect(app.timeline.loopGroupExitStatus(0)).toHaveText("Running");
    await expect(app.timeline.loopGroupRetryButton(0)).toHaveCount(0);

    // Emit completion of the retried loop attempt from iteration 1
    await app.emitEvent("task-step-updated", {
      task_id: 1,
      step: {
        id: 15,
        task_id: 1,
        step_key: "workflow_step_3",
        step_type: "script",
        title: "Run Suite",
        status: "completed",
        subtitle: "pnpm test",
        logs: "All tests passed.\n",
        config_json: null,
        started_at: "2026-12-20T10:01:01Z",
        completed_at: "2026-12-20T10:01:15Z",
        created_at: "2026-12-20T10:01:01Z",
      },
    });
    await app.emitEvent("task-step-updated", {
      task_id: 1,
      step: {
        id: 16,
        task_id: 1,
        step_key: "loop_group_ci_loop_2",
        step_type: "loop_group",
        title: "CI Retry Loop",
        status: "completed",
        subtitle: "Exited at iteration 1 of 2",
        logs: "[Iteration 1/2] Entering 'test'\n[Iteration 1/2] Exit edge fired; loop group completed.\n",
        config_json: null,
        started_at: "2026-12-20T10:01:00Z",
        completed_at: "2026-12-20T10:01:15Z",
        created_at: "2026-12-20T10:01:00Z",
      },
    });

    await expect(app.timeline.loopGroupExitStatus(0)).toHaveText("Exited");
    await expect(app.timeline.loopGroupRetryButton(0)).toHaveCount(0);
    await expect(app.timeline.endNode("end_ok")).toBeVisible();
    await expect(
      app.timeline.workflowDurationPill.filter({
        hasText: /·\s+Completed/,
      }),
    ).toBeVisible();
  });

  test("renders edge labels on top layer above intersecting edge paths and step cards while preserving PR click actions, hover, pan, and zoom", async ({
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
            { node_key: "check", node_type: "script", label: "Pre-check" },
            {
              node_key: "fallback",
              node_type: "ai_agent",
              label: "Fallback Fix",
            },
            {
              node_key: "pr",
              node_type: "create_pull_request",
              label: "Open PR",
            },
            {
              node_key: "address_review",
              node_type: "ai_agent",
              label: "Address PR Review",
            },
            { node_key: "end_ok", node_type: "end", label: "Done" },
          ],
          edges: [
            {
              source_node_key: "start",
              event: "completed",
              target_node_key: "check",
            },
            {
              source_node_key: "check",
              event: "completed",
              target_node_key: "fallback",
            },
            {
              source_node_key: "check",
              event: "completed",
              target_node_key: "pr",
            },
            {
              source_node_key: "fallback",
              event: "completed",
              target_node_key: "pr",
            },
            {
              source_node_key: "pr",
              event: "completed",
              target_node_key: "end_ok",
            },
            {
              source_node_key: "pr",
              event: "code_review_assigned",
              target_node_key: "address_review",
            },
          ],
          loop_groups: [],
        },
        node_step_keys: {
          check: "workflow_step_1",
          fallback: "workflow_step_2",
          pr: "workflow_step_3",
        },
        step_node_keys: {
          workflow_step_1: "check",
          workflow_step_2: "fallback",
          workflow_step_3: "pr",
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
        subtitle: "feat/edge-label-stacking",
        logs: "",
        config_json: null,
        started_at: "2026-12-20T10:00:00Z",
        completed_at: "2026-12-20T10:00:01Z",
        created_at: "2026-12-20T10:00:00Z",
      },
      graphStep,
      {
        id: 101,
        task_id: 1,
        step_key: "workflow_step_1",
        step_type: "script",
        title: "Pre-check",
        status: "completed",
        subtitle: "pnpm check",
        logs: "Pre-check completed\n",
        config_json: null,
        started_at: "2026-12-20T10:00:02Z",
        completed_at: "2026-12-20T10:00:10Z",
        created_at: "2026-12-20T10:00:02Z",
      },
      {
        id: 102,
        task_id: 1,
        step_key: "workflow_step_2",
        step_type: "ai_agent",
        title: "Fallback Fix",
        status: "completed",
        subtitle: "Claude Code",
        logs: "Fallback step\n",
        config_json: null,
        started_at: "2026-12-20T10:00:11Z",
        completed_at: "2026-12-20T10:00:20Z",
        created_at: "2026-12-20T10:00:11Z",
      },
      {
        id: 103,
        task_id: 1,
        step_key: "workflow_step_3",
        step_type: "create_pull_request",
        title: "Open PR",
        status: "completed",
        subtitle: "https://github.com/acme/web/pull/99",
        logs: "PR opened\n",
        config_json: null,
        started_at: "2026-12-20T10:00:21Z",
        completed_at: "2026-12-20T10:00:30Z",
        created_at: "2026-12-20T10:00:21Z",
      },
      {
        id: 104,
        task_id: 1,
        step_key: "review_101_step_0",
        step_type: "pr_review",
        title: "PR Review · @alice",
        status: "completed",
        subtitle: "1 comment · request changes",
        logs: "Please add unit tests.\n",
        config_json: JSON.stringify({
          parent_step_key: "workflow_step_3",
          github_review_id: 101,
          review_type: "request_changes",
          reviewer_login: "alice",
          review_body: "Please add unit tests.",
          comments: [],
          comment_count: 1,
          submitted_at: "2026-12-20T10:01:00Z",
        }),
        started_at: "2026-12-20T10:01:00Z",
        completed_at: "2026-12-20T10:01:00Z",
        created_at: "2026-12-20T10:01:00Z",
      },
      {
        id: 105,
        task_id: 1,
        step_key: "review_101_step_1",
        step_type: "ai_agent",
        title: "Address PR Review",
        status: "completed",
        subtitle: "Claude Code",
        logs: "Added unit tests.\n",
        config_json: null,
        started_at: "2026-12-20T10:01:05Z",
        completed_at: "2026-12-20T10:01:40Z",
        created_at: "2026-12-20T10:01:05Z",
      },
    ];

    await app.boot(
      createPopulatedSeed({
        tasks: [
          createTask({
            id: 1,
            pr_url: "https://github.com/acme/web/pull/99",
          }),
        ],
        stepsByTask: { 1: steps },
        telemetryByTask: { 1: [] },
      }),
    );

    // .svelte-flow__edge-labels renders on top of all nodes and edges with pointer-events: none
    const stacking = await app.timeline.readEdgeLabelsStackingInfo();
    expect(stacking).toBeTruthy();
    expect(stacking.edgeLabelsPointerEvents).toBe("none");
    expect(stacking.edgeLabelsZIndex).toBeGreaterThan(stacking.maxNodeZIndex);
    expect(stacking.edgeLabelsZIndex).toBeGreaterThan(stacking.maxEdgeZIndex);

    // Hovering Pre-check reveals the skip-layer Completed edge label routed around Fallback Fix step card
    await app.timeline.hoverStepByKey("workflow_step_1");
    const skipEdgeLabel = app.timeline.edgeLabelFor(
      "workflow_step_1",
      "workflow_step_3",
    );
    await expect(skipEdgeLabel).toBeVisible();
    await expect(skipEdgeLabel).toHaveText("Completed");
    await expect(skipEdgeLabel).toHaveAttribute(
      "data-edge-highlighted",
      "true",
    );

    const skipLabelBox = await skipEdgeLabel.boundingBox();
    const midStepBox = await app.timeline
      .stepByKey("workflow_step_2")
      .boundingBox();
    expect(skipLabelBox).toBeTruthy();
    expect(midStepBox).toBeTruthy();
    const skipCenterX = skipLabelBox.x + skipLabelBox.width / 2;
    const skipCenterY = skipLabelBox.y + skipLabelBox.height / 2;
    const overlapsMidCard =
      skipCenterX >= midStepBox.x &&
      skipCenterX <= midStepBox.x + midStepBox.width &&
      skipCenterY >= midStepBox.y &&
      skipCenterY <= midStepBox.y + midStepBox.height;
    expect(overlapsMidCard).toBe(false);

    const skipEdgePathD = await app.timeline
      .edgePathFor("workflow_step_1", "workflow_step_3")
      .locator(".svelte-flow__edge-path")
      .getAttribute("d");
    expect(skipEdgePathD).toMatch(/^M /);
    expect(skipEdgePathD).toContain(" Q ");

    // The edge label remains topmost in hit-testing
    expect(
      await app.timeline.isEdgeLabelTopmostAtCenter(
        "workflow_step_1",
        "workflow_step_3",
      ),
    ).toBe(true);

    await app.timeline.clearCanvasHover();
    await expect(app.timeline.edgeLabels).toHaveCount(0);

    // Hovering PR step reveals PR event edge label above nodes/edges, preserves highlight, and click opens review drawer
    await app.timeline.hoverStepByKey("workflow_step_3");
    const prEdgeLabel = app.timeline.edgeLabelFor(
      "workflow_step_3",
      "review_101_step_1",
    );
    await expect(prEdgeLabel).toBeVisible();
    await expect(prEdgeLabel).toHaveText("Code review");
    await expect(prEdgeLabel).toHaveAttribute("data-edge-highlighted", "true");
    expect(
      await app.timeline.isEdgeLabelTopmostAtCenter(
        "workflow_step_3",
        "review_101_step_1",
      ),
    ).toBe(true);

    await prEdgeLabel.hover();
    await expect(
      app.timeline.edgePathFor("workflow_step_3", "review_101_step_1"),
    ).toHaveAttribute("data-edge-highlighted", "true");

    await app.timeline.clickEdgeLabel("workflow_step_3", "review_101_step_1");
    await expect(app.drawer.prReview.root).toBeVisible();
    await expect(app.drawer.prReview.body).toContainText(
      "Please add unit tests.",
    );
    await app.timeline.waitForLayoutSettled();

    // .svelte-flow__edge-labels does not block canvas zoom or pan
    const initialTransform = await app.timeline.readViewportTransform();
    await app.timeline.zoomInButton.click();
    await expect
      .poll(async () => (await app.timeline.readViewportTransform()).scale)
      .toBeGreaterThan(initialTransform.scale);

    const zoomedInTransform = await app.timeline.readViewportTransform();
    await app.timeline.zoomOutButton.click();
    await expect
      .poll(async () => (await app.timeline.readViewportTransform()).scale)
      .toBeLessThan(zoomedInTransform.scale);

    const beforePan = await app.timeline.readViewportTransform();
    await app.timeline.panCanvas(100, 60);
    await expect
      .poll(async () => (await app.timeline.readViewportTransform()).x)
      .toBeGreaterThan(beforePan.x + 20);
  });
});
