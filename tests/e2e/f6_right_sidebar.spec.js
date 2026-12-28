import {
  createCommitPushStep,
  createPopulatedSeed,
  createPrDetails,
  createTask,
  createTaskSteps,
  createTelemetry,
  createUnifiedDiff,
  expect,
  test,
} from "./helpers/fixtures.js";

test.describe("Tier 1 — F6 Right Sidebar Drawer Core Flows", () => {
  test("T1.2 Mode 2 (logs): step log stream, live append, and Slack notification metadata", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed());

    const step1Card = app.timeline.stepCard("Implement ticket");
    await expect(step1Card).toHaveAttribute("aria-pressed", "false");
    await app.timeline.openStepLogs("Implement ticket");

    const drawer = app.drawer.logs;
    await expect(drawer.root).toBeVisible();
    await expect(step1Card).toHaveAttribute("aria-pressed", "true");
    await expect(step1Card).not.toContainText(/View(ing)? logs/);
    await expect(drawer.root).toContainText("Implement ticket");
    await expect(drawer.root).toContainText("Completed");
    await expect(drawer.output).toContainText("Analyzing repository...");

    await app.emitEvent("task-step-log", {
      task_id: 1,
      step_key: "workflow_step_1",
      chunk: "Live appended log line\n",
    });
    await expect(drawer.output).toContainText("Live appended log line");

    // Select Slack sidekick card
    const slackCard = app.timeline.stepCard("Slack notification");
    await expect(slackCard).toHaveAttribute("aria-pressed", "false");
    await app.timeline.openStepLogs("Slack notification");
    await expect(slackCard).toHaveAttribute("aria-pressed", "true");
    await expect(step1Card).toHaveAttribute("aria-pressed", "false");
    await expect(slackCard).not.toContainText(/View(ing)? message/);
    await expect(drawer.root).toContainText("Workspace: Acme Eng");
    await expect(drawer.root).toContainText("Channel: C0123456789");
    await expect(drawer.root).toContainText("Sent Message");
    await expect(drawer.retryNotificationButton).toBeVisible();
  });

  test("T1.3 Mode 3 (review): summary bar, file status pills, hunks, and collapse/expand", async ({
    app,
  }) => {
    await app.boot(
      createPopulatedSeed({
        stepsByTask: {
          1: [...createTaskSteps(1), createCommitPushStep()],
        },
        telemetryByTask: {
          1: [
            createTelemetry({ task_id: 1 }),
            createTelemetry({
              id: 22,
              task_id: 1,
              step_key: "workflow_step_3",
            }),
          ],
        },
      }),
    );

    await app.timeline.openStepReview("Commit changes");

    const drawer = app.drawer.diff;
    await expect(drawer.root).toBeVisible();
    await expect(drawer.root).toHaveAttribute("data-wide", "true");
    await expect(drawer.root).toContainText("Review Changes · Commit changes");
    await expect(drawer.root).toContainText("4 files changed");
    await expect(drawer.root).toContainText("+9");
    await expect(drawer.root).toContainText("-5");
    await expect(drawer.root).toContainText("$0.14");
    await expect(drawer.root).toContainText("added");
    await expect(drawer.root).toContainText("modified");
    await expect(drawer.root).toContainText("deleted");
    await expect(drawer.root).toContainText("renamed");

    const authFileBtn = drawer.fileToggle("src/auth.js");
    await expect(authFileBtn).toContainText("▼");
    await expect(drawer.root).toContainText(
      "const target = preserveQueryParams(nextUrl, req.search);",
    );

    await drawer.toggleFile("src/auth.js");
    await expect(authFileBtn).toContainText("▶");
    await expect(drawer.root).not.toContainText(
      "const target = preserveQueryParams(nextUrl, req.search);",
    );

    await drawer.toggleFile("src/auth.js");
    await expect(authFileBtn).toContainText("▼");
    await expect(drawer.root).toContainText(
      "const target = preserveQueryParams(nextUrl, req.search);",
    );
  });

  test("T1.4 Mode 4 (pr): PR details header, branch refs, checks, reviews, comments, and Refresh", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed());

    await app.taskHeader.openPrDetails();

    const drawer = app.drawer.pr;
    await expect(drawer.root).toBeVisible();
    await expect(drawer.root).toHaveAttribute("data-wide", "true");
    await expect(drawer.root).toContainText("Pull Request · #88");
    await expect(drawer.root).toContainText("by @octocat");
    await expect(drawer.root).toContainText(
      "feat/SF-101-fix-auth-redirect → main",
    );

    await expect(drawer.sectionHeading("Checks (2)")).toBeVisible();
    await expect(drawer.root).toContainText("Failed");
    await expect(drawer.sectionHeading("Reviews (1)")).toBeVisible();
    await expect(drawer.root).toContainText("1 approved");
    await expect(drawer.root).toContainText("@reviewer1");
    await expect(drawer.root).toContainText("LGTM!");
    await expect(drawer.sectionHeading("Comments (2)")).toBeVisible();
    await expect(drawer.root).toContainText("Conversation");
    await expect(drawer.root).toContainText("src/auth.js:42");

    await app.clearCalls();
    await drawer.refresh();
    await expect
      .poll(async () => (await app.getCalls("get_task_pr_details")).length)
      .toBe(1);
  });

  test("T1.5 Switching across drawer modes seamlessly without stale content", async ({
    app,
  }) => {
    await app.boot(
      createPopulatedSeed({
        stepsByTask: {
          1: [...createTaskSteps(1), createCommitPushStep()],
        },
        telemetryByTask: {
          1: [
            createTelemetry({ task_id: 1 }),
            createTelemetry({
              id: 22,
              task_id: 1,
              step_key: "workflow_step_3",
            }),
          ],
        },
      }),
    );

    // 1. Logs
    await app.timeline.openStepLogs("Implement ticket");
    await expect(app.drawer.logs.root).toContainText("Updated auth.js");

    // 2. Review
    await app.timeline.openStepReview("Commit changes");
    await expect(app.drawer.diff.root).toHaveAttribute("data-wide", "true");
    await expect(app.drawer.diff.root).toContainText("4 files changed");

    // 3. PR
    await app.taskHeader.openPrDetails();
    await expect(app.drawer.pr.root).toHaveAttribute("data-wide", "true");
    await expect(app.drawer.pr.root).toContainText("Pull Request · #88");

    // Back to Logs (narrow width restored)
    await app.timeline.openStepLogs("Implement ticket");
    await expect(app.drawer.logs.root).toBeVisible();
    await expect(app.drawer.logs.root).not.toHaveAttribute("data-wide", "true");
  });

  test("T1.6 Closing RightSidebar via Close sidebar button", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed());

    await app.taskHeader.openPrDetails();
    await expect(app.drawer.pr.root).toBeVisible();

    await app.drawer.pr.close();
    await expect(app.drawer.pr.root).toBeHidden();
    await expect(app.drawer.pr.root).toHaveAttribute("data-closed", "");

    await app.timeline.openStepLogs("Implement ticket");
    await expect(app.drawer.logs.root).toBeVisible();

    await app.drawer.logs.close();
    await expect(app.drawer.logs.root).toBeHidden();
    await expect(app.drawer.logs.root).toHaveAttribute("data-closed", "");
  });

  test("T1.7 Resizing RightSidebar via drag, enforcing bounds on window resize, and resetting on reopen", async ({
    app,
  }) => {
    await app.page.setViewportSize({ width: 1280, height: 720 });
    await app.boot(
      createPopulatedSeed({
        stepsByTask: {
          1: [...createTaskSteps(1), createCommitPushStep()],
        },
        telemetryByTask: {
          1: [
            createTelemetry({ task_id: 1 }),
            createTelemetry({
              id: 22,
              task_id: 1,
              step_key: "workflow_step_3",
            }),
          ],
        },
      }),
    );

    // Narrow mode opens at default 24rem (384px)
    await app.timeline.openStepLogs("Implement ticket");
    await expect(app.drawer.logs.root).toBeVisible();
    await expect.poll(() => app.drawer.width()).toBe(384);
    await expect.poll(() => app.drawer.mainWidth()).toBe(640);

    // Drag left by 140px -> widens to 524px
    await app.drawer.dragResizeBy(-140);
    await expect.poll(() => app.drawer.width()).toBe(524);
    await expect.poll(() => app.drawer.mainWidth()).toBe(500);

    // Drag right past narrow minimum (384px) -> clamps to 384px
    await app.drawer.dragResizeBy(300);
    await expect.poll(() => app.drawer.width()).toBe(384);

    // Drag left past maximum (1280 - 256 - 320 = 704px) -> clamps so main stays >= 320px
    await app.drawer.dragResizeBy(-500);
    await expect.poll(() => app.drawer.width()).toBe(704);
    await expect.poll(() => app.drawer.mainWidth()).toBeGreaterThanOrEqual(320);

    // Shrink viewport to 1000x720 -> sidebar clamps to 1000 - 256 - 320 = 424px, main stays >= 320px
    await app.page.setViewportSize({ width: 1000, height: 720 });
    await expect.poll(() => app.drawer.width()).toBe(424);
    await expect.poll(() => app.drawer.mainWidth()).toBeGreaterThanOrEqual(320);

    // Close and reopen narrow mode -> resets to default 384px (resized width not saved)
    await app.page.setViewportSize({ width: 1280, height: 720 });
    await app.drawer.logs.close();
    await expect(app.drawer.logs.root).toBeHidden();
    await app.timeline.openStepLogs("Implement ticket");
    await expect(app.drawer.logs.root).toBeVisible();
    await expect.poll(() => app.drawer.width()).toBe(384);

    // Wide mode ("review") opens at default 38rem (608px), prevents shrinking below 608px, and resets on reopen
    await app.drawer.logs.close();
    await expect(app.drawer.logs.root).toBeHidden();
    await app.timeline.openStepReview("Commit changes");
    await expect(app.drawer.diff.root).toBeVisible();
    await expect.poll(() => app.drawer.width()).toBe(608);

    await app.drawer.dragResizeBy(150);
    await expect.poll(() => app.drawer.width()).toBe(608);

    await app.drawer.dragResizeBy(-60);
    await expect.poll(() => app.drawer.width()).toBe(668);

    await app.drawer.diff.close();
    await expect(app.drawer.diff.root).toBeHidden();
    await app.timeline.openStepReview("Commit changes");
    await expect(app.drawer.diff.root).toBeVisible();
    await expect.poll(() => app.drawer.width()).toBe(608);
  });
});

