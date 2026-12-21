import {
  createAtlassianStatus,
  createEmptySeed,
  createGitInfo,
  createGithubAccount,
  createGithubIssue,
  createGithubIssueDetail,
  createJiraIssue,
  createPopulatedSeed,
  createProject,
  createProjectTechnologies,
  createSlackAccount,
  createTask,
  createTaskSteps,
  createTelemetry,
  createTerminalBacklog,
  createWorkflow,
  expect,
  test,
} from "./helpers/fixtures.js";

test.describe("Tier 1 — F2 Projects Management Core Flows", () => {
  test("T1.1 Empty Projects state and Add Project flow with git and tech detection", async ({
    app,
  }) => {
    const newPath = "/Users/dev/Projects/alpha-app";
    await app.boot(
      createEmptySeed({
        dialogResult: newPath,
        gitInfoByPath: {
          [newPath]: createGitInfo({ branch: "feat/init" }),
        },
        techInfoByPath: {
          [newPath]: createProjectTechnologies({
            javascript: { primary_package_manager: "npm" },
          }),
        },
      }),
    );

    await app.sidebar.openProjects();

    await expect(app.projects.heading).toBeVisible();
    await expect(app.projects.emptyStateHeading).toBeVisible();
    await expect(app.projects.addProjectButtons).toHaveCount(2);

    await app.projects.addProject();

    await expect(app.projects.projectHeading("alpha-app")).toBeVisible();
    await expect(app.projects.main.getByText("feat/init")).toBeVisible();
    await expect(app.projects.main.getByText("npm")).toBeVisible();
    await expect(app.projects.javascriptBadges).toBeVisible();
    await expect(app.projects.pathButton(newPath)).toBeVisible();
    await expect(app.sidebar.projectsCount).toHaveText("1");

    const dialogCalls = await app.getCalls("plugin:dialog|open");
    expect(dialogCalls).toHaveLength(1);
    expect(dialogCalls[0].args.options).toEqual({
      directory: true,
      multiple: false,
      title: "Select Project Folder",
    });

    const addCalls = await app.getCalls("add_project");
    expect(addCalls).toHaveLength(1);
    expect(addCalls[0].args).toEqual({ path: newPath });

    await expect
      .poll(async () => {
        const gitCalls = await app.getCalls("get_git_info");
        const techCalls = await app.getCalls("detect_project_technologies");
        return (
          gitCalls.some((c) => c.args.path === newPath) &&
          techCalls.some((c) => c.args.path === newPath)
        );
      })
      .toBe(true);
  });

  test("T1.2 Cancelled folder dialog skips add_project and keeps empty state", async ({
    app,
  }) => {
    await app.boot(createEmptySeed({ dialogResult: null }));

    await app.sidebar.openProjects();
    await app.projects.addProject();

    await expect
      .poll(async () => (await app.getCalls("plugin:dialog|open")).length)
      .toBe(1);
    expect(await app.getCalls("add_project")).toHaveLength(0);
    await expect(app.projects.emptyStateHeading).toBeVisible();
  });

  test("T1.3 Remove project via ProjectPage header ActionMenu succeeds when unreferenced by tasks", async ({
    app,
  }) => {
    const seed = createPopulatedSeed({
      projects: [
        createProject({
          id: 1,
          name: "klingkrunk",
          path: "/Users/dev/Projects/klingkrunk",
        }),
        createProject({
          id: 2,
          name: "beta-lib",
          path: "/Users/dev/Projects/beta-lib",
          updated_at: "2026-11-28T09:00:00Z",
        }),
      ],
    });
    await app.boot(seed);

    await app.sidebar.openProjects();

    await expect(app.projects.projectHeading("beta-lib")).toBeVisible();
    await app.projects.openProject("beta-lib");
    await expect(app.projectPage.heading("beta-lib")).toBeVisible();

    await app.projectPage.openActionsMenu();
    await expect(app.projectPage.deleteActionItem).toBeVisible();
    await expect(app.projectPage.deleteActionItem).toHaveAttribute(
      "class",
      /text-status-danger-text/,
    );
    await app.projectPage.deleteActionItem.click();

    await expect(app.projects.heading).toBeVisible();
    await expect(app.projects.projectHeading("beta-lib")).toHaveCount(0);
    await expect(app.projects.projectHeading("klingkrunk")).toBeVisible();
    await expect(app.sidebar.projectsCount).toHaveText("1");

    const removeCalls = await app.getCalls("remove_project");
    expect(removeCalls).toHaveLength(1);
    expect(removeCalls[0].args).toEqual({ id: 2 });
  });

  test("T1.4 Open project folder invokes open_project_folder without navigating to ProjectPage", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed());

    await app.sidebar.openProjects();
    await app.projects.openProjectFolder("/Users/dev/Projects/klingkrunk");

    await expect
      .poll(async () => (await app.getCalls("open_project_folder")).length)
      .toBe(1);
    const calls = await app.getCalls("open_project_folder");
    expect(calls[0].args).toEqual({
      path: "/Users/dev/Projects/klingkrunk",
    });
    const state = await app.getMockState();
    expect(state.openedFolders).toContain("/Users/dev/Projects/klingkrunk");
    await expect(app.projectPage.root).toHaveCount(0);
    await expect(app.projects.heading).toBeVisible();
  });

  test("T1.5 Assign and unassign GitHub account and Slack workspace in ProjectPage Settings tab", async ({
    app,
  }) => {
    const seed = createPopulatedSeed({
      projects: [
        createProject({
          id: 1,
          github_connector_id: null,
          slack_connector_id: null,
        }),
      ],
      githubAccounts: [
        createGithubAccount({ id: "gh-1", account_name: "octocat" }),
        createGithubAccount({ id: "gh-2", account_name: "alice" }),
      ],
      slackAccounts: [
        createSlackAccount({
          id: "slack-1",
          workspace_name: "Acme Eng",
          account_name: "ada",
        }),
        createSlackAccount({
          id: "slack-2",
          workspace_name: "Platform",
          account_name: "bob",
        }),
      ],
    });
    await app.boot(seed);

    await app.sidebar.openProjects();
    await app.projects.openProject("klingkrunk");
    await app.projectPage.selectSettings();
    await expect(app.projectPage.settingsTab).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(app.projectPage.settingsPanel).toBeVisible();
    await app.clearCalls();

    await app.projectPage.selectGithubAccount("gh-2");
    await app.projectPage.selectGithubAccount("");
    await app.projectPage.selectSlackWorkspace("slack-2");
    await app.projectPage.selectSlackWorkspace("");

    await expect
      .poll(
        async () =>
          (await app.getCalls("set_project_github_account")).length === 2 &&
          (await app.getCalls("set_project_slack_account")).length === 2,
      )
      .toBe(true);

    const ghCalls = await app.getCalls("set_project_github_account");
    expect(ghCalls.map((c) => c.args)).toEqual([
      { projectId: 1, connectorId: "gh-2" },
      { projectId: 1, connectorId: null },
    ]);

    const slackCalls = await app.getCalls("set_project_slack_account");
    expect(slackCalls.map((c) => c.args)).toEqual([
      { projectId: 1, connectorId: "slack-2" },
      { projectId: 1, connectorId: null },
    ]);

    expect((await app.getCalls("list_github_accounts")).length).toBe(2);
    expect((await app.getCalls("list_slack_accounts")).length).toBe(2);
  });

  test("T1.6 Projects grid layout omits card action buttons/selects and supports card click and keyboard navigation", async ({
    app,
  }) => {
    await app.boot(
      createPopulatedSeed({
        projects: [
          createProject({
            id: 1,
            name: "klingkrunk",
            path: "/Users/dev/Projects/klingkrunk",
            updated_at: "2026-11-28T10:00:00Z",
          }),
          createProject({
            id: 2,
            name: "beta-lib",
            path: "/Users/dev/Projects/beta-lib",
            updated_at: "2026-11-28T09:00:00Z",
          }),
          createProject({
            id: 3,
            name: "gamma-cli",
            path: "/Users/dev/Projects/gamma-cli",
            updated_at: "2026-11-28T08:00:00Z",
          }),
        ],
      }),
    );

    await app.sidebar.openProjects();
    await expect(app.projects.grid).toBeVisible();
    await expect(app.projects.cards).toHaveCount(3);
    await expect(app.projects.connectorSelects).toHaveCount(0);
    await expect(app.projects.workflowButtons).toHaveCount(0);
    await expect(app.projects.openButtons).toHaveCount(0);
    await expect(app.projects.removeButtons).toHaveCount(0);

    const gridLayout = await app.projects.grid.evaluate((el) => {
      const style = el.ownerDocument.defaultView.getComputedStyle(el);
      const cards = Array.from(
        el.querySelectorAll('[data-testid="project-card"]'),
      ).map((card) => card.getBoundingClientRect());
      return {
        display: style.display,
        columns: style.gridTemplateColumns.split(" ").filter(Boolean).length,
        firstTop: cards[0]?.top ?? 0,
        secondTop: cards[1]?.top ?? 0,
        firstLeft: cards[0]?.left ?? 0,
        secondLeft: cards[1]?.left ?? 0,
      };
    });
    expect(gridLayout.display).toBe("grid");
    expect(gridLayout.columns).toBeGreaterThanOrEqual(2);
    expect(gridLayout.secondTop).toBe(gridLayout.firstTop);
    expect(gridLayout.secondLeft).toBeGreaterThan(gridLayout.firstLeft);

    // Keyboard activation on a card opens ProjectPage
    const trigger = app.projects.projectCardTrigger("beta-lib");
    await trigger.focus();
    await expect(trigger).toBeFocused();
    await app.page.keyboard.press("Enter");

    await expect(app.projectPage.heading("beta-lib")).toBeVisible();
    await app.projectPage.backToProjects();
    await expect(app.projects.heading).toBeVisible();
  });

  test("T1.7 Project page displays header info, opens folder and workflows view, and returns to projects list", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed());

    await app.sidebar.openProjects();
    await app.projects.openProject("klingkrunk");

    await expect(app.projectPage.heading("klingkrunk")).toBeVisible();
    await expect(app.projectPage.backToProjectsButton).toBeVisible();
    await expect(
      app.projectPage.header.getByRole("button", {
        name: "Projects",
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(
      app.projectPage.header.getByRole("button", { name: /Terminal/ }),
    ).toHaveCount(0);
    await expect(app.projectPage.nameValue).toHaveText("klingkrunk");
    await expect(app.projectPage.pathValue).toHaveText(
      "/Users/dev/Projects/klingkrunk",
    );
    await expect(app.projectPage.branchValue).toHaveText("main");
    await expect(app.projectPage.syncButton).toBeVisible();

    const headerGeometry = await app.projectPage.header.evaluate((header) => {
      const back = header.querySelector('[data-testid="project-page-back"]');
      const name = header.querySelector('[data-testid="project-page-name"]');
      const branch = header.querySelector(
        '[data-testid="project-page-branch"]',
      );
      const sync = header.querySelector(
        '[data-testid="project-page-pull-branch"]',
      );
      const backRect = back.getBoundingClientRect();
      const nameRect = name.getBoundingClientRect();
      const branchRect = branch.getBoundingClientRect();
      const syncRect = sync.getBoundingClientRect();
      const breadcrumbText = back.parentElement?.textContent ?? "";
      return {
        breadcrumbHasSlash: breadcrumbText.includes("/"),
        backLeftOfName: backRect.right <= nameRect.left,
        nameLeftOfBranch: nameRect.right <= branchRect.left,
        branchLeftOfSync: branchRect.right <= syncRect.left,
        backCenterY: (backRect.top + backRect.bottom) / 2,
        nameCenterY: (nameRect.top + nameRect.bottom) / 2,
        branchCenterY: (branchRect.top + branchRect.bottom) / 2,
        syncCenterY: (syncRect.top + syncRect.bottom) / 2,
      };
    });
    expect(headerGeometry.breadcrumbHasSlash).toBe(true);
    expect(headerGeometry.backLeftOfName).toBe(true);
    expect(headerGeometry.nameLeftOfBranch).toBe(true);
    expect(headerGeometry.branchLeftOfSync).toBe(true);
    expect(
      Math.abs(headerGeometry.backCenterY - headerGeometry.nameCenterY),
    ).toBeLessThan(12);
    expect(
      Math.abs(headerGeometry.branchCenterY - headerGeometry.nameCenterY),
    ).toBeLessThan(12);
    expect(
      Math.abs(headerGeometry.syncCenterY - headerGeometry.nameCenterY),
    ).toBeLessThan(12);

    await expect(app.projectPage.overviewTab).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(app.projectPage.overviewPanel).toBeVisible();
    await expect(app.projectPage.overviewPanel).toContainText(
      "from the tab bar.",
    );
    await expect(app.projectPage.overviewPanel).not.toContainText(
      "header or tab bar",
    );

    await app.projectPage.openFolder();
    await expect
      .poll(async () => (await app.getCalls("open_project_folder")).length)
      .toBe(1);
    expect((await app.getCalls("open_project_folder"))[0].args).toEqual({
      path: "/Users/dev/Projects/klingkrunk",
    });

    await app.projectPage.openWorkflows();
    await expect(app.workflows.heading("klingkrunk")).toBeVisible();
    await expect(app.workflows.backButton("klingkrunk")).toBeVisible();

    const wfCalls = await app.getCalls("list_project_workflows");
    expect(wfCalls.some((c) => c.args.projectId === 1)).toBe(true);

    await app.workflows.backTo("klingkrunk");
    await expect(app.projectPage.heading("klingkrunk")).toBeVisible();

    await app.projectPage.backToProjects();
    await expect(app.projects.heading).toBeVisible();
  });

  test("T1.8 Project terminal tabs open in project directory, switch without terminating, close cleanly, and clean up on project removal", async ({
    app,
  }) => {
    const betaProject = createProject({
      id: 2,
      name: "beta-lib",
      path: "/Users/dev/Projects/beta-lib",
      updated_at: "2026-11-28T09:00:00Z",
    });
    await app.boot(
      createPopulatedSeed({
        projects: [
          createProject({
            id: 1,
            name: "klingkrunk",
            path: "/Users/dev/Projects/klingkrunk",
          }),
          betaProject,
        ],
        gitInfoByPath: {
          "/Users/dev/Projects/klingkrunk": createGitInfo({ branch: "main" }),
          [betaProject.path]: createGitInfo({ branch: "develop" }),
        },
      }),
    );

    await app.sidebar.openProjects();
    await app.projects.openProject("beta-lib");

    // Open first terminal from the tab bar + menu
    await app.projectPage.openNewTerminalTab();
    await expect
      .poll(async () => (await app.getCalls("spawn_terminal")).length)
      .toBe(1);
    const firstSpawn = (await app.getCalls("spawn_terminal"))[0];
    expect(firstSpawn.args.cwd).toBe("/Users/dev/Projects/beta-lib");
    const firstId = firstSpawn.args.id;

    await expect(app.projectPage.tab(/zsh/)).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(app.projectPage.overviewPanel).toHaveCount(0);
    await expect(app.terminal.activeXterm).toBeVisible();

    await app.emitEvent(
      `terminal-output-${firstId}`,
      createTerminalBacklog("PROJECT_TAB_ONE\r\n"),
    );
    await expect(app.terminal.activeRows).toContainText("PROJECT_TAB_ONE");

    // Open second terminal from the tab bar + button
    await app.projectPage.openNewTerminalTab();
    await expect
      .poll(async () => (await app.getCalls("spawn_terminal")).length)
      .toBe(2);
    const secondSpawn = (await app.getCalls("spawn_terminal"))[1];
    expect(secondSpawn.args.cwd).toBe("/Users/dev/Projects/beta-lib");
    const secondId = secondSpawn.args.id;

    const zshTabs = app.projectPage.tab(/zsh/);
    await expect(zshTabs).toHaveCount(2);
    await expect(zshTabs.nth(1)).toHaveAttribute("aria-selected", "true");

    // Switch to Overview -> Overview visible, terminal hidden, no close_terminal called
    await app.projectPage.selectOverview();
    await expect(app.projectPage.overviewTab).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(app.projectPage.overviewPanel).toBeVisible();
    await expect(app.terminal.activeXterm).toHaveCount(0);
    expect(await app.getCalls("close_terminal")).toHaveLength(0);

    // Switch back to first terminal -> output preserved, no extra spawn_terminal
    await zshTabs.nth(0).click();
    await expect(zshTabs.nth(0)).toHaveAttribute("aria-selected", "true");
    await expect(app.terminal.activeRows).toContainText("PROJECT_TAB_ONE");
    expect(await app.getCalls("spawn_terminal")).toHaveLength(2);

    // Switch to second tab and close it -> returns to first tab and closes second PTY
    await zshTabs.nth(1).click();
    await app.projectPage.closeTerminalTab("zsh", 1);
    await expect
      .poll(async () => (await app.getCalls("close_terminal")).length)
      .toBe(1);
    expect((await app.getCalls("close_terminal"))[0].args).toEqual({
      id: secondId,
    });
    await expect(app.projectPage.tab(/zsh/)).toHaveCount(1);
    await expect(app.projectPage.tab(/zsh/)).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(app.terminal.activeRows).toContainText("PROJECT_TAB_ONE");

    // Close remaining active tab -> returns to Overview
    await app.projectPage.closeTerminalTab("zsh", 0);
    await expect
      .poll(async () => (await app.getCalls("close_terminal")).length)
      .toBe(2);
    expect((await app.getCalls("close_terminal"))[1].args).toEqual({
      id: firstId,
    });
    await expect(app.projectPage.tab(/zsh/)).toHaveCount(0);
    await expect(app.projectPage.overviewTab).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(app.projectPage.overviewPanel).toBeVisible();

    // Open a new terminal tab from the tab bar + menu and delete beta-lib from ProjectPage ActionMenu -> returns to Projects and cleans up terminal
    await app.projectPage.openNewTerminalTab();
    await expect
      .poll(async () => (await app.getCalls("spawn_terminal")).length)
      .toBe(3);
    const thirdId = (await app.getCalls("spawn_terminal"))[2].args.id;

    await app.projectPage.deleteProject();
    await expect(app.projects.heading).toBeVisible();
    await expect
      .poll(async () => (await app.getCalls("close_terminal")).length)
      .toBe(3);
    expect((await app.getCalls("close_terminal"))[2].args).toEqual({
      id: thirdId,
    });
  });

  test("T1.9 Project Issues tab lists open GitHub issues, filters Assigned to me, opens issue links, and opens or starts workflows", async ({
    app,
  }) => {
    const project = createProject({
      id: 1,
      name: "klingkrunk",
      path: "/Users/dev/Projects/klingkrunk",
      issue_source: "github",
      github_connector_id: "gh-1",
    });
    const existingTask = createTask({
      id: 10,
      project_id: 1,
      project_name: "klingkrunk",
      project_path: "/Users/dev/Projects/klingkrunk",
      issue_provider: "github",
      issue_repo: "acme/klingkrunk",
      issue_key: "#42",
      issue_summary: "Add OAuth retry backoff",
      issue_status: "open",
      issue_url: "https://github.com/acme/klingkrunk/issues/42",
    });
    const myOpenIssue = createGithubIssue({
      key: "#42",
      number: 42,
      repo: "acme/klingkrunk",
      summary: "Add OAuth retry backoff",
      status: "In progress",
      assignee: "octocat",
      url: "https://github.com/acme/klingkrunk/issues/42",
    });
    const otherOpenIssue = createGithubIssue({
      key: "#55",
      number: 55,
      repo: "acme/klingkrunk",
      summary: "Improve branch selector keyboard nav",
      status: null,
      assignee: "alice",
      url: "https://github.com/acme/klingkrunk/issues/55",
    });
    const closedIssue = createGithubIssue({
      key: "#12",
      number: 12,
      repo: "acme/klingkrunk",
      summary: "Completed historical issue",
      status: "closed",
      assignee: "octocat",
      url: "https://github.com/acme/klingkrunk/issues/12",
    });

    await app.boot(
      createPopulatedSeed({
        projects: [project],
        workflows: [
          createWorkflow({
            id: 1,
            project_id: 1,
            branch_template: "fix/{key}-{title}",
          }),
        ],
        tasks: [existingTask],
        stepsByTask: { 10: createTaskSteps(10) },
        githubAccounts: [
          createGithubAccount({ id: "gh-1", account_name: "octocat" }),
        ],
        githubIssues: [myOpenIssue, otherOpenIssue, closedIssue],
        githubIssueDetails: {
          "acme/klingkrunk#42": createGithubIssueDetail({ ...myOpenIssue }),
        },
      }),
    );

    await app.sidebar.openProjects();
    await app.projects.openProject("klingkrunk");

    await expect(app.projectPage.issuesTab).toBeVisible();
    await app.projectPage.selectIssues();
    await expect(app.projectPage.issuesPanel).toBeVisible();
    await expect(app.projectPage.issuesAssignedToMeCheckbox).not.toBeChecked();

    await expect(app.projectPage.issueItems).toHaveCount(2);
    await expect(app.projectPage.issueItem("#12")).toHaveCount(0);

    const row42 = app.projectPage.issueItem("#42");
    await expect(app.projectPage.issueLink("#42")).toHaveAttribute(
      "href",
      "https://github.com/acme/klingkrunk/issues/42",
    );
    await expect(row42.getByTestId("project-issue-status")).toHaveText(
      "In progress",
    );
    await expect(row42.getByTestId("project-issue-title")).toHaveText(
      "Add OAuth retry backoff",
    );
    await expect(
      app.projectPage.issueItem("#55").getByTestId("project-issue-status"),
    ).toHaveText("unknown");

    // Click issue number link opens GitHub issue URL externally without opening drawer
    await app.projectPage.issueLink("#42").click();
    await expect
      .poll(async () => (await app.getCalls("open_external_url")).length)
      .toBe(1);
    expect((await app.getCalls("open_external_url"))[0].args.url).toBe(
      "https://github.com/acme/klingkrunk/issues/42",
    );
    await expect(app.projectPage.issueDetailDrawer).toHaveAttribute(
      "data-closed",
      "",
    );

    // Click issue row opens SideDrawer with full details from get_github_issue
    await app.projectPage.openIssueDetail("#42");
    await expect(app.projectPage.issueDetailDrawer).not.toHaveAttribute(
      "data-closed",
      "",
    );
    await expect(app.projectPage.issueDetailContent).toContainText(
      "Add OAuth retry backoff",
    );
    await expect(app.projectPage.issueDetailContent).toContainText(
      "In progress",
    );
    await expect(app.projectPage.issueDetailContent).toContainText(
      "Please include unit tests.",
    );
    await app.projectPage.issueDetailCloseButton.click();
    await expect(app.projectPage.issueDetailDrawer).toHaveAttribute(
      "data-closed",
      "",
    );

    // Detail error state + Retry works when get_github_issue fails once
    await app.failCommand("get_github_issue", "Temporary GitHub outage", {
      once: true,
    });
    await app.projectPage.openIssueDetail("#55");
    await expect(app.projectPage.issueDetailError).toContainText(
      "Temporary GitHub outage",
    );
    await app.projectPage.issueDetailRetryButton.click();
    await expect(app.projectPage.issueDetailContent).toContainText(
      "Improve branch selector keyboard nav",
    );
    await expect(app.projectPage.issueDetailContent).toContainText("unknown");
    await app.projectPage.issueDetailCloseButton.click();

    // Assigned to me filters to issues assigned to current GitHub user
    await app.projectPage.issuesAssignedToMeCheckbox.check();
    await expect(app.projectPage.issueItems).toHaveCount(1);
    await expect(app.projectPage.issueItem("#42")).toBeVisible();
    await expect(app.projectPage.issueItem("#55")).toHaveCount(0);

    // Unchecking restores all open issues
    await app.projectPage.issuesAssignedToMeCheckbox.uncheck();
    await expect(app.projectPage.issueItems).toHaveCount(2);

    // Issue with existing execution opens its workflow task view
    await app.projectPage.openIssueWorkflow("#42");
    await expect(app.pageHeading("Add OAuth retry backoff")).toBeVisible();

    // Return to Project Issues tab and start a workflow for an issue without execution
    await app.taskHeader.openProject("klingkrunk");
    await app.projectPage.selectIssues();
    await app.projectPage.runIssueWorkflow("#55");

    const dialog = app.createTaskDialog;
    await expect(dialog.root).toBeVisible();
    await expect(dialog.branchInput).toHaveValue(/^fix\/gh-55-/);
    await dialog.submit();
    await expect(dialog.root).toBeHidden();
    await expect(
      app.pageHeading("Improve branch selector keyboard nav"),
    ).toBeVisible();

    // Returning to Issues tab now shows Open Workflow for #55 too
    await app.taskHeader.openProject("klingkrunk");
    await app.projectPage.selectIssues();
    await expect(
      app.projectPage.issueItem("#55").getByRole("button", {
        name: "Open Workflow",
      }),
    ).toBeVisible();
  });

  test("T1.10 Project Settings saves base JQL and Jira Issues tab loads, filters Assigned to me, opens links, and opens or starts workflows", async ({
    app,
  }) => {
    const project = createProject({
      id: 1,
      name: "klingkrunk",
      path: "/Users/dev/Projects/klingkrunk",
      issue_source: "jira",
      jira_jql: null,
    });
    const existingTask = createTask({
      id: 10,
      project_id: 1,
      project_name: "klingkrunk",
      project_path: "/Users/dev/Projects/klingkrunk",
      issue_provider: "jira",
      issue_repo: null,
      issue_key: "SF-101",
      issue_summary: "Add Jira JQL config",
      issue_status: "In Progress",
      issue_url: "https://acme.atlassian.net/browse/SF-101",
    });
    const myJiraIssue = createJiraIssue({
      key: "SF-101",
      summary: "Add Jira JQL config",
      status: "In Progress",
      assignee: "Ada Lovelace",
      url: "https://acme.atlassian.net/browse/SF-101",
    });
    const otherJiraIssue = createJiraIssue({
      key: "SF-202",
      summary: "Improve JQL empty state",
      status: "To Do",
      assignee: "Grace Hopper",
      url: null,
    });
    const coreProjectIssue = createJiraIssue({
      key: "CORE-7",
      summary: "Core infra migration",
      status: "Open",
      assignee: "Ada Lovelace",
      url: "https://acme.atlassian.net/browse/CORE-7",
    });

    await app.boot(
      createPopulatedSeed({
        projects: [project],
        workflows: [
          createWorkflow({
            id: 1,
            project_id: 1,
            branch_template: "feat/{key}-{title}",
          }),
        ],
        tasks: [existingTask],
        stepsByTask: { 10: createTaskSteps(10) },
        atlassianStatus: createAtlassianStatus({ status: "connected" }),
        jiraIssues: [myJiraIssue, otherJiraIssue, coreProjectIssue],
      }),
      {
        beforeGoto: () =>
          app.overrideCommand("search_atlassian_issues", (args) => {
            const q = String(args?.query ?? "");
            let items = [
              {
                key: "SF-101",
                summary: "Add Jira JQL config",
                status: "In Progress",
                priority: "High",
                issue_type: "Story",
                assignee: "Ada Lovelace",
                updated: "2026-11-28T10:00:00Z",
                url: "https://acme.atlassian.net/browse/SF-101",
              },
              {
                key: "SF-202",
                summary: "Improve JQL empty state",
                status: "To Do",
                priority: "Medium",
                issue_type: "Story",
                assignee: "Grace Hopper",
                updated: "2026-11-28T10:00:00Z",
                url: null,
              },
              {
                key: "CORE-7",
                summary: "Core infra migration",
                status: "Open",
                priority: "Medium",
                issue_type: "Task",
                assignee: "Ada Lovelace",
                updated: "2026-11-28T10:00:00Z",
                url: "https://acme.atlassian.net/browse/CORE-7",
              },
            ];
            if (q.includes("project = SF")) {
              items = items.filter((i) => i.key.startsWith("SF-"));
            }
            if (q.includes("assignee = currentUser()")) {
              items = items.filter((i) => i.assignee === "Ada Lovelace");
            }
            return items;
          }),
      },
    );

    await app.sidebar.openProjects();
    await app.projects.openProject("klingkrunk");

    // 1. Jira project shows Issues tab immediately; empty base JQL queries all issues with ORDER BY updated DESC
    await expect(app.projectPage.issuesTab).toBeVisible();
    await app.projectPage.selectIssues();
    await expect(app.projectPage.issuesPanel).toBeVisible();
    await expect(app.projectPage.issueItems).toHaveCount(3);
    await expect
      .poll(async () => (await app.getCalls("search_atlassian_issues")).length)
      .toBe(1);
    expect((await app.getCalls("search_atlassian_issues"))[0].args).toEqual({
      query: "ORDER BY updated DESC",
      maxResults: 50,
    });

    // Verify key, link or fallback, status, assignee, and summary
    const row101 = app.projectPage.issueItem("SF-101");
    await expect(app.projectPage.issueLink("SF-101")).toHaveAttribute(
      "href",
      "https://acme.atlassian.net/browse/SF-101",
    );
    await expect(row101.getByTestId("project-issue-status")).toHaveText(
      "In Progress",
    );
    await expect(row101.getByTestId("project-issue-assignee")).toContainText(
      "Ada Lovelace",
    );
    await expect(row101.getByTestId("project-issue-title")).toHaveText(
      "Add Jira JQL config",
    );

    const row202 = app.projectPage.issueItem("SF-202");
    await expect(row202.getByTestId("project-issue-fallback")).toContainText(
      "No link",
    );

    // Clicking external link calls open_external_url
    await app.projectPage.issueLink("SF-101").click();
    await expect
      .poll(async () => (await app.getCalls("open_external_url")).length)
      .toBe(1);
    expect((await app.getCalls("open_external_url"))[0].args.url).toBe(
      "https://acme.atlassian.net/browse/SF-101",
    );

    // 2. Configure base JQL query in Project Settings tab and verify persistence across navigation
    await app.projectPage.selectSettings();
    await app.projectPage.saveJiraJql("project = SF ORDER BY created DESC");
    await expect
      .poll(async () => (await app.getCalls("set_project_jira_jql")).length)
      .toBe(1);
    expect((await app.getCalls("set_project_jira_jql"))[0].args).toEqual({
      projectId: 1,
      jiraJql: "project = SF ORDER BY created DESC",
    });

    await app.projectPage.backToProjects();
    await app.projects.openProject("klingkrunk");
    await app.projectPage.selectSettings();
    await expect(app.projectPage.jiraJqlInput).toHaveValue(
      "project = SF ORDER BY created DESC",
    );

    // 3. Reopen Issues tab -> loads issues matching configured base JQL
    await app.projectPage.selectIssues();
    await expect(app.projectPage.issueItems).toHaveCount(2);
    await expect(app.projectPage.issueItem("CORE-7")).toHaveCount(0);
    await expect
      .poll(async () => (await app.getCalls("search_atlassian_issues")).length)
      .toBe(2);
    expect((await app.getCalls("search_atlassian_issues"))[1].args.query).toBe(
      "project = SF ORDER BY created DESC",
    );

    // 4. Assigned to me composes JQL without breaking ORDER BY
    await app.projectPage.issuesAssignedToMeCheckbox.check();
    await expect(app.projectPage.issueItems).toHaveCount(1);
    await expect(app.projectPage.issueItem("SF-101")).toBeVisible();
    await expect
      .poll(async () => (await app.getCalls("search_atlassian_issues")).length)
      .toBe(3);
    expect((await app.getCalls("search_atlassian_issues"))[2].args.query).toBe(
      "(project = SF) AND assignee = currentUser() ORDER BY created DESC",
    );

    await app.projectPage.issuesAssignedToMeCheckbox.uncheck();
    await expect(app.projectPage.issueItems).toHaveCount(2);

    // 5. Open Workflow opens existing task
    await app.projectPage.openIssueWorkflow("SF-101");
    await expect(app.pageHeading("Add Jira JQL config")).toBeVisible();

    // 6. Run Workflow prefills CreateTaskDialog with Jira issue and creates task
    await app.taskHeader.openProject("klingkrunk");
    await app.projectPage.selectIssues();
    await app.projectPage.runIssueWorkflow("SF-202");

    const dialog = app.createTaskDialog;
    await expect(dialog.root).toBeVisible();
    await expect(
      dialog.root.getByText("SF-202", { exact: true }),
    ).toBeVisible();
    await expect(
      dialog.root.getByText("Improve JQL empty state"),
    ).toBeVisible();
    await expect(dialog.branchInput).toHaveValue(
      /^feat\/SF-202-improve-jql-empty-state/,
    );
    await dialog.submit();
    await expect(dialog.root).toBeHidden();
    await expect(app.pageHeading("Improve JQL empty state")).toBeVisible();

    await app.taskHeader.openProject("klingkrunk");
    await app.projectPage.selectIssues();
    await expect(
      app.projectPage.issueItem("SF-202").getByRole("button", {
        name: "Open Workflow",
      }),
    ).toBeVisible();
  });

  test("T1.6 Project Issues tab groups sub-tasks under parent issues, expands on row click, and runs workflow on sub-task", async ({
    app,
  }) => {
    const parentIssue = createJiraIssue({
      key: "SF-300",
      summary: "Parent story with sub-tasks",
      status: "In Progress",
      issue_type: "Story",
      url: "https://acme.atlassian.net/browse/SF-300",
      parent_key: null,
      is_subtask: false,
    });
    const childOne = createJiraIssue({
      key: "SF-301",
      summary: "First child sub-task",
      status: "To Do",
      issue_type: "Sub-task",
      url: "https://acme.atlassian.net/browse/SF-301",
      parent_key: "SF-300",
      is_subtask: true,
    });
    const childTwo = createJiraIssue({
      key: "SF-302",
      summary: "Second child sub-task",
      status: "To Do",
      issue_type: "Sub-task",
      url: "https://acme.atlassian.net/browse/SF-302",
      parent_key: "SF-300",
      is_subtask: true,
    });
    const standaloneIssue = createJiraIssue({
      key: "SF-310",
      summary: "Standalone parent without sub-tasks",
      status: "To Do",
      issue_type: "Task",
      url: "https://acme.atlassian.net/browse/SF-310",
      parent_key: null,
      is_subtask: false,
    });
    const orphanSubtask = createJiraIssue({
      key: "SF-320",
      summary: "Orphan sub-task without parent in list",
      status: "To Do",
      issue_type: "Sub-task",
      url: "https://acme.atlassian.net/browse/SF-320",
      parent_key: "SF-999",
      is_subtask: true,
    });

    const existingParentTask = createTask({
      id: 20,
      project_id: 1,
      issue_provider: "jira",
      issue_key: "SF-300",
      issue_summary: "Parent story with sub-tasks",
    });

    await app.boot(
      createPopulatedSeed({
        projects: [
          createProject({
            id: 1,
            name: "klingkrunk",
            issue_source: "jira",
          }),
        ],
        tasks: [existingParentTask],
        stepsByTask: { 20: createTaskSteps(20) },
        atlassianStatus: createAtlassianStatus({ status: "connected" }),
        jiraIssues: [
          parentIssue,
          childOne,
          childTwo,
          standaloneIssue,
          orphanSubtask,
        ],
      }),
    );

    await app.sidebar.openProjects();
    await app.projects.openProject("klingkrunk");
    await app.projectPage.selectIssues();

    // Collapsed by default: 3 top-level rows (SF-300, SF-310, SF-320); sub-tasks hidden
    await expect(app.projectPage.issueItems).toHaveCount(3);
    await expect(app.projectPage.issueSubtaskLists).toHaveCount(0);
    await expect(app.projectPage.issueItem("SF-301")).toHaveCount(0);

    // Parent shows sub-task count; standalone and orphan hide count indicator
    await expect(app.projectPage.issueSubtaskCount("SF-300")).toHaveText("2");
    await expect(app.projectPage.issueSubtaskCount("SF-310")).toHaveCount(0);
    await expect(app.projectPage.issueSubtaskCount("SF-320")).toHaveCount(0);
    await expect(app.projectPage.issueExpandButton("SF-300")).toHaveAttribute(
      "aria-expanded",
      "false",
    );

    // Clicking the parent issue link keeps sub-tasks collapsed
    await app.projectPage.issueLink("SF-300").click();
    await expect(app.projectPage.issueExpandButton("SF-300")).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    await expect(app.projectPage.issueSubtaskLists).toHaveCount(0);

    // Clicking the parent expand button expands its sub-tasks without opening drawer
    await app.projectPage.toggleIssueSubtasks("SF-300");
    await expect(app.projectPage.issueExpandButton("SF-300")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await expect(app.projectPage.issueDetailDrawer).toHaveAttribute(
      "data-closed",
      "",
    );
    await expect(app.projectPage.issueSubtaskLists).toHaveCount(1);
    await expect(app.projectPage.issueItems).toHaveCount(5);
    await expect(app.projectPage.issueItem("SF-301")).toBeVisible();
    await expect(app.projectPage.issueItem("SF-302")).toBeVisible();

    // Clicking a child sub-task row opens SideDrawer with full Jira details
    await app.projectPage.openIssueDetail("SF-301");
    await expect(app.projectPage.issueDetailDrawer).not.toHaveAttribute(
      "data-closed",
      "",
    );
    await expect(app.projectPage.issueDetailContent).toContainText(
      "First child sub-task",
    );
    await app.projectPage.issueDetailCloseButton.click();

    // Parent keeps Open Workflow action; clicking Run Workflow on expanded sub-task launches task dialog
    await expect(
      app.projectPage
        .issueItem("SF-300")
        .getByRole("button", { name: "Open Workflow" }),
    ).toBeVisible();
    await app.projectPage.runIssueWorkflow("SF-301");

    const dialog = app.createTaskDialog;
    await expect(dialog.root).toBeVisible();
    await expect(
      dialog.root.getByText("SF-301", { exact: true }),
    ).toBeVisible();
    await expect(dialog.root.getByText("First child sub-task")).toBeVisible();
    await dialog.submit();
    await expect(dialog.root).toBeHidden();
    await expect(app.pageHeading("First child sub-task")).toBeVisible();

    // Returning to Issues tab keeps list collapsed by default and shows Open Workflow on SF-301 once expanded
    await app.taskHeader.openProject("klingkrunk");
    await app.projectPage.selectIssues();
    await expect(app.projectPage.issueExpandButton("SF-300")).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    await app.projectPage.toggleIssueSubtasks("SF-300");
    await expect(
      app.projectPage
        .issueItem("SF-301")
        .getByRole("button", { name: "Open Workflow" }),
    ).toBeVisible();

    // Clicking parent expand button again collapses its sub-tasks
    await app.projectPage.toggleIssueSubtasks("SF-300");
    await expect(app.projectPage.issueExpandButton("SF-300")).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    await expect(app.projectPage.issueSubtaskLists).toHaveCount(0);
  });

  test("T1.6b Project Issues tab lazily loads GitHub sub-tasks on click, caches them, and starts orchestrator independently of expand state", async ({
    app,
  }) => {
    const parentOne = createGithubIssue({
      number: 220,
      key: "#220",
      repo: "acme/klingkrunk",
      summary: "Load parent issues on demand",
      status: "open",
      url: "https://github.com/acme/klingkrunk/issues/220",
      sub_issues_summary: { total: 2, completed: 0, percent_completed: 0 },
    });
    const childOne = createGithubIssue({
      number: 221,
      key: "#221",
      repo: "acme/klingkrunk",
      summary: "Backend search_issues query",
      status: "open",
      url: "https://github.com/acme/klingkrunk/issues/221",
      parent_key: "#220",
      parent_number: 220,
    });
    const childTwo = createGithubIssue({
      number: 222,
      key: "#222",
      repo: "acme/klingkrunk",
      summary: "Lazy sub-task UI",
      status: "open",
      url: "https://github.com/acme/klingkrunk/issues/222",
      parent_key: "#220",
      parent_number: 220,
    });
    const parentTwo = createGithubIssue({
      number: 230,
      key: "#230",
      repo: "acme/klingkrunk",
      summary: "Unexpanded orchestrator parent",
      status: "open",
      url: "https://github.com/acme/klingkrunk/issues/230",
      sub_issues_summary: { total: 1, completed: 0, percent_completed: 0 },
    });
    const parentTwoChild = createGithubIssue({
      number: 231,
      key: "#231",
      repo: "acme/klingkrunk",
      summary: "Orchestrated sub-task",
      status: "open",
      url: "https://github.com/acme/klingkrunk/issues/231",
      parent_key: "#230",
      parent_number: 230,
    });
    const standalone = createGithubIssue({
      number: 240,
      key: "#240",
      repo: "acme/klingkrunk",
      summary: "Standalone GitHub issue",
      status: "open",
      url: "https://github.com/acme/klingkrunk/issues/240",
      sub_issues_summary: { total: 0, completed: 0, percent_completed: 0 },
    });

    await app.boot(
      createPopulatedSeed({
        projects: [
          createProject({
            id: 1,
            name: "klingkrunk",
            issue_source: "github",
            orchestrator_agent_id: "claude",
            orchestrator_model: "sonnet",
          }),
        ],
        githubAccounts: [createGithubAccount({ id: "github-1" })],
        githubIssues: [
          parentOne,
          childOne,
          childTwo,
          parentTwo,
          parentTwoChild,
          standalone,
        ],
      }),
    );

    await app.sidebar.openProjects();
    await app.projects.openProject("klingkrunk");
    await app.projectPage.selectIssues();

    // Only parent/standalone issues load initially; sub-tasks are not fetched up front
    await expect(app.projectPage.issueItems).toHaveCount(3);
    await expect(app.projectPage.issueSubtaskCount("#220")).toHaveText("2");
    await expect(app.projectPage.issueSubtaskCount("#230")).toHaveText("1");
    await expect(app.projectPage.issueSubtaskCount("#240")).toHaveCount(0);
    expect(await app.getCalls("get_github_issue_subtasks")).toHaveLength(0);

    // Clicking parent #220 expand button fetches sub-tasks on demand and renders them
    await app.projectPage.toggleIssueSubtasks("#220");
    await expect(app.projectPage.issueExpandButton("#220")).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await expect(app.projectPage.issueItem("#221")).toBeVisible();
    await expect(app.projectPage.issueItem("#222")).toBeVisible();
    expect(await app.getCalls("get_github_issue_subtasks")).toHaveLength(1);

    // Collapsing and re-expanding #220 uses cached sub-tasks without re-fetching
    await app.projectPage.toggleIssueSubtasks("#220");
    await expect(app.projectPage.issueItem("#221")).toHaveCount(0);
    await app.projectPage.toggleIssueSubtasks("#220");
    await expect(app.projectPage.issueItem("#221")).toBeVisible();
    expect(await app.getCalls("get_github_issue_subtasks")).toHaveLength(1);

    // Starting orchestrator on unexpanded #230 fetches its sub-tasks independently
    await expect(app.projectPage.issueExpandButton("#230")).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    await app.projectPage.issueRunOrchestratorButton("#230").click();
    await expect
      .poll(async () => (await app.getCalls("start_orchestrator")).length)
      .toBe(1);
    const subtaskCalls = await app.getCalls("get_github_issue_subtasks");
    expect(subtaskCalls).toHaveLength(2);
    expect(subtaskCalls[1].args).toMatchObject({
      owner: "acme",
      repo: "klingkrunk",
      issueNumber: 230,
    });
  });
});

