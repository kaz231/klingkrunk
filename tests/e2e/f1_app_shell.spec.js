import {
  createAtlassianStatus,
  createEmptySeed,
  createGithubAccount,
  createLlmModel,
  createPopulatedSeed,
  createProject,
  createTask,
  createTaskSteps,
  expect,
  test,
} from "./helpers/fixtures.js";

test.describe("Tier 1 — F1 App Shell Core Flows", () => {
  test("T1.1 Cold-start empty state and onboarding CTA opens Create Task dialog", async ({
    app,
  }) => {
    await app.boot(createEmptySeed());

    await expect(app.titleBar.brand).toBeVisible();
    await expect(app.titleBar.logo).toBeVisible();
    await expect(app.sidebar.activeTasksCount).toHaveText("0");
    await expect(app.sidebar.emptyStateMessage).toBeVisible();
    await expect(app.sidebar.projectsCount).toHaveText("0");
    await expect(app.sidebar.projectsEmptyMessage).toBeVisible();
    await expect(app.timeline.emptyStateHeading).toBeVisible();
    await expect(app.sidebar.atlassianIssuesButton).toHaveCount(0);
    await expect(app.sidebar.githubIssuesButton).toHaveCount(0);

    await expect
      .poll(async () => {
        const calls = await app.getCalls();
        const cmds = new Set(calls.filter((c) => c.ok).map((c) => c.cmd));
        return [
          "list_tasks",
          "list_projects",
          "get_atlassian_connector_status",
          "list_github_accounts",
          "list_slack_accounts",
          "list_llm_models",
          "get_pr_poll_status",
        ].every((cmd) => cmds.has(cmd));
      })
      .toBe(true);

    await app.timeline.clickOnboardingNewTask();
    await expect(app.createTaskDialog.root).toBeVisible();
    await expect(app.createTaskDialog.taskStepHeading).toBeVisible();
  });

  test("T1.2 Sidebar navigation switching, aria-current='page', and hidden issue links", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed());

    const taskBtn = app.sidebar.taskItem("SF-101");

    await expect(app.sidebar.atlassianIssuesButton).toHaveCount(0);
    await expect(app.sidebar.githubIssuesButton).toHaveCount(0);
    await expect(taskBtn).toHaveAttribute("aria-current", "page");

    await app.sidebar.selectProject("klingkrunk");
    await expect(app.projectPage.root).toBeVisible();
    await expect(app.sidebar.projectItem("klingkrunk")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(taskBtn).not.toHaveAttribute("aria-current", "page");

    await app.sidebar.openProjects();
    await expect(app.projects.heading).toBeVisible();
    await expect(app.sidebar.seeAllProjectsButton).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(app.sidebar.projectItem("klingkrunk")).not.toHaveAttribute(
      "aria-current",
      "page",
    );

    await app.sidebar.openIssueSpecs();
    await expect(app.issueSpecs.heading).toBeVisible();
    await expect(app.sidebar.issueSpecsButton).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(app.sidebar.seeAllProjectsButton).not.toHaveAttribute(
      "aria-current",
      "page",
    );

    // Issue routes remain reachable directly even though sidebar links are hidden
    await app.openAtlassianIssues();
    await expect(app.pageHeading("Atlassian Issues")).toBeVisible();

    await app.openGithubIssues();
    await expect(app.pageHeading("GitHub Issues")).toBeVisible();

    await app.sidebar.selectTask("SF-101");
    await expect(app.pageHeading("Fix authentication redirect")).toBeVisible();
    await expect(taskBtn).toHaveAttribute("aria-current", "page");

    await app.sidebar.openSettings();
    await expect(app.settingsDialog.root).toBeVisible();
    await expect(app.settingsDialog.heading).toBeVisible();
  });

  test("T1.2b Title bar back and forward history navigation across tasks, project subviews, and views", async ({
    app,
  }) => {
    const task1 = createTask({
      id: 1,
      issue_key: "SF-101",
      issue_summary: "Fix authentication redirect",
    });
    const task2 = createTask({
      id: 2,
      issue_key: "SF-102",
      issue_summary: "Fix rate limiter",
      worktree_name: "feat-SF-102-rate-limiter",
      worktree_path:
        "/Users/dev/.klingkrunk/worktrees/klingkrunk/feat-SF-102-rate-limiter",
      pr_url: null,
      updated_at: "2026-11-28T09:30:00Z",
    });
    await app.boot(
      createPopulatedSeed({
        tasks: [task1, task2],
        stepsByTask: {
          1: createTaskSteps(1),
          2: createTaskSteps(2),
        },
        telemetryByTask: { 1: [], 2: [] },
      }),
    );

    await expect(app.pageHeading("Fix authentication redirect")).toBeVisible();
    await expect(app.titleBar.root).toHaveAttribute(
      "data-tauri-drag-region",
      "",
    );
    const computedHeight = await app.titleBar.root.evaluate(
      (el) => el.ownerDocument.defaultView.getComputedStyle(el).height,
    );
    expect(computedHeight).toBe("45px");

    const assertTitleBarCentered = async () => {
      const barBox = await app.titleBar.root.boundingBox();
      expect(barBox).not.toBeNull();
      expect(barBox.height).toBe(45);
      const barCenterY = barBox.y + barBox.height / 2;

      const dragCount = await app.titleBar.dragRegions.count();
      expect(dragCount).toBeGreaterThanOrEqual(3);
      for (let i = 0; i < dragCount; i += 1) {
        const dragBox = await app.titleBar.dragRegions.nth(i).boundingBox();
        expect(dragBox).not.toBeNull();
        expect(
          Math.abs(dragBox.y + dragBox.height / 2 - barCenterY),
        ).toBeLessThanOrEqual(1);
      }

      for (const control of [
        app.titleBar.backButton,
        app.titleBar.forwardButton,
        app.titleBar.searchInput,
      ]) {
        const box = await control.boundingBox();
        expect(box).not.toBeNull();
        expect(
          Math.abs(box.y + box.height / 2 - barCenterY),
        ).toBeLessThanOrEqual(1);
      }
    };

    await assertTitleBarCentered();
    await app.page.setViewportSize({ width: 960, height: 700 });
    await assertTitleBarCentered();
    await expect(app.titleBar.backButton).toBeVisible();
    await expect(app.titleBar.forwardButton).toBeVisible();
    await expect(app.titleBar.backButton).toHaveAttribute("title", "Go back");
    await expect(app.titleBar.forwardButton).toHaveAttribute(
      "title",
      "Go forward",
    );
    await expect(app.titleBar.backButton).toBeDisabled();
    await expect(app.titleBar.forwardButton).toBeDisabled();

    // Task 1 -> Task 2 -> Projects (See all) -> Project detail -> Issue Specs
    await app.sidebar.selectTask("SF-102");
    await expect(app.pageHeading("Fix rate limiter")).toBeVisible();
    await expect(app.titleBar.backButton).toBeEnabled();
    await expect(app.titleBar.forwardButton).toBeDisabled();

    await app.sidebar.openProjects();
    await expect(app.projects.heading).toBeVisible();

    await app.projects.openProject("klingkrunk");
    await expect(app.projectPage.root).toBeVisible();
    await expect(app.projectPage.nameValue).toHaveText("klingkrunk");

    await app.sidebar.openIssueSpecs();
    await expect(app.issueSpecs.heading).toBeVisible();

    // Navigate back step-by-step
    await app.titleBar.goBack();
    await expect(app.projectPage.root).toBeVisible();
    await expect(app.projectPage.nameValue).toHaveText("klingkrunk");
    await expect(app.titleBar.forwardButton).toBeEnabled();

    await app.titleBar.goBack();
    await expect(app.projects.heading).toBeVisible();

    await app.titleBar.goBack();
    await expect(app.pageHeading("Fix rate limiter")).toBeVisible();
    await expect(app.sidebar.taskItem("SF-102")).toHaveAttribute(
      "aria-current",
      "page",
    );

    await app.titleBar.goBack();
    await expect(app.pageHeading("Fix authentication redirect")).toBeVisible();
    await expect(app.sidebar.taskItem("SF-101")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(app.titleBar.backButton).toBeDisabled();
    await expect(app.titleBar.forwardButton).toBeEnabled();

    // Navigate forward twice
    await app.titleBar.goForward();
    await expect(app.pageHeading("Fix rate limiter")).toBeVisible();

    await app.titleBar.goForward();
    await expect(app.projects.heading).toBeVisible();
    await expect(app.titleBar.forwardButton).toBeEnabled();

    // New navigation truncates forward history
    await app.sidebar.openIssueSpecs();
    await expect(app.issueSpecs.heading).toBeVisible();
    await expect(app.titleBar.backButton).toBeEnabled();
    await expect(app.titleBar.forwardButton).toBeDisabled();

    await app.titleBar.goBack();
    await expect(app.projects.heading).toBeVisible();
  });

  test("T1.2c Title bar project search filters projects, shows empty state, and opens selected project", async ({
    app,
  }) => {
    const project1 = createProject({
      id: 1,
      name: "klingkrunk",
      path: "/Users/dev/Projects/klingkrunk",
    });
    const project2 = createProject({
      id: 2,
      name: "payments-api",
      path: "/Users/dev/Projects/payments-api",
    });
    const project3 = createProject({
      id: 3,
      name: "web-console",
      path: "/Users/dev/work/web-console",
    });

    await app.boot(
      createPopulatedSeed({
        projects: [project1, project2, project3],
      }),
    );

    await expect(app.pageHeading("Fix authentication redirect")).toBeVisible();
    await expect(app.titleBar.searchInput).toBeVisible();
    await expect(app.titleBar.searchShortcutHint).toBeVisible();

    // Focus with keyboard shortcut and inspect all projects
    await app.titleBar.focusSearchWithShortcut();
    await expect(app.titleBar.searchInput).toBeFocused();
    await expect(app.titleBar.searchOptions).toHaveCount(3);

    // Filter to non-matching query -> empty state
    await app.titleBar.searchProjects("nonexistent-project");
    await expect(app.titleBar.searchEmpty).toHaveText("No matching projects");
    await expect(app.titleBar.searchOptions).toHaveCount(0);

    // Clear and filter to a specific project, then open it
    await app.titleBar.clearSearchButton.click();
    await expect(app.titleBar.searchOptions).toHaveCount(3);

    await app.titleBar.searchProjects("payments");
    await expect(app.titleBar.searchOptions).toHaveCount(1);
    await app.titleBar.selectSearchResult(/payments-api/);

    await expect(app.projectPage.root).toBeVisible();
    await expect(app.projectPage.nameValue).toHaveText("payments-api");
    await expect(app.titleBar.searchResults).toHaveCount(0);
    await expect(app.titleBar.searchInput).toHaveValue("");

    // History back returns to the task view
    await expect(app.titleBar.backButton).toBeEnabled();
    await app.titleBar.goBack();
    await expect(app.pageHeading("Fix authentication redirect")).toBeVisible();
  });

  test("T1.3 Active task list items, in-progress pulse indicator, and multi-task selection", async ({
    app,
  }) => {
    const task1 = createTask({
      id: 1,
      issue_key: "SF-101",
      issue_summary: "Fix authentication redirect",
      has_in_progress_step: true,
    });
    const task2 = createTask({
      id: 2,
      issue_key: "SF-102",
      issue_summary: "Fix rate limiter",
      worktree_name: "feat-SF-102-rate-limiter",
      worktree_path:
        "/Users/dev/.klingkrunk/worktrees/klingkrunk/feat-SF-102-rate-limiter",
      pr_url: null,
      has_in_progress_step: false,
      updated_at: "2026-11-28T09:30:00Z",
    });
    const seed = createPopulatedSeed({
      tasks: [task1, task2],
      stepsByTask: {
        1: createTaskSteps(1, {
          workflow_step_1: {
            status: "in_progress",
            completed_at: null,
          },
        }),
        2: createTaskSteps(2),
      },
      telemetryByTask: { 1: [], 2: [] },
    });

    await app.boot(seed);

    await expect(app.sidebar.activeTasksCount).toHaveText("2");

    const task1Btn = app.sidebar.taskItem("SF-101");
    const task2Btn = app.sidebar.taskItem("SF-102");
    await expect(task1Btn).toHaveAttribute("data-in-progress", "true");
    await expect(task1Btn).toContainText(
      "klingkrunk · feat-SF-101-fix-auth-redirect",
    );
    await expect(task2Btn).toHaveAttribute("data-in-progress", "false");

    await app.sidebar.selectTask("SF-102");
    await expect(app.pageHeading("Fix rate limiter")).toBeVisible();
    await expect(task2Btn).toHaveAttribute("aria-current", "page");

    await expect
      .poll(async () => {
        const stepCalls = await app.getCalls("list_task_steps");
        const telCalls = await app.getCalls("list_task_telemetry");
        return (
          stepCalls.some((c) => c.args.taskId === 2) &&
          telCalls.some((c) => c.args.taskId === 2)
        );
      })
      .toBe(true);
  });

  test("T1.4 Sidebar omits archived tasks, sorts up to 5 recent projects, and supports + Add project and See all", async ({
    app,
  }) => {
    const newRepoPath = "/Users/dev/Projects/zeta-new";
    const projects = [
      createProject({
        id: 1,
        name: "alpha-old",
        path: "/Users/dev/Projects/alpha-old",
        created_at: "2026-11-01T10:00:00Z",
        updated_at: "2026-11-01T10:00:00Z",
      }),
      createProject({
        id: 2,
        name: "beta-exec",
        path: "/Users/dev/Projects/beta-exec",
        created_at: "2026-11-02T10:00:00Z",
        updated_at: "2026-11-02T10:00:00Z",
      }),
      createProject({
        id: 3,
        name: "gamma-mid",
        path: "/Users/dev/Projects/gamma-mid",
        created_at: "2026-11-10T10:00:00Z",
        updated_at: "2026-11-10T10:00:00Z",
      }),
      createProject({
        id: 4,
        name: "delta-newer",
        path: "/Users/dev/Projects/delta-newer",
        created_at: "2026-11-15T10:00:00Z",
        updated_at: "2026-11-15T10:00:00Z",
      }),
      createProject({
        id: 5,
        name: "epsilon-newest",
        path: "/Users/dev/Projects/epsilon-newest",
        created_at: "2026-11-20T10:00:00Z",
        updated_at: "2026-11-20T10:00:00Z",
      }),
      createProject({
        id: 6,
        name: "eta-excluded",
        path: "/Users/dev/Projects/eta-excluded",
        created_at: "2026-11-03T10:00:00Z",
        updated_at: "2026-11-03T10:00:00Z",
      }),
    ];

    const activeTask = createTask({
      id: 1,
      project_id: 1,
      project_name: "alpha-old",
      issue_key: "SF-101",
      created_at: "2026-11-25T10:00:00Z",
    });
    const archivedTask = createTask({
      id: 2,
      project_id: 2,
      project_name: "beta-exec",
      issue_key: "SF-102",
      issue_summary: "Legacy OAuth cleanup",
      created_at: "2026-11-26T10:00:00Z",
      archived_at: "2026-11-28T09:00:00Z",
      worktree_name: "",
      worktree_path: "",
      pr_url: null,
    });
    const seed = createPopulatedSeed({
      projects,
      tasks: [activeTask, archivedTask],
      stepsByTask: {
        1: createTaskSteps(1, {
          workflow_step_1: {
            started_at: "2026-11-25T10:01:00Z",
            completed_at: "2026-11-25T10:02:00Z",
          },
        }),
        2: createTaskSteps(2, {
          workflow_step_1: {
            started_at: "2026-11-27T11:00:00Z",
            completed_at: "2026-11-27T11:30:00Z",
          },
        }),
      },
      dialogResult: newRepoPath,
    });

    await app.boot(seed);

    // Archived task is excluded from sidebar and no Archived collapsible exists
    await expect(app.sidebar.activeTasksCount).toHaveText("1");
    await expect(app.sidebar.taskItem("SF-101")).toBeVisible();
    await expect(app.sidebar.taskItem("SF-102")).toHaveCount(0);
    await expect(app.sidebar.archivedToggle).toHaveCount(0);

    // Projects section shows 6 total in badge and top 5 sorted by latest workflow execution, then created_at
    await expect(app.sidebar.projectsCount).toHaveText("6");
    await expect(app.sidebar.projectItems).toHaveCount(5);
    await expect(app.sidebar.projectItems).toHaveText([
      "beta-exec",
      "alpha-old",
      "epsilon-newest",
      "delta-newer",
      "gamma-mid",
    ]);
    await expect(app.sidebar.projectItem("eta-excluded")).toHaveCount(0);

    // Clicking a project opens its detail view
    await app.sidebar.selectProject("beta-exec");
    await expect(app.projectPage.root).toBeVisible();
    await expect(app.projectPage.nameValue).toHaveText("beta-exec");
    await expect(app.sidebar.projectItem("beta-exec")).toHaveAttribute(
      "aria-current",
      "page",
    );

    // Clicking See all opens ProjectsPanel
    await app.sidebar.openProjects();
    await expect(app.projects.heading).toBeVisible();
    await expect(app.projects.projectHeading("eta-excluded")).toBeVisible();
    await expect(app.sidebar.seeAllProjectsButton).toHaveAttribute(
      "aria-current",
      "page",
    );

    // Clicking + in Projects header adds a project and opens its detail view
    await app.sidebar.openAddProject();
    await expect(app.projectPage.root).toBeVisible();
    await expect(app.projectPage.nameValue).toHaveText("zeta-new");
    await expect(app.sidebar.projectsCount).toHaveText("7");
  });

  test("T1.5 StatusFooter pr-poll-status transitions and llm-download-progress Cancel", async ({
    app,
  }) => {
    const seed = createPopulatedSeed({
      llmModels: [createLlmModel({ status: "not_installed" })],
    });
    await app.boot(seed);

    await app.emitEvent("pr-poll-status", {
      status: "idle",
      completed: 0,
      total: 1,
      lastPolledAtMs: null,
      rateLimitedUntilMs: null,
    });
    await expect(app.footer.text("GitHub: Idle")).toBeVisible();
    await expect(app.footer.text("· 1 PR")).toBeVisible();

    await app.emitEvent("pr-poll-status", {
      status: "polling",
      completed: 2,
      total: 5,
      lastPolledAtMs: null,
      rateLimitedUntilMs: null,
    });
    await expect(app.footer.text("GitHub: Polling (2/5)")).toBeVisible();
    await expect(app.footer.prPollProgressBar).toHaveAttribute(
      "aria-valuenow",
      "2",
    );
    await expect(app.footer.prPollProgressBar).toHaveAttribute(
      "aria-valuemax",
      "5",
    );

    await app.emitEvent("pr-poll-status", {
      status: "rate_limited",
      completed: 2,
      total: 5,
      lastPolledAtMs: null,
      rateLimitedUntilMs: Date.now() + 25_000,
    });
    await expect(app.footer.text("GitHub: Rate limited")).toBeVisible();
    await expect(app.footer.text(/retry in \d+s/)).toBeVisible();

    await app.emitEvent("llm-download-progress", {
      modelId: "qwen3-4b-instruct-2507",
      modelName: "Qwen3-4B-Instruct-2507",
      status: "downloading",
      downloadedBytes: 1248640560,
      totalBytes: 2497281120,
      error: null,
    });
    await expect(
      app.footer.text("Downloading Qwen3-4B-Instruct-2507"),
    ).toBeVisible();
    await expect(app.footer.text("50%")).toBeVisible();

    await expect(app.footer.cancelDownloadButton).toBeEnabled();
    await app.footer.cancelDownload();

    await expect
      .poll(async () => (await app.getCalls("cancel_llm_download")).length)
      .toBe(1);
    const cancelCalls = await app.getCalls("cancel_llm_download");
    expect(cancelCalls[0].args).toEqual({
      modelId: "qwen3-4b-instruct-2507",
    });
    await expect(
      app.footer.text("Downloading Qwen3-4B-Instruct-2507"),
    ).toHaveCount(0);
    await expect(app.toast.root).toHaveCount(0);
  });

  test("T1.6 Global external link capture invokes open_external_url for https:// and http:// links", async ({
    app,
  }) => {
    const seed = createPopulatedSeed({
      tasks: [
        createTask({
          id: 1,
          issue_key: "SF-101",
          issue_url: "https://acme.atlassian.net/browse/SF-101",
        }),
        createTask({
          id: 2,
          issue_key: "SF-102",
          issue_summary: "Staging logs task",
          issue_url: "http://staging.example.com/logs",
          updated_at: "2026-11-28T09:30:00Z",
        }),
      ],
      stepsByTask: { 1: createTaskSteps(1), 2: createTaskSteps(2) },
    });
    await app.boot(seed);

    await app.taskHeader.openExternalIssueLink();
    await app.sidebar.selectTask("SF-102");
    await expect(app.pageHeading("Staging logs task")).toBeVisible();
    await app.taskHeader.openExternalIssueLink();

    await expect
      .poll(async () => (await app.getCalls("open_external_url")).length)
      .toBe(2);
    const urlCalls = await app.getCalls("open_external_url");
    expect(urlCalls.map((c) => c.args.url)).toEqual([
      "https://acme.atlassian.net/browse/SF-101",
      "http://staging.example.com/logs",
    ]);
  });
});