test.describe("Tier 2 — F6 Right Sidebar Boundary & Error Cases", () => {
  test("T2.1 Regression: duplicate PR check names without id render without each_key_duplicate", async ({
    app,
  }) => {
    const prDup = createPrDetails({
      checks: [
        {
          name: "CI / unit-tests",
          status: "passed",
          raw_status: "completed",
          conclusion: "success",
          details_url: "https://github.com/acme/klingkrunk/actions/1",
        },
        {
          name: "CI / unit-tests",
          status: "failed",
          raw_status: "completed",
          conclusion: "failure",
          details_url: "https://github.com/acme/klingkrunk/actions/2",
        },
        {
          name: "CI / unit-tests",
          status: "running",
          raw_status: "in_progress",
          conclusion: null,
          details_url: "https://github.com/acme/klingkrunk/actions/3",
        },
      ],
    });

    await app.boot(
      createPopulatedSeed({
        prDetailsByTask: { 1: prDup },
        prDetailsByUrl: {
          "https://github.com/acme/klingkrunk/pull/88": prDup,
        },
      }),
    );

    await app.taskHeader.openPrDetails();
    const drawer = app.drawer.pr;
    await expect(drawer.sectionHeading("Checks (3)")).toBeVisible();
    await expect(drawer.root.getByText("CI / unit-tests")).toHaveCount(3);
    await expect(drawer.root.getByText("success").first()).toBeVisible();
    await expect(drawer.root.getByText("failure").first()).toBeVisible();
    await expect(drawer.root.getByText("in_progress").first()).toBeVisible();

    // Update with a 4th duplicate check and refresh
    const prDup4 = createPrDetails({
      checks: [
        ...prDup.checks,
        {
          name: "CI / unit-tests",
          status: "passed",
          raw_status: "completed",
          conclusion: "success",
          details_url: null,
        },
      ],
    });
    await app.overrideCommand("get_task_pr_details", { result: prDup4 });
    await drawer.refresh();
    await expect(drawer.sectionHeading("Checks (4)")).toBeVisible();
    await expect(drawer.root.getByText("CI / unit-tests")).toHaveCount(4);
  });

  test("T2.3 collapsedFiles preserved across logs/mode switch and reset on step or task switch", async ({
    app,
  }) => {
    const task1 = createTask({ id: 1 });
    const task2 = createTask({
      id: 2,
      issue_key: "SF-202",
      issue_summary: "Second task",
      pr_url: null,
      updated_at: "2026-11-28T09:30:00Z",
    });
    const steps1 = [
      ...createTaskSteps(1).slice(0, 2),
      createCommitPushStep({
        step_key: "workflow_step_2",
        title: "Commit changes",
        subtitle: "git commit",
        logs: "Committed",
      }),
      createCommitPushStep({
        id: 15,
        step_key: "workflow_step_3",
        title: "Push changes",
        subtitle: "git push",
        logs: "Pushed",
      }),
    ];
    const steps2 = [
      ...createTaskSteps(2).slice(0, 2),
      createCommitPushStep({
        id: 16,
        task_id: 2,
        step_key: "workflow_step_2",
        title: "Commit changes",
        subtitle: "git commit",
        logs: "Committed",
      }),
    ];

    await app.boot(
      createPopulatedSeed({
        tasks: [task1, task2],
        stepsByTask: { 1: steps1, 2: steps2 },
        telemetryByTask: {
          1: [
            createTelemetry({ step_key: "workflow_step_1" }),
            createTelemetry({
              id: 22,
              step_key: "workflow_step_2",
              diff_snapshot: createUnifiedDiff(),
            }),
            createTelemetry({
              id: 23,
              step_key: "workflow_step_3",
              diff_snapshot: createUnifiedDiff(),
            }),
          ],
          2: [
            createTelemetry({
              id: 24,
              task_id: 2,
              step_key: "workflow_step_1",
              diff_snapshot: createUnifiedDiff(),
            }),
            createTelemetry({
              id: 25,
              task_id: 2,
              step_key: "workflow_step_2",
              diff_snapshot: createUnifiedDiff(),
            }),
          ],
        },
      }),
    );

    // Open review on (task 1, workflow_step_2) and collapse src/auth.js
    await app.timeline.openStepReview("Commit changes");

    const drawer = app.drawer.diff;
    const authBtn = drawer.fileToggle("src/auth.js");
    await drawer.toggleFile("src/auth.js");
    await expect(authBtn).toContainText("▶");

    // Emit task-step-log and switch modes (review -> logs -> review) on same (task 1, workflow_step_2)
    await app.emitEvent("task-step-log", {
      task_id: 1,
      step_key: "workflow_step_1",
      chunk: "extra log\n",
    });
    await app.timeline
      .stepCard("Commit changes")
      .getByText("Commit changes")
      .click();
    await expect(app.drawer.logs.root).toBeVisible();
    await app.timeline.openStepReview("Commit changes");
    await expect(authBtn).toContainText("▶");

    // Switch step to workflow_step_3 -> collapsedFiles resets to expanded
    await app.timeline.openStepReview("Push changes");
    await expect(authBtn).toContainText("▼");

    // Re-open (task 1, workflow_step_2) and collapse src/auth.js, close sidebar before switching
    // to Task 2 so selectedSidebarStep never flashes null, then open Review on Task 2's
    // IDENTICAL stepKey (workflow_step_2) -> isolates nextTaskId !== activeTargetTaskId
    await app.timeline.openStepReview("Commit changes");
    await drawer.toggleFile("src/auth.js");
    await expect(authBtn).toContainText("▶");
    await drawer.close();
    await expect(drawer.root).toBeHidden();

    await app.sidebar.selectTask("SF-202");
    await expect(app.timeline.main).toContainText("SF-202");
    await app.timeline.openStepReview("Commit changes");
    await expect(drawer.root).toBeVisible();
    await expect(authBtn).toContainText("▼");
  });

  test("T2.4 Large, binary, empty, and no-newline diffs with windowed pagination", async ({
    app,
  }) => {
    const largeDiff = createUnifiedDiff({ extraLines: 140 });
    const binaryAndNoNewlineDiff = [
      "diff --git a/logo.png b/logo.png",
      "new file mode 100644",
      "index 0000000..1111111",
      "Binary files /dev/null and b/logo.png differ",
      "diff --git a/README.md b/README.md",
      "index 1111111..2222222 100644",
      "--- a/README.md",
      "+++ b/README.md",
      "@@ -1 +1 @@",
      "-old line",
      "\\ No newline at end of file",
      "+new line",
      "\\ No newline at end of file",
    ].join("\n");

    const steps = [
      ...createTaskSteps(1).slice(0, 2),
      {
        id: 14,
        task_id: 1,
        step_key: "workflow_step_2",
        step_type: "commit_push",
        title: "Binary & meta step",
        status: "completed",
        subtitle: "git commit",
        logs: "Done",
        config_json: null,
        started_at: "2026-11-28T10:02:35Z",
        completed_at: "2026-11-28T10:02:45Z",
        created_at: "2026-11-28T10:00:05Z",
      },
      {
        id: 15,
        task_id: 1,
        step_key: "workflow_step_3",
        step_type: "commit_push",
        title: "Empty diff step",
        status: "completed",
        subtitle: "PR",
        logs: "Done",
        config_json: null,
        started_at: "2026-11-28T10:03:00Z",
        completed_at: "2026-11-28T10:03:10Z",
        created_at: "2026-11-28T10:00:05Z",
      },
      createCommitPushStep({
        id: 16,
        step_key: "workflow_step_4",
        title: "Large diff step",
      }),
    ];

    await app.boot(
      createPopulatedSeed({
        stepsByTask: { 1: steps },
        telemetryByTask: {
          1: [
            createTelemetry({
              step_key: "workflow_step_1",
              diff_snapshot: largeDiff,
            }),
            createTelemetry({
              id: 22,
              step_key: "workflow_step_2",
              diff_snapshot: binaryAndNoNewlineDiff,
            }),
            createTelemetry({
              id: 23,
              step_key: "workflow_step_3",
              diff_snapshot: "",
            }),
            createTelemetry({
              id: 24,
              step_key: "workflow_step_4",
              diff_snapshot: largeDiff,
            }),
          ],
        },
      }),
    );

    const drawer = app.drawer.diff;

    // Sub-case A: Large diff pagination
    await app.timeline.openStepReview("Large diff step");
    await expect(drawer.root).toContainText(/Showing 100 of \d+\s+diff lines/);
    await expect(drawer.root).not.toContainText("generatedLine140");

    await drawer.showNext();
    await expect(drawer.root).toContainText("generatedLine140");

    // Reset via empty step then test Show all
    await app.timeline.openStepReview("Empty diff step");
    await expect(drawer.root).toContainText("No code changes recorded");

    // Sub-case B: Binary & no newline at end of file
    await app.timeline.openStepReview("Binary & meta step");
    await expect(drawer.root).toContainText("Binary file");
    await expect(drawer.root).toContainText("\\ No newline at end of file");

    // Back to Large diff step and click Show all
    await app.timeline.openStepReview("Large diff step");
    await drawer.showAll();
    await expect(drawer.root).toContainText("generatedLine140");
    await expect(drawer.showAllButton).toHaveCount(0);
  });

  test("T2.5 get_git_info storm guard: <= 1 worktree call across 60 task-step-log events and mode switches", async ({
    app,
  }) => {
    const task = createTask({ id: 1 });
    await app.boot(
      createPopulatedSeed({
        tasks: [task],
        stepsByTask: {
          1: [...createTaskSteps(1), createCommitPushStep()],
        },
        telemetryByTask: {
          1: [
            createTelemetry({ task_id: 1 }),
            createTelemetry({
              id: 22,
              task_id: 1,
              step_key: "workflow_step_3",
            }),
          ],
        },
      }),
    );

    await expect
      .poll(async () => {
        const calls = await app.getCalls("get_git_info");
        return calls.filter((c) => c.args.path === task.worktree_path).length;
      })
      .toBe(1);

    await app.clearCalls();

    // Burst 60 task-step-log events + pr-updated
    for (let i = 0; i < 60; i++) {
      await app.emitEvent("task-step-log", {
        task_id: 1,
        step_key: "workflow_step_1",
        chunk: `log line ${i}\n`,
      });
    }
    await app.emitEvent("pr-updated", {
      task_id: 1,
      pr_url: task.pr_url,
      pr_state: "open",
      merged: false,
      draft: false,
      last_error: null,
    });

    // Cycle RightSidebar modes and close
    await app.timeline.openStepLogs("Implement ticket");
    await app.timeline.openStepReview("Commit changes");
    await app.taskHeader.openPrDetails();
    await app.drawer.pr.close();

    const gitCalls = await app.getCalls("get_git_info");
    const worktreeGitCalls = gitCalls.filter(
      (c) => c.args.path === task.worktree_path,
    );
    expect(worktreeGitCalls.length).toBeLessThanOrEqual(1);
  });

  test("T2.6 get_task_pr_details error banner, fallback PR URL link, and Escape key non-interference", async ({
    app,
  }) => {
    await app.boot(
      createPopulatedSeed({
        prDetailsByTask: {},
        prDetailsByUrl: {},
      }),
      {
        beforeGoto: () =>
          app.failCommand(
            "get_task_pr_details",
            "GitHub API rate limit exceeded",
          ),
      },
    );

    await expect(
      app.timeline.main.getByText("PR status unavailable"),
    ).toBeVisible();
    await app.taskHeader.openPrDetails();

    const drawer = app.drawer.pr;
    await expect(drawer.root).toBeVisible();
    await expect(drawer.root).toContainText("GitHub API rate limit exceeded");
    await expect(
      drawer.link("https://github.com/acme/klingkrunk/pull/88"),
    ).toBeVisible();

    // RightSidebar has no Escape handler: Escape keeps it open without errors
    await app.page.keyboard.press("Escape");
    await expect(drawer.root).toBeVisible();

    await drawer.close();
    await expect(drawer.root).toBeHidden();
  });

  test("T2.7 Mode 2 (logs): ai_agent step renders formatted Markdown while script step keeps plain <pre>", async ({
    app,
  }) => {
    const aiMarkdownLogs = [
      "## Implementation Summary",
      "",
      "Updated **auth.js** to preserve query parameters.",
      "",
      "- Preserved query parameters on redirect",
      "- Added coverage per [Spec](https://docs.example.com/spec)",
      "",
      "```js",
      "const ok = true;",
      "```",
      "",
      '<script>alert("xss")</script>',
      "[blocked](javascript:alert(1))",
    ].join("\n");

    const scriptRawLogs = "## Not parsed\n**literal text**\n";

    await app.boot(
      createPopulatedSeed({
        stepsByTask: {
          1: [
            {
              id: 10,
              task_id: 1,
              step_key: "worktree_created",
              step_type: "worktree",
              title: "Worktree created",
              status: "completed",
              subtitle: "feat/SF-101-fix-auth-redirect",
              logs: "",
              config_json: null,
              started_at: "2026-11-28T10:00:00Z",
              completed_at: "2026-11-28T10:00:05Z",
              created_at: "2026-11-28T10:00:00Z",
            },
            {
              id: 11,
              task_id: 1,
              step_key: "workflow_step_1",
              step_type: "ai_agent",
              title: "Implement ticket",
              status: "completed",
              subtitle: "Claude Code · sonnet",
              logs: aiMarkdownLogs,
              config_json: null,
              started_at: "2026-11-28T10:01:00Z",
              completed_at: "2026-11-28T10:02:30Z",
              created_at: "2026-11-28T10:00:05Z",
            },
            {
              id: 12,
              task_id: 1,
              step_key: "workflow_step_2",
              step_type: "script",
              title: "Run tests",
              status: "completed",
              subtitle: "pnpm test",
              logs: scriptRawLogs,
              config_json: null,
              started_at: "2026-11-28T10:02:35Z",
              completed_at: "2026-11-28T10:03:00Z",
              created_at: "2026-11-28T10:00:05Z",
            },
          ],
        },
      }),
    );

    const drawer = app.drawer.logs;

    // Click ai_agent step -> rendered as formatted Markdown
    await app.timeline.openStepLogs("Implement ticket");
    await expect(drawer.root).toBeVisible();
    await expect(drawer.markdownOutput).toBeVisible();
    await expect(drawer.plainOutput).toHaveCount(0);
    await expect(
      drawer.markdownOutput.getByRole("heading", {
        level: 2,
        name: "Implementation Summary",
      }),
    ).toBeVisible();
    await expect(drawer.markdownOutput.locator("strong")).toHaveText("auth.js");
    await expect(drawer.markdownOutput.locator("li").first()).toContainText(
      "Preserved query parameters on redirect",
    );
    await expect(drawer.markdownOutput.locator("pre code")).toHaveText(
      "const ok = true;",
    );
    const specLink = drawer.markdownOutput.getByRole("link", {
      name: "Spec",
    });
    await expect(specLink).toHaveAttribute(
      "href",
      "https://docs.example.com/spec",
    );
    await expect(specLink).toHaveAttribute("rel", "noopener noreferrer");

    // Raw HTML escaped and unsafe protocol link blocked
    await expect(drawer.markdownOutput.locator("script")).toHaveCount(0);
    await expect(drawer.markdownOutput).toContainText(
      '<script>alert("xss")</script>',
    );
    await expect(
      drawer.markdownOutput.getByRole("link", { name: "blocked" }),
    ).toHaveCount(0);
    await expect(drawer.markdownOutput).toContainText(
      "[blocked](javascript:alert(1))",
    );

    // Click non-ai_agent step -> rendered in plain <pre>
    await app.timeline.openStepLogs("Run tests");
    await expect(drawer.plainOutput).toBeVisible();
    await expect(drawer.markdownOutput).toHaveCount(0);
    await expect(drawer.plainOutput).toContainText("## Not parsed");
    await expect(drawer.plainOutput).toContainText("**literal text**");
  });

  test("T2.7 PR step card status-focused layout and RightSidebar PR details / Logs segmented control", async ({
    app,
  }) => {
    const seed = createPopulatedSeed({
      prDetailsByTask: {
        1: createPrDetails({
          state: "open",
          checks_status: "passed",
          review_status: "approved",
          approvals_count: 1,
          comments_count: 2,
          resolved_comments_count: 2,
          review_threads_count: 2,
        }),
      },
      prDetailsByUrl: {
        "https://github.com/acme/klingkrunk/pull/88": createPrDetails({
          state: "open",
          checks_status: "passed",
          review_status: "approved",
          approvals_count: 1,
          comments_count: 2,
          resolved_comments_count: 2,
          review_threads_count: 2,
        }),
      },
    });
    await app.boot(seed);

    const prStepCard = app.timeline.stepByKey("workflow_step_2");
    await expect(prStepCard).toBeVisible();
    await expect(prStepCard).toContainText("Open Pull Request");
    await expect(prStepCard).not.toContainText("View logs");
    await expect(
      prStepCard.getByRole("button", { name: "Review" }),
    ).toHaveCount(0);
    await expect(
      prStepCard.getByRole("button", { name: /PR details/i }),
    ).toHaveCount(0);

    // Status-focused PR summary box with ready-to-merge tone and icon controls
    await expect(app.timeline.prSummary).toHaveAttribute(
      "data-pr-status",
      "ready-to-merge",
    );
    await expect(app.timeline.prChecksBadge).toContainText("Checks passed");
    await expect(app.timeline.prReviewBadge).toContainText("1 approved");
    await expect(app.timeline.prCommentsBadge).toContainText("2/2 resolved");
    await expect(app.timeline.prExternalLink).toHaveAttribute(
      "href",
      "https://github.com/acme/klingkrunk/pull/88",
    );

    // Clicking refresh icon triggers refresh without opening the sidebar
    await app.clearCalls();
    await app.timeline.prRefreshButton.click();
    await expect
      .poll(async () => (await app.getCalls("get_task_pr_details")).length)
      .toBe(1);
    await expect(app.drawer.root).toHaveAttribute("data-closed", "");

    // Clicking the PR step card opens RightSidebar on PR details (default) with segmented control
    await prStepCard.click();
    await expect(app.drawer.pr.root).toBeVisible();
    await expect(app.drawer.prSegmentedControl).toBeVisible();
    await expect(app.drawer.prTab("PR details")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(app.drawer.prTab("Logs")).toHaveAttribute(
      "aria-selected",
      "false",
    );
    await expect(app.drawer.pr.root).toContainText("Pull Request · #88");
    await expect(app.drawer.pr.root).toContainText(
      "feat/SF-101-fix-auth-redirect → main",
    );

    // Switch to Logs tab -> shows StepLogsDrawer for the PR step
    await app.drawer.selectPrTab("Logs");
    await expect(app.drawer.prTab("Logs")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(app.drawer.root).toContainText("Created PR #88 against main");

    // Switch back to PR details tab -> restores PrDetailsDrawer
    await app.drawer.selectPrTab("PR details");
    await expect(app.drawer.prTab("PR details")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(app.drawer.pr.root).toContainText("by @octocat");
  });

  test("T2.8 Mode 4 (pr): renders review and comment bodies as sanitized Markdown and omits empty review body", async ({
    app,
  }) => {
    const prWithMarkdown = createPrDetails({
      reviews: [
        {
          id: 501,
          author: "reviewer1",
          state: "CHANGES_REQUESTED",
          submitted_at: "2026-11-28T10:15:00Z",
          html_url:
            "https://github.com/acme/klingkrunk/pull/88#pullrequestreview-501",
          body: [
            "## Review Summary",
            "",
            "Check **null guards** and *redirect* handling in [Auth Guide](https://docs.example.com/auth).",
            "",
            "- Preserve query string",
            "- Handle empty path",
            "",
            "> Do not drop parameters silently.",
            "",
            "| Area | State |",
            "| --- | --- |",
            "| Redirect | Needs fix |",
            "",
            "```js",
            "const next = req.url;",
            "```",
            "",
            '<script>alert("xss")</script>',
            "[blocked](javascript:alert(1))",
          ].join("\n"),
        },
        {
          id: 502,
          author: "reviewer2",
          state: "APPROVED",
          submitted_at: "2026-11-28T10:20:00Z",
          html_url:
            "https://github.com/acme/klingkrunk/pull/88#pullrequestreview-502",
          body: "",
        },
      ],
      comments_count: 1,
      resolved_comments_count: 0,
      review_threads_count: 1,
      comments: [
        {
          id: 601,
          author: "reviewer1",
          kind: "review",
          path: "src/auth.js",
          line: 42,
          is_resolved: false,
          created_at: "2026-11-28T10:16:00Z",
          html_url:
            "https://github.com/acme/klingkrunk/pull/88#discussion_r601",
          body: [
            "### Comment Details",
            "",
            "Use `URLSearchParams` per [Spec](https://docs.example.com/spec).",
            "",
            "1. Parse URL safely",
            "2. Return validated destination",
            "",
            "> Keep fallback strict.",
            "",
            "| Input | Expected |",
            "| --- | --- |",
            "| `?next=/home` | `/home` |",
            "",
            "```js",
            "const params = new URLSearchParams(search);",
            "```",
            "",
            '<img src="x" onerror="alert(1)">',
            "[unsafe](javascript:alert(1))",
          ].join("\n"),
        },
      ],
    });

    await app.boot(
      createPopulatedSeed({
        prDetailsByTask: { 1: prWithMarkdown },
        prDetailsByUrl: { [prWithMarkdown.url]: prWithMarkdown },
      }),
    );

    await app.taskHeader.openPrDetails();

    const drawer = app.drawer.pr;
    await expect(drawer.root).toBeVisible();

    // Two reviews rendered, but only the non-empty review renders a review body block
    await expect(drawer.reviewItems).toHaveCount(2);
    await expect(drawer.reviewBodies).toHaveCount(1);

    const reviewBody = drawer.reviewBodies.first();
    await expect(
      reviewBody.getByRole("heading", { level: 2, name: "Review Summary" }),
    ).toBeVisible();
    await expect(reviewBody.locator("strong")).toHaveText("null guards");
    await expect(reviewBody.locator("em")).toHaveText("redirect");
    await expect(reviewBody.locator("ul li").first()).toContainText(
      "Preserve query string",
    );
    await expect(reviewBody.locator("blockquote")).toContainText(
      "Do not drop parameters silently.",
    );
    await expect(reviewBody.locator("table th").first()).toHaveText("Area");
    await expect(reviewBody.locator("table td").first()).toHaveText("Redirect");
    await expect(reviewBody.locator("pre code")).toHaveText(
      "const next = req.url;",
    );
    const reviewLink = reviewBody.getByRole("link", { name: "Auth Guide" });
    await expect(reviewLink).toHaveAttribute(
      "href",
      "https://docs.example.com/auth",
    );
    await expect(reviewLink).toHaveAttribute("rel", "noopener noreferrer");

    // Raw HTML escaped and unsafe URL rejected in review body
    await expect(reviewBody.locator("script")).toHaveCount(0);
    await expect(reviewBody).toContainText('<script>alert("xss")</script>');
    await expect(reviewBody.getByRole("link", { name: "blocked" })).toHaveCount(
      0,
    );
    await expect(reviewBody).toContainText("[blocked](javascript:alert(1))");

    // Comment rendered via MarkdownContent with formatting and sanitization
    await expect(drawer.commentItems).toHaveCount(1);
    await expect(drawer.commentBodies).toHaveCount(1);

    const commentBody = drawer.commentBodies.first();
    await expect(
      commentBody.getByRole("heading", { level: 3, name: "Comment Details" }),
    ).toBeVisible();
    await expect(commentBody.locator("p code")).toHaveText("URLSearchParams");
    await expect(commentBody.locator("ol li").first()).toContainText(
      "Parse URL safely",
    );
    await expect(commentBody.locator("blockquote")).toContainText(
      "Keep fallback strict.",
    );
    await expect(commentBody.locator("table th").first()).toHaveText("Input");
    await expect(commentBody.locator("pre code")).toHaveText(
      "const params = new URLSearchParams(search);",
    );
    const commentLink = commentBody.getByRole("link", { name: "Spec" });
    await expect(commentLink).toHaveAttribute(
      "href",
      "https://docs.example.com/spec",
    );
    await expect(commentLink).toHaveAttribute("rel", "noopener noreferrer");

    await expect(commentBody.locator("img")).toHaveCount(0);
    await expect(commentBody).toContainText('<img src="x" onerror="alert(1)">');
    await expect(commentBody.getByRole("link", { name: "unsafe" })).toHaveCount(
      0,
    );
    await expect(commentBody).toContainText("[unsafe](javascript:alert(1))");
  });

  test("T2.9 TaskTimeline re-fits nodes when wide RightSidebar shrinks a short viewport", async ({
    app,
  }) => {
    await app.page.setViewportSize({ width: 1280, height: 640 });

    const steps = [
      ...createTaskSteps(1).slice(0, 2),
      {
        id: 14,
        task_id: 1,
        step_key: "workflow_step_2",
        step_type: "commit_push",
        title: "Commit changes",
        status: "completed",
        subtitle: "git commit",
        logs: "Done",
        config_json: null,
        started_at: "2026-11-28T10:02:35Z",
        completed_at: "2026-11-28T10:02:45Z",
        created_at: "2026-11-28T10:00:05Z",
      },
      {
        id: 15,
        task_id: 1,
        step_key: "workflow_step_3",
        step_type: "commit_push",
        title: "Final step",
        status: "completed",
        subtitle: "PR",
        logs: "Done",
        config_json: null,
        started_at: "2026-11-28T10:03:00Z",
        completed_at: "2026-11-28T10:03:10Z",
        created_at: "2026-11-28T10:00:05Z",
      },
    ];

    await app.boot(
      createPopulatedSeed({
        stepsByTask: { 1: steps },
        telemetryByTask: {
          1: [
            createTelemetry({ step_key: "workflow_step_1" }),
            createTelemetry({ id: 22, step_key: "workflow_step_2" }),
            createTelemetry({ id: 23, step_key: "workflow_step_3" }),
          ],
        },
      }),
    );

    await app.timeline.openStepReview("Commit changes");
    await expect(app.drawer.diff.root).toHaveAttribute("data-wide", "true");

    const canvasBox = await app.timeline.flowCanvas.boundingBox();
    const finalReviewBtn = app.timeline
      .stepButton("Final step")
      .getByRole("button", { name: "Review", exact: true });
    await expect
      .poll(async () => {
        const btnBox = await finalReviewBtn.boundingBox();
        if (!btnBox || !canvasBox) return false;
        return (
          btnBox.y >= canvasBox.y &&
          btnBox.y + btnBox.height <= canvasBox.y + canvasBox.height &&
          btnBox.x >= canvasBox.x &&
          btnBox.x + btnBox.width <= canvasBox.x + canvasBox.width
        );
      })
      .toBe(true);

    await app.timeline.openStepReview("Final step");
    await expect(app.drawer.diff.root).toContainText("Final step");
  });

  test("T2.10 ai_agent segmented control shows Summary and complete Logs while hiding Review button", async ({
    app,
  }) => {
    const seed = createPopulatedSeed();
    const aiStep = seed.stepsByTask[1].find(
      (s) => s.step_key === "workflow_step_1",
    );
    aiStep.logs = [
      "[Tool: Read (src-tauri/src/workflow_runner/claude.rs)]",
      "Verified AGENTS.md stop conditions.",
      "<EXIT_ENVELOPE>",
      '{"requires_approval":"no","approval_request":"","summary":"Added JSON exit envelope parsing and tests.","code_was_modified":"yes"}',
      "</EXIT_ENVELOPE>",
      "Completed Claude Code (exit 0).",
    ].join("\n");
    aiStep.exit_envelope = {
      requires_approval: "no",
      approval_request: "",
      summary: "Added JSON exit envelope parsing and tests.",
      code_was_modified: "yes",
    };

    await app.boot(seed);

    await expect(
      app.timeline
        .stepCard("Implement ticket")
        .getByRole("button", { name: "Review", exact: true }),
    ).toHaveCount(0);

    await app.timeline.openStepLogs("Implement ticket");
    await expect(app.drawer.agentSegmentedControl).toBeVisible();
    await expect(app.drawer.agentTab("Summary")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(app.drawer.agentSummaryContent).toContainText(
      "Added JSON exit envelope parsing and tests.",
    );
    await expect(app.drawer.agentSummaryCodeModified).toContainText(
      "Code modified: Yes",
    );

    await app.drawer.selectAgentTab("Logs");
    await expect(app.drawer.agentTab("Logs")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(app.drawer.logs.output).toContainText(
      "[Tool: Read (src-tauri/src/workflow_runner/claude.rs)]",
    );
    await expect(app.drawer.logs.output).toContainText(
      "Completed Claude Code (exit 0).",
    );
  });

  test("T2.11 Context tab displays workflow/task context for input task, generated fields for completed steps/events, and empty state for incomplete steps", async ({
    app,
  }) => {
    const seed = createPopulatedSeed();
    seed.stepsByTask[1].push(
      {
        id: 201,
        task_id: 1,
        step_key: "workflow_step_3",
        step_type: "script",
        title: "Pending verification",
        status: "pending",
        subtitle: "pnpm test",
        logs: "",
        config_json: null,
        started_at: null,
        completed_at: null,
        created_at: "2026-11-28T10:05:00Z",
      },
      {
        id: 202,
        task_id: 1,
        step_key: "review_501_step_0",
        step_type: "pr_review",
        title: "PR Review · @reviewer",
        status: "completed",
        subtitle: "1 comment · comments",
        logs: "Please check edge cases.",
        config_json: JSON.stringify({
          parent_step_key: "workflow_step_2",
          github_review_id: 501,
          review_type: "comments",
          reviewer_login: "reviewer",
          review_body: "Please check edge cases.",
          comments: [],
          comment_count: 1,
        }),
        started_at: "2026-11-28T10:06:00Z",
        completed_at: "2026-11-28T10:06:00Z",
        created_at: "2026-11-28T10:06:00Z",
      },
      {
        id: 203,
        task_id: 1,
        step_key: "review_501_step_1",
        step_type: "script",
        title: "Address Review",
        status: "completed",
        subtitle: "pnpm lint",
        logs: "Fixed review feedback",
        config_json: null,
        started_at: "2026-11-28T10:06:10Z",
        completed_at: "2026-11-28T10:06:20Z",
        created_at: "2026-11-28T10:06:10Z",
      },
    );
    seed.blackboardsByTask = {
      1: {
        workflow: {
          project: "Acme Frontend",
          repository: "acme/frontend",
          branch: "feat/SF-101-login-timeout",
          pr_url: "https://github.com/acme/frontend/pull/42",
        },
        task: {
          key: "SF-101",
          title: "Fix login timeout",
          description: "Increase auth timeout",
          url: "https://acme.atlassian.net/browse/SF-101",
          additional_context: "Verify Context tab in drawer",
        },
        steps: {},
        step_contexts: {
          workflow_step_1: {
            blackboard_key: "implement_ticket_1",
            fields: {
              name: "Implement ticket",
              output: "Implemented auth timeout fix",
            },
          },
          review_501_step_0: {
            blackboard_key: "code_review_event_1",
            fields: {
              output: "Please check edge cases.",
            },
          },
          review_501_step_1: {
            blackboard_key: "address_review_1",
            fields: {
              name: "Address Review",
              output: "Fixed review feedback",
            },
          },
        },
      },
    };

    await app.boot(seed);

    // 1. Input task node -> Context tab shows workflow & task fields
    await app.timeline.openTaskDetails();
    await expect(app.drawer.jiraSegmentedControl).toBeVisible();
    await app.drawer.selectContextTab();
    await expect(app.drawer.contextWorkflowSection).toContainText(
      "feat/SF-101-login-timeout",
    );
    await expect(app.drawer.contextTaskSection).toContainText(
      "Verify Context tab in drawer",
    );

    // 2. Parent step node -> Context tab shows generated step context
    await app.timeline.openStepLogs("Implement ticket");
    await expect(app.timeline.stepCard("Implement ticket")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(app.drawer.agentSegmentedControl).toBeVisible();
    await app.drawer.selectContextTab();
    await expect(app.drawer.contextBlackboardKey).toContainText(
      "steps.implement_ticket_1",
    );
    await expect(app.drawer.contextDrawer).toContainText(
      "Implemented auth timeout fix",
    );

    // 3. Sub-workflow event node -> Context tab shows event fields
    await app.timeline.openStepLogs("PR Review · @reviewer");
    await expect(
      app.timeline.stepCard("PR Review · @reviewer"),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(app.drawer.prReviewSegmentedControl).toBeVisible();
    await app.drawer.selectContextTab();
    await expect(app.drawer.contextBlackboardKey).toContainText(
      "steps.code_review_event_1",
    );
    await expect(app.drawer.contextDrawer).toContainText(
      "Please check edge cases.",
    );

    // 4. Sub-workflow step node -> Context tab shows generated step context
    await app.timeline.openStepLogs("Address Review");
    await expect(app.timeline.stepCard("Address Review")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(app.drawer.logsSegmentedControl).toBeVisible();
    await app.drawer.selectContextTab();
    await expect(app.drawer.contextBlackboardKey).toContainText(
      "steps.address_review_1",
    );
    await expect(app.drawer.contextDrawer).toContainText(
      "Fixed review feedback",
    );

    // 5. Incomplete step -> Context tab shows empty state
    await app.timeline.openStepLogs("Pending verification");
    await expect(app.drawer.logsSegmentedControl).toBeVisible();
    await app.drawer.selectContextTab();
    await expect(app.drawer.contextEmptyState).toBeVisible();
  });
});
