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

test.describe("Smoke Suite (Built dist/ + Mocked Tauri IPC)", () => {
  test("1. Empty cold-start boot and startup IPC verification", async ({
    app,
  }) => {
    await app.boot(createEmptySeed());

    await expect(app.sidebar.brand).toBeVisible();
    await expect(app.timeline.emptyStateHeading).toBeVisible();
    await expect(app.footer.text("GitHub: Idle")).toBeVisible();
    await expect(app.footer.text("· 0 PRs")).toBeVisible();
    await expect(app.sidebar.githubIssuesButton).toHaveCount(0);

    const allCalls = await app.getCalls();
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
  });

  test("2. Populated boot renders auto-selected task timeline", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed());

    await expect(app.pageHeading("Fix authentication redirect")).toBeVisible();
    await expect(app.timeline.heading).toBeVisible();
    await expect(app.timeline.main.getByText("Worktree created")).toBeVisible();
    await expect(app.timeline.main.getByText("Implement ticket")).toBeVisible();
    await expect(app.taskHeader.prDetailsButton).toBeVisible();

    await expect
      .poll(async () => {
        const calls = await app.getCalls();
        const cmds = new Set(calls.map((c) => c.cmd));
        return (
          cmds.has("list_task_steps") &&
          cmds.has("list_task_telemetry") &&
          cmds.has("get_task_pr_details")
        );
      })
      .toBe(true);
  });

  test("3. Add project via mocked plugin:dialog|open", async ({ app }) => {
    const newPath = "/Users/dev/Projects/new-app";
    await app.boot(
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

    await app.sidebar.openProjects();
    await expect(app.projects.heading).toBeVisible();

    await app.projects.addProject();

    await expect(app.projects.projectHeading("new-app")).toBeVisible();
    await expect(app.projects.main.getByText("develop")).toBeVisible();
    await expect(app.projects.main.getByText("pnpm")).toBeVisible();

    const dialogCalls = await app.getCalls("plugin:dialog|open");
    const addProjectCalls = await app.getCalls("add_project");
    expect(dialogCalls).toHaveLength(1);
    expect(addProjectCalls).toHaveLength(1);
    expect(addProjectCalls[0].args).toEqual({ path: newPath });
  });

  test("4. Live task-step-log and task-step-updated streaming without get_git_info storm", async ({
    app,
  }) => {
    const seed = createPopulatedSeed();
    const steps = createTaskSteps(1, {
      workflow_step_1: {
        status: "in_progress",
        logs: "Booting agent...\n",
        completed_at: null,
      },
    });
    seed.stepsByTask = { 1: steps };

    await app.boot(seed);

    await expect(app.timeline.main.getByText("Implement ticket")).toBeVisible();
    await app.timeline.openStepLogs("Implement ticket");
    await expect(app.drawer.logs.root).toBeVisible();
    await expect(app.drawer.logs.output).toContainText("Booting agent...");

    await app.clearCalls();

    for (let i = 1; i <= 12; i += 1) {
      await app.emitEvent("task-step-log", {
        task_id: 1,
        step_key: "workflow_step_1",
        chunk: `Stream line ${i}\n`,
      });
    }

    await expect(app.drawer.logs.output).toContainText(/Stream line 12/);

    const completedStep = {
      ...steps[1],
      status: "completed",
      logs: "Booting agent...\nStream line 1\nStream line 12\nCompleted cleanly.\n",
      completed_at: "2026-11-28T10:04:00Z",
    };
    await app.emitEvent("task-step-updated", {
      task_id: 1,
      step: completedStep,
    });

    await expect(app.drawer.logs.output).toContainText(/Completed cleanly\./);
    const preText = await app.drawer.logs.output.innerText();
    expect(preText.match(/Completed cleanly\./g)).toHaveLength(1);

    const gitInfoCalls = await app.getCalls("get_git_info");
    expect(gitInfoCalls.length).toBeLessThanOrEqual(1);
  });

  test("5. RightSidebar 4 modes and duplicate PR check names", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed());

    // Mode 1: Jira issue detail
    await app.taskHeader.toggleIssueDescription();
    await expect(app.drawer.issue.root).toBeVisible();
    await expect(app.drawer.issue.root).toContainText("Jira Issue · SF-101");
    await app.drawer.issue.close();
    await expect(app.drawer.closedIndicator).toHaveCount(1);

    // Mode 2: Step logs
    await app.timeline.openStepLogs("Implement ticket");
    await expect(app.drawer.logs.root).toBeVisible();
    await expect(app.drawer.logs.output).toContainText(
      "Analyzing repository...",
    );

    // Mode 3: Code changes review
    await app.timeline.openStepReview("Implement ticket");
    await expect(app.drawer.diff.root).toBeVisible();
    await expect(app.drawer.diff.root).toContainText(
      "Review Changes · Implement ticket",
    );
    await expect(app.drawer.diff.root).toContainText("4 files changed");
    await expect(app.drawer.diff.root).toContainText("src/lib/authRedirect.js");
    await expect(app.drawer.diff.root).toContainText("src/sessionStore.js");

    // Mode 4: PR Details with duplicate check names
    await app.taskHeader.openPrDetails();
    await expect(app.drawer.pr.root).toBeVisible();
    await expect(app.drawer.pr.root).toContainText("Pull Request · #88");
    await expect(app.drawer.pr.root).toContainText("Checks (2)");
    await expect(app.drawer.pr.root.getByText("CI / unit-tests")).toHaveCount(
      2,
    );

    await app.drawer.pr.close();
    await expect(app.drawer.closedIndicator).toHaveCount(1);
  });

  test("6. Live pr-poll-status, llm-download-progress, and ToastBanner", async ({
    app,
  }) => {
    const seed = createPopulatedSeed({
      llmModels: [createLlmModel({ status: "not_installed" })],
    });
    await app.boot(seed);

    await app.emitEvent("pr-poll-status", {
      status: "polling",
      completed: 1,
      total: 3,
      lastPolledAtMs: null,
      rateLimitedUntilMs: null,
    });
    await expect(app.footer.text("GitHub: Polling (1/3)")).toBeVisible();
    await expect(app.footer.prPollProgressBar).toBeVisible();

    await app.emitEvent("pr-poll-status", {
      status: "rate_limited",
      completed: 1,
      total: 3,
      lastPolledAtMs: null,
      rateLimitedUntilMs: Date.now() + 30_000,
    });
    await expect(app.footer.text("GitHub: Rate limited")).toBeVisible();

    await app.emitEvent("pr-poll-status", {
      status: "idle",
      completed: 3,
      total: 3,
      lastPolledAtMs: Date.now(),
      rateLimitedUntilMs: null,
    });
    await expect(app.footer.text("GitHub: Idle")).toBeVisible();

    await app.emitEvent("llm-download-progress", {
      modelId: "qwen3-4b-instruct-2507",
      modelName: "Qwen3-4B-Instruct-2507",
      status: "downloading",
      downloadedBytes: 1248640560,
      totalBytes: 2497281120,
      error: null,
    });
    await expect(
      app.footer.text(/Downloading Qwen3-4B-Instruct-2507/),
    ).toBeVisible();

    await app.emitEvent("llm-download-progress", {
      modelId: "qwen3-4b-instruct-2507",
      modelName: "Qwen3-4B-Instruct-2507",
      status: "completed",
      downloadedBytes: 2497281120,
      totalBytes: 2497281120,
      error: null,
    });

    await expect(app.toast.root).toContainText(
      "Qwen3-4B-Instruct-2507 downloaded and verified.",
    );
    await app.toast.dismiss();
    await expect(app.toast.root).toHaveCount(0);
  });

  test("7. Create Task 3-step wizard", async ({ app }) => {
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

    await app.boot(seed);

    await app.sidebar.openNewTask();
    await expect(app.createTaskDialog.projectStepHeading).toBeVisible();
    await app.createTaskDialog.next();

    await expect(app.createTaskDialog.issueStepHeading).toBeVisible();
    await app.createTaskDialog.selectIssue("SF-202");
    await app.createTaskDialog.next();

    await expect(app.createTaskDialog.branchStepHeading).toBeVisible();
    await expect(app.createTaskDialog.branchInput).toHaveValue(/SF-202/);
    await expect(app.createTaskDialog.worktreePathLabel).toBeVisible();

    await app.createTaskDialog.submit();
    await expect(app.createTaskDialog.root).toBeHidden();

    await expect(app.pageHeading("Implement dark mode")).toBeVisible();

    const createCalls = await app.getCalls("create_task");
    expect(createCalls).toHaveLength(1);
    expect(createCalls[0].args.issueKey).toBe("SF-202");
  });

  test("8. Settings 3-tab navigation and Terminal spawn/output/exit/close", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed());

    await app.sidebar.openSettings();
    await expect(app.settingsDialog.heading).toBeVisible();
    await expect(app.settingsDialog.connectorsHeading).toBeVisible();

    await app.settingsDialog.openTab("Notifications");
    await expect(
      app.settingsDialog.notificationSwitch(
        "Toggle PR ready-to-merge notifications",
      ),
    ).toBeVisible();
    await expect(
      app.settingsDialog.notificationSwitch("Toggle PR merged notifications"),
    ).toBeVisible();

    await app.settingsDialog.openTab("LLMs");
    await expect(
      app.settingsDialog.llmModelHeading("Qwen3-4B-Instruct-2507"),
    ).toBeVisible();
    await expect(app.settingsDialog.root).toContainText("Profiler & Usage");

    await app.settingsDialog.close();
    await expect(app.settingsDialog.root).toBeHidden();

    // Terminal tab spawn -> output -> exit -> close
    await app.taskHeader.openTerminal();

    await expect
      .poll(async () => (await app.getCalls("spawn_terminal")).length)
      .toBe(1);

    const spawnCalls = await app.getCalls("spawn_terminal");
    const terminalId = spawnCalls[0].args.id;
    expect(typeof terminalId).toBe("string");

    await app.emitEvent(
      `terminal-output-${terminalId}`,
      createTerminalBacklog("hello-e2e-pty\r\n"),
    );
    await app.emitEvent(`terminal-exit-${terminalId}`, null);

    await expect(app.taskTabs.closeActiveTerminalTabButton).toBeVisible();
    await app.taskTabs.closeTerminalTab();

    await expect(app.timeline.heading).toBeVisible();
  });
});
