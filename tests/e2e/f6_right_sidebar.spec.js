import {
  createPopulatedSeed,
  createPrDetails,
  createTask,
  createTaskSteps,
  createTelemetry,
  createUnifiedDiff,
  expect,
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

test.describe("Tier 1 — F6 Right Sidebar 4-Mode Drawer Core Flows", () => {
  test("T1.1 Mode 1 (jira / GitHub Issue Detail): metadata <dl>, markdown, and external link", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    const jiraTask = createTask({
      id: 1,
      issue_description:
        "## Context\nRedirect drops **query** params.\n\nSee [Auth Spec](https://docs.example.com/auth).",
    });
    const ghTask = createTask({
      id: 2,
      issue_provider: "github",
      issue_repo: "acme/klingkrunk",
      issue_key: "#42",
      issue_summary: "Add OAuth retry backoff",
      issue_status: "open",
      issue_priority: null,
      issue_type: "Issue",
      issue_assignee: null,
      issue_url: "https://github.com/acme/klingkrunk/issues/42",
      pr_url: null,
      updated_at: "2026-11-28T09:30:00Z",
    });

    await installTauriMock(
      page,
      createPopulatedSeed({
        tasks: [jiraTask, ghTask],
        stepsByTask: { 1: createTaskSteps(1), 2: createTaskSteps(2) },
      }),
    );
    await page.goto("/");

    const toggleBtn = page.getByRole("button", {
      name: "Toggle issue description",
    });
    await expect(toggleBtn).toHaveAttribute("aria-pressed", "false");
    await toggleBtn.click();
    await expect(toggleBtn).toHaveAttribute("aria-pressed", "true");

    const drawer = page.locator("aside[aria-label='Jira description']");
    await expect(drawer).toBeVisible();
    await expect(drawer).toHaveText(/Jira Issue · SF-101/);
    await expect(
      drawer.getByRole("heading", {
        level: 2,
        name: "Fix authentication redirect",
      }),
    ).toBeVisible();
    await expect(drawer.locator("dl")).toContainText("In Progress");
    await expect(drawer.locator("dl")).toContainText("High");
    await expect(drawer.locator("dl")).toContainText("Bug");
    await expect(drawer.locator("dl")).toContainText("Ada Lovelace");
    await expect(drawer.locator("dl")).toContainText(
      "https://github.com/acme/klingkrunk/pull/88",
    );

    // Markdown rendered
    await expect(
      drawer.getByRole("heading", { level: 2, name: "Context" }),
    ).toBeVisible();
    await expect(drawer.locator("strong")).toHaveText("query");

    await drawer.getByRole("link", { name: "Open ↗" }).click();
    await expect
      .poll(async () => (await getCalls(page, "open_external_url")).length)
      .toBe(1);

    // Switch to GitHub task -> header shows GitHub Issue · #42 and Repository row
    await page
      .locator("aside[aria-label='Task sidebar']")
      .locator("button[title='#42: Add OAuth retry backoff']")
      .click();
    await expect(drawer).toContainText("GitHub Issue · #42");
    await expect(drawer.locator("dl")).toContainText("acme/klingkrunk");
    await expect(drawer.locator("dl")).toContainText("Unassigned");
    expect(errors).toEqual([]);
  });

  test("T1.2 Mode 2 (logs): step log stream, live append, and Slack notification metadata", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(page, createPopulatedSeed());
    await page.goto("/");

    await page
      .locator("main")
      .getByRole("button")
      .filter({ hasText: "Implement ticket" })
      .first()
      .click();

    const drawer = page.locator("aside[aria-label='Execution log stream']");
    await expect(drawer).toBeVisible();
    await expect(drawer).toContainText("Implement ticket");
    await expect(drawer).toContainText("Completed");
    await expect(drawer.locator("pre")).toContainText(
      "Analyzing repository...",
    );

    await emitTauriEvent(page, "task-step-log", {
      task_id: 1,
      step_key: "workflow_step_1",
      chunk: "Live appended log line\n",
    });
    await expect(drawer.locator("pre")).toContainText("Live appended log line");

    // Select Slack sidekick card
    await page
      .locator("main")
      .getByRole("button")
      .filter({ hasText: "Slack notification" })
      .first()
      .click();
    await expect(drawer).toContainText("Workspace: Acme Eng");
    await expect(drawer).toContainText("Channel: C0123456789");
    await expect(drawer).toContainText("Sent Message");
    await expect(
      drawer.getByRole("button", { name: "Retry notification" }),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("T1.3 Mode 3 (review): summary bar, file status pills, hunks, and collapse/expand", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(page, createPopulatedSeed());
    await page.goto("/");

    await page
      .getByRole("button", { name: "Review", exact: true })
      .first()
      .click();

    const drawer = page.locator("aside[aria-label='Code changes review']");
    await expect(drawer).toBeVisible();
    await expect(drawer).toHaveAttribute("data-wide", "true");
    await expect(drawer).toContainText("Review Changes · Implement ticket");
    await expect(drawer).toContainText("4 files changed");
    await expect(drawer).toContainText("+9");
    await expect(drawer).toContainText("-5");
    await expect(drawer).toContainText("$0.14");
    await expect(drawer).toContainText("added");
    await expect(drawer).toContainText("modified");
    await expect(drawer).toContainText("deleted");
    await expect(drawer).toContainText("renamed");

    const authFileBtn = drawer.getByRole("button", { name: /src\/auth\.js/ });
    await expect(authFileBtn).toContainText("▼");
    await expect(drawer).toContainText(
      "const target = preserveQueryParams(nextUrl, req.search);",
    );

    await authFileBtn.click();
    await expect(authFileBtn).toContainText("▶");
    await expect(drawer).not.toContainText(
      "const target = preserveQueryParams(nextUrl, req.search);",
    );

    await authFileBtn.click();
    await expect(authFileBtn).toContainText("▼");
    await expect(drawer).toContainText(
      "const target = preserveQueryParams(nextUrl, req.search);",
    );
    expect(errors).toEqual([]);
  });

  test("T1.4 Mode 4 (pr): PR details header, branch refs, checks, reviews, comments, and Refresh", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(page, createPopulatedSeed());
    await page.goto("/");

    await page
      .getByRole("button", { name: "PR details →", exact: true })
      .click();

    const drawer = page.locator("aside[aria-label='Pull request details']");
    await expect(drawer).toBeVisible();
    await expect(drawer).toHaveAttribute("data-wide", "true");
    await expect(drawer).toContainText("Pull Request · #88");
    await expect(drawer).toContainText("by @octocat");
    await expect(drawer).toContainText("feat/SF-101-fix-auth-redirect → main");

    await expect(
      drawer.getByRole("heading", { level: 3, name: "Checks (2)" }),
    ).toBeVisible();
    await expect(drawer).toContainText("Failed");
    await expect(
      drawer.getByRole("heading", { level: 3, name: "Reviews (1)" }),
    ).toBeVisible();
    await expect(drawer).toContainText("1 approved");
    await expect(drawer).toContainText("@reviewer1");
    await expect(drawer).toContainText("LGTM!");
    await expect(
      drawer.getByRole("heading", { level: 3, name: "Comments (2)" }),
    ).toBeVisible();
    await expect(drawer).toContainText("Conversation");
    await expect(drawer).toContainText("src/auth.js:42");

    await clearCalls(page);
    await drawer.getByRole("button", { name: "Refresh" }).click();
    await expect
      .poll(async () => (await getCalls(page, "get_task_pr_details")).length)
      .toBe(1);
    expect(errors).toEqual([]);
  });

  test("T1.5 Switching across all 4 drawer modes seamlessly without stale content", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(page, createPopulatedSeed());
    await page.goto("/");

    // 1. Jira
    await page
      .getByRole("button", { name: "Toggle issue description" })
      .click();
    await expect(
      page.locator("aside[aria-label='Jira description']"),
    ).toContainText("Jira Issue · SF-101");

    // 2. Logs
    await page
      .locator("main")
      .getByRole("button")
      .filter({ hasText: "Implement ticket" })
      .first()
      .click();
    await expect(
      page.locator("aside[aria-label='Execution log stream']"),
    ).toContainText("Updated auth.js");

    // 3. Review
    await page
      .getByRole("button", { name: "Review", exact: true })
      .first()
      .click();
    const reviewDrawer = page.locator(
      "aside[aria-label='Code changes review']",
    );
    await expect(reviewDrawer).toHaveAttribute("data-wide", "true");
    await expect(reviewDrawer).toContainText("4 files changed");

    // 4. PR
    await page
      .getByRole("button", { name: "PR details →", exact: true })
      .click();
    const prDrawer = page.locator("aside[aria-label='Pull request details']");
    await expect(prDrawer).toHaveAttribute("data-wide", "true");
    await expect(prDrawer).toContainText("Pull Request · #88");

    // Back to Jira (narrow width restored)
    await page
      .getByRole("button", { name: "Toggle issue description" })
      .click();
    const jiraDrawer = page.locator("aside[aria-label='Jira description']");
    await expect(jiraDrawer).toBeVisible();
    await expect(jiraDrawer).not.toHaveAttribute("data-wide", "true");
    expect(errors).toEqual([]);
  });

  test("T1.6 Closing RightSidebar via Close sidebar and Toggle issue description", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(page, createPopulatedSeed());
    await page.goto("/");

    await page
      .getByRole("button", { name: "PR details →", exact: true })
      .click();
    const prDrawer = page.locator("aside[aria-label='Pull request details']");
    await expect(prDrawer).toBeVisible();

    await prDrawer.getByRole("button", { name: "Close sidebar" }).click();
    await expect(prDrawer).toBeHidden();
    await expect(prDrawer).toHaveAttribute("data-closed", "");

    const toggleBtn = page.getByRole("button", {
      name: "Toggle issue description",
    });
    await toggleBtn.click();
    const jiraDrawer = page.locator("aside[aria-label='Jira description']");
    await expect(jiraDrawer).toBeVisible();
    await expect(toggleBtn).toHaveAttribute("aria-pressed", "true");

    await toggleBtn.click();
    await expect(jiraDrawer).toBeHidden();
    await expect(toggleBtn).toHaveAttribute("aria-pressed", "false");
    expect(errors).toEqual([]);
  });
});

