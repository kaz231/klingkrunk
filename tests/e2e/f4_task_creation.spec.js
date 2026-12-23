import {
  createAtlassianStatus,
  createEmptySeed,
  createGithubAccount,
  createGithubIssue,
  createJiraIssue,
  createJiraIssueDetail,
  createLlmModel,
  createPopulatedSeed,
  createProject,
  createWorkflow,
  expect,
  test,
} from "./helpers/fixtures.js";

test.describe("Tier 1 — F4 Task Creation Wizard Core Flows", () => {
  test("T1.1 Open wizard from onboarding CTA and Sidebar +; Step 2 workflow preselection, pipeline preview, and template branch update", async ({
    app,
  }) => {
    // Part A: Empty cold-start onboarding CTA
    await app.boot(createEmptySeed());

    await app.timeline.clickOnboardingNewTask();
    await expect(app.createTaskDialog.taskStepHeading).toBeVisible();
    await expect(
      app.createTaskDialog.root.getByText(/No projects added yet\./),
    ).toBeVisible();
    await expect(app.createTaskDialog.nextButton).toBeDisabled();
    await app.createTaskDialog.cancel();
    await expect(app.createTaskDialog.root).toBeHidden();

    // Part B: Populated seed with 2 workflows (1 default + 1 non-default)
    const defaultWf = createWorkflow({
      id: 1,
      project_id: 1,
      name: "Default Pipe",
      is_default: true,
      branch_template: "feat/{key}-{title}",
      base_branch: "main",
      steps: [
        {
          id: 101,
          workflow_id: 1,
          step_order: 0,
          step_type: "script",
          label: "Lint",
          command: "pnpm lint",
        },
        {
          id: 102,
          workflow_id: 1,
          step_order: 1,
          step_type: "script",
          label: "Test",
          command: "pnpm test",
        },
      ],
    });
    const altWf = createWorkflow({
      id: 2,
      project_id: 1,
      name: "Quick Fix",
      is_default: false,
      branch_template: "fix/{key}-{title}",
      base_branch: null,
      steps: [],
    });
    await app.boot(
      createPopulatedSeed({
        workflows: [defaultWf, altWf],
      }),
    );

    await app.sidebar.openNewTask();

    const dialog = app.createTaskDialog;
    await expect(dialog.taskStepHeading).toBeVisible();
    await expect(dialog.nextButton).toBeDisabled();
    await dialog.selectIssue("SF-101");
    await expect(dialog.nextButton).toBeEnabled();
    await dialog.next();

    await expect(dialog.workflowStepHeading).toBeVisible();
    await expect(dialog.workflowSelect).toHaveValue("1");
    await expect(dialog.workflowSelect.locator("option[value='1']")).toHaveText(
      "Default Pipe (Default)",
    );
    await expect(dialog.root.getByText("Worktree (main)")).toBeVisible();
    await expect(dialog.root.getByText("Lint")).toBeVisible();
    await expect(dialog.root.getByText("Test")).toBeVisible();
    await expect(dialog.branchInput).toHaveValue(
      "feat/SF-101-fix-authentication-redirect",
    );

    await dialog.selectWorkflow("2");
    await expect(dialog.branchInput).toHaveValue(
      "fix/SF-101-fix-authentication-redirect",
    );

    await dialog.selectWorkflow("");
    await expect(dialog.root.getByText("Worktree (main)")).toHaveCount(0);
    await expect(dialog.branchInput).toHaveValue(
      "SF-101-fix-authentication-redirect",
    );
    await expect(dialog.createTaskButton).toBeEnabled();
  });

  test("T1.2 Inline + Add project in Step 1 adds and selects project", async ({
    app,
  }) => {
    await app.boot(
      createEmptySeed({
        dialogResult: "/Users/dev/Projects/inline-repo",
      }),
    );

    await app.sidebar.openNewTask();

    const dialog = app.createTaskDialog;
    await expect(dialog.nextButton).toBeDisabled();

    await dialog.addProjectInline();

    await expect(dialog.projectSelect).toBeVisible();
    await expect(dialog.projectSelect.locator("option[value='1']")).toHaveText(
      "inline-repo",
    );
    await expect(dialog.projectSelect).toHaveValue("1");
    await expect(dialog.issueSourceDisplay).toBeVisible();
    await expect(dialog.nextButton).toBeDisabled();

    expect(await app.getCalls("plugin:dialog|open")).toHaveLength(1);
    const addCalls = await app.getCalls("add_project");
    expect(addCalls).toHaveLength(1);
    expect(addCalls[0].args).toEqual({
      path: "/Users/dev/Projects/inline-repo",
    });

    await expect
      .poll(async () => {
        const ghCalls = await app.getCalls("detect_project_github_repo");
        return ghCalls.some(
          (c) => c.args.projectPath === "/Users/dev/Projects/inline-repo",
        );
      })
      .toBe(true);
  });

  test("T1.3 Full Jira task creation with My Open auto-query, custom search, and task auto-selection", async ({
    app,
  }) => {
    const issue1 = createJiraIssue({
      key: "SF-101",
      summary: "Fix authentication redirect",
      status: "In Progress",
    });
    const issue2 = createJiraIssue({
      key: "SF-202",
      summary: "Implement dark mode",
      status: "To Do",
    });
    await app.boot(
      createPopulatedSeed({
        jiraIssues: [issue1, issue2],
        jiraIssueDetails: {
          "SF-101": createJiraIssueDetail(),
          "SF-202": createJiraIssueDetail({
            key: "SF-202",
            summary: "Implement dark mode",
            status: "To Do",
            description: "Support system dark mode.",
          }),
        },
      }),
    );

    await app.sidebar.openNewTask();
    const dialog = app.createTaskDialog;

    await expect(dialog.taskStepHeading).toBeVisible();
    await expect(dialog.issueOption("SF-101")).toBeVisible();
    await expect(dialog.issueOption("SF-202")).toBeVisible();

    const searchCalls = await app.getCalls("search_atlassian_issues");
    expect(searchCalls[0].args.query).toContain("assignee = currentUser()");

    await dialog.searchJira("dark mode");
    await expect(dialog.issueOption("SF-101")).toHaveCount(0);
    await expect(dialog.issueOption("SF-202")).toBeVisible();

    await dialog.myOpenPresetButton.click();
    await expect(dialog.issueOption("SF-101")).toBeVisible();

    await dialog.selectIssue("SF-202");
    await dialog.next();

    await expect(dialog.workflowStepHeading).toBeVisible();
    await expect(
      dialog.root.getByText("SF-202", { exact: true }),
    ).toBeVisible();
    await expect(dialog.root.getByText("Implement dark mode")).toBeVisible();
    await expect(dialog.branchInput).toHaveValue(
      "feat/SF-202-implement-dark-mode",
    );
    await expect(
      dialog.root.getByText(
        "~/.sfapp/worktrees/klingkrunk/feat-SF-202-implement-dark-mode",
      ),
    ).toBeVisible();

    await dialog.submit();
    await expect(dialog.root).toBeHidden();

    await expect(app.pageHeading("Implement dark mode")).toBeVisible();

    const createCalls = await app.getCalls("create_task");
    expect(createCalls).toHaveLength(1);
    expect(createCalls[0].args).toMatchObject({
      projectId: 1,
      issueProvider: "jira",
      issueKey: "SF-202",
      workflowId: 1,
      worktreeName: "feat/SF-202-implement-dark-mode",
    });
  });

  test("T1.4 Full GitHub Issues flow with repo badge, multi-account selector, presets, and gh-num branch", async ({
    app,
  }) => {
    const ghOpen = createGithubIssue({
      number: 42,
      summary: "Add OAuth retry backoff",
      status: "open",
    });
    const ghClosed = createGithubIssue({
      number: 99,
      summary: "Closed legacy issue",
      status: "closed",
    });
    await app.boot(
      createPopulatedSeed({
        projects: [createProject({ issue_source: "github" })],
        workflows: [
          createWorkflow({
            id: 1,
            project_id: 1,
            branch_template: "fix/{key}-{title}",
          }),
        ],
        githubAccounts: [
          createGithubAccount({ id: "gh-1", account_name: "octocat" }),
          createGithubAccount({ id: "gh-2", account_name: "work-bot" }),
        ],
        githubIssues: [ghOpen, ghClosed],
      }),
    );

    await app.sidebar.openNewTask();
    const dialog = app.createTaskDialog;

    await expect(dialog.providerToggleButtons).toHaveCount(0);
    await expect(dialog.issueSourceDisplay).toContainText("GitHub Issues");
    await expect(dialog.root.getByText("Atlassian Jira")).toHaveCount(0);
    await expect(dialog.root.getByText("acme/klingkrunk")).toBeVisible();
    await expect(dialog.githubAccountSelect).toHaveValue("gh-1");

    await dialog.githubAccountSelect.selectOption("gh-2");
    await expect
      .poll(async () => {
        const calls = await app.getCalls("search_github_issues");
        return calls.some((c) => c.args.connectorId === "gh-2");
      })
      .toBe(true);

    await dialog.assignedToMePresetButton.click();
    await expect(dialog.issueOption("#99")).toHaveCount(0);
    await expect(dialog.issueOption("#42")).toBeVisible();

    await dialog.openPresetButton.click();
    await dialog.searchGithub("#42");

    await dialog.selectIssue("#42");
    await dialog.next();

    await expect(dialog.branchInput).toHaveValue(/^fix\/gh-42-/);
    await dialog.submit();
    await expect(dialog.root).toBeHidden();

    const createCalls = await app.getCalls("create_task");
    expect(createCalls[0].args).toMatchObject({
      issueProvider: "github",
      issueRepo: "acme/klingkrunk",
      issueKey: "#42",
    });
  });

  test("T1.5 AI branch title generation via generate_branch_title and manual edit override", async ({
    app,
  }) => {
    await app.boot(
      createPopulatedSeed({
        workflows: [
          createWorkflow({
            id: 1,
            project_id: 1,
            branch_template: "feat/{key}-{ai-title}",
          }),
        ],
        llmModels: [createLlmModel({ status: "installed" })],
      }),
      {
        beforeGoto: () =>
          app.overrideCommand("generate_branch_title", {
            result: "oauth-backoff-slug",
          }),
      },
    );

    await app.sidebar.openNewTask();
    const dialog = app.createTaskDialog;
    await dialog.selectIssue("SF-101");
    expect(await app.getCalls("generate_branch_title")).toHaveLength(0);
    await dialog.next();

    await expect(dialog.branchInput).toHaveValue(
      "feat/SF-101-oauth-backoff-slug",
    );

    expect(await app.getCalls("get_atlassian_issue")).toHaveLength(1);
    expect(await app.getCalls("generate_branch_title")).toHaveLength(1);

    await dialog.branchInput.fill("custom/manual-branch");
    await expect(
      dialog.root.getByText(
        "~/.sfapp/worktrees/klingkrunk/custom-manual-branch",
      ),
    ).toBeVisible();
  });

  test("T1.6 Switching project in Step 1 updates issue source, reloads issues, and resets stale state", async ({
    app,
  }) => {
    const projA = createProject({
      id: 1,
      name: "alpha",
      path: "/Users/dev/Projects/alpha",
      issue_source: "jira",
      updated_at: "2026-11-28T10:05:00Z",
    });
    const projB = createProject({
      id: 2,
      name: "beta",
      path: "/Users/dev/Projects/beta",
      issue_source: "github",
      updated_at: "2026-11-28T10:00:00Z",
    });
    const wfA = createWorkflow({
      id: 1,
      project_id: 1,
      name: "Alpha WF",
      is_default: true,
      branch_template: "alpha/{key}",
    });
    const wfB = createWorkflow({
      id: 2,
      project_id: 2,
      name: "Beta WF",
      is_default: true,
      branch_template: "beta/{key}",
    });
    await app.boot(
      createPopulatedSeed({
        projects: [projA, projB],
        workflows: [wfA, wfB],
        githubRepoByPath: {
          [projA.path]: ["acme", "alpha"],
          [projB.path]: ["acme", "beta"],
        },
        jiraIssues: [
          createJiraIssue({ key: "ALPHA-1", summary: "Alpha Jira issue" }),
        ],
        githubIssues: [
          createGithubIssue({
            number: 11,
            repo: "acme/alpha",
            summary: "Alpha bug",
          }),
          createGithubIssue({
            number: 22,
            repo: "acme/beta",
            summary: "Beta task",
          }),
        ],
      }),
    );

    await app.sidebar.openNewTask();
    const dialog = app.createTaskDialog;

    await expect(dialog.providerToggleButtons).toHaveCount(0);
    await expect(dialog.issueSourceDisplay).toContainText("Atlassian Jira");
    await expect(dialog.root.getByText("GitHub Issues")).toHaveCount(0);
    await dialog.selectIssue("ALPHA-1");
    await expect(dialog.nextButton).toBeEnabled();

    await app.clearCalls();
    await dialog.selectProject("2");

    await expect(dialog.issueSourceDisplay).toContainText("GitHub Issues");
    await expect(dialog.root.getByText("Atlassian Jira")).toHaveCount(0);
    await expect(dialog.root.getByText("acme/beta")).toBeVisible();
    await expect(dialog.issueOption("ALPHA-1")).toHaveCount(0);
    await expect(dialog.issueOption("#11")).toHaveCount(0);
    await expect(dialog.issueOption("#22")).toBeVisible();
    await expect(dialog.nextButton).toBeDisabled();

    await dialog.selectIssue("#22");
    await dialog.next();
    await expect(dialog.workflowSelect).toHaveValue("2");
    await expect(dialog.branchInput).toHaveValue("beta/gh-22");
  });
});