test.describe("Tier 2 — F1 App Shell Boundary & Error Cases", () => {
  test("T2.1 Hidden issue links, omitted archived section, and empty text when only archived tasks exist", async ({
    app,
    openAppPage,
  }) => {
    // Sub-case A: disconnected GitHub account + 0 archived tasks
    await app.boot(
      createPopulatedSeed({
        githubAccounts: [createGithubAccount({ status: "disconnected" })],
      }),
    );

    await expect(app.sidebar.atlassianIssuesButton).toHaveCount(0);
    await expect(app.sidebar.githubIssuesButton).toHaveCount(0);
    await expect(app.sidebar.archivedToggle).toHaveCount(0);

    // Sub-case B: only archived tasks present (fresh page) -> shows simple empty text
    const appB = await openAppPage();
    await appB.boot(
      createPopulatedSeed({
        tasks: [
          createTask({
            id: 1,
            issue_key: "SF-101",
            issue_summary: "Archived only task",
            archived_at: "2026-11-28T09:00:00Z",
            worktree_name: "",
            worktree_path: "",
            pr_url: null,
          }),
        ],
      }),
    );

    await expect(appB.sidebar.activeTasksCount).toHaveText("0");
    await expect(appB.sidebar.emptyStateMessage).toBeVisible();
    await expect(appB.sidebar.archivedToggle).toHaveCount(0);
    await expect(appB.pageHeading("Archived only task")).toBeVisible();
  });

  test("T2.2 llm-download-progress verifying state, error toast, completed toast, and 4500ms auto-dismiss", async ({
    app,
  }) => {
    await app.page.clock.install();
    await app.boot(
      createPopulatedSeed({
        llmModels: [createLlmModel({ status: "not_installed" })],
      }),
    );

    await app.emitEvent("llm-download-progress", {
      modelId: "qwen3-4b-instruct-2507",
      modelName: "Qwen3-4B-Instruct-2507",
      status: "verifying",
      downloadedBytes: 2497281120,
      totalBytes: 2497281120,
      error: null,
    });

    await expect(
      app.footer.text("Verifying Qwen3-4B-Instruct-2507..."),
    ).toBeVisible();
    await expect(app.footer.text("100%")).toBeVisible();
    await expect(app.footer.text(/\//)).toHaveCount(0);
    await expect(app.footer.cancelDownloadButton).toBeDisabled();

    await app.emitEvent("llm-download-progress", {
      modelId: "qwen3-4b-instruct-2507",
      modelName: "Qwen3-4B-Instruct-2507",
      status: "error",
      downloadedBytes: 0,
      totalBytes: 2497281120,
      error: "Checksum mismatch",
    });

    await expect(app.toast.root).toContainText("Checksum mismatch");
    await expect(app.toast.root).toHaveAttribute("data-variant", "error");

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
    await expect(app.toast.root).toHaveAttribute("data-variant", "success");

    await app.page.clock.fastForward(4600);
    await expect(app.toast.root).toHaveCount(0);
  });

  test("T2.3 StatusFooter rate_limited boundaries (null, expired, >=60s) and 0 PRs pluralization", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed());

    await app.emitEvent("pr-poll-status", {
      status: "rate_limited",
      completed: 0,
      total: 2,
      lastPolledAtMs: null,
      rateLimitedUntilMs: null,
    });
    await expect(app.footer.text("GitHub: Rate limited")).toBeVisible();
    await expect(app.footer.text(/retry/)).toHaveCount(0);

    await app.emitEvent("pr-poll-status", {
      status: "rate_limited",
      completed: 0,
      total: 2,
      lastPolledAtMs: null,
      rateLimitedUntilMs: Date.now() - 5_000,
    });
    await expect(app.footer.text(/retrying\.\.\./)).toBeVisible();

    await app.emitEvent("pr-poll-status", {
      status: "rate_limited",
      completed: 0,
      total: 2,
      lastPolledAtMs: null,
      rateLimitedUntilMs: Date.now() + 90_000,
    });
    await expect(app.footer.text(/retry in 2m/)).toBeVisible();

    await app.emitEvent("pr-poll-status", {
      status: "idle",
      completed: 0,
      total: 0,
      lastPolledAtMs: Date.now(),
      rateLimitedUntilMs: null,
    });
    await expect(app.footer.text("GitHub: Idle")).toBeVisible();
    await expect(app.footer.text("· 0 PRs")).toBeVisible();
  });

  test("T2.4 Global external link handler ignores mailto:, #, empty href, missing href, and middle-click", async ({
    app,
  }) => {
    const seed = createPopulatedSeed({
      tasks: [
        createTask({
          id: 1,
          issue_url: "https://acme.atlassian.net/browse/SF-101",
          issue_description: "Email [Team](mailto:dev@example.com)",
        }),
      ],
    });
    await app.boot(seed);

    // Middle-click on https:// link must be ignored
    await app.taskHeader.openExternalIssueLink({ button: "middle" });

    // Prevent native browser navigation for mailto: in bubble phase after App's capture handler runs
    await app.page.evaluate(() => {
      const container = globalThis.document.createElement("div");
      container.id = "e2e-ignored-links";
      const anchors = [
        { href: "#frag", text: "Hash Link" },
        { href: "", text: "Empty Link" },
        { href: null, text: "Bare Link" },
        { href: "mailto:dev@example.com", text: "Mail Link" },
      ];
      for (const spec of anchors) {
        const a = globalThis.document.createElement("a");
        if (spec.href !== null) a.setAttribute("href", spec.href);
        a.textContent = spec.text;
        a.addEventListener("click", (e) => e.preventDefault());
        container.appendChild(a);
      }
      globalThis.document.body.appendChild(container);
    });

    for (const label of ["Hash Link", "Empty Link", "Bare Link", "Mail Link"]) {
      await app.page.locator("#e2e-ignored-links").getByText(label).click();
    }

    const calls = await app.getCalls("open_external_url");
    expect(calls).toHaveLength(0);
  });

  test("T2.5 Startup IPC failure resilience for list_tasks and list_projects", async ({
    app,
    openAppPage,
  }) => {
    // Sub-case A: list_tasks fails
    await app.boot(createEmptySeed(), {
      beforeGoto: () => app.failCommand("list_tasks", "SQLite disk I/O error"),
    });

    await expect(app.page.getByText("SQLite disk I/O error")).toBeVisible();
    await expect(app.sidebar.loadingMessage).toHaveCount(0);
    await expect(app.timeline.emptyStateHeading).toBeVisible();
    await app.sidebar.openProjects();
    await expect(app.projects.heading).toBeVisible();

    // Sub-case B: list_projects fails (fresh page)
    const appB = await openAppPage();
    await appB.boot(createEmptySeed(), {
      beforeGoto: () =>
        appB.failCommand("list_projects", "Projects query failed"),
    });

    await expect(appB.page.getByText("Projects query failed")).toBeVisible();
    await expect(appB.sidebar.loadingMessage).toHaveCount(0);
  });

  test("T2.6 Startup connector/poller failures and open_external_url rejection resilience", async ({
    app,
  }) => {
    app.allowConsoleErrors();
    await app.boot(
      createPopulatedSeed({
        atlassianStatus: createAtlassianStatus({ status: "connected" }),
      }),
      {
        beforeGoto: async () => {
          await app.failCommand(
            "get_atlassian_connector_status",
            "Atlassian down",
          );
          await app.failCommand("list_github_accounts", "GitHub down");
          await app.failCommand("list_slack_accounts", "Slack down");
          await app.failCommand("list_llm_models", "LLM list down");
          await app.failCommand("get_pr_poll_status", "Poller down");
          await app.failCommand("open_external_url", "Opener unavailable");
        },
      },
    );

    await expect(app.pageHeading("Fix authentication redirect")).toBeVisible();
    await expect(app.sidebar.githubIssuesButton).toHaveCount(0);
    await expect(app.footer.text("GitHub: Idle")).toBeVisible();
    await expect(app.footer.text("· 0 PRs")).toBeVisible();

    await app.taskHeader.openExternalIssueLink();

    await expect
      .poll(async () => (await app.getCalls("open_external_url")).length)
      .toBe(1);
    const urlCalls = await app.getCalls("open_external_url");
    expect(urlCalls[0].ok).toBe(false);
    expect(urlCalls[0].error).toBe("Opener unavailable");
  });

  test("T2.7 StatusFooter offline indicator, manual click retry, and recovery", async ({
    app,
  }) => {
    const seed = createPopulatedSeed();
    await app.boot(seed);

    await app.emitEvent("pr-poll-status", {
      status: "offline",
      completed: 0,
      total: 2,
      lastPolledAtMs: null,
      rateLimitedUntilMs: null,
    });
    await expect(app.footer.offlineButton).toBeVisible();
    await expect(app.footer.text("GitHub: Offline")).toBeVisible();

    await app.footer.retryOffline();

    await expect
      .poll(async () => (await app.getCalls("refresh_tracked_prs")).length)
      .toBe(1);

    await app.emitEvent("pr-poll-status", {
      status: "polling",
      completed: 1,
      total: 2,
      lastPolledAtMs: null,
      rateLimitedUntilMs: null,
    });
    await expect(app.footer.offlineButton).toHaveCount(0);
    await expect(app.footer.text("GitHub: Polling (1/2)")).toBeVisible();

    await app.emitEvent("pr-poll-status", {
      status: "idle",
      completed: 2,
      total: 2,
      lastPolledAtMs: Date.now(),
      rateLimitedUntilMs: null,
    });
    await expect(app.footer.offlineButton).toHaveCount(0);
    await expect(app.footer.text("GitHub: Idle")).toBeVisible();
    await expect(app.footer.text("· 2 PRs")).toBeVisible();
  });

  test("T2.8 Sidebar shows green merge-ready icon with tooltip for mergeable PRs and updates reactively", async ({
    app,
  }) => {
    const readyTask = createTask({
      id: 1,
      issue_key: "SF-401",
      issue_summary: "Ready without required approvals",
      pr_url: "https://github.com/acme/demo/pull/401",
    });
    const blockedTask = createTask({
      id: 2,
      issue_key: "SF-402",
      issue_summary: "Blocked by repository ruleset",
      pr_url: "https://github.com/acme/demo/pull/402",
    });
    const draftTask = createTask({
      id: 3,
      issue_key: "SF-403",
      issue_summary: "Draft PR",
      pr_url: "https://github.com/acme/demo/pull/403",
    });
    const noPrTask = createTask({
      id: 4,
      issue_key: "SF-404",
      issue_summary: "Task without PR",
      pr_url: null,
    });

    await app.boot(
      createPopulatedSeed({
        tasks: [readyTask, blockedTask, draftTask, noPrTask],
        stepsByTask: {
          1: createTaskSteps(1),
          2: createTaskSteps(2),
          3: createTaskSteps(3),
          4: createTaskSteps(4),
        },
        trackedPrStatuses: [
          {
            task_id: 1,
            pr_url: readyTask.pr_url,
            pr_number: 401,
            pr_state: "open",
            merged: false,
            draft: false,
            mergeable: true,
            mergeable_state: "clean",
            ci_status: "success",
            checks_status: "passed",
            review_status: "none",
            requested_reviewers: [],
            last_error: null,
          },
          {
            task_id: 2,
            pr_url: blockedTask.pr_url,
            pr_number: 402,
            pr_state: "open",
            merged: false,
            draft: false,
            mergeable: true,
            mergeable_state: "blocked",
            ci_status: "success",
            checks_status: "passed",
            review_status: "none",
            requested_reviewers: [],
            last_error: null,
          },
          {
            task_id: 3,
            pr_url: draftTask.pr_url,
            pr_number: 403,
            pr_state: "open",
            merged: false,
            draft: true,
            mergeable: true,
            mergeable_state: "clean",
            ci_status: "success",
            checks_status: "passed",
            review_status: "approved",
            requested_reviewers: [],
            last_error: null,
          },
        ],
      }),
    );

    await expect(app.sidebar.taskMergeReadyIcon("SF-401")).toBeVisible();
    await expect(app.sidebar.taskMergeReadyIcon("SF-402")).toHaveCount(0);
    await expect(app.sidebar.taskMergeReadyIcon("SF-403")).toHaveCount(0);
    await expect(app.sidebar.taskMergeReadyIcon("SF-404")).toHaveCount(0);

    await app.sidebar.taskMergeReadyIcon("SF-401").hover();
    await expect(app.sidebar.taskMergeReadyTooltip).toBeVisible();
    await expect(app.sidebar.taskMergeReadyTooltip).toHaveText(
      "Pull request ready for the merge",
    );

    // Move mouse away and verify pr-updated flips readiness reactively
    await app.sidebar.taskItem("SF-402").hover();
    await expect(app.sidebar.taskMergeReadyTooltip).toHaveCount(0);

    await app.emitEvent("pr-updated", {
      task_id: 2,
      pr_url: blockedTask.pr_url,
      pr_number: 402,
      pr_state: "open",
      merged: false,
      draft: false,
      mergeable: true,
      mergeable_state: "clean",
      ci_status: "success",
      checks_status: "passed",
      review_status: "approved",
      requested_reviewers: [],
      last_error: null,
    });
    await expect(app.sidebar.taskMergeReadyIcon("SF-402")).toBeVisible();

    await app.emitEvent("pr-updated", {
      task_id: 1,
      pr_url: readyTask.pr_url,
      pr_number: 401,
      pr_state: "merged",
      merged: true,
      draft: false,
      mergeable: null,
      mergeable_state: "unknown",
      ci_status: "success",
      checks_status: "passed",
      review_status: "none",
      requested_reviewers: [],
      last_error: null,
    });
    await expect(app.sidebar.taskMergeReadyIcon("SF-401")).toHaveCount(0);
  });
});
