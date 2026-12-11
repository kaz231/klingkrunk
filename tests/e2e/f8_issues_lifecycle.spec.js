import {
  createAtlassianStatus,
  createEmptySeed,
  createGithubIssue,
  createGithubIssueDetail,
  createJiraIssue,
  createJiraIssueDetail,
  createPopulatedSeed,
  createPrDetails,
  createProject,
  createTask,
  createTaskSteps,
  createTelemetry,
  expect,
  test,
} from "./helpers/fixtures.js";

test.describe("Tier 1 — F8 Standalone Issue Browsers & Lifecycle Core Flows", () => {
  test("T1.1 Atlassian Issues search, Quick Filter 'My Open', and issue detail pane", async ({
    app,
  }) => {
    const issue1 = createJiraIssue({ key: "SF-101" });
    const issue2 = createJiraIssue({
      key: "SF-205",
      summary: "Migrate SQLite WAL settings",
      status: "To Do",
      priority: "Medium",
      assignee: "Grace Hopper",
    });
    const detail1 = createJiraIssueDetail({
      key: "SF-101",
      url: "https://acme.atlassian.net/browse/SF-101",
    });

    await app.boot(
      createPopulatedSeed({
        jiraIssues: [issue1, issue2],
        jiraIssueDetails: { "SF-101": detail1 },
      }),
    );

    await app.sidebar.openAtlassianIssues();

    await expect(app.issues.atlassianHeading).toBeVisible();
    await expect(app.page.getByText("Connected as ada@acme.dev")).toBeVisible();

    await app.issues.searchJira("SF-101");

    await expect
      .poll(async () => (await app.getCalls("search_atlassian_issues")).length)
      .toBe(1);
    expect((await app.getCalls("search_atlassian_issues"))[0].args).toEqual({
      query: "SF-101",
      maxResults: 25,
    });

    await expect(app.issues.jiraResults.getByText("SF-101")).toBeVisible();
    await expect(app.issues.jiraResults.getByText("SF-205")).toHaveCount(0);

    // Quick filter My Open populates JQL and lists all matching issues
    await app.issues.myOpenButton.click();
    await expect
      .poll(async () => (await app.getCalls("search_atlassian_issues")).length)
      .toBe(2);
    expect(
      (await app.getCalls("search_atlassian_issues"))[1].args.query,
    ).toContain("assignee = currentUser()");
    await expect(app.issues.jiraResults.getByText("SF-205")).toBeVisible();

    // Open SF-101 detail pane
    await app.issues.selectJiraResult("SF-101");
    await expect(
      app.issues.jiraDetail.getByRole("heading", {
        level: 2,
        name: "Fix authentication redirect",
      }),
    ).toBeVisible();
    await expect(app.issues.jiraDetail).toContainText("Ada Lovelace");
    await expect(app.issues.jiraDetail).toContainText("Comments (1)");

    await app.issues.jiraDetail
      .getByRole("link", { name: "Open in Jira" })
      .click();
    await expect
      .poll(async () => (await app.getCalls("open_external_url")).length)
      .toBe(1);
    expect((await app.getCalls("open_external_url"))[0].args.url).toBe(
      "https://acme.atlassian.net/browse/SF-101",
    );
  });

  test("T1.2 GitHub Issues repo select, quick filters, #number search, and detail view", async ({
    app,
  }) => {
    const project2 = createProject({
      id: 2,
      name: "docs-site",
      path: "/Users/dev/Projects/docs-site",
      github_connector_id: "gh-1",
    });
    const ghIssue1 = createGithubIssue({
      key: "#42",
      number: 42,
      repo: "acme/klingkrunk",
      summary: "Add OAuth retry backoff",
      labels: ["bug"],
    });
    const ghIssue2 = createGithubIssue({
      key: "#7",
      number: 7,
      repo: "acme/docs-site",
      summary: "Update CLI reference",
      labels: ["docs"],
    });

    await app.boot(
      createPopulatedSeed({
        projects: [
          createProject({ id: 1, github_connector_id: "gh-1" }),
          project2,
        ],
        githubRepoByPath: {
          "/Users/dev/Projects/klingkrunk": ["acme", "klingkrunk"],
          "/Users/dev/Projects/docs-site": ["acme", "docs-site"],
        },
        githubIssues: [ghIssue1, ghIssue2],
        githubIssueDetails: {
          "acme/klingkrunk#42": createGithubIssueDetail({
            key: "#42",
            number: 42,
            repo: "acme/klingkrunk",
          }),
          "acme/docs-site#7": createGithubIssueDetail({
            key: "#7",
            number: 7,
            repo: "acme/docs-site",
            summary: "Update CLI reference",
            url: "https://github.com/acme/docs-site/issues/7",
          }),
        },
      }),
    );

    await app.sidebar.openGithubIssues();
    await expect(app.issues.githubHeading).toBeVisible();

    await app.issues.searchGithub("#42");
    await expect(app.issues.githubResults.getByText("#42")).toBeVisible();

    await app.issues.selectGithubResult("#42");
    await expect(
      app.issues.githubDetail.getByRole("heading", {
        level: 2,
        name: "Add OAuth retry backoff",
      }),
    ).toBeVisible();
    await expect(app.issues.githubDetail).toContainText("Comments (1)");
    await expect(
      app.issues.githubDetail.getByRole("link", { name: "Open in GitHub" }),
    ).toBeVisible();

    // Switch repository & trigger quick filter
    await app.issues.selectRepo("acme/docs-site");
    await app.issues.assignedToMeButton.click();

    await expect(app.issues.githubResults.getByText("#7")).toBeVisible();
    const ghSearches = await app.getCalls("search_github_issues");
    expect(ghSearches[ghSearches.length - 1].args).toMatchObject({
      owner: "acme",
      repo: "docs-site",
      query: "is:open assignee:@me",
      projectId: 2,
    });
  });

  test("T1.3 Refresh Issue updates TaskHeader", async ({ app }) => {
    await app.boot(
      createPopulatedSeed({
        jiraIssueDetails: {
          "SF-101": createJiraIssueDetail({
            key: "SF-101",
            summary: "Fix authentication redirect & PKCE",
            status: "Done",
            description: "Updated remote Jira description.",
          }),
        },
      }),
    );

    await expect(app.taskHeader.issueBadge).toContainText(
      "SF-101 · In Progress",
    );

    await app.taskHeader.refreshIssue();
    await expect
      .poll(async () => (await app.getCalls("refresh_task_issue")).length)
      .toBe(1);
    expect((await app.getCalls("refresh_task_issue"))[0].args).toEqual({
      id: 1,
    });

    await expect(
      app.pageHeading("Fix authentication redirect & PKCE"),
    ).toBeVisible();
    await expect(app.taskHeader.issueBadge).toContainText("SF-101 · Done");
  });

  test("T1.3b TaskHeader renders combined clickable/non-clickable badge, removes old buttons, and exposes ActionMenu states", async ({
    app,
  }) => {
    const validTask = createTask({
      id: 1,
      issue_key: "SF-101",
      issue_status: "In Progress",
      issue_url: "https://acme.atlassian.net/browse/SF-101",
    });
    const emptyStatusTask = createTask({
      id: 2,
      issue_key: "SF-102",
      issue_summary: "No status or URL task",
      issue_status: "",
      issue_url: null,
      updated_at: "2026-11-28T09:30:00Z",
    });
    const invalidUrlTask = createTask({
      id: 3,
      issue_key: "#77",
      issue_provider: "github",
      issue_summary: "Invalid URL task",
      issue_status: "Open",
      issue_url: "javascript:alert(1)",
      updated_at: "2026-11-28T09:00:00Z",
    });

    await app.boot(
      createPopulatedSeed({
        tasks: [validTask, emptyStatusTask, invalidUrlTask],
        stepsByTask: {
          1: createTaskSteps(1),
          2: createTaskSteps(2),
          3: createTaskSteps(3),
        },
      }),
      {
        beforeGoto: () =>
          app.overrideCommand("archive_task", () => {
            return new globalThis.Promise((resolve) => {
              globalThis.__resolveArchive = resolve;
            });
          }),
      },
    );

    // Removed buttons do not exist in TaskHeader
    await expect(app.taskHeader.toggleIssueDescriptionButton).toHaveCount(0);
    await expect(app.taskHeader.openTerminalButton).toHaveCount(0);
    await expect(app.taskHeader.standaloneArchiveButton).toHaveCount(0);
    await expect(app.taskHeader.standaloneDeleteButton).toHaveCount(0);
    await expect(app.taskHeader.refreshIssueButton).toBeVisible();
    await expect(app.taskHeader.actionsMenuTrigger).toBeVisible();

    // Combined clickable issue badge opens issue_url
    await expect(app.taskHeader.issueBadge).toHaveText("SF-101 · In Progress");
    await expect(app.taskHeader.issueBadge).toHaveAttribute(
      "href",
      "https://acme.atlassian.net/browse/SF-101",
    );
    await app.taskHeader.openExternalIssueLink();
    await expect
      .poll(async () => (await app.getCalls("open_external_url")).length)
      .toBe(1);
    expect((await app.getCalls("open_external_url"))[0].args.url).toBe(
      "https://acme.atlassian.net/browse/SF-101",
    );

    // Archiving shows disabled "Archiving..." item inside ActionMenu while pending
    await app.taskHeader.archiveTask();
    await app.taskHeader.openActionsMenu();
    await expect(app.taskHeader.archivingMenuItem).toBeDisabled();
    await expect(app.taskHeader.deleteMenuItem).toBeVisible();
    await app.page.evaluate(() => {
      globalThis.__resolveArchive({
        ...globalThis.__seed?.tasks?.[0],
        id: 1,
        archived_at: "2026-11-28T12:00:00Z",
        worktree_path: "",
      });
    });
    await expect(app.taskHeader.archivedBadge).toBeVisible();

    // Empty status + missing issue_url renders non-clickable key-only span
    await app.sidebar.selectTask("SF-102");
    await expect(app.taskHeader.issueBadge).toHaveText("SF-102");
    await expect(app.taskHeader.issueBadge).not.toHaveAttribute("href", /.+/);

    // Invalid issue_url renders non-clickable combined badge
    await app.sidebar.selectTask("#77");
    await expect(app.taskHeader.issueBadge).toHaveText("#77 · Open");
    await expect(app.taskHeader.issueBadge).not.toHaveAttribute("href", /.+/);
  });

  test("T1.4 Clean Archive from TaskHeader moves task into collapsed Archived (1)", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed());

    await app.taskHeader.archiveTask();

    await expect
      .poll(async () => (await app.getCalls("archive_task")).length)
      .toBe(1);
    expect((await app.getCalls("archive_task"))[0].args).toEqual({
      taskId: 1,
      forceWorktree: false,
    });

    await expect(app.taskHeader.archivedBadge).toBeVisible();
    await expect(app.sidebar.activeTasksCount).toHaveText("0");
    await expect(app.sidebar.archivedToggle).toBeVisible();
    await expect(app.sidebar.archivedToggle).toContainText("Archived (1)");
    await expect(app.sidebar.archivedToggle).toContainText("▸");

    await app.sidebar.toggleArchivedSection();
    await expect(app.sidebar.archivedToggle).toContainText("▾");
    await expect(app.sidebar.archivedTaskItem("SF-101")).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  test("T1.5 Clean Archive & Remove Worktree from TimelineArchiveStep on merged PR", async ({
    app,
  }) => {
    const mergedPr = createPrDetails({ state: "merged" });
    await app.boot(
      createPopulatedSeed({
        prDetailsByTask: { 1: mergedPr },
        prDetailsByUrl: {
          "https://github.com/acme/klingkrunk/pull/88": mergedPr,
        },
      }),
    );

    await expect(app.timeline.prMergedHeading).toBeVisible();
    await expect(app.timeline.main.getByText("Final step")).toBeVisible();

    await app.timeline.archiveAndRemoveWorktree();

    await expect(app.timeline.archivedFinalHeading).toBeVisible();
    await expect(
      app.timeline.main.getByText(
        "This task is archived and read-only. Worktree has been removed.",
      ),
    ).toBeVisible();
  });

  test("T1.6 Clean Delete Task with worktree checkbox transitions to empty state", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed());

    await app.taskHeader.deleteTask();
    const dialog = app.page.getByRole("dialog", { name: "Delete task" });
    await expect(dialog).toBeVisible();

    const removeCb = dialog.getByLabel(
      /Also remove git worktree feat-SF-101-fix-auth-redirect/,
    );
    const forceCb = dialog.getByLabel(/Force remove/);
    await expect(removeCb).toBeChecked();
    await expect(forceCb).not.toBeChecked();

    await app.confirmDialog.confirm("Delete Task");
    await expect(dialog).toBeHidden();

    await expect
      .poll(async () => (await app.getCalls("delete_task")).length)
      .toBe(1);
    expect((await app.getCalls("delete_task"))[0].args).toEqual({
      id: 1,
      removeWorktree: true,
      forceWorktree: false,
    });

    await expect(app.timeline.emptyStateHeading).toBeVisible();
  });
});