test.describe("Tier 2 — F4 Task Creation Wizard Boundary & Error Cases", () => {
  test("T2.1 Missing GitHub remote in Step 1 shows warning without Open Connector Settings button", async ({
    app,
  }) => {
    await app.boot(
      createPopulatedSeed({
        projects: [createProject({ issue_source: "github" })],
        githubRepoByPath: {},
      }),
    );

    await app.sidebar.openNewTask();
    const dialog = app.createTaskDialog;

    await expect(dialog.issueSourceDisplay).toContainText("GitHub Issues");
    await expect(
      dialog.root.getByText("No GitHub remote detected for klingkrunk"),
    ).toBeVisible();
    await expect(
      dialog.root.getByText(/This project does not have a GitHub/),
    ).toBeVisible();
    await expect(dialog.openConnectorSettingsButton).toHaveCount(0);
    await expect(dialog.nextButton).toBeDisabled();
  });

  test("T2.2 Disconnected Atlassian and GitHub warnings stay on project issue source with Open Connector Settings shortcut", async ({
    app,
    openAppPage,
  }) => {
    // Part A: Jira project with Atlassian disconnected & GitHub connected -> stays on Jira prompt
    await app.boot(
      createPopulatedSeed({
        projects: [createProject({ issue_source: "jira" })],
        atlassianStatus: createAtlassianStatus({ status: "disconnected" }),
        githubAccounts: [createGithubAccount({ id: "gh-1" })],
      }),
    );

    await app.sidebar.openNewTask();

    await expect(app.createTaskDialog.issueSourceDisplay).toContainText(
      "Atlassian Jira",
    );
    await expect(
      app.createTaskDialog.root.getByText("Atlassian MCP v2 is not connected"),
    ).toBeVisible();
    await app.createTaskDialog.openConnectorSettingsButton.click();
    await expect(app.createTaskDialog.root).toBeHidden();
    await expect(app.settingsDialog.root).toBeVisible();
    await expect(app.settingsDialog.connectorsHeading).toBeVisible();

    // Part B: GitHub project with Atlassian connected & GitHub disconnected -> stays on GitHub prompt
    const appB = await openAppPage();
    await appB.boot(
      createPopulatedSeed({
        projects: [createProject({ issue_source: "github" })],
        atlassianStatus: createAtlassianStatus({ status: "connected" }),
        githubAccounts: [],
      }),
    );

    await appB.sidebar.openNewTask();

    await expect(appB.createTaskDialog.issueSourceDisplay).toContainText(
      "GitHub Issues",
    );
    await expect(
      appB.createTaskDialog.root.getByText("No GitHub account connected"),
    ).toBeVisible();
    await appB.createTaskDialog.openConnectorSettingsButton.click();
    await expect(appB.createTaskDialog.root).toBeHidden();
    await expect(appB.settingsDialog.root).toBeVisible();
    await expect(appB.settingsDialog.connectorsHeading).toBeVisible();
  });

  test("T2.3 Missing local LLM {ai-title} warning, fallback slug, and Open LLMs shortcut", async ({
    app,
  }) => {
    await app.boot(
      createPopulatedSeed({
        workflows: [
          createWorkflow({
            id: 1,
            project_id: 1,
            branch_template: "feat/{key}-{ai-title}",
          }),
        ],
        llmModels: [createLlmModel({ status: "not_installed" })],
      }),
    );

    await app.sidebar.openNewTask();
    const dialog = app.createTaskDialog;
    await dialog.selectIssue("SF-101");
    await dialog.next();

    expect(await app.getCalls("generate_branch_title")).toHaveLength(0);
    await expect(dialog.branchInput).toHaveValue(
      "feat/SF-101-fix-authentication-redirect",
    );
    await expect(
      dialog.root.getByText(
        /This workflow uses .*\{ai-title\}.*no local LLM is installed/,
      ),
    ).toBeVisible();

    await dialog.openLlmsButton.click();
    await expect(app.settingsDialog.root).toBeVisible();
    await expect(app.settingsDialog.llmsHeading).toBeVisible();

    await app.settingsDialog.close();
    await expect(app.settingsDialog.root).toBeHidden();
    await expect(dialog.workflowStepHeading).toBeVisible();
  });

  test("T2.4 generate_branch_title IPC failure falls back cleanly to slugified title", async ({
    app,
  }) => {
    await app.boot(
      createPopulatedSeed({
        workflows: [
          createWorkflow({
            id: 1,
            project_id: 1,
            branch_template: "feat/{key}-{ai-title}",
          }),
        ],
        llmModels: [createLlmModel({ status: "installed" })],
      }),
      {
        beforeGoto: () =>
          app.failCommand("generate_branch_title", "GGUF runtime error"),
      },
    );

    await app.sidebar.openNewTask();
    const dialog = app.createTaskDialog;
    await dialog.selectIssue("SF-101");
    await dialog.next();

    await expect(
      dialog.root.getByText(
        "AI branch title generation failed (GGUF runtime error). Using fallback title.",
      ),
    ).toBeVisible();
    await expect(dialog.branchInput).toHaveValue(
      "feat/SF-101-fix-authentication-redirect",
    );

    await expect(dialog.createTaskButton).toBeEnabled();
    await dialog.submit();
    await expect(dialog.root).toBeHidden();
  });

  test("T2.5 Whitespace query, zero results state, and search IPC error handling", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed());

    await app.sidebar.openNewTask();
    const dialog = app.createTaskDialog;

    await dialog.searchJira("   ");
    await expect
      .poll(async () => {
        const calls = await app.getCalls("search_atlassian_issues");
        return calls.some((c) => c.args.query === "   ");
      })
      .toBe(true);

    await dialog.searchJira("NONEXISTENT-999");
    await expect(
      dialog.root.getByText(
        "No issues found. Try adjusting your search query.",
      ),
    ).toBeVisible();
    await expect(dialog.nextButton).toBeDisabled();

    await app.failCommand("search_atlassian_issues", "Jira API timeout");
    await dialog.searchButton.click();
    await expect(dialog.root.getByText("Jira API timeout")).toBeVisible();
  });

  test("T2.6 Empty worktree blocks submit; invalid git branch name preserves dialog/error for retry", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed());

    await app.sidebar.openNewTask();
    const dialog = app.createTaskDialog;
    await dialog.selectIssue("SF-101");
    await dialog.next();

    await dialog.branchInput.fill("   ");
    await expect(dialog.worktreePathLabel).toHaveCount(0);
    await expect(dialog.createTaskButton).toBeDisabled();

    await dialog.branchInput.fill("bad branch..name");
    await expect(dialog.createTaskButton).toBeEnabled();
    await dialog.submit();

    await expect(dialog.root).toBeVisible();
    await expect(
      dialog.root.getByText("Invalid git branch name"),
    ).toBeVisible();
    await expect(dialog.createTaskButton).toBeEnabled();

    await dialog.branchInput.fill("feat/valid-retry");
    await dialog.submit();
    await expect(dialog.root).toBeHidden();
    await expect(app.pageHeading("Fix authentication redirect")).toBeVisible();
  });

  test("T2.7 Cancelled inline + Add project and duplicate worktree conflict error", async ({
    app,
  }) => {
    // Part A: cancelled inline + Add project
    await app.boot(createEmptySeed({ dialogResult: null }));

    await app.sidebar.openNewTask();
    const dialog = app.createTaskDialog;
    await dialog.addProjectInline();

    await expect
      .poll(async () => (await app.getCalls("plugin:dialog|open")).length)
      .toBe(1);
    expect(await app.getCalls("add_project")).toHaveLength(0);
    await expect(
      dialog.root.getByText(/No projects added yet\./),
    ).toBeVisible();

    // Part B: duplicate worktree conflict
    await app.boot(createPopulatedSeed());

    await app.sidebar.openNewTask();
    await dialog.selectIssue("SF-101");
    await dialog.next();

    await dialog.branchInput.fill("feat/SF-101-fix-auth-redirect");
    await dialog.submit();

    await expect(dialog.root).toBeVisible();
    await expect(
      dialog.root.getByText(
        "Worktree 'feat-SF-101-fix-auth-redirect' already exists",
      ),
    ).toBeVisible();
  });

  test("T2.8 Expand Advanced, enter Additional context, create task, and reset on reopen", async ({
    app,
  }) => {
    const newIssue = createJiraIssue({
      key: "SF-303",
      summary: "Support additional context",
      status: "To Do",
    });
    await app.boot(
      createPopulatedSeed({
        jiraIssues: [newIssue],
        jiraIssueDetails: {
          "SF-303": createJiraIssueDetail({
            key: "SF-303",
            summary: "Support additional context",
            status: "To Do",
            description: "Task with custom additional context.",
          }),
        },
      }),
    );

    await app.sidebar.openNewTask();
    const dialog = app.createTaskDialog;
    await dialog.selectIssue("SF-303");
    await dialog.next();

    await expect(dialog.workflowStepHeading).toBeVisible();
    await expect(dialog.advancedButton).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    await expect(dialog.additionalContextInput).toHaveCount(0);

    await dialog.expandAdvanced();
    await expect(dialog.advancedButton).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await expect(dialog.additionalContextInput).toBeVisible();
    await dialog.additionalContextInput.fill(
      "  Prioritize backward compatibility and edge-case tests.  ",
    );

    await dialog.submit();
    await expect(dialog.root).toBeHidden();
    await expect(app.pageHeading("Support additional context")).toBeVisible();

    const createCalls = await app.getCalls("create_task");
    expect(createCalls).toHaveLength(1);
    expect(createCalls[0].args).toMatchObject({
      issueKey: "SF-303",
      additionalContext:
        "Prioritize backward compatibility and edge-case tests.",
    });

    // Reopening the wizard starts collapsed with cleared Additional context
    await app.sidebar.openNewTask();
    await dialog.selectIssue("SF-303");
    await dialog.next();
    await expect(dialog.advancedButton).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    await expect(dialog.additionalContextInput).toHaveCount(0);
    await dialog.expandAdvanced();
    await expect(dialog.additionalContextInput).toHaveValue("");
  });

  test("T1.10 Searchable branch selector loads local and origin/ branches on click, filters by origin/ prefix, preserves selection across workflows, and submits baseBranch", async ({
    app,
  }) => {
    const project = createProject({
      id: 1,
      name: "KlingKrunk",
      path: "/Users/dev/Code/KlingKrunk",
    });
    const issue = createJiraIssue({
      key: "SF-404",
      summary: "Base worktree on origin",
    });
    const defaultWorkflow = createWorkflow({
      id: 1,
      project_id: 1,
      name: "Current Branch Pipe",
      is_default: true,
      branch_template: "feat/{key}-{title}",
      base_branch: "ignored-workflow-base",
      steps: [],
    });
    const secondWorkflow = createWorkflow({
      id: 2,
      project_id: 1,
      name: "Fix Pipe",
      is_default: false,
      branch_template: "fix/{key}-{title}",
      base_branch: "main",
      steps: [],
    });

    await app.boot(
      createPopulatedSeed({
        projects: [project],
        workflows: [defaultWorkflow, secondWorkflow],
        jiraIssues: [issue],
        gitInfoByPath: {
          [project.path]: { is_repo: true, branch: "main", is_detached: false },
        },
        localBranchesByProject: { 1: ["main", "feature/local"] },
        remoteBranchesByProject: { 1: [] },
        fetchedRemoteBranchesByProject: {
          1: ["main", "develop", "release/v9"],
        },
      }),
    );

    await app.sidebar.openNewTask();
    const dialog = app.createTaskDialog;
    await dialog.selectIssue("SF-404");
    await dialog.next();

    await expect(dialog.workflowStepHeading).toBeVisible();

    // Defaults to current local branch and displays it in the workflow badge before clicking selector
    await expect(dialog.baseBranchTrigger).toContainText("main");
    await expect(dialog.root.getByText("Worktree (main)")).toBeVisible();
    await expect(app.getCalls("fetch_project_origin")).resolves.toHaveLength(0);

    // Clicking the selector loads local and origin/ branches
    await dialog.openBaseBranchSelector();
    await expect(dialog.baseBranchPanel).toBeVisible();
    await expect(app.getCalls("fetch_project_origin")).resolves.toHaveLength(1);
    await expect(
      app.getCalls("list_project_local_branches"),
    ).resolves.toHaveLength(1);
    await expect(
      app.getCalls("list_project_remote_branches"),
    ).resolves.toHaveLength(1);

    await expect(dialog.baseBranchOption("feature/local")).toBeVisible();
    await expect(dialog.baseBranchOption("origin/develop")).toBeVisible();

    // Filtering with origin/ prefix narrows to matching origin branches
    await dialog.baseBranchSearchInput.fill("origin/dev");
    await expect(dialog.baseBranchOption("origin/develop")).toBeVisible();
    await expect(dialog.baseBranchOption("feature/local")).toHaveCount(0);
    await expect(dialog.baseBranchOption("origin/main")).toHaveCount(0);

    // Selecting origin/develop updates selector and workflow badge
    await dialog.baseBranchOption("origin/develop").click();
    await expect(dialog.baseBranchPanel).toBeHidden();
    await expect(dialog.baseBranchTrigger).toContainText("origin/develop");
    await expect(
      dialog.root.getByText("Worktree (origin/develop)"),
    ).toBeVisible();

    // Switching workflows preserves the selected base branch
    await dialog.selectWorkflow("2");
    await expect(dialog.baseBranchTrigger).toContainText("origin/develop");
    await expect(
      dialog.root.getByText("Worktree (origin/develop)"),
    ).toBeVisible();

    await dialog.submit();
    await expect(dialog.root).toBeHidden();
    await expect(app.pageHeading("Base worktree on origin")).toBeVisible();

    const createCalls = await app.getCalls("create_task");
    expect(createCalls).toHaveLength(1);
    expect(createCalls[0].args).toMatchObject({
      projectId: 1,
      issueKey: "SF-404",
      workflowId: 2,
      baseBranch: "origin/develop",
    });
  });

  test("T1.11 Branch selector Escape closes dropdown only, surfaces branch load errors, and shows invalid ref errors", async ({
    app,
  }) => {
    const project = createProject({
      id: 1,
      name: "KlingKrunk",
      path: "/Users/dev/Code/KlingKrunk",
    });
    const issue = createJiraIssue({
      key: "SF-405",
      summary: "Handle branch errors",
    });
    const wf = createWorkflow({
      id: 1,
      project_id: 1,
      name: "Default Pipe",
      is_default: true,
      branch_template: "feat/{key}-{title}",
      steps: [],
    });

    await app.boot(
      createPopulatedSeed({
        projects: [project],
        workflows: [wf],
        jiraIssues: [issue],
        gitInfoByPath: {
          [project.path]: { is_repo: true, branch: "main", is_detached: false },
        },
        localBranchesByProject: { 1: ["main", "local-fix"] },
        fetchErrorByProject: { 1: "Remote unreachable" },
      }),
    );

    await app.sidebar.openNewTask();
    const dialog = app.createTaskDialog;
    await dialog.selectIssue("SF-405");
    await dialog.next();

    await dialog.openBaseBranchSelector();
    await expect(dialog.baseBranchPanel).toBeVisible();
    await expect(dialog.baseBranchError).toContainText(
      "Failed to fetch origin branches: Remote unreachable",
    );
    await expect(dialog.baseBranchOption("local-fix")).toBeVisible();

    // Pressing Escape closes the selector popover without closing the modal dialog
    await dialog.baseBranchSearchInput.press("Escape");
    await expect(dialog.baseBranchPanel).toBeHidden();
    await expect(dialog.root).toBeVisible();
    await expect(dialog.workflowStepHeading).toBeVisible();

    // Backend validation error on create_task keeps dialog open and renders alert
    await app.failCommand(
      "create_task",
      "Local branch 'missing-ref' does not exist",
    );
    await dialog.submit();
    await expect(
      dialog.root
        .getByRole("alert")
        .filter({ hasText: "Local branch 'missing-ref' does not exist" }),
    ).toBeVisible();
    await expect(dialog.root).toBeVisible();
  });
});
