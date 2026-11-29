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
  installSandboxDistRoute,
  test,
} from "./helpers/fixtures.js";
import {
  clearCalls,
  failCommand,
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

test.describe("Tier 1 — F8 Standalone Issue Browsers & Lifecycle Core Flows", () => {
  test("T1.1 Atlassian Issues search, Quick Filter 'My Open', and issue detail pane", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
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

    await installTauriMock(
      page,
      createPopulatedSeed({
        jiraIssues: [issue1, issue2],
        jiraIssueDetails: { "SF-101": detail1 },
      }),
    );
    await page.goto("/");

    const sidebar = page.locator("aside[aria-label='Task sidebar']");
    await sidebar.getByRole("button", { name: "Atlassian Issues" }).click();

    await expect(
      page.getByRole("heading", { level: 1, name: "Atlassian Issues" }),
    ).toBeVisible();
    await expect(page.getByText("Connected as ada@acme.dev")).toBeVisible();

    const searchInput = page.getByPlaceholder(
      /Search issues by text, key \(e\.g\. PROJ-123\)/,
    );
    await searchInput.fill("SF-101");
    await page.getByRole("button", { name: "Search", exact: true }).click();

    await expect
      .poll(
        async () => (await getCalls(page, "search_atlassian_issues")).length,
      )
      .toBe(1);
    expect((await getCalls(page, "search_atlassian_issues"))[0].args).toEqual({
      query: "SF-101",
      maxResults: 25,
    });

    const resultsRegion = page.getByRole("region", {
      name: "Issue search results",
    });
    await expect(resultsRegion.getByText("SF-101")).toBeVisible();
    await expect(resultsRegion.getByText("SF-205")).toHaveCount(0);

    // Quick filter My Open populates JQL and lists all matching issues
    await page.getByRole("button", { name: "My Open" }).click();
    await expect
      .poll(
        async () => (await getCalls(page, "search_atlassian_issues")).length,
      )
      .toBe(2);
    expect(
      (await getCalls(page, "search_atlassian_issues"))[1].args.query,
    ).toContain("assignee = currentUser()");
    await expect(resultsRegion.getByText("SF-205")).toBeVisible();

    // Open SF-101 detail pane
    await resultsRegion.getByRole("button", { name: /SF-101/ }).click();
    const detailRegion = page.getByRole("region", { name: "Issue details" });
    await expect(
      detailRegion.getByRole("heading", {
        level: 2,
        name: "Fix authentication redirect",
      }),
    ).toBeVisible();
    await expect(detailRegion).toContainText("Ada Lovelace");
    await expect(detailRegion).toContainText("Comments (1)");

    await detailRegion.getByRole("link", { name: "Open in Jira" }).click();
    await expect
      .poll(async () => (await getCalls(page, "open_external_url")).length)
      .toBe(1);
    expect((await getCalls(page, "open_external_url"))[0].args.url).toBe(
      "https://acme.atlassian.net/browse/SF-101",
    );
    expect(errors).toEqual([]);
  });

  test("T1.2 GitHub Issues repo select, quick filters, #number search, and detail view", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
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

    await installTauriMock(
      page,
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
    await page.goto("/");

    await page
      .locator("aside[aria-label='Task sidebar']")
      .getByRole("button", { name: "GitHub Issues" })
      .click();

    await expect(
      page.getByRole("heading", { level: 1, name: "GitHub Issues" }),
    ).toBeVisible();

    const searchInput = page.getByPlaceholder(
      /Search issues by text, #number \(e\.g\. #123\)/,
    );
    await searchInput.fill("#42");
    await page.getByRole("button", { name: "Search", exact: true }).click();

    const resultsRegion = page.getByRole("region", {
      name: "GitHub issue search results",
    });
    await expect(resultsRegion.getByText("#42")).toBeVisible();

    await resultsRegion.getByRole("button", { name: /#42/ }).click();
    const detailRegion = page.getByRole("region", {
      name: "GitHub issue details",
    });
    await expect(
      detailRegion.getByRole("heading", {
        level: 2,
        name: "Add OAuth retry backoff",
      }),
    ).toBeVisible();
    await expect(detailRegion).toContainText("Comments (1)");
    await expect(
      detailRegion.getByRole("link", { name: "Open in GitHub" }),
    ).toBeVisible();

    // Switch repository & trigger quick filter
    const repoSelect = page.getByLabel("Select repository");
    await repoSelect.selectOption("acme/docs-site");
    await page.getByRole("button", { name: "Assigned to me" }).click();

    await expect(resultsRegion.getByText("#7")).toBeVisible();
    const ghSearches = await getCalls(page, "search_github_issues");
    expect(ghSearches[ghSearches.length - 1].args).toMatchObject({
      owner: "acme",
      repo: "docs-site",
      query: "is:open assignee:@me",
      projectId: 2,
    });
    expect(errors).toEqual([]);
  });

  test("T1.3 Refresh Issue updates TaskHeader and IssueDetailDrawer", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(
      page,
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
    await page.goto("/");

    await page
      .getByRole("button", { name: "Toggle issue description" })
      .click();
    const drawer = page.locator("aside[aria-label='Jira description']");
    await expect(drawer).toContainText("Redirect drops query params.");

    await page.getByRole("button", { name: "Refresh Issue" }).click();
    await expect
      .poll(async () => (await getCalls(page, "refresh_task_issue")).length)
      .toBe(1);
    expect((await getCalls(page, "refresh_task_issue"))[0].args).toEqual({
      id: 1,
    });

    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "Fix authentication redirect & PKCE",
      }),
    ).toBeVisible();
    await expect(drawer).toContainText("Updated remote Jira description.");
    await expect(drawer.locator("dl")).toContainText("Done");
    expect(errors).toEqual([]);
  });

  test("T1.4 Clean Archive from TaskHeader moves task into collapsed Archived (1)", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(page, createPopulatedSeed());
    await page.goto("/");

    await page
      .getByRole("button", { name: "Archive task and remove worktree" })
      .click();

    await expect
      .poll(async () => (await getCalls(page, "archive_task")).length)
      .toBe(1);
    expect((await getCalls(page, "archive_task"))[0].args).toEqual({
      taskId: 1,
      forceWorktree: false,
    });

    await expect(
      page.locator("header").getByText("Archived", { exact: true }),
    ).toBeVisible();

    const sidebar = page.locator("aside[aria-label='Task sidebar']");
    await expect(
      sidebar.locator("h2", { hasText: "Tasks" }).locator("..").locator("span"),
    ).toHaveText("0");
    const archivedToggle = sidebar.getByRole("button", {
      name: /Archived \(1\)/,
    });
    await expect(archivedToggle).toBeVisible();
    await expect(archivedToggle).toContainText("▸");

    await archivedToggle.click();
    await expect(archivedToggle).toContainText("▾");
    await expect(
      sidebar.locator(
        "button[title='SF-101: Fix authentication redirect (Archived)']",
      ),
    ).toHaveAttribute("aria-current", "page");
    expect(errors).toEqual([]);
  });

  test("T1.5 Clean Archive & Remove Worktree from TimelineArchiveStep on merged PR", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    const mergedPr = createPrDetails({ state: "merged" });
    await installTauriMock(
      page,
      createPopulatedSeed({
        prDetailsByTask: { 1: mergedPr },
        prDetailsByUrl: {
          "https://github.com/acme/klingkrunk/pull/88": mergedPr,
        },
      }),
    );
    await page.goto("/");

    await expect(
      page.getByRole("heading", { level: 3, name: "PR merged" }),
    ).toBeVisible();
    await expect(page.getByText("Final step")).toBeVisible();

    await page
      .getByRole("button", { name: "Archive & Remove Worktree" })
      .click();

    await expect(
      page.getByRole("heading", {
        level: 3,
        name: "Task archived & worktree removed",
      }),
    ).toBeVisible();
    await expect(
      page.getByText(
        "This task is archived and read-only. Worktree has been removed.",
      ),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("T1.6 Clean Delete Task with worktree checkbox transitions to empty state", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(page, createPopulatedSeed());
    await page.goto("/");

    await page.getByRole("button", { name: "Delete", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Delete task" });
    await expect(dialog).toBeVisible();

    const removeCb = dialog.getByLabel(
      /Also remove git worktree feat-SF-101-fix-auth-redirect/,
    );
    const forceCb = dialog.getByLabel(/Force remove/);
    await expect(removeCb).toBeChecked();
    await expect(forceCb).not.toBeChecked();

    await dialog.getByRole("button", { name: "Delete Task" }).click();
    await expect(dialog).toBeHidden();

    await expect
      .poll(async () => (await getCalls(page, "delete_task")).length)
      .toBe(1);
    expect((await getCalls(page, "delete_task"))[0].args).toEqual({
      id: 1,
      removeWorktree: true,
      forceWorktree: false,
    });

    await expect(
      page.getByRole("heading", { level: 2, name: "No tasks yet" }),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });
});

test.describe("Tier 2 — F8 Issue Browsers & Lifecycle Boundary & Error Cases", () => {
  test("T2.1 Jira disconnected empty state, empty search, and search/detail IPC failures", async ({
    page,
    context,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(
      page,
      createEmptySeed({
        atlassianStatus: createAtlassianStatus({ status: "disconnected" }),
      }),
    );
    await page.goto("/");

    await page
      .locator("aside[aria-label='Task sidebar']")
      .getByRole("button", { name: "Atlassian Issues" })
      .click();
    await expect(
      page.getByRole("heading", {
        level: 2,
        name: "Atlassian MCP v2 not connected",
      }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Connect Atlassian" }).click();
    await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();

    // Connected error & empty states on fresh page
    const pageB = await context.newPage();
    await installSandboxDistRoute(pageB);
    const errorsB = attachErrorGuards(pageB);
    await installTauriMock(pageB, createPopulatedSeed());
    await pageB.goto("/");

    await pageB
      .locator("aside[aria-label='Task sidebar']")
      .getByRole("button", { name: "Atlassian Issues" })
      .click();

    await pageB
      .getByPlaceholder(/Search issues by text, key/)
      .fill("nonexistent");
    await pageB.getByRole("button", { name: "Search", exact: true }).click();
    await expect(
      pageB.getByText("No issues matched your query."),
    ).toBeVisible();

    // Search failure
    await failCommand(pageB, "search_atlassian_issues", "Jira API timeout", {
      once: true,
    });
    await pageB.getByRole("button", { name: "Search", exact: true }).click();
    await expect(pageB.getByText("Jira API timeout")).toBeVisible();

    // Detail failure
    await pageB.getByPlaceholder(/Search issues by text, key/).fill("SF-101");
    await pageB.getByRole("button", { name: "Search", exact: true }).click();
    await failCommand(pageB, "get_atlassian_issue", "Permission denied", {
      once: true,
    });
    await pageB
      .getByRole("region", { name: "Issue search results" })
      .getByRole("button", { name: /SF-101/ })
      .click();
    await expect(
      pageB
        .getByRole("region", { name: "Issue details" })
        .getByText("Permission denied"),
    ).toBeVisible();

    await pageB.close();
    expect(errors).toEqual([]);
    expect(errorsB).toEqual([]);
  });

  test("T2.2 GitHub Issues empty repos ('Go to Projects'), empty search, and repo-switch reset", async ({
    page,
    context,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(
      page,
      createPopulatedSeed({
        githubRepoByPath: {},
      }),
    );
    await page.goto("/");

    await page
      .locator("aside[aria-label='Task sidebar']")
      .getByRole("button", { name: "GitHub Issues" })
      .click();
    await expect(
      page.getByRole("heading", {
        level: 2,
        name: "No GitHub project repositories found",
      }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Go to Projects" }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: "Projects" }),
    ).toBeVisible();

    // Repo-switch clears prior search errors & empty search results
    const pageB = await context.newPage();
    await installSandboxDistRoute(pageB);
    const errorsB = attachErrorGuards(pageB);
    await installTauriMock(
      pageB,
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
    await pageB.goto("/");

    await pageB
      .locator("aside[aria-label='Task sidebar']")
      .getByRole("button", { name: "GitHub Issues" })
      .click();

    // Open an issue detail pane, trigger a search error, then switch repo -> clears detail, errors & results
    await pageB.getByPlaceholder(/Search issues by text, #number/).fill("#42");
    await pageB.getByRole("button", { name: "Search", exact: true }).click();
    await pageB
      .getByRole("region", { name: "GitHub issue search results" })
      .getByRole("button", { name: /#42/ })
      .click();
    const detailRegionB = pageB.getByRole("region", {
      name: "GitHub issue details",
    });
    await expect(
      detailRegionB.getByRole("heading", {
        level: 2,
        name: "Add OAuth retry backoff",
      }),
    ).toBeVisible();

    await failCommand(pageB, "search_github_issues", "GitHub GraphQL 502", {
      once: true,
    });
    await pageB.getByRole("button", { name: "Search", exact: true }).click();
    await expect(pageB.getByText("GitHub GraphQL 502")).toBeVisible();

    await pageB.getByLabel("Select repository").selectOption("acme/docs-site");
    await expect(pageB.getByText("GitHub GraphQL 502")).toHaveCount(0);
    await expect(
      detailRegionB.getByText(
        "Select an issue from the list to read its details.",
      ),
    ).toBeVisible();
    await expect(
      detailRegionB.getByRole("heading", {
        level: 2,
        name: "Add OAuth retry backoff",
      }),
    ).toHaveCount(0);
    await expect(
      pageB.getByText(
        "Select a repository and enter a query, #number, or leave blank and click Search to list open issues.",
      ),
    ).toBeVisible();

    await pageB.getByRole("button", { name: "Search", exact: true }).click();
    await expect(
      pageB.getByText("No issues matched your query."),
    ).toBeVisible();

    await pageB.close();
    expect(errors).toEqual([]);
    expect(errorsB).toEqual([]);
  });

  test("T2.3 Force-Archive cancel keeps task active vs confirm passes forceWorktree: true and double-failure banner", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(
      page,
      createPopulatedSeed({
        dirtyTaskIds: [1],
      }),
    );
    await page.goto("/");

    await page
      .getByRole("button", { name: "Archive task and remove worktree" })
      .click();
    const dialog = page.getByRole("dialog", {
      name: "Worktree has uncommitted changes",
    });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("contains modified or untracked files");

    // Cancel preserves active state and issues 0 additional archive_task calls
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    await expect(
      page.locator("header").getByText("Archived", { exact: true }),
    ).toHaveCount(0);
    expect((await getCalls(page, "archive_task")).map((c) => c.args)).toEqual([
      { taskId: 1, forceWorktree: false },
    ]);

    // Double failure when force archive also rejects -> closes dialog and shows tasksStore.errorMsg
    await page
      .getByRole("button", { name: "Archive task and remove worktree" })
      .click();
    await failCommand(page, "archive_task", "Permission denied on worktree", {
      once: true,
    });
    await dialog
      .getByRole("button", { name: "Force Archive & Remove Worktree" })
      .click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText("Permission denied on worktree")).toBeVisible();

    // Retry force archive succeeds
    await page
      .getByRole("button", { name: "Archive task and remove worktree" })
      .click();
    await dialog
      .getByRole("button", { name: "Force Archive & Remove Worktree" })
      .click();
    await expect(
      page.locator("header").getByText("Archived", { exact: true }),
    ).toBeVisible();
    expect((await getCalls(page, "archive_task")).map((c) => c.args)).toEqual([
      { taskId: 1, forceWorktree: false },
      { taskId: 1, forceWorktree: false },
      { taskId: 1, forceWorktree: true },
      { taskId: 1, forceWorktree: false },
      { taskId: 1, forceWorktree: true },
    ]);
    expect(errors).toEqual([]);
  });

  test("T2.4 DeleteTaskDialog retains error on dirty worktree, retries with Force remove, and supports keep-worktree", async ({
    page,
    context,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(
      page,
      createPopulatedSeed({
        dirtyTaskIds: [1],
      }),
    );
    await page.goto("/");

    await page.getByRole("button", { name: "Delete", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Delete task" });
    await dialog.getByRole("button", { name: "Delete Task" }).click();

    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("contains modified or untracked files");

    await dialog.getByLabel(/Force remove/).check();
    await dialog.getByRole("button", { name: "Delete Task" }).click();
    await expect(dialog).toBeHidden();

    const deleteCalls = await getCalls(page, "delete_task");
    expect(deleteCalls.map((c) => c.args.forceWorktree)).toEqual([false, true]);
    await expect(
      page.getByRole("heading", { level: 2, name: "No tasks yet" }),
    ).toBeVisible();

    // Sub-case B: unchecking Also remove git worktree sends removeWorktree: false
    const pageB = await context.newPage();
    await installSandboxDistRoute(pageB);
    const errorsB = attachErrorGuards(pageB);
    await installTauriMock(pageB, createPopulatedSeed());
    await pageB.goto("/");

    await pageB.getByRole("button", { name: "Delete", exact: true }).click();
    const dialogB = pageB.getByRole("dialog", { name: "Delete task" });
    await dialogB.getByLabel(/Also remove git worktree/).uncheck();
    await expect(dialogB.getByLabel(/Force remove/)).toHaveCount(0);
    await dialogB.getByRole("button", { name: "Delete Task" }).click();
    expect((await getCalls(pageB, "delete_task"))[0].args).toEqual({
      id: 1,
      removeWorktree: false,
      forceWorktree: false,
    });
    await pageB.close();
    expect(errors).toEqual([]);
    expect(errorsB).toEqual([]);
  });

  test("T2.5 refresh_task_issue failure displays error banner while preserving task state and re-enabling button", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(page, createPopulatedSeed());
    await failCommand(page, "refresh_task_issue", "Atlassian token expired", {
      once: true,
    });
    await page.goto("/");

    const refreshBtn = page.getByRole("button", { name: "Refresh Issue" });
    await refreshBtn.click();

    await expect(page.getByText("Atlassian token expired")).toBeVisible();
    await expect(refreshBtn).toBeEnabled();
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "Fix authentication redirect",
      }),
    ).toBeVisible();

    // Retry succeeds and clears banner
    await clearCalls(page);
    await refreshBtn.click();
    await expect
      .poll(async () => (await getCalls(page, "refresh_task_issue")).length)
      .toBe(1);
    await expect(page.getByText("Atlassian token expired")).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("T2.6 Archived task read-only UI and DeleteTaskDialog without worktree checkboxes", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    const archived = createTask({
      id: 1,
      issue_key: "SF-909",
      issue_summary: "Read-only archived task",
      archived_at: "2026-11-28T09:00:00Z",
      worktree_name: "",
      worktree_path: "",
      pr_url: null,
    });
    await installTauriMock(
      page,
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
    await page.goto("/");

    await expect(
      page.locator("header").getByText("Archived", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Open Terminal in Worktree" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Archive task and remove worktree" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "New terminal tab" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Claude Session" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Retry from here" }),
    ).toHaveCount(0);

    // Refresh Issue still works on archived tasks
    await page.getByRole("button", { name: "Refresh Issue" }).click();
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "Read-only archived task (refreshed)",
      }),
    ).toBeVisible();

    // Delete modal omits worktree checkboxes and sends removeWorktree: false
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Delete task" });
    await expect(dialog.getByLabel(/Also remove git worktree/)).toHaveCount(0);
    await dialog.getByRole("button", { name: "Delete Task" }).click();

    expect((await getCalls(page, "delete_task"))[0].args).toEqual({
      id: 1,
      removeWorktree: false,
      forceWorktree: false,
    });
    expect(errors).toEqual([]);
  });
});