test.describe("Tier 2 — F6 Right Sidebar Boundary & Error Cases", () => {
  test("T2.1 Regression: duplicate PR check names without id render without each_key_duplicate", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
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

    await installTauriMock(
      page,
      createPopulatedSeed({
        prDetailsByTask: { 1: prDup },
        prDetailsByUrl: {
          "https://github.com/acme/klingkrunk/pull/88": prDup,
        },
      }),
    );
    await page.goto("/");

    await page
      .getByRole("button", { name: "PR details →", exact: true })
      .click();
    const drawer = page.locator("aside[aria-label='Pull request details']");
    await expect(
      drawer.getByRole("heading", { level: 3, name: "Checks (3)" }),
    ).toBeVisible();
    await expect(drawer.getByText("CI / unit-tests")).toHaveCount(3);
    await expect(drawer.getByText("success").first()).toBeVisible();
    await expect(drawer.getByText("failure").first()).toBeVisible();
    await expect(drawer.getByText("in_progress").first()).toBeVisible();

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
    await overrideCommand(page, "get_task_pr_details", { result: prDup4 });
    await drawer.getByRole("button", { name: "Refresh" }).click();
    await expect(
      drawer.getByRole("heading", { level: 3, name: "Checks (4)" }),
    ).toBeVisible();
    await expect(drawer.getByText("CI / unit-tests")).toHaveCount(4);
    expect(errors).toEqual([]);
  });

  test("T2.2 XSS sanitization in IssueDetailDrawer markdown and empty description fallback", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    const xssTask = createTask({
      id: 1,
      issue_description:
        '<script>globalThis.__xss=1</script>\n<img src=x onerror="globalThis.__xss=2">\n\n[bad](javascript:alert(1)) and [data](data:text/html,hi) and [safe](https://example.com)',
    });
    const emptyDescTask = createTask({
      id: 2,
      issue_key: "SF-102",
      issue_summary: "Empty description task",
      issue_description: "   ",
      updated_at: "2026-11-28T09:30:00Z",
    });

    await installTauriMock(
      page,
      createPopulatedSeed({
        tasks: [xssTask, emptyDescTask],
        stepsByTask: { 1: createTaskSteps(1), 2: createTaskSteps(2) },
      }),
    );
    await page.goto("/");

    await page
      .getByRole("button", { name: "Toggle issue description" })
      .click();
    const drawer = page.locator("aside[aria-label='Jira description']");
    await expect(drawer).toBeVisible();

    await expect(drawer.locator("script")).toHaveCount(0);
    await expect(drawer.locator("img")).toHaveCount(0);
    await expect(drawer.locator("a[href^='javascript:']")).toHaveCount(0);
    await expect(drawer.locator("a[href^='data:']")).toHaveCount(0);
    await expect(drawer).toContainText("<script>");
    await expect(drawer).toContainText("bad");

    const safeLink = drawer.getByRole("link", { name: "safe" });
    await expect(safeLink).toHaveAttribute("href", "https://example.com");
    await expect(safeLink).toHaveAttribute("rel", "noopener noreferrer");

    const xssFlag = await page.evaluate(() => globalThis.__xss);
    expect(xssFlag).toBeUndefined();

    // Switch to task 2 with whitespace-only description
    await page
      .locator("aside[aria-label='Task sidebar']")
      .locator("button[title='SF-102: Empty description task']")
      .click();
    await expect(drawer).toContainText(
      'No description cached. Click "Refresh Issue" to fetch the latest details.',
    );
    expect(errors).toEqual([]);
  });

  test("T2.3 collapsedFiles preserved across logs/mode switch and reset on step or task switch", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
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
      {
        id: 14,
        task_id: 1,
        step_key: "workflow_step_2",
        step_type: "commit_push",
        title: "Commit changes",
        status: "completed",
        subtitle: "git commit",
        logs: "Committed",
        config_json: null,
        started_at: "2026-11-28T10:02:35Z",
        completed_at: "2026-11-28T10:02:45Z",
        created_at: "2026-11-28T10:00:05Z",
      },
    ];

    await installTauriMock(
      page,
      createPopulatedSeed({
        tasks: [task1, task2],
        stepsByTask: { 1: steps1, 2: createTaskSteps(2) },
        telemetryByTask: {
          1: [
            createTelemetry({ step_key: "workflow_step_1" }),
            createTelemetry({
              id: 22,
              step_key: "workflow_step_2",
              diff_snapshot: createUnifiedDiff(),
            }),
          ],
          2: [
            createTelemetry({
              id: 23,
              task_id: 2,
              step_key: "workflow_step_1",
              diff_snapshot: createUnifiedDiff(),
            }),
          ],
        },
      }),
    );
    await page.goto("/");

    // Open review on (task 1, workflow_step_1) and collapse src/auth.js
    const step1Card = page
      .locator("main")
      .getByRole("button")
      .filter({ hasText: "Implement ticket" })
      .first();
    await step1Card.getByRole("button", { name: "Review" }).click();

    const drawer = page.locator("aside[aria-label='Code changes review']");
    const authBtn = drawer.getByRole("button", { name: /src\/auth\.js/ });
    await authBtn.click();
    await expect(authBtn).toContainText("▶");

    // Emit task-step-log and switch modes (review -> logs -> review) on same (task 1, workflow_step_1)
    await emitTauriEvent(page, "task-step-log", {
      task_id: 1,
      step_key: "workflow_step_1",
      chunk: "extra log\n",
    });
    await step1Card.getByText("Implement ticket").click();
    await expect(
      page.locator("aside[aria-label='Execution log stream']"),
    ).toBeVisible();
    await step1Card.getByRole("button", { name: "Review" }).click();
    await expect(authBtn).toContainText("▶");

    // Switch step to workflow_step_2 -> collapsedFiles resets to expanded
    const step2Card = page
      .locator("main")
      .getByRole("button")
      .filter({ hasText: "Commit changes" })
      .first();
    await step2Card.getByRole("button", { name: "Review" }).click();
    await expect(authBtn).toContainText("▼");

    // Re-open (task 1, workflow_step_1) and collapse src/auth.js, close sidebar before switching
    // to Task 2 so selectedSidebarStep never flashes null, then open Review on Task 2's
    // IDENTICAL stepKey (workflow_step_1) -> isolates nextTaskId !== activeTargetTaskId
    await step1Card.getByRole("button", { name: "Review" }).click();
    await authBtn.click();
    await expect(authBtn).toContainText("▶");
    await drawer.getByRole("button", { name: "Close sidebar" }).click();
    await expect(drawer).toBeHidden();
    await page
      .locator("aside[aria-label='Task sidebar']")
      .locator("button[title='SF-202: Second task']")
      .click();
    await expect(page.locator("main")).toContainText("SF-202");
    await page
      .locator("main")
      .getByRole("button")
      .filter({ hasText: "Implement ticket" })
      .first()
      .getByRole("button", { name: "Review", exact: true })
      .click();
    await expect(drawer).toBeVisible();
    await expect(authBtn).toContainText("▼");
    expect(errors).toEqual([]);
  });

  test("T2.4 Large, binary, empty, and no-newline diffs with windowed pagination", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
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
        step_type: "create_pull_request",
        title: "Empty diff step",
        status: "completed",
        subtitle: "PR",
        logs: "Done",
        config_json: null,
        started_at: "2026-11-28T10:03:00Z",
        completed_at: "2026-11-28T10:03:10Z",
        created_at: "2026-11-28T10:00:05Z",
      },
    ];

    await installTauriMock(
      page,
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
          ],
        },
      }),
    );
    await page.goto("/");

    // Sub-case A: Large diff pagination
    const step1Card = page
      .locator("main")
      .getByRole("button")
      .filter({ hasText: "Implement ticket" })
      .first();
    await step1Card.getByRole("button", { name: "Review" }).click();

    const drawer = page.locator("aside[aria-label='Code changes review']");
    await expect(drawer).toContainText(/Showing 100 of \d+\s+diff lines/);
    await expect(drawer).not.toContainText("generatedLine140");

    await drawer.getByRole("button", { name: /Show next/ }).click();
    await expect(drawer).toContainText("generatedLine140");

    // Reset via empty step then test Show all
    const step3Card = page
      .locator("main")
      .getByRole("button")
      .filter({ hasText: "Empty diff step" })
      .first();
    await step3Card.getByRole("button", { name: "Review" }).click();
    await expect(drawer).toContainText("No code changes recorded");

    // Sub-case B: Binary & no newline at end of file
    const step2Card = page
      .locator("main")
      .getByRole("button")
      .filter({ hasText: "Binary & meta step" })
      .first();
    await step2Card.getByRole("button", { name: "Review" }).click();
    await expect(drawer).toContainText("Binary file");
    await expect(drawer).toContainText("\\ No newline at end of file");

    // Back to step 1 and click Show all
    await step1Card.getByRole("button", { name: "Review" }).click();
    await drawer.getByRole("button", { name: "Show all" }).click();
    await expect(drawer).toContainText("generatedLine140");
    await expect(drawer.getByRole("button", { name: "Show all" })).toHaveCount(
      0,
    );
    expect(errors).toEqual([]);
  });

  test("T2.5 get_git_info storm guard: <= 1 worktree call across 60 task-step-log events and mode switches", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    const task = createTask({ id: 1 });
    await installTauriMock(page, createPopulatedSeed({ tasks: [task] }));
    await page.goto("/");

    await expect
      .poll(async () => {
        const calls = await getCalls(page, "get_git_info");
        return calls.filter((c) => c.args.path === task.worktree_path).length;
      })
      .toBe(1);

    await clearCalls(page);

    // Burst 60 task-step-log events + pr-updated
    for (let i = 0; i < 60; i++) {
      await emitTauriEvent(page, "task-step-log", {
        task_id: 1,
        step_key: "workflow_step_1",
        chunk: `log line ${i}\n`,
      });
    }
    await emitTauriEvent(page, "pr-updated", {
      task_id: 1,
      pr_url: task.pr_url,
      pr_state: "open",
      merged: false,
      draft: false,
      last_error: null,
    });

    // Cycle all 4 RightSidebar modes and close
    await page
      .getByRole("button", { name: "Toggle issue description" })
      .click();
    await page
      .locator("main")
      .getByRole("button")
      .filter({ hasText: "Implement ticket" })
      .first()
      .click();
    await page
      .getByRole("button", { name: "Review", exact: true })
      .first()
      .click();
    await page
      .getByRole("button", { name: "PR details →", exact: true })
      .click();
    await page.getByRole("button", { name: "Close sidebar" }).click();

    const gitCalls = await getCalls(page, "get_git_info");
    const worktreeGitCalls = gitCalls.filter(
      (c) => c.args.path === task.worktree_path,
    );
    expect(worktreeGitCalls.length).toBeLessThanOrEqual(1);
    expect(errors).toEqual([]);
  });

  test("T2.6 get_task_pr_details error banner, fallback PR URL link, and Escape key non-interference", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(
      page,
      createPopulatedSeed({
        prDetailsByTask: {},
        prDetailsByUrl: {},
      }),
    );
    await failCommand(
      page,
      "get_task_pr_details",
      "GitHub API rate limit exceeded",
    );
    await page.goto("/");

    await expect(
      page.getByText("PR status unavailable · View details"),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "PR details →", exact: true })
      .click();

    const drawer = page.locator("aside[aria-label='Pull request details']");
    await expect(drawer).toBeVisible();
    await expect(drawer).toContainText("GitHub API rate limit exceeded");
    await expect(
      drawer.getByRole("link", {
        name: "https://github.com/acme/klingkrunk/pull/88",
      }),
    ).toBeVisible();

    // RightSidebar has no Escape handler: Escape keeps it open without errors
    await page.keyboard.press("Escape");
    await expect(drawer).toBeVisible();

    await drawer.getByRole("button", { name: "Close sidebar" }).click();
    await expect(drawer).toBeHidden();
    expect(errors).toEqual([]);
  });
});
