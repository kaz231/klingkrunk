import {
  createPopulatedSeed,
  createPrDetails,
  createTask,
  createTaskSteps,
  createTelemetry,
  createUnifiedDiff,
  expect,
  installSandboxDistRoute,
  test,
} from "./helpers/fixtures.js";
import {
  clearCalls,
  emitTauriEvent,
  failCommand,
  getCalls,
  installTauriMock,
  overrideCommand,
} from "./helpers/tauriMock.js";

function attachErrorGuards(page) {
  const errors = [];
  page.on("pageerror", (err) => {
    errors.push(`pageerror: ${err.message}`);
  });
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      errors.push(`console.error: ${msg.text()}`);
    }
  });
  return errors;
}

test.describe("Tier 1 — F5 Task Execution Timeline Core Flows", () => {
  test("T1.1 Timeline rendering, worktree step, workflow duration & cost pills, and telemetry badges", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(page, createPopulatedSeed());
    await page.goto("/");

    await expect(
      page.getByRole("heading", { level: 2, name: "Execution Timeline" }),
    ).toBeVisible();
    await expect(
      page.getByText(
        "Click any step to inspect its log stream in the right sidebar.",
      ),
    ).toBeVisible();

    // Workflow header pills: Duration (2m 30s across workflow steps) & Cost ($0.1425 -> $0.14)
    await expect(
      page
        .locator('[title^="Started:"]')
        .filter({ hasText: /Duration\s+2m 30s\s+·\s+Completed/ }),
    ).toBeVisible();
    await expect(
      page.locator(
        '[title="Combined API cost for all Claude Code sessions in this workflow"]',
      ),
    ).toHaveText(/Workflow cost \$0\.14/);

    // Step ordering: Worktree created -> Implement ticket -> Open Pull Request
    const main = page.locator("main");
    const stepItems = main.locator("ol > li");
    await expect(stepItems.nth(0)).toContainText("Worktree created");
    await expect(stepItems.nth(1)).toContainText("Implement ticket");
    await expect(stepItems.nth(2)).toContainText("Open Pull Request");
    await expect(main.getByText("Worktree created")).toBeVisible();
    await expect(
      main.getByText(
        "feat/SF-101-fix-auth-redirect · /Users/dev/.sfapp/worktrees/klingkrunk/feat-SF-101-fix-auth-redirect",
      ),
    ).toBeVisible();

    const step1Card = main
      .getByRole("button")
      .filter({ hasText: "Implement ticket" })
      .first();
    await expect(step1Card).toContainText("Completed");
    await expect(step1Card).toContainText("1m 30s");
    await expect(step1Card).toContainText("$0.14");
    await expect(step1Card).toContainText("2 skills used");
    await expect(step1Card).toContainText("MCP used");

    // Hover skills pill reveals tooltip list
    await step1Card.getByText("2 skills used").hover();
    const tooltip = step1Card.getByRole("tooltip");
    await expect(tooltip).toContainText("Skills used");
    await expect(tooltip).toContainText("svelte-5");
    await expect(tooltip).toContainText("playwright-e2e");

    const step2Card = main
      .getByRole("button")
      .filter({ hasText: "Open Pull Request" })
      .first();
    await expect(step2Card).toContainText("Completed");
    await expect(step2Card).toContainText("30s");

    expect(errors).toEqual([]);
  });

  test("T1.2 Live workflow execution via Tauri events updates status, logs, telemetry, and PR summary", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    const task = createTask({ id: 1, pr_url: null });
    const pendingSteps = createTaskSteps(1, {
      workflow_step_1: {
        status: "pending",
        started_at: null,
        completed_at: null,
        logs: "",
      },
      workflow_step_2: {
        status: "pending",
        started_at: null,
        completed_at: null,
        logs: "",
        subtitle: null,
      },
    });
    const seed = createPopulatedSeed({
      tasks: [task],
      stepsByTask: { 1: pendingSteps },
      telemetryByTask: { 1: [] },
      prDetailsByTask: {},
      prDetailsByUrl: {},
    });

    await installTauriMock(page, seed);
    await page.goto("/");

    await expect(page.getByText("Pending").first()).toBeVisible();
    await expect(page.getByText(/Workflow cost/)).toHaveCount(0);

    // Step 1 transitions to in_progress
    await emitTauriEvent(page, "task-step-updated", {
      task_id: 1,
      step: {
        ...pendingSteps[1],
        status: "in_progress",
        started_at: "2026-11-28T10:01:00Z",
        completed_at: null,
      },
    });
    await expect(page.getByText("In progress", { exact: true })).toBeVisible();
    await expect(
      page.locator('[title^="Started:"]').filter({ hasText: /^Started / }),
    ).toBeVisible();

    // Stream log chunks and inspect step logs drawer
    await emitTauriEvent(page, "task-step-log", {
      task_id: 1,
      step_key: "workflow_step_1",
      chunk: "Running tests...\n",
    });
    await emitTauriEvent(page, "task-step-log", {
      task_id: 1,
      step_key: "workflow_step_1",
      chunk: "All assertions passed.\n",
    });

    await page
      .locator("main")
      .getByRole("button")
      .filter({ hasText: "Implement ticket" })
      .first()
      .click();
    const drawer = page.locator("aside[aria-label='Execution log stream']");
    await expect(drawer).toBeVisible();
    await expect(drawer.locator("pre")).toContainText("Running tests...");
    await expect(drawer.locator("pre")).toContainText("All assertions passed.");

    // Telemetry event with sub-cent cost ($0.0055 -> 4 decimals)
    await emitTauriEvent(page, "task-telemetry-updated", {
      id: 99,
      task_id: 1,
      step_key: "workflow_step_1",
      claude_session_id: "sess-live-1",
      cost_usd: 0.0055,
      skills: [{ name: "rust-testing", trigger: "invoked", failed: false }],
      mcp_used: true,
      base_commit: "deadbeef",
      diff_snapshot: createUnifiedDiff(),
      updated_at: "2026-11-28T10:02:00Z",
      created_at: "2026-11-28T10:01:00Z",
    });

    await expect(page.getByText("Workflow cost $0.0055")).toBeVisible();
    await expect(page.getByText("1 skill used")).toBeVisible();
    await expect(page.getByText("MCP used")).toBeVisible();

    // Complete step 1 & step 2, then emit task-pr-updated
    await emitTauriEvent(page, "task-step-updated", {
      task_id: 1,
      step: {
        ...pendingSteps[1],
        status: "completed",
        started_at: "2026-11-28T10:01:00Z",
        completed_at: "2026-11-28T10:02:00Z",
      },
    });
    await emitTauriEvent(page, "task-step-updated", {
      task_id: 1,
      step: {
        ...pendingSteps[3],
        status: "completed",
        subtitle: "https://github.com/acme/klingkrunk/pull/88",
        started_at: "2026-11-28T10:02:05Z",
        completed_at: "2026-11-28T10:02:35Z",
      },
    });

    await clearCalls(page);
    const prDetails = createPrDetails({
      url: "https://github.com/acme/klingkrunk/pull/88",
    });
    await overrideCommand(page, "get_task_pr_details", { result: prDetails });
    await emitTauriEvent(page, "task-pr-updated", {
      taskId: 1,
      prUrl: "https://github.com/acme/klingkrunk/pull/88",
    });

    await expect
      .poll(async () => (await getCalls(page, "get_task_pr_details")).length)
      .toBeGreaterThanOrEqual(1);
    await expect(page.getByText("#88 · Open")).toBeVisible();
    await expect(page.getByText("Checks failed")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("T1.3 Step card click/keyboard selection opens Logs drawer and Review button opens Diff Review", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(page, createPopulatedSeed());
    await page.goto("/");

    const step1Card = page
      .locator("main")
      .getByRole("button")
      .filter({ hasText: "Implement ticket" })
      .first();

    // Keyboard Enter directly on card opens Logs drawer
    await step1Card.focus();
    await page.keyboard.press("Enter");

    const logsDrawer = page.locator("aside[aria-label='Execution log stream']");
    await expect(logsDrawer).toBeVisible();
    await expect(step1Card).toContainText("Viewing logs");
    await expect(logsDrawer.locator("pre")).toContainText("Updated auth.js");

    // Keyboard Enter on nested Review button opens Diff Review without switching back to logs
    const reviewBtn = step1Card.getByRole("button", { name: "Review" });
    await reviewBtn.focus();
    await page.keyboard.press("Enter");
    await expect(
      page.locator("aside[aria-label='Code changes review']"),
    ).toBeVisible();
    await expect(
      page.getByText("Review Changes · Implement ticket"),
    ).toBeVisible();

    // Space on Worktree created card switches back to logs
    const worktreeCard = page
      .locator("main")
      .getByRole("button")
      .filter({ hasText: "Worktree created" })
      .first();
    await worktreeCard.focus();
    await page.keyboard.press("Space");
    await expect(logsDrawer).toBeVisible();
    await expect(worktreeCard).toContainText("Viewing logs");
    expect(errors).toEqual([]);
  });

  test("T1.4 Failed workflow step 'Retry from here' and legacy project_setup 'Re-run'", async ({
    page,
    context,
  }) => {
    const errors = attachErrorGuards(page);
    const steps = [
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
        step_type: "script",
        title: "Install deps",
        status: "completed",
        subtitle: "pnpm install",
        logs: "Installed 400 packages\n",
        config_json: null,
        started_at: "2026-11-28T10:00:05Z",
        completed_at: "2026-11-28T10:00:25Z",
        created_at: "2026-11-28T10:00:05Z",
      },
      {
        id: 12,
        task_id: 1,
        step_key: "workflow_step_2",
        step_type: "script",
        title: "Run tests",
        status: "failed",
        subtitle: "pnpm test",
        logs: "FAIL src/auth.test.js\n",
        config_json: null,
        started_at: "2026-11-28T10:00:25Z",
        completed_at: "2026-11-28T10:00:40Z",
        created_at: "2026-11-28T10:00:05Z",
      },
      {
        id: 13,
        task_id: 1,
        step_key: "workflow_step_3",
        step_type: "create_pull_request",
        title: "Open Pull Request",
        status: "pending",
        subtitle: null,
        logs: "",
        config_json: null,
        started_at: null,
        completed_at: null,
        created_at: "2026-11-28T10:00:05Z",
      },
    ];

    await installTauriMock(
      page,
      createPopulatedSeed({
        tasks: [createTask({ id: 1, pr_url: null })],
        stepsByTask: { 1: steps },
        telemetryByTask: {
          1: [createTelemetry({ step_key: "workflow_step_2", cost_usd: 0.25 })],
        },
        prDetailsByTask: {},
        prDetailsByUrl: {},
      }),
    );
    await page.goto("/");

    const step2Card = page
      .locator("main")
      .getByRole("button")
      .filter({ hasText: "Run tests" })
      .first();
    await expect(step2Card).toContainText("Failed");
    await step2Card.getByRole("button", { name: "Retry from here" }).click();

    await expect
      .poll(async () => (await getCalls(page, "retry_task_workflow")).length)
      .toBe(1);
    const retryCalls = await getCalls(page, "retry_task_workflow");
    expect(retryCalls[0].args).toEqual({
      taskId: 1,
      stepKey: "workflow_step_2",
    });

    // Step 1 stays Completed; step 2 & step 3 reset to Pending; Logs drawer opens on Run tests
    await expect(
      page
        .locator("main")
        .getByRole("button")
        .filter({ hasText: "Install deps" })
        .first(),
    ).toContainText("Completed");
    await expect(step2Card).toContainText("Pending");
    await expect(
      page
        .locator("main")
        .getByRole("button")
        .filter({ hasText: "Open Pull Request" })
        .first(),
    ).toContainText("Pending");
    await expect(
      page.locator("aside[aria-label='Execution log stream']"),
    ).toContainText("Run tests");

    // Legacy project_setup step Re-run button (fresh page)
    const pageB = await context.newPage();
    await installSandboxDistRoute(pageB);
    const errorsB = attachErrorGuards(pageB);
    await installTauriMock(
      pageB,
      createPopulatedSeed({
        tasks: [createTask({ id: 2, issue_key: "SF-102", pr_url: null })],
        stepsByTask: {
          2: [
            {
              id: 20,
              task_id: 2,
              step_key: "worktree_created",
              step_type: "worktree",
              title: "Worktree created",
              status: "completed",
              subtitle: "feat/SF-102",
              logs: "",
              config_json: null,
              started_at: "2026-11-28T10:00:00Z",
              completed_at: "2026-11-28T10:00:05Z",
              created_at: "2026-11-28T10:00:00Z",
            },
            {
              id: 21,
              task_id: 2,
              step_key: "project_setup",
              step_type: "script",
              title: "Project setup",
              status: "completed",
              subtitle: "pnpm setup",
              logs: "Setup done\n",
              config_json: null,
              started_at: "2026-11-28T10:00:05Z",
              completed_at: "2026-11-28T10:00:15Z",
              created_at: "2026-11-28T10:00:05Z",
            },
          ],
        },
        telemetryByTask: { 2: [] },
        prDetailsByTask: {},
        prDetailsByUrl: {},
      }),
    );
    await pageB.goto("/");

    const setupCard = pageB
      .locator("main")
      .getByRole("button")
      .filter({ hasText: "Project setup" })
      .first();
    await setupCard.getByRole("button", { name: "Re-run" }).click();
    await expect
      .poll(async () => (await getCalls(pageB, "rerun_task_setup")).length)
      .toBe(1);
    const setupCalls = await getCalls(pageB, "rerun_task_setup");
    expect(setupCalls[0].args).toEqual({ taskId: 2 });
    await expect(setupCard).toContainText("In progress");
    await pageB.close();
    expect(errors).toEqual([]);
    expect(errorsB).toEqual([]);
  });

  test("T1.5 Slack notification sidekick Retry transition and Claude Session resume terminal", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    const seed = createPopulatedSeed({
      stepsByTask: {
        1: createTaskSteps(1, {
          workflow_step_1_notify: {
            status: "failed",
            completed_at: null,
          },
        }),
      },
    });
    await installTauriMock(page, seed);
    await page.goto("/");

    const slackCard = page
      .locator("main")
      .getByRole("button")
      .filter({ hasText: "Slack notification" })
      .first();
    await expect(slackCard).toContainText("Slack");
    await expect(slackCard).toContainText("Failed");

    await slackCard.getByRole("button", { name: "Retry" }).click();
    await expect
      .poll(
        async () =>
          (await getCalls(page, "retry_slack_notification_step")).length,
      )
      .toBe(1);
    const slackRetryCalls = await getCalls(
      page,
      "retry_slack_notification_step",
    );
    expect(slackRetryCalls[0].args).toEqual({
      taskId: 1,
      stepKey: "workflow_step_1_notify",
    });

    // Backend emits task-step-updated to move Slack badge to Sent
    await emitTauriEvent(page, "task-step-updated", {
      task_id: 1,
      step: {
        ...seed.stepsByTask[1][2],
        status: "completed",
        completed_at: "2026-11-28T10:04:00Z",
      },
    });
    await expect(slackCard).toContainText("Sent");

    // Click Claude Session button to resume session in embedded terminal
    const resumeBtn = page.getByRole("button", {
      name: "Claude Session",
      exact: true,
    });
    await expect(resumeBtn).toHaveAttribute(
      "title",
      "Resume Claude Code session (sess-claude-abc123)",
    );
    await resumeBtn.click();

    const tablist = page.getByRole("tablist", { name: "Task tabs" });
    await expect(
      tablist.getByRole("tab", { name: /Claude Session/ }),
    ).toHaveAttribute("aria-selected", "true");

    await expect
      .poll(async () => (await getCalls(page, "write_terminal")).length)
      .toBeGreaterThanOrEqual(1);
    const spawnCalls = await getCalls(page, "spawn_terminal");
    expect(spawnCalls).toHaveLength(1);
    expect(spawnCalls[0].args.cwd).toBe(
      "/Users/dev/.sfapp/worktrees/klingkrunk/feat-SF-101-fix-auth-redirect",
    );
    const writeCalls = await getCalls(page, "write_terminal");
    expect(writeCalls[0].args.data).toBe(
      "claude --resume 'sess-claude-abc123'\n",
    );
    await expect(page.getByRole("status")).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("T1.6 PR merged final step -> Archive & Remove Worktree -> archived read-only timeline", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    const mergedPr = createPrDetails({ state: "merged" });
    await installTauriMock(page, createPopulatedSeed());
    await overrideCommand(page, "get_task_pr_details", { result: mergedPr });
    await page.goto("/");

    await emitTauriEvent(page, "pr-updated", {
      task_id: 1,
      pr_url: "https://github.com/acme/klingkrunk/pull/88",
      pr_state: "merged",
      merged: true,
      draft: false,
      mergeable: null,
      head_sha: "abc123",
      review_status: "approved",
      ci_status: "passed",
      requested_reviewers: [],
      github_updated_at: "2026-11-28T10:30:00Z",
      last_error: null,
    });

    await expect(
      page.getByRole("heading", { level: 3, name: "PR merged" }),
    ).toBeVisible();
    await expect(page.getByText("Final step")).toBeVisible();

    await page
      .getByRole("button", { name: "Archive & Remove Worktree" })
      .click();

    await expect
      .poll(async () => (await getCalls(page, "archive_task")).length)
      .toBe(1);
    const archiveCalls = await getCalls(page, "archive_task");
    expect(archiveCalls[0].args).toEqual({ taskId: 1, forceWorktree: false });

    await expect(
      page.getByRole("heading", {
        level: 3,
        name: "Task archived & worktree removed",
      }),
    ).toBeVisible();
    await expect(
      page.locator("header").getByText("Archived", { exact: true }),
    ).toBeVisible();

    // Mutating actions hidden on archived task while Review remains available
    await expect(
      page.getByRole("button", { name: "Claude Session" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Open Terminal in Worktree" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Archive task and remove worktree" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Review", exact: true }).first(),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });
});

test.describe("Tier 2 — F5 Task Execution Timeline Boundary & Error Cases", () => {
  test("T2.1 Failed workflow step marks workflow Failed vs failed Slack sidekick is non-halting", async ({
    page,
    context,
  }) => {
    const errors = attachErrorGuards(page);
    // Sub-case A: Failed Slack sidekick while workflow steps complete
    await installTauriMock(
      page,
      createPopulatedSeed({
        stepsByTask: {
          1: createTaskSteps(1, {
            workflow_step_1_notify: { status: "failed", completed_at: null },
          }),
        },
      }),
    );
    await page.goto("/");

    await expect(
      page
        .locator('[title^="Started:"]')
        .filter({ hasText: /Duration .* · Completed/ }),
    ).toBeVisible();
    const slackCard = page
      .locator("main")
      .getByRole("button")
      .filter({ hasText: "Slack notification" })
      .first();
    await expect(slackCard).toContainText("Failed");
    await expect(
      slackCard.getByRole("button", { name: "Retry" }),
    ).toBeVisible();

    // Sub-case B: Failed workflow step with downstream pending step
    const pageB = await context.newPage();
    await installSandboxDistRoute(pageB);
    const errorsB = attachErrorGuards(pageB);
    await installTauriMock(
      pageB,
      createPopulatedSeed({
        tasks: [createTask({ id: 1, pr_url: null })],
        stepsByTask: {
          1: createTaskSteps(1, {
            workflow_step_1: {
              status: "failed",
              completed_at: "2026-11-28T10:02:30Z",
            },
            workflow_step_2: {
              status: "pending",
              started_at: null,
              completed_at: null,
              subtitle: null,
            },
          }),
        },
        prDetailsByTask: {},
        prDetailsByUrl: {},
      }),
    );
    await pageB.goto("/");

    await expect(
      pageB
        .locator('[title^="Started:"]')
        .filter({ hasText: /Duration\s+.*\s+·\s+Failed/ }),
    ).toBeVisible();
    await expect(
      pageB.getByRole("button", { name: "Retry from here", exact: true }),
    ).toBeVisible();
    await expect(
      pageB
        .locator("main")
        .getByRole("button")
        .filter({ hasText: "Open Pull Request" })
        .first(),
    ).toContainText("Pending");

    await pageB.close();
    expect(errors).toEqual([]);
    expect(errorsB).toEqual([]);
  });

  test("T2.2 IPC rejections on retry/rerun/slack-retry and ForceArchiveDialog on dirty worktree", async ({
    page,
    context,
  }) => {
    const errors = attachErrorGuards(page);
    const seed = createPopulatedSeed({
      tasks: [createTask({ id: 1 })],
      stepsByTask: {
        1: createTaskSteps(1, {
          workflow_step_1: { status: "failed" },
          workflow_step_1_notify: { status: "failed", completed_at: null },
        }),
      },
      prDetailsByTask: { 1: createPrDetails({ state: "merged" }) },
      prDetailsByUrl: {
        "https://github.com/acme/klingkrunk/pull/88": createPrDetails({
          state: "merged",
        }),
      },
      dirtyTaskIds: [1],
    });

    await installTauriMock(page, seed);
    await failCommand(page, "retry_task_workflow", "Workflow engine busy");
    await failCommand(
      page,
      "retry_slack_notification_step",
      "Slack channel archived",
    );
    await page.goto("/");

    await page
      .getByRole("button", { name: "Retry from here", exact: true })
      .click();
    await expect(page.getByText("Workflow engine busy")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Retry from here", exact: true }),
    ).toBeEnabled();

    const slackCard = page
      .locator("main")
      .getByRole("button")
      .filter({ hasText: "Slack notification" })
      .first();
    await slackCard.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(page.getByText("Slack channel archived")).toBeVisible();

    // Legacy project_setup rerun_task_setup rejection on fresh page
    const pageB = await context.newPage();
    await installSandboxDistRoute(pageB);
    const errorsB = attachErrorGuards(pageB);
    await installTauriMock(
      pageB,
      createPopulatedSeed({
        tasks: [createTask({ id: 2, issue_key: "SF-102", pr_url: null })],
        stepsByTask: {
          2: [
            {
              id: 20,
              task_id: 2,
              step_key: "project_setup",
              step_type: "script",
              title: "Project setup",
              status: "failed",
              subtitle: "pnpm setup",
              logs: "Setup failed\n",
              config_json: null,
              started_at: "2026-11-28T10:00:00Z",
              completed_at: "2026-11-28T10:00:05Z",
              created_at: "2026-11-28T10:00:00Z",
            },
          ],
        },
        telemetryByTask: { 2: [] },
        prDetailsByTask: {},
        prDetailsByUrl: {},
      }),
    );
    await failCommand(pageB, "rerun_task_setup", "Setup script missing");
    await pageB.goto("/");

    const setupCard = pageB
      .locator("main")
      .getByRole("button")
      .filter({ hasText: "Project setup" })
      .first();
    await setupCard.getByRole("button", { name: "Retry", exact: true }).click();
    await expect(pageB.getByText("Setup script missing")).toBeVisible();
    await expect(
      setupCard.getByRole("button", { name: "Retry", exact: true }),
    ).toBeEnabled();
    await pageB.close();
    expect(errorsB).toEqual([]);

    // Dirty worktree triggers ForceArchiveDialog on Archive & Remove Worktree
    await page
      .getByRole("button", { name: "Archive & Remove Worktree" })
      .click();
    const forceDialog = page.getByRole("dialog", {
      name: "Worktree has uncommitted changes",
    });
    await expect(forceDialog).toBeVisible();
    await expect(forceDialog).toContainText(
      "contains modified or untracked files",
    );

    await forceDialog
      .getByRole("button", { name: "Force Archive & Remove Worktree" })
      .click();
    await expect(forceDialog).toBeHidden();
    await expect(
      page.getByRole("heading", {
        level: 3,
        name: "Task archived & worktree removed",
      }),
    ).toBeVisible();
    const archiveCalls = await getCalls(page, "archive_task");
    expect(archiveCalls.map((c) => c.args.forceWorktree)).toEqual([
      false,
      true,
    ]);
    expect(errors).toEqual([]);
  });

  test("T2.3 Zero-cost, missing telemetry, null timestamps, and synthetic worktree_created fallback", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    const seed = createPopulatedSeed({
      tasks: [createTask({ id: 1, pr_url: null })],
      stepsByTask: {
        1: [
          {
            id: 11,
            task_id: 1,
            step_key: "workflow_step_1",
            step_type: "ai_agent",
            title: "Implement ticket",
            status: "completed",
            subtitle: "Claude Code",
            logs: "Done",
            config_json: null,
            started_at: null,
            completed_at: null,
            created_at: "2026-11-28T10:00:00Z",
          },
        ],
      },
      telemetryByTask: {
        1: [
          createTelemetry({
            step_key: "workflow_step_1",
            cost_usd: 0,
            skills: [],
            mcp_used: false,
            claude_session_id: null,
          }),
        ],
      },
      prDetailsByTask: {},
      prDetailsByUrl: {},
    });

    await installTauriMock(page, seed);
    await page.goto("/");

    const main = page.locator("main");
    const step1Card = main
      .getByRole("button")
      .filter({ hasText: "Implement ticket" })
      .first();
    await expect(main.getByText("Worktree created")).toBeVisible();
    await expect(main.getByText(/Workflow cost/)).toHaveCount(0);
    await expect(main.getByText(/Duration /)).toHaveCount(0);
    await expect(step1Card.locator("time")).toHaveCount(0);
    await expect(main.getByText(/\$\d/)).toHaveCount(0);
    await expect(main.getByText(/skill used/)).toHaveCount(0);
    await expect(main.getByText("MCP used")).toHaveCount(0);
    await expect(
      main.getByRole("button", { name: "Claude Session", exact: true }),
    ).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("T2.4 PR state transitions (Draft -> Open -> Closed -> Merged) and PR details error fallback", async ({
    page,
    context,
  }) => {
    const errors = attachErrorGuards(page);
    const prBase = createPrDetails({ state: "draft" });
    await installTauriMock(
      page,
      createPopulatedSeed({
        prDetailsByTask: { 1: prBase },
        prDetailsByUrl: {
          "https://github.com/acme/klingkrunk/pull/88": prBase,
        },
      }),
    );
    await overrideCommand(page, "get_task_pr_details", {
      sequence: [
        { result: { ...prBase, state: "draft" } },
        { result: { ...prBase, state: "open" } },
        { result: { ...prBase, state: "closed" } },
        { result: { ...prBase, state: "merged" } },
      ],
    });
    await page.goto("/");
    await expect(page.getByText("#88 · Draft")).toBeVisible();

    await emitTauriEvent(page, "pr-updated", {
      task_id: 1,
      pr_url: "https://github.com/acme/klingkrunk/pull/88",
      pr_state: "open",
      merged: false,
      draft: false,
      last_error: null,
    });
    await expect(page.getByText("#88 · Open")).toBeVisible();

    await emitTauriEvent(page, "pr-updated", {
      task_id: 1,
      pr_url: "https://github.com/acme/klingkrunk/pull/88",
      pr_state: "closed",
      merged: false,
      draft: false,
      last_error: null,
    });
    await expect(page.getByText("#88 · Closed")).toBeVisible();
    await expect(
      page.getByRole("heading", { level: 3, name: "PR merged" }),
    ).toHaveCount(0);

    await emitTauriEvent(page, "pr-updated", {
      task_id: 1,
      pr_url: "https://github.com/acme/klingkrunk/pull/88",
      pr_state: "merged",
      merged: true,
      draft: false,
      last_error: null,
    });
    await expect(page.getByText("#88 · Merged")).toBeVisible();
    await expect(
      page.getByRole("heading", { level: 3, name: "PR merged" }),
    ).toBeVisible();

    // Sub-case B: pr-updated with last_error paired with get_task_pr_details rejection
    const pageB = await context.newPage();
    await installSandboxDistRoute(pageB);
    const errorsB = attachErrorGuards(pageB);
    await installTauriMock(
      pageB,
      createPopulatedSeed({
        prDetailsByTask: {},
        prDetailsByUrl: {},
      }),
    );
    await failCommand(pageB, "get_task_pr_details", "GitHub 502 Bad Gateway");
    await pageB.goto("/");

    await emitTauriEvent(pageB, "pr-updated", {
      task_id: 1,
      pr_url: "https://github.com/acme/klingkrunk/pull/88",
      pr_state: "open",
      merged: false,
      draft: false,
      last_error: "GitHub 502 Bad Gateway",
    });

    await expect(
      pageB.getByText("PR status unavailable · View details"),
    ).toBeVisible();
    await pageB.close();
    expect(errors).toEqual([]);
    expect(errorsB).toEqual([]);
  });

  test("T2.5 Multi-task switching isolates timeline steps, telemetry costs, and PR summary", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    const task1 = createTask({ id: 1, issue_key: "SF-101" });
    const task2 = createTask({
      id: 2,
      issue_key: "SF-202",
      issue_summary: "Add audit log exporter",
      worktree_name: "feat-SF-202-audit-exporter",
      worktree_path:
        "/Users/dev/.sfapp/worktrees/klingkrunk/feat-SF-202-audit-exporter",
      pr_url: null,
      updated_at: "2026-11-28T09:30:00Z",
    });
    const seed = createPopulatedSeed({
      tasks: [task1, task2],
      stepsByTask: {
        1: createTaskSteps(1),
        2: [
          {
            id: 21,
            task_id: 2,
            step_key: "worktree_created",
            step_type: "worktree",
            title: "Worktree created",
            status: "completed",
            subtitle: "feat/SF-202",
            logs: "",
            config_json: null,
            started_at: "2026-11-28T10:00:00Z",
            completed_at: "2026-11-28T10:00:05Z",
            created_at: "2026-11-28T10:00:00Z",
          },
          {
            id: 22,
            task_id: 2,
            step_key: "workflow_step_1",
            step_type: "ai_agent",
            title: "Generate exporter",
            status: "failed",
            subtitle: "Claude Code",
            logs: "Syntax error",
            config_json: null,
            started_at: "2026-11-28T10:00:05Z",
            completed_at: "2026-11-28T10:01:05Z",
            created_at: "2026-11-28T10:00:05Z",
          },
        ],
      },
      telemetryByTask: {
        1: [createTelemetry({ task_id: 1, cost_usd: 0.1425 })],
        2: [
          createTelemetry({
            id: 31,
            task_id: 2,
            step_key: "workflow_step_1",
            cost_usd: 1.25,
            skills: [],
            mcp_used: false,
          }),
        ],
      },
    });

    await installTauriMock(page, seed);
    await page.goto("/");

    await expect(page.getByText("Workflow cost $0.14")).toBeVisible();
    await expect(page.getByText("#88 · Open")).toBeVisible();

    const sidebar = page.locator("aside[aria-label='Task sidebar']");
    await sidebar
      .locator("button[title='SF-202: Add audit log exporter']")
      .click();

    await expect(page.getByText("Generate exporter")).toBeVisible();
    await expect(page.getByText("Workflow cost $1.25")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Retry from here", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("#88 · Open")).toHaveCount(0);

    await sidebar
      .locator("button[title='SF-101: Fix authentication redirect']")
      .click();
    await expect(page.getByText("Implement ticket")).toBeVisible();
    await expect(page.getByText("Workflow cost $0.14")).toBeVisible();
    await expect(page.getByText("#88 · Open")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("T2.6 open-task-pr camelCase event and task-step-updated log preservation vs reset", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    const task1 = createTask({ id: 1, issue_key: "SF-101", pr_url: null });
    const task2 = createTask({
      id: 2,
      issue_key: "SF-202",
      issue_summary: "PR ready task",
      pr_url: "https://github.com/acme/klingkrunk/pull/99",
      updated_at: "2026-11-28T09:30:00Z",
    });
    const steps1 = createTaskSteps(1, {
      workflow_step_1: {
        status: "in_progress",
        logs: "",
        completed_at: null,
      },
    });
    const pr99 = createPrDetails({
      number: 99,
      title: "SF-202: PR ready task",
      url: "https://github.com/acme/klingkrunk/pull/99",
    });

    await installTauriMock(
      page,
      createPopulatedSeed({
        tasks: [task1, task2],
        stepsByTask: { 1: steps1, 2: createTaskSteps(2) },
        prDetailsByTask: { 2: pr99 },
        prDetailsByUrl: {
          "https://github.com/acme/klingkrunk/pull/99": pr99,
        },
      }),
    );
    await page.goto("/");

    await page
      .locator("main")
      .getByRole("button")
      .filter({ hasText: "Implement ticket" })
      .first()
      .click();

    await emitTauriEvent(page, "task-step-log", {
      task_id: 1,
      step_key: "workflow_step_1",
      chunk: "streamed output line\n",
    });
    const drawer = page.locator("aside[aria-label='Execution log stream']");
    await expect(drawer.locator("pre")).toContainText("streamed output line");

    // task-step-updated completed with empty logs preserves streamed logs
    await emitTauriEvent(page, "task-step-updated", {
      task_id: 1,
      step: {
        ...steps1[1],
        status: "completed",
        logs: "",
        completed_at: "2026-11-28T10:02:00Z",
      },
    });
    await expect(drawer.locator("pre")).toContainText("streamed output line");

    // task-step-updated in_progress with null logs resets logs to empty
    await emitTauriEvent(page, "task-step-updated", {
      task_id: 1,
      step: {
        ...steps1[1],
        status: "in_progress",
        logs: null,
        completed_at: null,
      },
    });
    await expect(drawer.getByText("Waiting for output...")).toBeVisible();

    // open-task-pr switches task to Task 2 and opens Pull request details drawer
    await emitTauriEvent(page, "open-task-pr", { taskId: 2 });
    await expect(
      page.getByRole("heading", { level: 1, name: "PR ready task" }),
    ).toBeVisible();
    const prDrawer = page.locator("aside[aria-label='Pull request details']");
    await expect(prDrawer).toBeVisible();
    await expect(prDrawer).toContainText("Pull Request · #99");
    expect(errors).toEqual([]);
  });
});
