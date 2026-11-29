import {
  createEmptySeed,
  createGitInfo,
  createJiraIssue,
  createJiraIssueDetail,
  createLlmModel,
  createPopulatedSeed,
  createProjectTechnologies,
  createTaskSteps,
  createTerminalBacklog,
  expect,
  test,
} from "./helpers/fixtures.js";
import {
  clearCalls,
  emitTauriEvent,
  getCalls,
  installTauriMock,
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

test.describe("Smoke Suite (Built dist/ + Mocked Tauri IPC)", () => {
  test("1. Empty cold-start boot and startup IPC verification", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(page, createEmptySeed());
    await page.goto("/");

    await expect(page.getByText("KlingKrunk")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "No tasks yet" }),
    ).toBeVisible();
    await expect(page.getByText("GitHub: Idle")).toBeVisible();
    await expect(page.getByText("· 0 PRs")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "GitHub Issues" }),
    ).toHaveCount(0);

    const allCalls = await getCalls(page);
    const invokedCommands = new Set(
      allCalls.filter((c) => c.ok).map((c) => c.cmd),
    );
    for (const requiredCmd of [
      "list_tasks",
      "list_projects",
      "get_atlassian_connector_status",
      "list_github_accounts",
      "list_slack_accounts",
      "list_llm_models",
      "get_pr_poll_status",
    ]) {
      expect(invokedCommands.has(requiredCmd)).toBe(true);
    }
    expect(errors).toEqual([]);
  });

  test("2. Populated boot renders auto-selected task timeline", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(page, createPopulatedSeed());
    await page.goto("/");

    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "Fix authentication redirect",
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Execution Timeline" }),
    ).toBeVisible();
    await expect(page.getByText("Worktree created")).toBeVisible();
    await expect(page.getByText("Implement ticket")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "PR details →", exact: true }),
    ).toBeVisible();

    await expect
      .poll(async () => {
        const calls = await getCalls(page);
        const cmds = new Set(calls.map((c) => c.cmd));
        return (
          cmds.has("list_task_steps") &&
          cmds.has("list_task_telemetry") &&
          cmds.has("get_task_pr_details")
        );
      })
      .toBe(true);
    expect(errors).toEqual([]);
  });

  test("3. Add project via mocked plugin:dialog|open", async ({ page }) => {
    const errors = attachErrorGuards(page);
    const newPath = "/Users/dev/Projects/new-app";
    await installTauriMock(
      page,
      createEmptySeed({
        dialogResult: newPath,
        gitInfoByPath: {
          [newPath]: createGitInfo({ branch: "develop" }),
        },
        techInfoByPath: {
          [newPath]: createProjectTechnologies(),
        },
      }),
    );
    await page.goto("/");

    await page.getByRole("button", { name: /Projects/ }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: "Projects" }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Add Project" }).first().click();

    await expect(
      page.getByRole("heading", { level: 2, name: "new-app" }),
    ).toBeVisible();
    await expect(page.getByText("develop")).toBeVisible();
    await expect(page.getByText("pnpm")).toBeVisible();

    const dialogCalls = await getCalls(page, "plugin:dialog|open");
    const addProjectCalls = await getCalls(page, "add_project");
    expect(dialogCalls).toHaveLength(1);
    expect(addProjectCalls).toHaveLength(1);
    expect(addProjectCalls[0].args).toEqual({ path: newPath });
    expect(errors).toEqual([]);
  });

  test("4. Live task-step-log and task-step-updated streaming without get_git_info storm", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    const seed = createPopulatedSeed();
    const steps = createTaskSteps(1, {
      workflow_step_1: {
        status: "in_progress",
        logs: "Booting agent...\n",
        completed_at: null,
      },
    });
    seed.stepsByTask = { 1: steps };

    await installTauriMock(page, seed);
    await page.goto("/");

    await expect(page.getByText("Implement ticket")).toBeVisible();
    await page
      .getByRole("button", { name: /Implement ticket/ })
      .first()
      .click();
    const sidebar = page.locator("aside[aria-label='Execution log stream']");
    await expect(sidebar).toBeVisible();
    await expect(sidebar.getByText("Booting agent...")).toBeVisible();

    await clearCalls(page);

    for (let i = 1; i <= 12; i += 1) {
      await emitTauriEvent(page, "task-step-log", {
        task_id: 1,
        step_key: "workflow_step_1",
        chunk: `Stream line ${i}\n`,
      });
    }

    await expect(sidebar.getByText(/Stream line 12/)).toBeVisible();

    const completedStep = {
      ...steps[1],
      status: "completed",
      logs: "Booting agent...\nStream line 1\nStream line 12\nCompleted cleanly.\n",
      completed_at: "2026-11-28T10:04:00Z",
    };
    await emitTauriEvent(page, "task-step-updated", {
      task_id: 1,
      step: completedStep,
    });

    await expect(sidebar.getByText(/Completed cleanly\./)).toBeVisible();
    const preText = await sidebar.locator("pre").innerText();
    expect(preText.match(/Completed cleanly\./g)).toHaveLength(1);

    const gitInfoCalls = await getCalls(page, "get_git_info");
    expect(gitInfoCalls.length).toBeLessThanOrEqual(1);
    expect(errors).toEqual([]);
  });

  test("5. RightSidebar 4 modes and duplicate PR check names", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(page, createPopulatedSeed());
    await page.goto("/");

    // Mode 1: Jira issue detail
    await page
      .getByRole("button", { name: "Toggle issue description" })
      .click();
    const jiraDrawer = page.locator("aside[aria-label='Jira description']");
    await expect(jiraDrawer).toBeVisible();
    await expect(jiraDrawer.getByText("Jira Issue · SF-101")).toBeVisible();
    await jiraDrawer.getByRole("button", { name: "Close sidebar" }).click();
    await expect(page.locator("aside[data-closed]")).toHaveCount(1);

    // Mode 2: Step logs
    await page
      .getByRole("button", { name: /Implement ticket/ })
      .first()
      .click();
    const logsDrawer = page.locator("aside[aria-label='Execution log stream']");
    await expect(logsDrawer).toBeVisible();
    await expect(logsDrawer.getByText("Analyzing repository...")).toBeVisible();

    // Mode 3: Code changes review
    await page
      .getByRole("button", { name: /Implement ticket/ })
      .first()
      .getByRole("button", { name: "Review", exact: true })
      .click();
    const reviewDrawer = page.locator(
      "aside[aria-label='Code changes review']",
    );
    await expect(reviewDrawer).toBeVisible();
    await expect(
      reviewDrawer.getByText("Review Changes · Implement ticket"),
    ).toBeVisible();
    await expect(reviewDrawer.getByText("4 files changed")).toBeVisible();
    await expect(
      reviewDrawer.getByText("src/lib/authRedirect.js"),
    ).toBeVisible();
    await expect(reviewDrawer.getByText("src/sessionStore.js")).toBeVisible();

    // Mode 4: PR Details with duplicate check names
    await page
      .getByRole("button", { name: "PR details →", exact: true })
      .click();
    const prDrawer = page.locator("aside[aria-label='Pull request details']");
    await expect(prDrawer).toBeVisible();
    await expect(prDrawer.getByText("Pull Request · #88")).toBeVisible();
    await expect(prDrawer.getByText("Checks (2)")).toBeVisible();
    await expect(prDrawer.getByText("CI / unit-tests")).toHaveCount(2);

    await prDrawer.getByRole("button", { name: "Close sidebar" }).click();
    await expect(page.locator("aside[data-closed]")).toHaveCount(1);
    expect(errors).toEqual([]);
  });

  test("6. Live pr-poll-status, llm-download-progress, and ToastBanner", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    const seed = createPopulatedSeed({
      llmModels: [createLlmModel({ status: "not_installed" })],
    });
    await installTauriMock(page, seed);
    await page.goto("/");

    await emitTauriEvent(page, "pr-poll-status", {
      status: "polling",
      completed: 1,
      total: 3,
      lastPolledAtMs: null,
      rateLimitedUntilMs: null,
    });
    await expect(page.getByText("GitHub: Polling (1/3)")).toBeVisible();
    await expect(
      page.getByRole("progressbar", { name: "GitHub polling progress" }),
    ).toBeVisible();

    await emitTauriEvent(page, "pr-poll-status", {
      status: "rate_limited",
      completed: 1,
      total: 3,
      lastPolledAtMs: null,
      rateLimitedUntilMs: Date.now() + 30_000,
    });
    await expect(page.getByText("GitHub: Rate limited")).toBeVisible();

    await emitTauriEvent(page, "pr-poll-status", {
      status: "idle",
      completed: 3,
      total: 3,
      lastPolledAtMs: Date.now(),
      rateLimitedUntilMs: null,
    });
    await expect(page.getByText("GitHub: Idle")).toBeVisible();

    await emitTauriEvent(page, "llm-download-progress", {
      modelId: "qwen3-4b-instruct-2507",
      modelName: "Qwen3-4B-Instruct-2507",
      status: "downloading",
      downloadedBytes: 1248640560,
      totalBytes: 2497281120,
      error: null,
    });
    await expect(
      page.getByText(/Downloading Qwen3-4B-Instruct-2507/),
    ).toBeVisible();

    await emitTauriEvent(page, "llm-download-progress", {
      modelId: "qwen3-4b-instruct-2507",
      modelName: "Qwen3-4B-Instruct-2507",
      status: "completed",
      downloadedBytes: 2497281120,
      totalBytes: 2497281120,
      error: null,
    });

    const toast = page.getByRole("status");
    await expect(toast).toContainText(
      "Qwen3-4B-Instruct-2507 downloaded and verified.",
    );
    await page.getByRole("button", { name: "Dismiss notification" }).click();
    await expect(toast).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("7. Create Task 3-step wizard", async ({ page }) => {
    const errors = attachErrorGuards(page);
    const secondIssue = createJiraIssue({
      key: "SF-202",
      summary: "Implement dark mode",
      status: "To Do",
    });
    const seed = createPopulatedSeed({
      jiraIssues: [createJiraIssue(), secondIssue],
      jiraIssueDetails: {
        "SF-101": createJiraIssueDetail(),
        "SF-202": createJiraIssueDetail({
          key: "SF-202",
          summary: "Implement dark mode",
          status: "To Do",
          description: "Support system dark mode toggle.",
        }),
      },
    });

    await installTauriMock(page, seed);
    await page.goto("/");

    await page.getByRole("button", { name: "New task" }).click();
    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByRole("heading", { name: "New Task — Select Project" }),
    ).toBeVisible();
    await dialog.getByRole("button", { name: "Next" }).click();

    await expect(
      dialog.getByRole("heading", { name: "New Task — Select Issue" }),
    ).toBeVisible();
    await dialog.getByRole("button", { name: /SF-202/ }).click();
    await dialog.getByRole("button", { name: "Next" }).click();

    await expect(
      dialog.getByRole("heading", { name: "New Task — Branch & Worktree" }),
    ).toBeVisible();
    const branchInput = dialog.getByLabel("Branch & Worktree Name");
    await expect(branchInput).toHaveValue(/SF-202/);
    await expect(dialog.getByText(/Worktree path:/)).toBeVisible();

    await dialog.getByRole("button", { name: "Create Task" }).click();
    await expect(dialog).toBeHidden();

    await expect(
      page.getByRole("heading", { level: 1, name: "Implement dark mode" }),
    ).toBeVisible();

    const createCalls = await getCalls(page, "create_task");
    expect(createCalls).toHaveLength(1);
    expect(createCalls[0].args.issueKey).toBe("SF-202");
    expect(errors).toEqual([]);
  });

  test("8. Settings 3-tab navigation and Terminal spawn/output/exit/close", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(page, createPopulatedSeed());
    await page.goto("/");

    await page.getByRole("button", { name: "Settings" }).click();
    const settingsDialog = page.getByRole("dialog");
    await expect(
      settingsDialog.getByRole("heading", { name: "Settings" }),
    ).toBeVisible();
    await expect(
      settingsDialog.getByRole("heading", { level: 3, name: "Connectors" }),
    ).toBeVisible();

    await settingsDialog.getByRole("button", { name: "Notifications" }).click();
    await expect(
      settingsDialog.getByRole("switch", {
        name: "Toggle PR ready-to-merge notifications",
      }),
    ).toBeVisible();
    await expect(
      settingsDialog.getByRole("switch", {
        name: "Toggle PR merged notifications",
      }),
    ).toBeVisible();

    await settingsDialog.getByRole("button", { name: "LLMs" }).click();
    await expect(
      settingsDialog.getByRole("heading", {
        name: "Qwen3-4B-Instruct-2507",
        exact: true,
      }),
    ).toBeVisible();
    await expect(settingsDialog.getByText("Profiler & Usage")).toBeVisible();

    await settingsDialog
      .getByRole("button", { name: "Close settings" })
      .click();
    await expect(settingsDialog).toBeHidden();

    // Terminal tab spawn -> output -> exit -> close
    await page
      .getByRole("button", { name: "Open Terminal in Worktree" })
      .click();

    await expect
      .poll(async () => (await getCalls(page, "spawn_terminal")).length)
      .toBe(1);

    const spawnCalls = await getCalls(page, "spawn_terminal");
    const terminalId = spawnCalls[0].args.id;
    expect(typeof terminalId).toBe("string");

    await emitTauriEvent(
      page,
      `terminal-output-${terminalId}`,
      createTerminalBacklog("hello-e2e-pty\r\n"),
    );
    await emitTauriEvent(page, `terminal-exit-${terminalId}`, null);

    const closeTabBtn = page.getByRole("button", {
      name: /^Close .* tab$/,
    });
    await expect(closeTabBtn).toBeVisible();
    await closeTabBtn.click();

    await expect(
      page.getByRole("heading", { name: "Execution Timeline" }),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });
});