test.describe("Tier 2 — F2 Projects Boundary & Error Cases", () => {
  test("T2.1 Git and Tech badge variations (non-repo, detached HEAD, named detached, no JS)", async ({
    app,
  }) => {
    const p1 = createProject({
      id: 1,
      name: "plain-folder",
      path: "/Users/dev/Projects/plain-folder",
      updated_at: "2026-11-28T10:03:00Z",
    });
    const p2 = createProject({
      id: 2,
      name: "detached-null",
      path: "/Users/dev/Projects/detached-null",
      updated_at: "2026-11-28T10:02:00Z",
    });
    const p3 = createProject({
      id: 3,
      name: "detached-release",
      path: "/Users/dev/Projects/detached-release",
      updated_at: "2026-11-28T10:01:00Z",
    });

    await app.boot(
      createEmptySeed({
        projects: [p1, p2, p3],
        gitInfoByPath: {
          [p1.path]: createGitInfo({
            is_repo: false,
            branch: null,
            is_detached: false,
          }),
          [p2.path]: createGitInfo({
            is_repo: true,
            branch: null,
            is_detached: true,
          }),
          [p3.path]: createGitInfo({
            is_repo: true,
            branch: "release/v2",
            is_detached: true,
          }),
        },
        techInfoByPath: {
          [p1.path]: createProjectTechnologies({ javascript: null }),
          [p2.path]: createProjectTechnologies({
            javascript: { detected: false },
          }),
          [p3.path]: createProjectTechnologies(),
        },
      }),
    );

    await app.sidebar.openProjects();

    await expect(app.projects.main.getByText("Not a git repo")).toBeVisible();
    await expect(app.projects.detachedHeadBadge("HEAD")).toContainText(
      "(detached)",
    );
    await expect(app.projects.detachedHeadBadge("release/v2")).toContainText(
      "release/v2",
    );
    await expect(app.projects.javascriptBadges).toHaveCount(1);
  });

  test("T2.2 add_project error rejection and re-adding existing path deduplication", async ({
    app,
  }) => {
    await app.boot(
      createPopulatedSeed({
        dialogResult: "/bad/path",
        invalidPaths: ["/bad/path"],
      }),
    );

    await app.sidebar.openProjects();

    // Sub-case A: invalid path fails
    await app.projects.addProject();
    await expect(
      app.projects.main.getByText("Path does not exist: /bad/path"),
    ).toBeVisible();

    // Sub-case B: existing path clears error and deduplicates
    await app.setDialogResult("/Users/dev/Projects/klingkrunk");
    await app.projects.addProject();

    await expect(
      app.projects.main.getByText("Path does not exist: /bad/path"),
    ).toHaveCount(0);
    await expect(app.projects.projectHeading("klingkrunk")).toHaveCount(1);
    await expect(app.sidebar.projectsCount).toHaveText("1");
  });

  test("T2.3 Remove project guarded failure when referenced by tasks displays error alert in ProjectPage", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed());

    await app.sidebar.openProjects();
    await app.projects.openProject("klingkrunk");
    await app.projectPage.deleteProject();

    await expect(app.projectPage.deleteError).toContainText(
      "Cannot remove project while 1 task(s) still reference it. Delete those tasks first.",
    );
    await expect(app.projectPage.heading("klingkrunk")).toBeVisible();
    await expect(app.sidebar.projectsCount).toHaveText("1");
  });

  test("T2.4 Missing GitHub/Slack connectors render deep-links in ProjectPage Settings tab opening Settings Connectors tab", async ({
    app,
  }) => {
    await app.boot(
      createPopulatedSeed({ githubAccounts: [], slackAccounts: [] }),
    );

    await app.sidebar.openProjects();
    await app.projects.openProject("klingkrunk");
    await app.projectPage.selectSettings();
    await expect(app.projectPage.connectorSelects).toHaveCount(0);

    await app.projectPage.clickConnectGithubInSettings();
    await expect(app.settingsDialog.root).toBeVisible();
    await expect(app.settingsDialog.connectorsHeading).toBeVisible();
    await app.settingsDialog.close();
    await expect(app.settingsDialog.root).toBeHidden();

    await app.projectPage.clickConnectSlackInSettings();
    await expect(app.settingsDialog.root).toBeVisible();
    await expect(app.settingsDialog.connectorsHeading).toBeVisible();
  });

  test("T2.5 Connector assignment IPC failures display error in ProjectPage Settings tab and preserve persisted assignment", async ({
    app,
  }) => {
    const seed = createPopulatedSeed({
      githubAccounts: [
        createGithubAccount({ id: "gh-1", account_name: "octocat" }),
        createGithubAccount({ id: "gh-2", account_name: "alice" }),
      ],
      slackAccounts: [
        createSlackAccount({
          id: "slack-1",
          workspace_name: "Acme Eng",
          account_name: "ada",
        }),
        createSlackAccount({
          id: "slack-2",
          workspace_name: "Platform",
          account_name: "bob",
        }),
      ],
    });
    await app.boot(seed);

    await app.sidebar.openProjects();
    await app.projects.openProject("klingkrunk");
    await app.projectPage.selectSettings();
    await app.clearCalls();

    await app.failCommand(
      "set_project_github_account",
      "GitHub account disabled",
    );
    await app.projectPage.selectGithubAccount("gh-2");
    await expect(app.projectPage.connectorError).toContainText(
      "GitHub account disabled",
    );
    await expect(app.projectPage.githubAccountSelect).toHaveValue("gh-1");
    expect(await app.getCalls("list_github_accounts")).toHaveLength(0);

    await app.failCommand(
      "set_project_slack_account",
      "Slack workspace missing",
    );
    await app.projectPage.selectSlackWorkspace("slack-2");
    await expect(app.projectPage.connectorError).toContainText(
      "Slack workspace missing",
    );
    await expect(app.projectPage.slackWorkspaceSelect).toHaveValue("slack-1");
    expect(await app.getCalls("list_slack_accounts")).toHaveLength(0);

    const state = await app.getMockState();
    expect(state.projects[0].github_connector_id).toBe("gh-1");
    expect(state.projects[0].slack_connector_id).toBe("slack-1");

    // Remount ProjectPage and verify Settings tab reflects persisted assignments
    await app.sidebar.openIssueSpecs();
    await app.sidebar.openProjects();
    await app.projects.openProject("klingkrunk");
    await app.projectPage.selectSettings();
    await expect(app.projectPage.githubAccountSelect).toHaveValue("gh-1");
    await expect(app.projectPage.slackWorkspaceSelect).toHaveValue("slack-1");
  });

  test("T2.6 projectErrorMsg clears on sidebar navigation and open_project_folder failure routes cleanly", async ({
    app,
  }) => {
    await app.boot(
      createPopulatedSeed({
        invalidPaths: ["/Users/dev/Projects/klingkrunk"],
      }),
    );

    await app.sidebar.openProjects();
    await app.projects.openProject("klingkrunk");

    await app.projectPage.deleteProject();
    const guardMsg =
      "Cannot remove project while 1 task(s) still reference it. Delete those tasks first.";
    await expect(app.projectPage.deleteError).toContainText(guardMsg);

    await app.sidebar.openIssueSpecs();
    await app.sidebar.openProjects();
    await expect(app.projects.main.getByText(guardMsg)).toHaveCount(0);

    await app.projects.openProjectFolder("/Users/dev/Projects/klingkrunk");
    await expect
      .poll(async () => (await app.getCalls("open_project_folder")).length)
      .toBe(1);
    const folderErr = "Folder does not exist: /Users/dev/Projects/klingkrunk";
    await expect(app.projects.main.getByText(folderErr)).toHaveCount(0);
    const openCalls = await app.getCalls("open_project_folder");
    expect(openCalls[0].ok).toBe(false);
    expect(openCalls[0].error).toBe(folderErr);
  });

  test("T2.7 Project page handles detached HEAD and non-git directories without errors", async ({
    app,
  }) => {
    const detachedProject = createProject({
      id: 1,
      name: "detached-repo",
      path: "/Users/dev/Projects/detached-repo",
      updated_at: "2026-11-28T10:02:00Z",
    });
    const plainProject = createProject({
      id: 2,
      name: "plain-dir",
      path: "/Users/dev/Projects/plain-dir",
      updated_at: "2026-11-28T10:01:00Z",
    });

    await app.boot(
      createEmptySeed({
        projects: [detachedProject, plainProject],
        gitInfoByPath: {
          [detachedProject.path]: createGitInfo({
            is_repo: true,
            branch: "release/v2",
            is_detached: true,
          }),
          [plainProject.path]: createGitInfo({
            is_repo: false,
            branch: null,
            is_detached: false,
          }),
        },
      }),
    );

    await app.sidebar.openProjects();

    await app.projects.openProject("detached-repo");
    await expect(app.projectPage.heading("detached-repo")).toBeVisible();
    await expect(app.projectPage.pathValue).toHaveText(detachedProject.path);
    await expect(app.projectPage.branchValue).toContainText("release/v2");
    await expect(app.projectPage.branchValue).toContainText("(detached)");

    await app.projectPage.backToProjects();
    await expect(app.projects.heading).toBeVisible();

    await app.projects.openProject("plain-dir");
    await expect(app.projectPage.heading("plain-dir")).toBeVisible();
    await expect(app.projectPage.pathValue).toHaveText(plainProject.path);
    await expect(app.projectPage.branchValue).toHaveText(
      "Not a git repository",
    );
    const nonRepoGeometry = await app.projectPage.header.evaluate((header) => {
      const name = header.querySelector('[data-testid="project-page-name"]');
      const branch = header.querySelector(
        '[data-testid="project-page-branch"]',
      );
      const nameRect = name.getBoundingClientRect();
      const branchRect = branch.getBoundingClientRect();
      return {
        nameLeftOfBranch: nameRect.right <= branchRect.left,
        verticalDiff: Math.abs(
          (nameRect.top + nameRect.bottom) / 2 -
            (branchRect.top + branchRect.bottom) / 2,
        ),
      };
    });
    expect(nonRepoGeometry.nameLeftOfBranch).toBe(true);
    expect(nonRepoGeometry.verticalDiff).toBeLessThan(12);
  });

  test("T2.8 Project issue source selector persists, filters New Task dialog, and handles save errors", async ({
    app,
    openAppPage,
  }) => {
    await app.boot(
      createPopulatedSeed({
        githubIssues: [
          createGithubIssue({
            number: 42,
            summary: "Support project issue source",
          }),
        ],
      }),
    );

    await app.sidebar.openProjects();
    await app.projects.openProject("klingkrunk");
    await expect(
      app.projectPage.header.getByTestId("project-page-issue-source"),
    ).toHaveCount(0);
    await app.projectPage.selectSettings();
    await expect(app.projectPage.issueSourceSelect).toHaveValue("jira");

    await app.projectPage.selectIssueSource("github");
    await expect
      .poll(async () => (await app.getCalls("set_project_issue_source")).length)
      .toBe(1);
    expect((await app.getCalls("set_project_issue_source"))[0].args).toEqual({
      projectId: 1,
      issueSource: "github",
    });
    await expect(app.projectPage.issueSourceSelect).toHaveValue("github");
    await expect(app.projectPage.issuesTab).toBeVisible();

    // Remount ProjectPage and confirm persisted value remains displayed
    await app.projectPage.backToProjects();
    await app.projects.openProject("klingkrunk");
    await app.projectPage.selectSettings();
    await expect(app.projectPage.issueSourceSelect).toHaveValue("github");

    // Open New Task dialog -> Step 1 only shows GitHub Issues and hides Jira
    await app.sidebar.openNewTask();
    await expect(app.createTaskDialog.providerToggleButtons).toHaveCount(0);
    await expect(app.createTaskDialog.issueSourceDisplay).toContainText(
      "GitHub Issues",
    );
    await expect(
      app.createTaskDialog.root.getByText("Atlassian Jira"),
    ).toHaveCount(0);
    await expect(app.createTaskDialog.issueOption("#42")).toBeVisible();
    await app.createTaskDialog.cancel();

    // Error path: saving failure shows error alert and reverts selector
    await app.failCommand("set_project_issue_source", "Invalid issue source");
    await app.projectPage.selectIssueSource("jira");
    await expect(app.projectPage.issueSourceError).toContainText(
      "Invalid issue source",
    );
    await expect(app.projectPage.issueSourceSelect).toHaveValue("github");

    // Fresh boot with saved github issue_source renders github on ProjectPage immediately
    const appReloaded = await openAppPage();
    await appReloaded.boot(
      createPopulatedSeed({
        projects: [createProject({ issue_source: "github" })],
      }),
    );
    await appReloaded.sidebar.openProjects();
    await appReloaded.projects.openProject("klingkrunk");
    await appReloaded.projectPage.selectSettings();
    await expect(appReloaded.projectPage.issueSourceSelect).toHaveValue(
      "github",
    );
  });

  test("T2.9 Project Archived tab filters, sorts newest-to-oldest, opens external links and TaskView, and handles missing optionals", async ({
    app,
  }) => {
    const projectA = createProject({
      id: 1,
      name: "klingkrunk",
      path: "/Users/dev/Projects/klingkrunk",
    });
    const projectB = createProject({
      id: 2,
      name: "other-project",
      path: "/Users/dev/Projects/other-project",
    });

    const activeTask = createTask({
      id: 100,
      project_id: projectA.id,
      project_name: projectA.name,
      project_path: projectA.path,
      issue_key: "SF-ACTIVE",
      issue_summary: "Active task should not appear in Archived tab",
      archived_at: null,
    });

    const olderArchived = createTask({
      id: 101,
      project_id: projectA.id,
      project_name: projectA.name,
      project_path: projectA.path,
      issue_key: "SF-10",
      issue_summary: "Legacy setup without links",
      issue_url: null,
      pr_url: null,
      worktree_name: "",
      worktree_path: "",
      archived_at: "2026-11-28T08:00:00Z",
    });

    const newerArchived = createTask({
      id: 102,
      project_id: projectA.id,
      project_name: projectA.name,
      project_path: projectA.path,
      issue_key: "SF-45",
      issue_summary: "Add Archived tab to project view",
      issue_url: "https://acme.atlassian.net/browse/SF-45",
      pr_url: "https://github.com/acme/klingkrunk/pull/88",
      worktree_name: "",
      worktree_path: "",
      archived_at: "2026-11-28T12:00:00Z",
    });

    const otherProjectArchived = createTask({
      id: 103,
      project_id: projectB.id,
      project_name: projectB.name,
      project_path: projectB.path,
      issue_key: "OTHER-9",
      issue_summary: "Archived in another project",
      archived_at: "2026-11-28T14:00:00Z",
    });

    await app.boot(
      createEmptySeed({
        projects: [projectA, projectB],
        tasks: [activeTask, olderArchived, newerArchived, otherProjectArchived],
        stepsByTask: {
          [olderArchived.id]: [
            {
              id: 201,
              task_id: olderArchived.id,
              step_key: "workflow_step_1",
              step_type: "script",
              title: "Pending step",
              status: "pending",
              subtitle: null,
              logs: "",
              config_json: null,
              started_at: "2026-11-28T07:00:00Z",
              completed_at: null,
              created_at: "2026-11-28T07:00:00Z",
            },
          ],
          [newerArchived.id]: createTaskSteps(newerArchived.id, {
            worktree_created: {
              started_at: "2026-11-28T10:00:00Z",
              completed_at: "2026-11-28T10:00:05Z",
            },
            workflow_step_1: {
              started_at: "2026-11-28T10:01:00Z",
              completed_at: "2026-11-28T10:02:00Z",
            },
            workflow_step_1_notify: {
              started_at: "2026-11-28T10:02:00Z",
              completed_at: "2026-11-28T10:02:02Z",
            },
            workflow_step_2: {
              started_at: "2026-11-28T10:03:00Z",
              completed_at: "2026-11-28T10:03:28Z",
            },
          }),
        },
        telemetryByTask: {
          [newerArchived.id]: [
            createTelemetry({
              id: 301,
              task_id: newerArchived.id,
              step_key: "workflow_step_1",
              cost_usd: 0.3,
            }),
            createTelemetry({
              id: 302,
              task_id: newerArchived.id,
              step_key: "workflow_step_2",
              cost_usd: 0.12,
            }),
          ],
        },
        gitInfoByPath: {
          [projectA.path]: createGitInfo({ branch: "main" }),
          [projectB.path]: createGitInfo({ branch: "main" }),
        },
      }),
    );

    await app.sidebar.openProjects();
    await app.projects.openProject("klingkrunk");

    await expect(app.projectPage.overviewTab).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(app.projectPage.archivedTab).toBeVisible();
    await expect(app.projectPage.archivedTab).toHaveAttribute(
      "aria-selected",
      "false",
    );

    await app.projectPage.selectArchived();
    await expect(app.projectPage.archivedTab).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(app.projectPage.archivedPanel).toBeVisible();
    await expect(app.projectPage.overviewPanel).toHaveCount(0);

    await expect(app.projectPage.archivedItems).toHaveCount(2);
    await expect(app.projectPage.archivedItems.nth(0)).toHaveAttribute(
      "data-issue-key",
      "SF-45",
    );
    await expect(app.projectPage.archivedItems.nth(1)).toHaveAttribute(
      "data-issue-key",
      "SF-10",
    );

    const newerRow = app.projectPage.archivedItem("SF-45");
    await expect(newerRow.getByTestId("archived-issue-link")).toHaveText(
      /SF-45/,
    );
    await expect(newerRow.getByTestId("archived-issue-title")).toHaveText(
      "Add Archived tab to project view",
    );
    await expect(newerRow.getByTestId("archived-pr-link")).toHaveText(/PR #88/);
    // 5s + 60s + 2s + 28s = 95s -> 1m 35s
    await expect(newerRow.getByTestId("archived-elapsed")).toContainText(
      "1m 35s",
    );
    await expect(newerRow.getByTestId("archived-cost")).toContainText("$0.42");

    // External link clicks open via open_external_url
    await newerRow.getByTestId("archived-issue-link").click();
    await expect
      .poll(async () => (await app.getCalls("open_external_url")).length)
      .toBe(1);
    expect((await app.getCalls("open_external_url"))[0].args).toEqual({
      url: "https://acme.atlassian.net/browse/SF-45",
    });

    await newerRow.getByTestId("archived-pr-link").click();
    await expect
      .poll(async () => (await app.getCalls("open_external_url")).length)
      .toBe(2);
    expect((await app.getCalls("open_external_url"))[1].args).toEqual({
      url: "https://github.com/acme/klingkrunk/pull/88",
    });

    // Missing optional values show fallback text
    const olderRow = app.projectPage.archivedItem("SF-10");
    await expect(olderRow.getByTestId("archived-issue-link")).toHaveCount(0);
    await expect(olderRow.getByTestId("archived-issue-fallback")).toContainText(
      "SF-10",
    );
    await expect(olderRow.getByTestId("archived-issue-fallback")).toContainText(
      "No link",
    );
    await expect(olderRow.getByTestId("archived-pr-link")).toHaveCount(0);
    await expect(olderRow.getByTestId("archived-pr-fallback")).toHaveText(
      "No PR",
    );
    await expect(olderRow.getByTestId("archived-elapsed")).toContainText("—");
    await expect(olderRow.getByTestId("archived-cost")).toContainText("—");

    // Clicking Open Workflow opens TaskView for the archived task
    await app.projectPage.openArchivedWorkflow("SF-45");
    await expect(app.taskHeader.title).toHaveText(
      "Add Archived tab to project view",
    );
    await expect(app.taskHeader.archivedBadge).toBeVisible();
  });

  test("T2.10 Project Archived tab displays empty state and recovers from load error on retry", async ({
    app,
  }) => {
    const project = createProject({
      id: 1,
      name: "empty-archive-project",
      path: "/Users/dev/Projects/empty-archive-project",
    });

    await app.boot(
      createEmptySeed({
        projects: [project],
        gitInfoByPath: {
          [project.path]: createGitInfo({ branch: "main" }),
        },
      }),
    );

    await app.sidebar.openProjects();
    await app.projects.openProject("empty-archive-project");

    await app.failCommand("list_project_archived_tasks", "SQLite read error", {
      once: true,
    });
    await app.projectPage.selectArchived();

    await expect(app.projectPage.archivedError).toBeVisible();
    await expect(app.projectPage.archivedError).toContainText(
      "SQLite read error",
    );

    await app.projectPage.retryArchivedLoad();
    await expect(app.projectPage.archivedError).toHaveCount(0);
    await expect(app.projectPage.archivedEmpty).toBeVisible();
    await expect(app.projectPage.archivedEmpty).toContainText(
      "No archived issues",
    );
  });

  test("T2.11 Project + menu opens Terminal and project-filtered Issue submenu, opens New Spec tab, and switches between independent issue spec tabs", async ({
    app,
  }) => {
    const projectA = createProject({
      id: 1,
      name: "klingkrunk",
      path: "/Users/dev/Projects/klingkrunk",
      github_connector_id: "github-1",
    });
    const projectB = createProject({
      id: 2,
      name: "empty-project",
      path: "/Users/dev/Projects/empty-project",
    });

    const jiraSpec = {
      id: 1,
      title: "Backend Story Spec",
      project_id: 1,
      project_name: "klingkrunk",
      project_path: "/Users/dev/Projects/klingkrunk",
      issue_hosting: "jira",
      jira_project_key: "ENG",
      jira_issue_type: "Story",
      github_repo: null,
      labels: ["backend"],
      title_spec: "Use imperative mood",
      description_spec: "Include AC",
      agent_id: "claude",
      agent_model: null,
      agent_effort: null,
      updated_at: "2026-11-28T10:00:00Z",
      created_at: "2026-11-28T10:00:00Z",
    };

    const githubSpec = {
      id: 2,
      title: "GitHub Bug Spec",
      project_id: 1,
      project_name: "klingkrunk",
      project_path: "/Users/dev/Projects/klingkrunk",
      issue_hosting: "github",
      jira_project_key: null,
      jira_issue_type: null,
      github_repo: "acme/klingkrunk",
      labels: ["bug"],
      title_spec: "Prefix with [Bug]",
      description_spec: "Include repro",
      agent_id: "claude",
      agent_model: null,
      agent_effort: null,
      updated_at: "2026-11-28T09:00:00Z",
      created_at: "2026-11-28T09:00:00Z",
    };

    const otherSpec = {
      id: 3,
      title: "Other Project Spec",
      project_id: 99,
      project_name: "unrelated",
      project_path: "/Users/dev/Projects/unrelated",
      issue_hosting: "jira",
      jira_project_key: "OPS",
      jira_issue_type: "Task",
      github_repo: null,
      labels: [],
      title_spec: "",
      description_spec: "",
      agent_id: "claude",
      agent_model: null,
      agent_effort: null,
      updated_at: "2026-11-28T08:00:00Z",
      created_at: "2026-11-28T08:00:00Z",
    };

    await app.boot(
      createPopulatedSeed({
        projects: [projectA, projectB],
        tasks: [],
        issueSpecs: [jiraSpec, githubSpec, otherSpec],
        atlassianStatus: createAtlassianStatus({
          status: "connected",
          has_jira_write_scope: true,
        }),
        githubAccounts: [createGithubAccount({ id: "github-1" })],
        codingAgents: [
          { id: "claude", name: "Claude Code", path: "/usr/local/bin/claude" },
        ],
        gitInfoByPath: {
          [projectA.path]: createGitInfo({ branch: "main" }),
          [projectB.path]: createGitInfo({ branch: "main" }),
        },
      }),
    );

    // 1. Project with no specs still shows New spec in Issue submenu and opens New Spec tab inside ProjectPage
    await app.sidebar.openProjects();
    await app.projects.openProject("empty-project");
    await app.projectPage.openIssueSubmenu();
    await expect(app.projectPage.issueSubmenu).toBeVisible();
    await expect(app.projectPage.newSpecMenuItem).toBeVisible();
    await expect(
      app.projectPage.issueSubmenu.getByRole("menuitem"),
    ).toHaveCount(1);
    await app.projectPage.newSpecMenuItem.click();
    await expect(app.projectPage.root).toBeVisible();
    await expect(app.issueSpecs.heading).toHaveCount(0);
    await expect(app.projectPage.tab("New Spec")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(app.projectPage.newSpecTitleInput).toBeVisible();
    await app.projectPage.closeTerminalTab("New Spec");
    await expect(app.projectPage.tab("New Spec")).toHaveCount(0);

    // 2. Navigate to klingkrunk -> Issue submenu lists only projectA's specs
    await app.sidebar.openProjects();
    await app.projects.openProject("klingkrunk");
    await app.projectPage.openNewTabMenu();
    await expect(app.projectPage.newTabTerminalMenuItem).toBeVisible();
    await expect(app.projectPage.newTabIssueMenuItem).toBeVisible();
    await app.projectPage.newTabIssueMenuItem.click();
    await expect(
      app.projectPage.issueSubmenu.getByRole("menuitem", {
        name: "Backend Story Spec",
      }),
    ).toBeVisible();
    await expect(
      app.projectPage.issueSubmenu.getByRole("menuitem", {
        name: "GitHub Bug Spec",
      }),
    ).toBeVisible();
    await expect(
      app.projectPage.issueSubmenu.getByRole("menuitem", {
        name: "Other Project Spec",
      }),
    ).toHaveCount(0);

    // 3. Open first issue spec tab and generate a draft
    await app.projectPage.issueSubmenu
      .getByRole("menuitem", { name: "Backend Story Spec" })
      .click();
    await expect(app.projectPage.tab("Backend Story Spec")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    const tab1Panel = app.projectPage.activeIssueSpecPanel();
    await expect(tab1Panel.locator("header")).toHaveCount(0);
    await tab1Panel
      .getByLabel("Describe the task")
      .fill("Add login rate limiting");
    await tab1Panel.getByRole("button", { name: "Generate Draft" }).click();
    await expect(tab1Panel.getByTestId("draft-title")).toHaveText(
      "Draft: Add login rate limiting",
    );

    // 4. Open second issue spec tab -> switches active tab and holds independent state
    await app.projectPage.openIssueSpecTab("GitHub Bug Spec");
    await expect(app.projectPage.tab("GitHub Bug Spec")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    const tab2Panel = app.projectPage.activeIssueSpecPanel();
    await expect(tab2Panel.getByLabel("Describe the task")).toHaveValue("");
    await tab2Panel.getByLabel("Describe the task").fill("Fix form crash");

    // 5. Switch back to first tab -> draft preview is intact; approve & create issue
    await app.projectPage.tab("Backend Story Spec").click();
    await expect(
      app.projectPage.activeIssueSpecPanel().getByTestId("draft-title"),
    ).toHaveText("Draft: Add login rate limiting");
    await app.projectPage
      .activeIssueSpecPanel()
      .getByRole("button", { name: "Approve & Create Issue" })
      .click();

    await expect
      .poll(async () => (await app.getCalls("create_atlassian_issue")).length)
      .toBe(1);
    await expect(app.toast.root).toContainText("Created Jira issue ENG-101.");

    // 6. Switch to second tab, start slow generation, and close tab -> cancels active draft generation
    await app.overrideCommand(
      "generate_issue_draft",
      () => new Promise(() => {}),
    );
    await app.projectPage.tab("GitHub Bug Spec").click();
    await expect(
      app.projectPage.activeIssueSpecPanel().getByLabel("Describe the task"),
    ).toHaveValue("Fix form crash");
    await app.projectPage
      .activeIssueSpecPanel()
      .getByRole("button", { name: "Generate Draft" })
      .click();

    await app.projectPage.closeTerminalTab("GitHub Bug Spec");
    await expect(app.projectPage.tab("GitHub Bug Spec")).toHaveCount(0);
    await expect
      .poll(async () => (await app.getCalls("cancel_issue_draft")).length)
      .toBe(1);
  });

  test("T2.12 Project branch badge menu switching, pull updates, blocked pull warning tooltip, and detached/non-repo/ProjectsPanel states", async ({
    app,
  }) => {
    const cleanRepo = createProject({
      id: 1,
      name: "clean-repo",
      path: "/Users/dev/Projects/clean-repo",
      updated_at: "2026-11-28T10:04:00Z",
    });
    const dirtyRepo = createProject({
      id: 2,
      name: "dirty-repo",
      path: "/Users/dev/Projects/dirty-repo",
      updated_at: "2026-11-28T10:03:00Z",
    });
    const detachedEmptyRepo = createProject({
      id: 3,
      name: "detached-empty-repo",
      path: "/Users/dev/Projects/detached-empty-repo",
      updated_at: "2026-11-28T10:02:00Z",
    });
    const plainDir = createProject({
      id: 4,
      name: "plain-folder",
      path: "/Users/dev/Projects/plain-folder",
      updated_at: "2026-11-28T10:01:00Z",
    });

    await app.boot(
      createEmptySeed({
        projects: [cleanRepo, dirtyRepo, detachedEmptyRepo, plainDir],
        gitInfoByPath: {
          [cleanRepo.path]: createGitInfo({
            is_repo: true,
            branch: "main",
            is_detached: false,
          }),
          [dirtyRepo.path]: createGitInfo({
            is_repo: true,
            branch: "develop",
            is_detached: false,
          }),
          [detachedEmptyRepo.path]: createGitInfo({
            is_repo: true,
            branch: "abc1234",
            is_detached: true,
          }),
          [plainDir.path]: createGitInfo({
            is_repo: false,
            branch: null,
            is_detached: false,
          }),
        },
        localBranchesByProject: {
          [cleanRepo.id]: ["main", "feature/branch-ui"],
          [dirtyRepo.id]: ["main", "develop"],
          [detachedEmptyRepo.id]: [],
        },
        remoteBranchesByProject: {
          [cleanRepo.id]: ["main", "origin-only"],
        },
        pullStatusByProject: {
          [cleanRepo.id]: {
            has_uncommitted_changes: false,
            uncommitted_files: [],
            behind_count: 2,
            sync_error_kind: null,
            sync_error: null,
          },
          [dirtyRepo.id]: {
            has_uncommitted_changes: true,
            uncommitted_files: ["src/App.svelte"],
            behind_count: 1,
            sync_error_kind: null,
            sync_error: null,
          },
          [detachedEmptyRepo.id]: {
            has_uncommitted_changes: false,
            uncommitted_files: [],
            behind_count: 0,
            sync_error_kind: "detached_head",
            sync_error:
              "HEAD is detached. Switch to a local branch to sync with origin.",
          },
        },
      }),
    );

    await app.sidebar.openProjects();
    await expect(app.projects.heading).toBeVisible();
    // ProjectsPanel must not show branch switching or pull controls
    await expect(
      app.page.getByTestId("project-page-branch-select"),
    ).toHaveCount(0);
    await expect(app.page.getByTestId("project-page-pull-branch")).toHaveCount(
      0,
    );

    // 1. Clean Git repository: branch badge opens local branch list, highlights active branch, switches + pulls + error alerts
    await app.projects.openProject("clean-repo");
    await expect(
      app.page.getByTestId("project-page-branch-select"),
    ).toHaveCount(0);
    await expect(app.projectPage.branchValue).toBeVisible();
    await expect(app.projectPage.branchValue).toBeEnabled();
    await expect(app.projectPage.branchValue).toHaveText("main");
    await expect(app.projectPage.pullButton).toBeEnabled();

    await app.projectPage.openBranchMenu();
    await expect(app.projectPage.branchMenu).toBeVisible();
    await expect(app.projectPage.branchOptions).toHaveText([
      "main",
      "feature/branch-ui",
    ]);
    await expect(app.projectPage.branchOption("main")).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await expect(
      app.projectPage.branchOption("feature/branch-ui"),
    ).toHaveAttribute("aria-checked", "false");

    // Escape closes branch list and restores focus to trigger
    await app.page.keyboard.press("Escape");
    await expect(app.projectPage.branchMenu).toHaveCount(0);
    await expect(app.projectPage.branchValue).toBeFocused();

    // Outside click closes branch list
    await app.projectPage.openBranchMenu();
    await expect(app.projectPage.branchMenu).toBeVisible();
    await app.projectPage.nameValue.click();
    await expect(app.projectPage.branchMenu).toHaveCount(0);

    // Selecting a different branch switches and closes the menu
    await app.projectPage.selectBranch("feature/branch-ui");
    await expect(app.projectPage.branchMenu).toHaveCount(0);
    await expect
      .poll(async () => (await app.getCalls("switch_project_branch")).length)
      .toBe(1);
    expect((await app.getCalls("switch_project_branch"))[0].args).toEqual({
      projectId: cleanRepo.id,
      branch: "feature/branch-ui",
    });
    await expect(app.projectPage.branchValue).toHaveText("feature/branch-ui");
    await app.projectPage.openBranchMenu();
    await expect(
      app.projectPage.branchOption("feature/branch-ui"),
    ).toHaveAttribute("aria-checked", "true");
    await app.page.keyboard.press("Escape");

    // Switch failure shows error alert and keeps current branch label
    await app.failCommand("switch_project_branch", "Checkout blocked", {
      once: true,
    });
    await app.projectPage.selectBranch("main");
    await expect(app.projectPage.gitError).toContainText("Checkout blocked");
    await expect(app.projectPage.branchValue).toHaveText("feature/branch-ui");

    // Pull failure shows error alert and keeps sync button enabled
    await app.failCommand("pull_project_branch", "Merge conflict", {
      once: true,
    });
    await app.projectPage.pullBranch();
    await expect(app.projectPage.gitError).toContainText("Merge conflict");
    await expect(app.projectPage.syncButton).toBeEnabled();

    // Successful sync runs pull_project_branch and refreshes status to up-to-date
    await app.projectPage.pullBranch();
    await expect
      .poll(async () => (await app.getCalls("pull_project_branch")).length)
      .toBe(2);
    expect((await app.getCalls("pull_project_branch"))[1].args).toEqual({
      projectId: cleanRepo.id,
    });
    await expect(app.projectPage.syncButton).toBeDisabled();
    await app.projectPage.pullWrapper.hover();
    await expect(app.projectPage.syncTooltip).toBeVisible();
    await expect(app.projectPage.syncTooltip).toContainText("up to date");

    // 2. Dirty Git repository: pull button disabled with warning tooltip
    await app.projectPage.backToProjects();
    await app.projects.openProject("dirty-repo");
    await expect(app.projectPage.branchValue).toHaveText("develop");
    await expect(app.projectPage.pullButton).toBeDisabled();
    await app.projectPage.pullWrapper.hover();
    await expect(app.projectPage.pullWarningTooltip).toBeVisible();
    await expect(app.projectPage.pullWarningTooltip).toHaveAttribute(
      "data-variant",
      "warning",
    );
    await expect(app.projectPage.pullWarningTooltip).toContainText(
      "Uncommitted changes",
    );
    await expect(app.projectPage.pullWarningTooltip).toContainText(
      "src/App.svelte",
    );

    // 3. Detached HEAD with no local branches: branch badge trigger disabled and sync button shows red danger state
    await app.projectPage.backToProjects();
    await app.projects.openProject("detached-empty-repo");
    await expect(app.projectPage.branchValue).toContainText("abc1234");
    await expect(app.projectPage.branchValue).toContainText("(detached)");
    await expect(app.projectPage.branchValue).toBeDisabled();
    await expect(app.projectPage.syncButton).toBeDisabled();
    await expect(app.projectPage.syncButton).toHaveAttribute(
      "data-variant",
      "danger",
    );
    await app.projectPage.pullWrapper.hover();
    await expect(app.projectPage.syncTooltip).toBeVisible();
    await expect(app.projectPage.syncTooltip).toHaveAttribute(
      "data-variant",
      "danger",
    );
    await expect(app.projectPage.syncTooltip).toContainText("HEAD is detached");

    // 4. Non-Git project: non-interactive branch badge and pull button hidden
    await app.projectPage.backToProjects();
    await app.projects.openProject("plain-folder");
    await expect(app.projectPage.branchValue).toHaveText(
      "Not a git repository",
    );
    await expect(app.projectPage.branchValue).toHaveJSProperty(
      "tagName",
      "SPAN",
    );
    await expect(app.projectPage.branchMenu).toHaveCount(0);
    await expect(app.projectPage.pullButton).toHaveCount(0);
  });

  test("T2.12b Sync icon button reflects up-to-date, behind-origin, missing upstream, and fetch error states with tooltips", async ({
    app,
  }) => {
    const upToDateRepo = createProject({
      id: 11,
      name: "up-to-date-repo",
      path: "/Users/dev/Projects/up-to-date-repo",
      updated_at: "2026-11-28T10:05:00Z",
    });
    const behindRepo = createProject({
      id: 12,
      name: "behind-repo",
      path: "/Users/dev/Projects/behind-repo",
      updated_at: "2026-11-28T10:04:00Z",
    });
    const noUpstreamRepo = createProject({
      id: 13,
      name: "no-upstream-repo",
      path: "/Users/dev/Projects/no-upstream-repo",
      updated_at: "2026-11-28T10:03:00Z",
    });
    const fetchErrRepo = createProject({
      id: 14,
      name: "fetch-err-repo",
      path: "/Users/dev/Projects/fetch-err-repo",
      updated_at: "2026-11-28T10:02:00Z",
    });

    await app.boot(
      createEmptySeed({
        projects: [upToDateRepo, behindRepo, noUpstreamRepo, fetchErrRepo],
        gitInfoByPath: {
          [upToDateRepo.path]: createGitInfo({
            is_repo: true,
            branch: "main",
            is_detached: false,
          }),
          [behindRepo.path]: createGitInfo({
            is_repo: true,
            branch: "main",
            is_detached: false,
          }),
          [noUpstreamRepo.path]: createGitInfo({
            is_repo: true,
            branch: "feat/local",
            is_detached: false,
          }),
          [fetchErrRepo.path]: createGitInfo({
            is_repo: true,
            branch: "main",
            is_detached: false,
          }),
        },
        pullStatusByProject: {
          [upToDateRepo.id]: {
            has_uncommitted_changes: false,
            uncommitted_files: [],
            behind_count: 0,
            sync_error_kind: null,
            sync_error: null,
          },
          [behindRepo.id]: {
            has_uncommitted_changes: false,
            uncommitted_files: [],
            behind_count: 3,
            sync_error_kind: null,
            sync_error: null,
          },
          [noUpstreamRepo.id]: {
            has_uncommitted_changes: false,
            uncommitted_files: [],
            behind_count: 0,
            sync_error_kind: "missing_upstream",
            sync_error: "Branch 'feat/local' has no upstream tracking branch.",
          },
          [fetchErrRepo.id]: {
            has_uncommitted_changes: false,
            uncommitted_files: [],
            behind_count: 0,
            sync_error_kind: "fetch_error",
            sync_error: "Failed to fetch from 'origin': Could not resolve host",
          },
        },
      }),
    );

    await app.sidebar.openProjects();

    // 1. Up-to-date: disabled icon button + up-to-date tooltip
    await app.projects.openProject("up-to-date-repo");
    await expect
      .poll(async () => (await app.getCalls("get_project_pull_status")).length)
      .toBe(1);
    await expect(app.projectPage.syncButton).toBeDisabled();
    await expect(app.projectPage.syncIcon).toBeVisible();
    await app.projectPage.pullWrapper.hover();
    await expect(app.projectPage.syncTooltip).toBeVisible();
    await expect(app.projectPage.syncTooltip).toContainText("up to date");

    // 2. Behind origin: enabled icon button + commit count tooltip + sync click refreshes status
    await app.projectPage.backToProjects();
    await app.projects.openProject("behind-repo");
    await expect(app.projectPage.syncButton).toBeEnabled();
    await app.projectPage.pullWrapper.hover();
    await expect(app.projectPage.syncTooltip).toBeVisible();
    await expect(app.projectPage.syncTooltip).toContainText(
      "3 commits behind origin",
    );

    const pullStatusCallsBefore = (
      await app.getCalls("get_project_pull_status")
    ).length;
    await app.projectPage.pullBranch();
    await expect
      .poll(async () => (await app.getCalls("pull_project_branch")).length)
      .toBe(1);
    await expect
      .poll(async () => (await app.getCalls("get_project_pull_status")).length)
      .toBeGreaterThan(pullStatusCallsBefore);
    await expect(app.projectPage.syncButton).toBeDisabled();
    await app.projectPage.pullWrapper.hover();
    await expect(app.projectPage.syncTooltip).toContainText("up to date");

    // 3. Missing upstream: disabled red danger button + specific tooltip
    await app.projectPage.backToProjects();
    await app.projects.openProject("no-upstream-repo");
    await expect(app.projectPage.syncButton).toBeDisabled();
    await expect(app.projectPage.syncButton).toHaveAttribute(
      "data-variant",
      "danger",
    );
    await app.projectPage.pullWrapper.hover();
    await expect(app.projectPage.syncTooltip).toBeVisible();
    await expect(app.projectPage.syncTooltip).toHaveAttribute(
      "data-variant",
      "danger",
    );
    await expect(app.projectPage.syncTooltip).toContainText(
      "no upstream tracking branch",
    );

    // 4. Fetch error: disabled red danger button + specific tooltip
    await app.projectPage.backToProjects();
    await app.projects.openProject("fetch-err-repo");
    await expect(app.projectPage.syncButton).toBeDisabled();
    await expect(app.projectPage.syncButton).toHaveAttribute(
      "data-variant",
      "danger",
    );
    await app.projectPage.pullWrapper.hover();
    await expect(app.projectPage.syncTooltip).toBeVisible();
    await expect(app.projectPage.syncTooltip).toHaveAttribute(
      "data-variant",
      "danger",
    );
    await expect(app.projectPage.syncTooltip).toContainText(
      "Failed to fetch from 'origin'",
    );
  });

  test("T2.13 Clicking or keyboard-activating project link in TaskHeader opens ProjectPage", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed());

    await expect(app.taskHeader.title).toHaveText(
      "Fix authentication redirect",
    );
    const projectButton = app.taskHeader.projectLink("klingkrunk");
    await expect(projectButton).toBeVisible();

    await app.taskHeader.openProject("klingkrunk");

    await expect(app.projectPage.root).toBeVisible();
    await expect(app.projectPage.nameValue).toHaveText("klingkrunk");
    await expect(app.projectPage.pathValue).toHaveText(
      "/Users/dev/Projects/klingkrunk",
    );
    await expect(app.sidebar.projectItem("klingkrunk")).toHaveAttribute(
      "aria-current",
      "page",
    );

    await app.sidebar.selectTask("SF-101");
    await expect(app.taskHeader.title).toHaveText(
      "Fix authentication redirect",
    );
    await projectButton.focus();
    await expect(projectButton).toBeFocused();
    await app.page.keyboard.press("Enter");

    await expect(app.projectPage.root).toBeVisible();
    await expect(app.projectPage.nameValue).toHaveText("klingkrunk");
  });

  test("T2.14 Project Specs tab lists, creates, edits, runs, and deletes project specs with locked project context", async ({
    app,
  }) => {
    const githubProject = createProject({
      id: 1,
      name: "web-app",
      path: "/Users/dev/Projects/web-app",
      issue_source: "github",
      updated_at: "2026-11-28T10:02:00Z",
    });
    const jiraProject = createProject({
      id: 2,
      name: "core-api",
      path: "/Users/dev/Projects/core-api",
      issue_source: "jira",
      updated_at: "2026-11-28T10:01:00Z",
    });
    const existingJiraSpec = {
      id: 201,
      title: "Backend Feature Spec",
      project_id: jiraProject.id,
      project_name: jiraProject.name,
      project_path: jiraProject.path,
      issue_hosting: "jira",
      jira_project_key: "ENG",
      jira_issue_type: "Story",
      github_repo: null,
      labels: ["backend"],
      title_spec: "Use imperative mood",
      description_spec: "Include AC",
      agent_id: "claude",
      agent_model: "sonnet",
      agent_effort: "medium",
      updated_at: "2026-11-28T10:00:00Z",
      created_at: "2026-11-28T10:00:00Z",
    };

    await app.boot(
      createEmptySeed({
        projects: [githubProject, jiraProject],
        issueSpecs: [existingJiraSpec],
        atlassianStatus: createAtlassianStatus({
          status: "connected",
          has_jira_write_scope: true,
        }),
        githubAccounts: [createGithubAccount({ id: "github-1" })],
        codingAgents: [
          { id: "claude", name: "Claude Code", path: "/usr/local/bin/claude" },
        ],
        gitInfoByPath: {
          [githubProject.path]: createGitInfo({ branch: "main" }),
          [jiraProject.path]: createGitInfo({ branch: "main" }),
        },
        githubRepoByPath: {
          [githubProject.path]: ["acme", "web-app"],
        },
        jiraProjects: [{ id: "1", key: "ENG", name: "Engineering" }],
        jiraIssueTypesByProject: {
          ENG: [{ id: "10", name: "Story", description: null }],
        },
      }),
    );

    // 1. Open GitHub project with no specs -> empty state + New spec CTA
    await app.sidebar.openProjects();
    await app.projects.openProject("web-app");
    await expect(app.projectPage.specsTab).toBeVisible();
    await app.projectPage.selectSpecs();

    await expect(app.projectPage.specsNewButton).toBeVisible();
    await expect(app.projectPage.specsEmpty).toBeVisible();
    await expect(app.projectPage.specsEmptyNewButton).toBeVisible();

    // 2. Open editor from empty state -> inherited fields hidden & hydrated, Back returns to list
    await app.projectPage.specsEmptyNewButton.click();
    await expect(app.projectPage.specEditorBackButton).toBeVisible();
    await expect(app.projectPage.specProjectSelect).toHaveCount(0);
    await expect(app.projectPage.specJiraHostingButton).toHaveCount(0);
    await expect(app.projectPage.specGithubHostingButton).toHaveCount(0);
    await expect(app.projectPage.specGithubRepoInput).toHaveCount(0);
    await expect
      .poll(
        async () => (await app.getCalls("detect_project_github_repo")).length,
      )
      .toBe(2);

    await app.projectPage.specEditorBackButton.click();
    await expect(app.projectPage.specsEmpty).toBeVisible();

    // 3. Create spec via New spec CTA -> saves hydrated fields and returns to list showing title & agent
    await app.projectPage.specsNewButton.click();
    await expect
      .poll(
        async () => (await app.getCalls("detect_project_github_repo")).length,
      )
      .toBe(3);
    await app.projectPage.specTitleInput.fill("Frontend Bug Spec");
    await app.projectPage.specCreateButton.click();

    await expect
      .poll(async () => (await app.getCalls("create_issue_spec")).length)
      .toBe(1);
    const createdCalls = await app.getCalls("create_issue_spec");
    expect(createdCalls[0].args.input).toMatchObject({
      title: "Frontend Bug Spec",
      project_id: githubProject.id,
      issue_hosting: "github",
      github_repo: "acme/web-app",
    });

    await expect(app.projectPage.specsList).toBeVisible();
    await expect(app.projectPage.specsItems).toHaveCount(1);
    await expect(
      app.projectPage.specItemTitle("Frontend Bug Spec"),
    ).toBeVisible();
    await expect(
      app.projectPage.specItemAgent("Frontend Bug Spec"),
    ).toContainText("Claude Code");
    await expect(app.projectPage.specItem("Backend Feature Spec")).toHaveCount(
      0,
    );

    // 4. Options menu lists New task, Edit, Delete -> Edit hides locked fields, updates spec and returns to list
    await app.projectPage.openSpecOptions("Frontend Bug Spec");
    await expect(
      app.projectPage.specOptionMenuItem("Frontend Bug Spec", "New task"),
    ).toBeVisible();
    await expect(
      app.projectPage.specOptionMenuItem("Frontend Bug Spec", "Edit"),
    ).toBeVisible();
    await expect(
      app.projectPage.specOptionMenuItem("Frontend Bug Spec", "Delete"),
    ).toBeVisible();

    await app.projectPage
      .specOptionMenuItem("Frontend Bug Spec", "Edit")
      .click();
    await expect(app.projectPage.specEditorBackButton).toBeVisible();
    await expect(app.projectPage.specProjectSelect).toHaveCount(0);
    await expect(app.projectPage.specGithubHostingButton).toHaveCount(0);
    await expect(app.projectPage.specGithubRepoInput).toHaveCount(0);
    await app.projectPage.specTitleInput.fill("Frontend Bug Spec v2");
    await app.projectPage.specSaveChangesButton.click();

    await expect(app.projectPage.specsList).toBeVisible();
    await expect(
      app.projectPage.specItemTitle("Frontend Bug Spec v2"),
    ).toBeVisible();

    // 5. Select New task from options menu -> opens issue tab and runs spec
    await app.projectPage.clickSpecOption("Frontend Bug Spec v2", "New task");
    await expect(app.projectPage.tab("Frontend Bug Spec v2")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    const runnerPanel = app.projectPage.activeIssueSpecPanel();
    await runnerPanel
      .getByLabel("Describe the task")
      .fill("Fix button alignment");
    await runnerPanel.getByRole("button", { name: "Generate Draft" }).click();
    await expect(runnerPanel.getByTestId("draft-title")).toHaveText(
      "Draft: Fix button alignment",
    );

    // 6. Delete spec -> requires confirmation, shows error on failure without closing tab, closes tab on success
    await app.projectPage.selectSpecs();
    await app.projectPage.clickSpecOption("Frontend Bug Spec v2", "Delete");
    await expect(app.projectPage.specDeleteDialog).toBeVisible();
    await app.projectPage.specDeleteCancelButton.click();
    await expect(app.projectPage.specDeleteDialog).toBeHidden();
    await expect(app.projectPage.specItem("Frontend Bug Spec v2")).toHaveCount(
      1,
    );

    await app.failCommand("delete_issue_spec", "Cannot delete spec right now", {
      once: true,
    });
    await app.projectPage.clickSpecOption("Frontend Bug Spec v2", "Delete");
    await app.projectPage.specDeleteConfirmButton.click();
    await expect(app.projectPage.specsError).toContainText(
      "Cannot delete spec right now",
    );
    await expect(app.projectPage.tab("Frontend Bug Spec v2")).toHaveCount(1);

    await app.projectPage.clickSpecOption("Frontend Bug Spec v2", "Delete");
    await app.projectPage.specDeleteConfirmButton.click();
    await expect(app.projectPage.specsEmpty).toBeVisible();
    await expect(app.projectPage.tab("Frontend Bug Spec v2")).toHaveCount(0);

    // 7. Switching to Jira project filters Specs tab to only that project's specs
    await app.projectPage.backToProjects();
    await app.projects.openProject("core-api");
    await app.projectPage.selectSpecs();
    await expect(app.projectPage.specsItems).toHaveCount(1);
    await expect(
      app.projectPage.specItemTitle("Backend Feature Spec"),
    ).toBeVisible();
    await expect(
      app.projectPage.specItemAgent("Backend Feature Spec"),
    ).toHaveText("Claude Code (sonnet)");
  });

  test("T2.15 Project Issues tab shows for Jira and GitHub and handles disconnected, loading, error+retry, and empty states", async ({
    app,
  }) => {
    await app.boot(
      createPopulatedSeed({
        projects: [createProject({ id: 1, issue_source: "jira" })],
        atlassianStatus: createAtlassianStatus({ status: "disconnected" }),
        githubAccounts: [],
        githubIssues: [],
      }),
      {
        beforeGoto: async () => {
          await app.overrideCommand("search_atlassian_issues", () => {
            if (!globalThis.__jiraOnceFailed) {
              globalThis.__jiraOnceFailed = true;
              return new globalThis.Promise((_, reject) => {
                globalThis.__rejectJiraIssues = reject;
              });
            }
            return [];
          });
          await app.overrideCommand("search_github_issues", () => {
            if (!globalThis.__ghOnceFailed) {
              globalThis.__ghOnceFailed = true;
              return new globalThis.Promise((_, reject) => {
                globalThis.__rejectGhIssues = reject;
              });
            }
            return [];
          });
        },
      },
    );

    await app.sidebar.openProjects();
    await app.projects.openProject("klingkrunk");

    // Shown for Jira issue source; disconnected state renders when Atlassian MCP is disconnected
    await expect(app.projectPage.issuesTab).toBeVisible();
    await app.projectPage.selectIssues();
    await expect(app.projectPage.issuesDisconnected).toBeVisible();
    await expect(app.projectPage.issuesDisconnected).toContainText(
      "Atlassian MCP v2 not connected",
    );

    // Connect Atlassian in Settings -> loading -> error -> retry -> empty
    await app.projectPage.issuesDisconnected
      .getByRole("button", { name: "Open Connector Settings" })
      .click();
    await expect(app.settingsDialog.root).toBeVisible();
    await app.settingsDialog.atlassianCard
      .getByRole("button", { name: "Connect" })
      .click();
    await expect(app.settingsDialog.atlassianCard).toContainText(
      "Ada Lovelace",
    );
    await app.settingsDialog.close();

    await expect(app.projectPage.issuesLoading).toBeVisible();
    await app.page.evaluate(() => {
      globalThis.__rejectJiraIssues("Jira API unavailable");
    });
    await expect(app.projectPage.issuesError).toContainText(
      "Jira API unavailable",
    );
    await app.projectPage.retryIssuesLoad();
    await expect(app.projectPage.issuesEmpty).toBeVisible();
    await expect(app.projectPage.issuesEmpty).toContainText(
      "No Jira issues found",
    );

    // Switching to GitHub in Settings keeps Issues tab; disconnected state renders when no GitHub account connected
    await app.projectPage.selectSettings();
    await app.projectPage.selectIssueSource("github");
    await expect(app.projectPage.issuesTab).toBeVisible();
    await app.projectPage.selectIssues();
    await expect(app.projectPage.issuesDisconnected).toBeVisible();

    // Open Connector Settings to connect GitHub -> loading -> error -> retry -> empty
    await app.projectPage.issuesDisconnected
      .getByRole("button", { name: "Open Connector Settings" })
      .click();
    await expect(app.settingsDialog.root).toBeVisible();
    await app.settingsDialog.githubCard
      .getByRole("button", { name: "Connect" })
      .click();
    await expect(app.settingsDialog.githubCard).toContainText("octocat");
    await app.settingsDialog.close();

    await expect(app.projectPage.issuesLoading).toBeVisible();
    await app.page.evaluate(() => {
      globalThis.__rejectGhIssues("GitHub API unavailable");
    });

    await expect(app.projectPage.issuesError).toContainText(
      "GitHub API unavailable",
    );
    await app.projectPage.retryIssuesLoad();
    await expect(app.projectPage.issuesEmpty).toBeVisible();
    await expect(app.projectPage.issuesEmpty).toContainText("No open issues");
  });

  test("T2.16 Title bar pending spec tasks menu tracks statuses across projects, preserves drafts across navigation, and redirects on issue creation", async ({
    app,
  }) => {
    const githubProject = createProject({
      id: 1,
      name: "web-app",
      path: "/Users/dev/Projects/web-app",
      issue_source: "github",
      github_connector_id: "github-1",
      updated_at: "2026-11-28T10:02:00Z",
    });
    const jiraProject = createProject({
      id: 2,
      name: "core-api",
      path: "/Users/dev/Projects/core-api",
      issue_source: "jira",
      updated_at: "2026-11-28T10:01:00Z",
    });

    const githubSpec = {
      id: 101,
      title: "Frontend Bug Spec",
      project_id: githubProject.id,
      project_name: githubProject.name,
      project_path: githubProject.path,
      issue_hosting: "github",
      jira_project_key: null,
      jira_issue_type: null,
      github_repo: "acme/web-app",
      labels: ["bug"],
      title_spec: "Prefix with [Bug]",
      description_spec: "Include repro",
      agent_id: "claude",
      agent_model: null,
      agent_effort: null,
      updated_at: "2026-11-28T10:00:00Z",
      created_at: "2026-11-28T10:00:00Z",
    };

    const jiraSpec = {
      id: 102,
      title: "Backend Story Spec",
      project_id: jiraProject.id,
      project_name: jiraProject.name,
      project_path: jiraProject.path,
      issue_hosting: "jira",
      jira_project_key: "ENG",
      jira_issue_type: "Story",
      github_repo: null,
      labels: ["backend"],
      title_spec: "Use imperative mood",
      description_spec: "Include AC",
      agent_id: "claude",
      agent_model: null,
      agent_effort: null,
      updated_at: "2026-11-28T09:00:00Z",
      created_at: "2026-11-28T09:00:00Z",
    };

    const extraJiraSpec = {
      ...jiraSpec,
      id: 103,
      title: "Ops Task Spec",
    };

    await app.boot(
      createPopulatedSeed({
        projects: [githubProject, jiraProject],
        issueSpecs: [githubSpec, jiraSpec, extraJiraSpec],
        atlassianStatus: createAtlassianStatus({
          status: "connected",
          has_jira_write_scope: true,
        }),
        githubAccounts: [createGithubAccount({ id: "github-1" })],
        githubRepoByPath: {
          [githubProject.path]: ["acme", "web-app"],
        },
        githubIssues: [
          createGithubIssue({
            number: 50,
            key: "#50",
            repo: "acme/web-app",
            summary: "Existing open issue",
          }),
        ],
        codingAgents: [
          { id: "claude", name: "Claude Code", path: "/usr/local/bin/claude" },
        ],
      }),
    );

    // 1. Empty state when no pending spec tasks exist
    await expect(app.titleBar.pendingSpecTasksCount).toHaveCount(0);
    await app.titleBar.openPendingSpecTasksMenu();
    await expect(app.titleBar.pendingSpecTasksMenu).toBeVisible();
    await expect(app.titleBar.pendingSpecTasksEmpty).toHaveText(
      "No pending spec tasks",
    );
    await app.page.keyboard.press("Escape");
    await expect(app.titleBar.pendingSpecTasksMenu).toHaveCount(0);

    // 2. Open GitHub project spec tab -> status is Describing, preserves text across navigation
    await app.sidebar.selectProject("web-app");
    await app.projectPage.openIssueSpecTab("Frontend Bug Spec");
    await app.projectPage
      .activeIssueSpecPanel()
      .getByLabel("Describe the task")
      .fill("Fix navbar alignment");

    await app.titleBar.openPendingSpecTasksMenu();
    await expect(app.titleBar.pendingSpecTasksCount).toHaveText("1");
    await expect(
      app.titleBar.pendingSpecTaskStatus("Frontend Bug Spec"),
    ).toHaveText("Describing");
    await app.page.keyboard.press("Escape");

    // 3. Open Jira project spec tab, start slow generation -> Generating status, navigates via menu
    await app.sidebar.selectProject("core-api");
    await app.projectPage.openIssueSpecTab("Backend Story Spec");
    await app.projectPage
      .activeIssueSpecPanel()
      .getByLabel("Describe the task")
      .fill("Add health check endpoint");

    await app.overrideCommand(
      "generate_issue_draft",
      () =>
        new globalThis.Promise((resolve) => {
          globalThis.__resolvePendingDraft = resolve;
        }),
    );
    await app.projectPage
      .activeIssueSpecPanel()
      .getByRole("button", { name: "Generate Draft" })
      .click();

    // Open a third spec tab (Ops Task Spec) so we can verify closing a tab removes it
    await app.projectPage.openIssueSpecTab("Ops Task Spec");
    await app.projectPage
      .activeIssueSpecPanel()
      .getByLabel("Describe the task")
      .fill("Rotate keys");

    // Navigate away to TaskView while drafts are active
    await app.sidebar.selectTask("SF-101");
    await expect(app.taskHeader.title).toBeVisible();

    await app.titleBar.openPendingSpecTasksMenu();
    await expect(app.titleBar.pendingSpecTasksCount).toHaveText("3");
    await expect(
      app.titleBar.pendingSpecTaskStatus("Frontend Bug Spec"),
    ).toHaveText("Describing");
    await expect(
      app.titleBar.pendingSpecTaskStatus("Backend Story Spec"),
    ).toHaveText("Generating");
    await expect(
      app.titleBar.pendingSpecTaskStatus("Ops Task Spec"),
    ).toHaveText("Describing");

    // Resolve slow draft while still on TaskView -> updates to Waiting for approval
    await app.page.evaluate(() => {
      globalThis.__resolvePendingDraft?.({
        title: "Draft: Add health check endpoint",
        description: "## Context\nAdd /healthz.",
      });
    });
    await expect(
      app.titleBar.pendingSpecTaskStatus("Backend Story Spec"),
    ).toHaveText("Waiting for approval");

    // 4. Click Frontend Bug Spec from menu -> opens web-app and restores Describing input
    await app.titleBar.selectPendingSpecTask("Frontend Bug Spec");
    await expect(app.projectPage.heading("web-app")).toBeVisible();
    await expect(app.projectPage.tab("Frontend Bug Spec")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(
      app.projectPage.activeIssueSpecPanel().getByLabel("Describe the task"),
    ).toHaveValue("Fix navbar alignment");

    // Generate & edit draft on GitHub project, then approve -> removes task & redirects to Issues tab
    await app.overrideCommand("generate_issue_draft", {
      result: {
        title: "Draft: Fix navbar alignment",
        description: "## Context\nFix navbar alignment.",
      },
    });
    await app.projectPage
      .activeIssueSpecPanel()
      .getByRole("button", { name: "Generate Draft" })
      .click();
    await expect(
      app.projectPage.activeIssueSpecPanel().getByTestId("draft-title"),
    ).toHaveText("Draft: Fix navbar alignment");
    await app.projectPage
      .activeIssueSpecPanel()
      .getByRole("button", { name: "Approve & Create Issue" })
      .click();

    await expect(app.projectPage.issuesTab).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(app.projectPage.issuesPanel).toBeVisible();
    await expect(app.toast.root).toContainText("Created GitHub issue");
    await app.toast.dismiss();
    await expect(app.titleBar.pendingSpecTasksCount).toHaveText("2");

    // 5. Click Backend Story Spec from menu -> opens core-api with draft intact, test Regenerating status
    await app.titleBar.openPendingSpecTasksMenu();
    await expect(
      app.titleBar.pendingSpecTaskItem("Frontend Bug Spec"),
    ).toHaveCount(0);
    await app.titleBar.selectPendingSpecTask("Backend Story Spec");
    await expect(app.projectPage.heading("core-api")).toBeVisible();
    await expect(app.projectPage.tab("Backend Story Spec")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(
      app.projectPage.activeIssueSpecPanel().getByTestId("draft-title"),
    ).toHaveText("Draft: Add health check endpoint");

    await app.overrideCommand(
      "generate_issue_draft",
      () =>
        new globalThis.Promise((resolve) => {
          globalThis.__resolveRegenDraft = resolve;
        }),
    );
    await app.projectPage
      .activeIssueSpecPanel()
      .getByRole("button", { name: "Regenerate" })
      .click();

    await app.titleBar.openPendingSpecTasksMenu();
    await expect(
      app.titleBar.pendingSpecTaskStatus("Backend Story Spec"),
    ).toHaveText("Regenerating");
    await app.page.keyboard.press("Escape");

    await app.page.evaluate(() => {
      globalThis.__resolveRegenDraft?.({
        title: "Add /healthz endpoint",
        description: "## Context\nRegenerated details.",
      });
    });
    await expect(
      app.projectPage.activeIssueSpecPanel().getByTestId("draft-title"),
    ).toHaveText("Add /healthz endpoint");

    // Approve on Jira project -> removes task & redirects to Issues tab
    await app.projectPage
      .activeIssueSpecPanel()
      .getByRole("button", { name: "Approve & Create Issue" })
      .click();

    await expect(app.projectPage.issuesTab).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(app.projectPage.issuesPanel).toBeVisible();
    await expect(app.titleBar.pendingSpecTasksCount).toHaveText("1");

    // 6. Close remaining Ops Task Spec tab -> removes from pending list and shows empty state
    await app.projectPage.closeTerminalTab("Ops Task Spec");
    await expect(app.titleBar.pendingSpecTasksCount).toHaveCount(0);
    await app.titleBar.openPendingSpecTasksMenu();
    await expect(app.titleBar.pendingSpecTasksEmpty).toHaveText(
      "No pending spec tasks",
    );
  });

  test("T2.17 Issue Spec tabs pulse during draft generation and regeneration across tab switches, isolate multiple tabs, and stop on completion, failure, cancel, or close", async ({
    app,
  }) => {
    const project = createProject({
      id: 1,
      name: "klingkrunk",
      path: "/Users/dev/klingkrunk",
      issue_source: "github",
      github_connector_id: "github-1",
    });

    const jiraSpec = {
      id: 1,
      title: "Backend Story Spec",
      project_id: 1,
      project_name: "klingkrunk",
      project_path: "/Users/dev/klingkrunk",
      issue_hosting: "jira",
      jira_project_key: "ENG",
      jira_issue_type: "Story",
      github_repo: null,
      labels: ["backend"],
      title_spec: "Use imperative mood",
      description_spec: "Include AC",
      agent_id: "claude",
      agent_model: null,
      agent_effort: null,
      updated_at: "2026-11-28T10:00:00Z",
      created_at: "2026-11-28T10:00:00Z",
    };

    const githubSpec = {
      id: 2,
      title: "GitHub Bug Spec",
      project_id: 1,
      project_name: "klingkrunk",
      project_path: "/Users/dev/klingkrunk",
      issue_hosting: "github",
      jira_project_key: null,
      jira_issue_type: null,
      github_repo: "acme/klingkrunk",
      labels: ["bug"],
      title_spec: "Prefix with [Bug]",
      description_spec: "Include repro",
      agent_id: "claude",
      agent_model: null,
      agent_effort: null,
      updated_at: "2026-11-28T09:00:00Z",
      created_at: "2026-11-28T09:00:00Z",
    };

    await app.boot(
      createPopulatedSeed({
        projects: [project],
        tasks: [],
        issueSpecs: [jiraSpec, githubSpec],
        atlassianStatus: createAtlassianStatus({
          status: "connected",
          has_jira_write_scope: true,
        }),
        githubAccounts: [createGithubAccount({ id: "github-1" })],
        codingAgents: [
          { id: "claude", name: "Claude Code", path: "/usr/local/bin/claude" },
        ],
      }),
    );

    await app.sidebar.openProjects();
    await app.projects.openProject("klingkrunk");

    // 1. Open first Issue Spec tab -> icon is static initially
    await app.projectPage.openIssueSpecTab("Backend Story Spec");
    const backendIcon = app.projectPage.issueSpecTabIcon("Backend Story Spec");
    await expect(backendIcon).toBeVisible();
    await expect(backendIcon).not.toHaveClass(/animate-pulse/);
    await expect(backendIcon).toHaveAttribute("data-generating", "false");

    await app.overrideCommand("generate_issue_draft", () => {
      globalThis.__draftRequests ??= [];
      return new globalThis.Promise((resolve, reject) => {
        globalThis.__draftRequests.push({ resolve, reject });
      });
    });

    // 2. Start draft generation -> icon pulses
    await app.projectPage
      .activeIssueSpecPanel()
      .getByLabel("Describe the task")
      .fill("Add login rate limiting");
    await app.projectPage
      .activeIssueSpecPanel()
      .getByRole("button", { name: "Generate Draft" })
      .click();
    await expect(backendIcon).toHaveClass(/animate-pulse/);
    await expect(backendIcon).toHaveAttribute("data-generating", "true");

    // 3. Switch to Overview tab -> pulsing icon stays visible on background Issue Spec tab
    await app.projectPage.selectOverview();
    await expect(app.projectPage.overviewPanel).toBeVisible();
    await expect(backendIcon).toHaveClass(/animate-pulse/);

    // 4. Open second Issue Spec tab -> isolated state; first pulses while second stays static
    await app.projectPage.openIssueSpecTab("GitHub Bug Spec");
    const githubIcon = app.projectPage.issueSpecTabIcon("GitHub Bug Spec");
    await expect(backendIcon).toHaveClass(/animate-pulse/);
    await expect(githubIcon).not.toHaveClass(/animate-pulse/);
    await expect(githubIcon).toHaveAttribute("data-generating", "false");

    // 5. Start generation on second tab -> both icons pulse independently
    await app.projectPage
      .activeIssueSpecPanel()
      .getByLabel("Describe the task")
      .fill("Fix empty form crash");
    await app.projectPage
      .activeIssueSpecPanel()
      .getByRole("button", { name: "Generate Draft" })
      .click();
    await expect(githubIcon).toHaveClass(/animate-pulse/);

    // 6. Complete first tab's generation while viewing second tab -> only first stops pulsing
    await app.page.evaluate(() => {
      globalThis.__draftRequests[0]?.resolve({
        title: "Draft: Add login rate limiting",
        description: "## Context\nRate limit login.",
      });
    });
    await expect(backendIcon).not.toHaveClass(/animate-pulse/);
    await expect(backendIcon).toHaveAttribute("data-generating", "false");
    await expect(githubIcon).toHaveClass(/animate-pulse/);

    // 7. Fail second tab's generation -> second tab stops pulsing and displays error
    await app.page.evaluate(() => {
      globalThis.__draftRequests[1]?.reject(new Error("Draft timeout"));
    });
    await expect(githubIcon).not.toHaveClass(/animate-pulse/);
    await expect(githubIcon).toHaveAttribute("data-generating", "false");
    await expect(app.projectPage.activeIssueSpecPanel()).toContainText(
      "Draft timeout",
    );

    // 8. Switch back to first tab, regenerate -> pulses across tab switch, then Cancel stops pulsing
    await app.projectPage.tab("Backend Story Spec").click();
    await expect(
      app.projectPage.activeIssueSpecPanel().getByTestId("draft-title"),
    ).toHaveText("Draft: Add login rate limiting");
    await app.projectPage
      .activeIssueSpecPanel()
      .getByRole("button", { name: "Regenerate" })
      .click();
    await expect(backendIcon).toHaveClass(/animate-pulse/);

    await app.projectPage.selectSpecs();
    await expect(backendIcon).toHaveClass(/animate-pulse/);

    await app.projectPage.tab("Backend Story Spec").click();
    await app.projectPage
      .activeIssueSpecPanel()
      .getByRole("button", { name: "Cancel" })
      .click();
    await expect(backendIcon).not.toHaveClass(/animate-pulse/);
    await expect(backendIcon).toHaveAttribute("data-generating", "false");

    // 9. Start regeneration again, close tab while generating -> clears state & cancels; reopening is static
    await app.projectPage
      .activeIssueSpecPanel()
      .getByRole("button", { name: "Regenerate" })
      .click();
    await expect(backendIcon).toHaveClass(/animate-pulse/);
    await app.projectPage.selectOverview();
    await app.projectPage.closeTerminalTab("Backend Story Spec");
    await expect(app.projectPage.tab("Backend Story Spec")).toHaveCount(0);
    await expect
      .poll(async () => (await app.getCalls("cancel_issue_draft")).length)
      .toBe(2);

    await app.projectPage.openIssueSpecTab("Backend Story Spec");
    await expect(
      app.projectPage.issueSpecTabIcon("Backend Story Spec"),
    ).not.toHaveClass(/animate-pulse/);
  });

  test("T2.18 Open New Spec tab from Project + menu, hide locked inputs, preserve state across tab switches, handle errors, and create spec into Specs tab", async ({
    app,
  }) => {
    const githubProject = createProject({
      id: 1,
      name: "web-app",
      path: "/Users/dev/Projects/web-app",
      issue_source: "github",
      github_connector_id: "github-1",
    });

    await app.boot(
      createPopulatedSeed({
        projects: [githubProject],
        tasks: [],
        issueSpecs: [],
        githubAccounts: [createGithubAccount({ id: "github-1" })],
        codingAgents: [
          { id: "claude", name: "Claude Code", path: "/usr/local/bin/claude" },
        ],
        gitInfoByPath: {
          [githubProject.path]: createGitInfo({ branch: "main" }),
        },
        githubRepoByPath: {
          [githubProject.path]: ["acme", "web-app"],
        },
      }),
    );

    await app.sidebar.openProjects();
    await app.projects.openProject("web-app");

    // 1. Issue > New spec opens IssueSpecEditor in a new project tab and keeps user in ProjectPage
    await app.projectPage.clickNewSpec();
    await expect(app.projectPage.root).toBeVisible();
    await expect(app.issueSpecs.heading).toHaveCount(0);
    await expect(app.projectPage.tab("New Spec")).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(app.projectPage.newSpecPanel).toBeVisible();

    // 2. Inherited project/hosting/repo inputs are hidden while repo is auto-detected
    await expect(app.projectPage.newSpecProjectSelect).toHaveCount(0);
    await expect(app.projectPage.newSpecJiraHostingButton).toHaveCount(0);
    await expect(app.projectPage.newSpecGithubHostingButton).toHaveCount(0);
    await expect(app.projectPage.newSpecGithubRepoInput).toHaveCount(0);
    await expect
      .poll(
        async () => (await app.getCalls("detect_project_github_repo")).length,
      )
      .toBe(2);

    // 3. Validation error displays alert without closing tab
    await app.projectPage.newSpecCreateButton.click();
    await expect(app.projectPage.newSpecErrorAlert).toContainText(
      "Please enter a spec title.",
    );

    // 4. Fill form, switch away to Overview and back -> state preserved
    await app.projectPage.newSpecTitleInput.fill("Tab Bug Spec");
    await app.projectPage.newSpecLabelsInput.fill("bug, frontend");
    await app.projectPage.selectOverview();
    await expect(app.projectPage.overviewPanel).toBeVisible();
    await expect(app.projectPage.newSpecPanel).toBeHidden();

    await app.projectPage.tab("New Spec").click();
    await expect(app.projectPage.newSpecPanel).toBeVisible();
    await expect(app.projectPage.newSpecTitleInput).toHaveValue("Tab Bug Spec");

    // 5. Backend rejection displays error alert without closing tab
    await app.failCommand("create_issue_spec", "Failed to save spec", {
      once: true,
    });
    await app.projectPage.newSpecCreateButton.click();
    await expect(app.projectPage.newSpecErrorAlert).toContainText(
      "Failed to save spec",
    );
    await expect(app.projectPage.tab("New Spec")).toHaveCount(1);

    // 6. Save succeeds -> submits hydrated fields, closes tab, and selects Specs tab
    await app.projectPage.newSpecCreateButton.click();
    await expect
      .poll(async () => (await app.getCalls("create_issue_spec")).length)
      .toBe(2);
    const createCalls = await app.getCalls("create_issue_spec");
    expect(createCalls[1].args.input).toMatchObject({
      title: "Tab Bug Spec",
      project_id: githubProject.id,
      issue_hosting: "github",
      github_repo: "acme/web-app",
      labels: ["bug", "frontend"],
    });

    await expect(app.projectPage.tab("New Spec")).toHaveCount(0);
    await expect(app.projectPage.specsTab).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(app.projectPage.specItemTitle("Tab Bug Spec")).toBeVisible();

    // 7. Reopening and clicking Cancel closes the New Spec tab
    await app.projectPage.clickNewSpec();
    await expect(app.projectPage.tab("New Spec")).toHaveCount(1);
    await app.projectPage.newSpecCancelButton.click();
    await expect(app.projectPage.tab("New Spec")).toHaveCount(0);
  });

  test("Open in VS Code icon button launches code CLI when available, surfaces errors, and hides when unavailable", async ({
    app,
  }) => {
    await app.boot(
      createPopulatedSeed({
        vscodeAvailable: true,
      }),
    );

    await app.sidebar.openProjects();
    await app.projects.openProject("klingkrunk");

    await expect(app.projectPage.openVscodeButton).toBeVisible();
    await expect(app.projectPage.openVscodeButton).toHaveAttribute(
      "title",
      "Open in VS Code",
    );
    await expect(app.projectPage.openVscodeButton).toHaveAttribute(
      "aria-label",
      "Open in VS Code",
    );

    await app.projectPage.openInVscode();
    await expect
      .poll(async () => (await app.getCalls("open_project_in_vscode")).length)
      .toBe(1);
    expect((await app.getCalls("open_project_in_vscode"))[0].args).toEqual({
      path: "/Users/dev/Projects/klingkrunk",
    });
    const stateAfterOpen = await app.getMockState();
    expect(stateAfterOpen.openedVscodePaths).toContain(
      "/Users/dev/Projects/klingkrunk",
    );
    await expect(app.projectPage.vscodeError).toHaveCount(0);

    await app.failCommand(
      "open_project_in_vscode",
      "Folder does not exist: /Users/dev/Projects/klingkrunk",
      { once: true },
    );
    await app.projectPage.openInVscode();
    await expect(app.projectPage.vscodeError).toContainText(
      "Folder does not exist: /Users/dev/Projects/klingkrunk",
    );

    // When code CLI is unavailable, the button is hidden
    await app.boot(
      createPopulatedSeed({
        vscodeAvailable: false,
      }),
    );
    await app.sidebar.openProjects();
    await app.projects.openProject("klingkrunk");
    await expect(app.projectPage.pathValue).toBeVisible();
    await expect(app.projectPage.openVscodeButton).toHaveCount(0);
  });

  test("Open GitHub repository icon button opens repo URL when detected, surfaces errors, and hides when absent", async ({
    app,
  }) => {
    await app.boot(
      createPopulatedSeed({
        githubRepoByPath: {
          "/Users/dev/Projects/klingkrunk": ["acme", "klingkrunk"],
        },
      }),
    );

    await app.sidebar.openProjects();
    await app.projects.openProject("klingkrunk");

    await expect(app.projectPage.openGithubButton).toBeVisible();
    await expect(app.projectPage.openGithubButton).toHaveAttribute(
      "title",
      "Open acme/klingkrunk on GitHub",
    );
    await expect(app.projectPage.openGithubButton).toHaveAttribute(
      "aria-label",
      "Open GitHub repository",
    );
    await expect(app.projectPage.openGithubButton).toHaveAttribute(
      "data-variant",
      "ghost",
    );
    await expect(app.projectPage.openGithubButton).toHaveAttribute(
      "data-size",
      "icon_sm",
    );

    const [titleBox, githubBox] = await Promise.all([
      app.projectPage.nameValue.boundingBox(),
      app.projectPage.openGithubButton.boundingBox(),
    ]);
    expect(titleBox).toBeTruthy();
    expect(githubBox).toBeTruthy();
    expect(githubBox.x).toBeGreaterThanOrEqual(titleBox.x + titleBox.width);

    await app.projectPage.openGithubRepo();
    await expect
      .poll(async () => (await app.getCalls("open_external_url")).length)
      .toBe(1);
    expect((await app.getCalls("open_external_url"))[0].args).toEqual({
      url: "https://github.com/acme/klingkrunk",
    });
    const stateAfterOpen = await app.getMockState();
    expect(stateAfterOpen.openedExternalUrls).toContain(
      "https://github.com/acme/klingkrunk",
    );
    await expect(app.projectPage.githubError).toHaveCount(0);

    await app.failCommand(
      "open_external_url",
      "Failed to launch default browser",
      { once: true },
    );
    await app.projectPage.openGithubRepo();
    await expect(app.projectPage.githubError).toContainText(
      "Failed to launch default browser",
    );

    // When no GitHub repository is detected, the button is hidden
    await app.boot(
      createPopulatedSeed({
        githubRepoByPath: {},
      }),
    );
    await app.sidebar.openProjects();
    await app.projects.openProject("klingkrunk");
    await expect(app.projectPage.nameValue).toBeVisible();
    await expect(app.projectPage.openGithubButton).toHaveCount(0);
  });

  test("Renames a project in Settings tab, preserves directory path, handles errors, and updates all views", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed());

    await app.sidebar.openProjects();
    await app.projects.openProject("klingkrunk");
    await app.projectPage.selectSettings();

    await expect(app.projectPage.projectNameInput).toHaveValue("klingkrunk");
    await expect(app.projectPage.projectNameSaveButton).toBeDisabled();

    // Whitespace-only input keeps Save disabled
    await app.projectPage.projectNameInput.fill("   ");
    await expect(app.projectPage.projectNameSaveButton).toBeDisabled();

    // Backend failure shows error alert and keeps user's draft text
    await app.failCommand("rename_project", "Failed to rename project", {
      once: true,
    });
    await app.projectPage.renameProject("  Temp Draft Name  ");
    await expect(app.projectPage.projectNameError).toContainText(
      "Failed to rename project",
    );
    await expect(app.projectPage.projectNameInput).toHaveValue(
      "  Temp Draft Name  ",
    );
    await expect(app.projectPage.nameValue).toHaveText("klingkrunk");

    // Successful rename trims name, keeps path unchanged, and updates header, sidebar, and projects grid
    await app.projectPage.renameProject("  KlingKrunk Studio  ");
    await expect
      .poll(async () => (await app.getCalls("rename_project")).length)
      .toBe(2);
    expect((await app.getCalls("rename_project"))[1].args).toEqual({
      projectId: 1,
      name: "KlingKrunk Studio",
    });

    await expect(app.projectPage.projectNameError).toHaveCount(0);
    await expect(app.projectPage.nameValue).toHaveText("KlingKrunk Studio");
    await expect(app.projectPage.pathValue).toHaveText(
      "/Users/dev/Projects/klingkrunk",
    );
    await expect(app.projectPage.projectNameInput).toHaveValue(
      "KlingKrunk Studio",
    );
    await expect(app.projectPage.projectNameSaveButton).toBeDisabled();

    await expect(app.sidebar.projectItem("KlingKrunk Studio")).toBeVisible();
    await expect(app.sidebar.taskItem("SF-101")).toContainText(
      "KlingKrunk Studio",
    );

    await app.projectPage.backToProjects();
    await expect(
      app.projects.projectHeading("KlingKrunk Studio"),
    ).toBeVisible();
    await expect(app.projects.projectCard("KlingKrunk Studio")).toContainText(
      "/Users/dev/Projects/klingkrunk",
    );
  });
});