test.describe("Tier 2 — F8 Issue Browsers & Lifecycle Boundary & Error Cases", () => {
  test("T2.1 Jira disconnected empty state, empty search, and search/detail IPC failures", async ({
    app,
    openAppPage,
  }) => {
    await app.boot(
      createEmptySeed({
        atlassianStatus: createAtlassianStatus({ status: "disconnected" }),
      }),
    );

    await app.sidebar.openAtlassianIssues();
    await expect(
      app.page.getByRole("heading", {
        level: 2,
        name: "Atlassian MCP v2 not connected",
      }),
    ).toBeVisible();
    await app.issues.connectAtlassianButton.click();
    await expect(app.settingsDialog.root).toBeVisible();

    // Connected error & empty states on fresh page
    const appB = await openAppPage();
    await appB.boot(createPopulatedSeed());

    await appB.sidebar.openAtlassianIssues();

    await appB.issues.searchJira("nonexistent");
    await expect(
      appB.page.getByText("No issues matched your query."),
    ).toBeVisible();

    // Search failure
    await appB.failCommand("search_atlassian_issues", "Jira API timeout", {
      once: true,
    });
    await appB.issues.searchButton.click();
    await expect(appB.page.getByText("Jira API timeout")).toBeVisible();

    // Detail failure
    await appB.issues.searchJira("SF-101");
    await appB.failCommand("get_atlassian_issue", "Permission denied", {
      once: true,
    });
    await appB.issues.selectJiraResult("SF-101");
    await expect(
      appB.issues.jiraDetail.getByText("Permission denied"),
    ).toBeVisible();
  });

  test("T2.2 GitHub Issues empty repos ('Go to Projects'), empty search, and repo-switch reset", async ({
    app,
    openAppPage,
  }) => {
    await app.boot(
      createPopulatedSeed({
        githubRepoByPath: {},
      }),
    );

    await app.sidebar.openGithubIssues();
    await expect(
      app.page.getByRole("heading", {
        level: 2,
        name: "No GitHub project repositories found",
      }),
    ).toBeVisible();
    await app.issues.goToProjectsButton.click();
    await expect(app.projects.heading).toBeVisible();

    // Repo-switch clears prior search errors & empty search results
    const appB = await openAppPage();
    await appB.boot(
      createPopulatedSeed({
        projects: [
          createProject({ id: 1, github_connector_id: "gh-1" }),
          createProject({
            id: 2,
            name: "docs-site",
            path: "/Users/dev/Projects/docs-site",
            github_connector_id: "gh-1",
          }),
        ],
        githubRepoByPath: {
          "/Users/dev/Projects/klingkrunk": ["acme", "klingkrunk"],
          "/Users/dev/Projects/docs-site": ["acme", "docs-site"],
        },
      }),
    );

    await appB.sidebar.openGithubIssues();

    // Open an issue detail pane, trigger a search error, then switch repo -> clears detail, errors & results
    await appB.issues.searchGithub("#42");
    await appB.issues.selectGithubResult("#42");
    await expect(
      appB.issues.githubDetail.getByRole("heading", {
        level: 2,
        name: "Add OAuth retry backoff",
      }),
    ).toBeVisible();

    await appB.failCommand("search_github_issues", "GitHub GraphQL 502", {
      once: true,
    });
    await appB.issues.searchButton.click();
    await expect(appB.page.getByText("GitHub GraphQL 502")).toBeVisible();

    await appB.issues.selectRepo("acme/docs-site");
    await expect(appB.page.getByText("GitHub GraphQL 502")).toHaveCount(0);
    await expect(
      appB.issues.githubDetail.getByText(
        "Select an issue from the list to read its details.",
      ),
    ).toBeVisible();
    await expect(
      appB.issues.githubDetail.getByRole("heading", {
        level: 2,
        name: "Add OAuth retry backoff",
      }),
    ).toHaveCount(0);
    await expect(
      appB.page.getByText(
        "Select a repository and enter a query, #number, or leave blank and click Search to list open issues.",
      ),
    ).toBeVisible();

    await appB.issues.searchButton.click();
    await expect(
      appB.page.getByText("No issues matched your query."),
    ).toBeVisible();
  });

  test("T2.3 Force-Archive cancel keeps task active vs confirm passes forceWorktree: true and double-failure banner", async ({
    app,
  }) => {
    await app.boot(
      createPopulatedSeed({
        dirtyTaskIds: [1],
      }),
    );

    await app.taskHeader.archiveTask();
    const dialog = app.page.getByRole("dialog", {
      name: "Worktree has uncommitted changes",
    });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("contains modified or untracked files");

    // Cancel preserves active state and issues 0 additional archive_task calls
    await app.confirmDialog.cancel();
    await expect(dialog).toBeHidden();
    await expect(app.taskHeader.archivedBadge).toHaveCount(0);
    expect((await app.getCalls("archive_task")).map((c) => c.args)).toEqual([
      { taskId: 1, forceWorktree: false },
    ]);

    // Double failure when force archive also rejects -> closes dialog and shows tasksStore.errorMsg
    await app.taskHeader.archiveTask();
    await app.failCommand("archive_task", "Permission denied on worktree", {
      once: true,
    });
    await app.confirmDialog.confirm("Force Archive & Remove Worktree");
    await expect(dialog).toBeHidden();
    await expect(
      app.page.getByText("Permission denied on worktree"),
    ).toBeVisible();

    // Retry force archive succeeds
    await app.taskHeader.archiveTask();
    await app.confirmDialog.confirm("Force Archive & Remove Worktree");
    await expect(app.taskHeader.archivedBadge).toBeVisible();
    expect((await app.getCalls("archive_task")).map((c) => c.args)).toEqual([
      { taskId: 1, forceWorktree: false },
      { taskId: 1, forceWorktree: false },
      { taskId: 1, forceWorktree: true },
      { taskId: 1, forceWorktree: false },
      { taskId: 1, forceWorktree: true },
    ]);
  });

  test("T2.4 DeleteTaskDialog retains error on dirty worktree, retries with Force remove, and supports keep-worktree", async ({
    app,
    openAppPage,
  }) => {
    await app.boot(
      createPopulatedSeed({
        dirtyTaskIds: [1],
      }),
    );

    await app.taskHeader.deleteTask();
    const dialog = app.page.getByRole("dialog", { name: "Delete task" });
    await app.confirmDialog.confirm("Delete Task");

    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("contains modified or untracked files");

    await dialog.getByLabel(/Force remove/).check();
    await app.confirmDialog.confirm("Delete Task");
    await expect(dialog).toBeHidden();

    const deleteCalls = await app.getCalls("delete_task");
    expect(deleteCalls.map((c) => c.args.forceWorktree)).toEqual([false, true]);
    await expect(app.timeline.emptyStateHeading).toBeVisible();

    // Sub-case B: unchecking Also remove git worktree sends removeWorktree: false
    const appB = await openAppPage();
    await appB.boot(createPopulatedSeed());

    await appB.taskHeader.deleteTask();
    const dialogB = appB.page.getByRole("dialog", { name: "Delete task" });
    await dialogB.getByLabel(/Also remove git worktree/).uncheck();
    await expect(dialogB.getByLabel(/Force remove/)).toHaveCount(0);
    await appB.confirmDialog.confirm("Delete Task");
    expect((await appB.getCalls("delete_task"))[0].args).toEqual({
      id: 1,
      removeWorktree: false,
      forceWorktree: false,
    });
  });

  test("T2.5 refresh_task_issue failure displays error banner while preserving task state and re-enabling button", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed(), {
      beforeGoto: () =>
        app.failCommand("refresh_task_issue", "Atlassian token expired", {
          once: true,
        }),
    });

    await app.taskHeader.refreshIssue();

    await expect(app.page.getByText("Atlassian token expired")).toBeVisible();
    await expect(app.taskHeader.refreshIssueButton).toBeEnabled();
    await expect(app.pageHeading("Fix authentication redirect")).toBeVisible();

    // Retry succeeds and clears banner
    await app.clearCalls();
    await app.taskHeader.refreshIssue();
    await expect
      .poll(async () => (await app.getCalls("refresh_task_issue")).length)
      .toBe(1);
    await expect(app.page.getByText("Atlassian token expired")).toHaveCount(0);
  });

  test("T2.6 Archived task read-only UI and DeleteTaskDialog without worktree checkboxes", async ({
    app,
  }) => {
    const archived = createTask({
      id: 1,
      issue_key: "SF-909",
      issue_summary: "Read-only archived task",
      archived_at: "2026-11-28T09:00:00Z",
      worktree_name: "",
      worktree_path: "",
      pr_url: null,
    });
    await app.boot(
      createPopulatedSeed({
        tasks: [archived],
        stepsByTask: {
          1: createTaskSteps(1, {
            workflow_step_1: { status: "failed" },
            workflow_step_1_notify: { status: "failed", completed_at: null },
          }),
        },
        telemetryByTask: { 1: [createTelemetry({ task_id: 1 })] },
        jiraIssueDetails: {
          "SF-909": createJiraIssueDetail({
            key: "SF-909",
            summary: "Read-only archived task (refreshed)",
          }),
        },
      }),
    );

    await expect(app.taskHeader.archivedBadge).toBeVisible();
    await expect(app.taskHeader.openTerminalButton).toHaveCount(0);
    await expect(app.taskHeader.standaloneArchiveButton).toHaveCount(0);
    await expect(app.taskTabs.newTerminalButton).toHaveCount(0);
    await expect(app.timeline.claudeSessionButton).toHaveCount(0);
    await expect(app.timeline.retryFromHereButton).toHaveCount(0);

    await app.taskHeader.openActionsMenu();
    await expect(app.taskHeader.archiveMenuItem).toHaveCount(0);
    await expect(app.taskHeader.deleteMenuItem).toBeVisible();
    // Close menu before clicking Refresh Issue
    await app.page.keyboard.press("Escape");

    // Refresh Issue still works on archived tasks
    await app.taskHeader.refreshIssue();
    await expect(
      app.pageHeading("Read-only archived task (refreshed)"),
    ).toBeVisible();

    // Delete modal omits worktree checkboxes and sends removeWorktree: false
    await app.taskHeader.deleteTask();
    const dialog = app.page.getByRole("dialog", { name: "Delete task" });
    await expect(dialog.getByLabel(/Also remove git worktree/)).toHaveCount(0);
    await app.confirmDialog.confirm("Delete Task");

    expect((await app.getCalls("delete_task"))[0].args).toEqual({
      id: 1,
      removeWorktree: false,
      forceWorktree: false,
    });
  });
});
