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
  installSandboxDistRoute,
  test,
} from "./helpers/fixtures.js";
import {
  clearCalls,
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

test.describe("Tier 1 — F4 Task Creation Wizard Core Flows", () => {
  test("T1.1 Open wizard from onboarding CTA and Sidebar +; Step 1 workflow preselection & pipeline preview", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);

    // Part A: Empty cold-start onboarding CTA
    await installTauriMock(page, createEmptySeed());
    await page.goto("/");

    await page.getByRole("button", { name: "New Task", exact: true }).click();
    const emptyDialog = page.getByRole("dialog");
    await expect(
      emptyDialog.getByRole("heading", { name: "New Task — Select Project" }),
    ).toBeVisible();
    await expect(
      emptyDialog.getByText(/No projects added yet\./),
    ).toBeVisible();
    await expect(
      emptyDialog.getByRole("button", { name: "Next" }),
    ).toBeDisabled();
    await emptyDialog.getByRole("button", { name: "Cancel" }).click();
    await expect(emptyDialog).toBeHidden();

    // Part B: Populated seed with 2 workflows (1 default + 1 non-default)
    const defaultWf = createWorkflow({
      id: 1,
      project_id: 1,
      name: "Default Pipe",
      is_default: true,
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
      base_branch: null,
      steps: [],
    });
    await installTauriMock(
      page,
      createPopulatedSeed({
        workflows: [defaultWf, altWf],
      }),
    );
    await page.goto("/");

    await page
      .locator("aside[aria-label='Task sidebar']")
      .getByRole("button", { name: "New task", exact: true })
      .first()
      .click();

    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByRole("heading", { name: "New Task — Select Project" }),
    ).toBeVisible();
    const wfSelect = dialog.getByLabel("Workflow");
    await expect(wfSelect).toHaveValue("1");
    await expect(wfSelect.locator("option[value='1']")).toHaveText(
      "Default Pipe (Default)",
    );
    await expect(dialog.getByText("Worktree (main)")).toBeVisible();
    await expect(dialog.getByText("Lint")).toBeVisible();
    await expect(dialog.getByText("Test")).toBeVisible();

    await wfSelect.selectOption("");
    await expect(dialog.getByText("Worktree (main)")).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "Next" })).toBeEnabled();
    expect(errors).toEqual([]);
  });

  test("T1.2 Inline + Add project in Step 1 adds and selects project", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(
      page,
      createEmptySeed({
        dialogResult: "/Users/dev/Projects/inline-repo",
      }),
    );
    await page.goto("/");

    await page
      .locator("aside[aria-label='Task sidebar']")
      .getByRole("button", { name: "New task", exact: true })
      .first()
      .click();

    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("button", { name: "Next" })).toBeDisabled();

    await dialog.getByRole("button", { name: "+ Add project" }).click();

    const projectSelect = dialog.getByLabel("Project");
    await expect(projectSelect).toBeVisible();
    await expect(projectSelect.locator("option[value='1']")).toHaveText(
      "inline-repo",
    );
    await expect(projectSelect).toHaveValue("1");
    await expect(dialog.getByRole("button", { name: "Next" })).toBeEnabled();

    expect(await getCalls(page, "plugin:dialog|open")).toHaveLength(1);
    const addCalls = await getCalls(page, "add_project");
    expect(addCalls).toHaveLength(1);
    expect(addCalls[0].args).toEqual({
      path: "/Users/dev/Projects/inline-repo",
    });

    await expect
      .poll(async () => {
        const ghCalls = await getCalls(page, "detect_project_github_repo");
        return ghCalls.some(
          (c) => c.args.projectPath === "/Users/dev/Projects/inline-repo",
        );
      })
      .toBe(true);
    expect(errors).toEqual([]);
  });

  test("T1.3 Full Jira task creation with My Open auto-query, custom search, and task auto-selection", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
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
    await installTauriMock(
      page,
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
    await page.goto("/");

    await page
      .locator("aside[aria-label='Task sidebar']")
      .getByRole("button", { name: "New task", exact: true })
      .first()
      .click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Next" }).click();

    await expect(
      dialog.getByRole("heading", { name: "New Task — Select Issue" }),
    ).toBeVisible();
    await expect(dialog.getByRole("button", { name: /SF-101/ })).toBeVisible();
    await expect(dialog.getByRole("button", { name: /SF-202/ })).toBeVisible();

    const searchCalls = await getCalls(page, "search_atlassian_issues");
    expect(searchCalls[0].args.query).toContain("assignee = currentUser()");

    await dialog
      .getByPlaceholder("Search by text, key (e.g. PROJ-123), or JQL")
      .fill("dark mode");
    await dialog.getByRole("button", { name: "Search", exact: true }).click();
    await expect(dialog.getByRole("button", { name: /SF-101/ })).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: /SF-202/ })).toBeVisible();

    await dialog.getByRole("button", { name: "My Open" }).click();
    await expect(dialog.getByRole("button", { name: /SF-101/ })).toBeVisible();

    await dialog.getByRole("button", { name: /SF-202/ }).click();
    await dialog.getByRole("button", { name: "Next" }).click();

    await expect(
      dialog.getByRole("heading", { name: "New Task — Branch & Worktree" }),
    ).toBeVisible();
    await expect(dialog.getByText("SF-202", { exact: true })).toBeVisible();
    await expect(dialog.getByText("Implement dark mode")).toBeVisible();
    await expect(dialog.getByLabel("Branch & Worktree Name")).toHaveValue(
      "feat/SF-202-implement-dark-mode",
    );
    await expect(
      dialog.getByText(
        "~/.sfapp/worktrees/klingkrunk/feat-SF-202-implement-dark-mode",
      ),
    ).toBeVisible();

    await dialog.getByRole("button", { name: "Create Task" }).click();
    await expect(dialog).toBeHidden();

    await expect(
      page.getByRole("heading", { level: 1, name: "Implement dark mode" }),
    ).toBeVisible();

    const createCalls = await getCalls(page, "create_task");
    expect(createCalls).toHaveLength(1);
    expect(createCalls[0].args).toMatchObject({
      projectId: 1,
      issueProvider: "jira",
      issueKey: "SF-202",
      workflowId: 1,
      worktreeName: "feat/SF-202-implement-dark-mode",
    });
    expect(errors).toEqual([]);
  });

  test("T1.4 Full GitHub Issues flow with repo badge, multi-account selector, presets, and gh-num branch", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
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
    await installTauriMock(
      page,
      createPopulatedSeed({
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
    await page.goto("/");

    await page
      .locator("aside[aria-label='Task sidebar']")
      .getByRole("button", { name: "New task", exact: true })
      .first()
      .click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Next" }).click();

    await dialog.getByRole("button", { name: "GitHub Issues" }).click();
    await expect(dialog.getByText("acme/klingkrunk")).toBeVisible();
    const ghAccountSelect = dialog.getByLabel("GitHub account");
    await expect(ghAccountSelect).toHaveValue("gh-1");

    await ghAccountSelect.selectOption("gh-2");
    await expect
      .poll(async () => {
        const calls = await getCalls(page, "search_github_issues");
        return calls.some((c) => c.args.connectorId === "gh-2");
      })
      .toBe(true);

    await dialog.getByRole("button", { name: "Assigned to me" }).click();
    await expect(dialog.getByRole("button", { name: /#99/ })).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: /#42/ })).toBeVisible();

    await dialog.getByRole("button", { name: "Open", exact: true }).click();
    await dialog
      .getByPlaceholder(
        "Search by text, #number, or GitHub query (e.g. label:bug)",
      )
      .fill("#42");
    await dialog.getByRole("button", { name: "Search", exact: true }).click();

    await dialog.getByRole("button", { name: /#42/ }).click();
    await dialog.getByRole("button", { name: "Next" }).click();

    await expect(dialog.getByLabel("Branch & Worktree Name")).toHaveValue(
      /^fix\/gh-42-/,
    );
    await dialog.getByRole("button", { name: "Create Task" }).click();
    await expect(dialog).toBeHidden();

    const createCalls = await getCalls(page, "create_task");
    expect(createCalls[0].args).toMatchObject({
      issueProvider: "github",
      issueRepo: "acme/klingkrunk",
      issueKey: "#42",
    });
    expect(errors).toEqual([]);
  });

  test("T1.5 AI branch title generation via generate_branch_title and manual edit override", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(
      page,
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
    );
    await overrideCommand(page, "generate_branch_title", {
      result: "oauth-backoff-slug",
    });
    await page.goto("/");

    await page
      .locator("aside[aria-label='Task sidebar']")
      .getByRole("button", { name: "New task", exact: true })
      .first()
      .click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Next" }).click();
    await dialog.getByRole("button", { name: /SF-101/ }).click();
    await dialog.getByRole("button", { name: "Next" }).click();

    const branchInput = dialog.getByLabel("Branch & Worktree Name");
    await expect(branchInput).toHaveValue("feat/SF-101-oauth-backoff-slug");

    expect(await getCalls(page, "get_atlassian_issue")).toHaveLength(1);
    expect(await getCalls(page, "generate_branch_title")).toHaveLength(1);

    await branchInput.fill("custom/manual-branch");
    await expect(
      dialog.getByText("~/.sfapp/worktrees/klingkrunk/custom-manual-branch"),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("T1.6 Switching project in Step 1 and switching issue provider in Step 2 resets stale state", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    const projA = createProject({
      id: 1,
      name: "alpha",
      path: "/Users/dev/Projects/alpha",
      updated_at: "2026-11-28T10:05:00Z",
    });
    const projB = createProject({
      id: 2,
      name: "beta",
      path: "/Users/dev/Projects/beta",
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
    await installTauriMock(
      page,
      createPopulatedSeed({
        projects: [projA, projB],
        workflows: [wfA, wfB],
        githubRepoByPath: {
          [projA.path]: ["acme", "alpha"],
          [projB.path]: ["acme", "beta"],
        },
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
    await page.goto("/");

    await page
      .locator("aside[aria-label='Task sidebar']")
      .getByRole("button", { name: "New task", exact: true })
      .first()
      .click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Next" }).click();

    await dialog.getByRole("button", { name: "GitHub Issues" }).click();
    await expect(dialog.getByText("acme/alpha")).toBeVisible();
    await dialog.getByRole("button", { name: /#11/ }).click();
    await expect(dialog.getByRole("button", { name: "Next" })).toBeEnabled();

    // Switching provider clears selection & disables Next
    await dialog.getByRole("button", { name: "Atlassian Jira" }).click();
    await expect(dialog.getByRole("button", { name: "Next" })).toBeDisabled();

    // Re-select GitHub issue, go Back to Step 1, switch project to beta
    await dialog.getByRole("button", { name: "GitHub Issues" }).click();
    await dialog.getByRole("button", { name: /#11/ }).click();
    await dialog.getByRole("button", { name: "Back" }).click();

    await clearCalls(page);
    await dialog.getByLabel("Project").selectOption("2");
    await expect(dialog.getByLabel("Workflow")).toHaveValue("2");

    await dialog.getByRole("button", { name: "Next" }).click();
    await expect(dialog.getByText("acme/beta")).toBeVisible();
    await expect(dialog.getByRole("button", { name: /#11/ })).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: /#22/ })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Next" })).toBeDisabled();
    expect(errors).toEqual([]);
  });
});

test.describe("Tier 2 — F4 Task Creation Wizard Boundary & Error Cases", () => {
  test("T2.1 Missing GitHub remote in Step 2 shows warning without Open Connector Settings button", async ({
    page,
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
      .getByRole("button", { name: "New task", exact: true })
      .first()
      .click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Next" }).click();
    await dialog.getByRole("button", { name: "GitHub Issues" }).click();

    await expect(
      dialog.getByText("No GitHub remote detected for klingkrunk"),
    ).toBeVisible();
    await expect(
      dialog.getByText(/This project does not have a GitHub/),
    ).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: "Open Connector Settings" }),
    ).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: "Next" })).toBeDisabled();
    expect(errors).toEqual([]);
  });

  test("T2.2 Disconnected Atlassian and GitHub warnings with Open Connector Settings shortcut", async ({
    page,
    context,
  }) => {
    const errors = attachErrorGuards(page);

    // Part A: Atlassian disconnected & GitHub disconnected
    await installTauriMock(
      page,
      createPopulatedSeed({
        atlassianStatus: createAtlassianStatus({ status: "disconnected" }),
        githubAccounts: [],
      }),
    );
    await page.goto("/");

    await page
      .locator("aside[aria-label='Task sidebar']")
      .getByRole("button", { name: "New task", exact: true })
      .first()
      .click();
    const dialog = page.getByRole("dialog", { name: /New Task/ });
    await dialog.getByRole("button", { name: "Next" }).click();

    await expect(
      dialog.getByText("Atlassian MCP v2 is not connected"),
    ).toBeVisible();
    await dialog
      .getByRole("button", { name: "Open Connector Settings" })
      .click();
    await expect(dialog).toBeHidden();
    const settingsDialog = page.getByRole("dialog", { name: "Settings" });
    await expect(settingsDialog).toBeVisible();
    await expect(
      settingsDialog.getByRole("heading", { level: 3, name: "Connectors" }),
    ).toBeVisible();

    // Part B: Atlassian connected, GitHub disconnected (fresh page)
    const pageB = await context.newPage();
    await installSandboxDistRoute(pageB);
    const errorsB = attachErrorGuards(pageB);
    await installTauriMock(
      pageB,
      createPopulatedSeed({
        atlassianStatus: createAtlassianStatus({ status: "connected" }),
        githubAccounts: [],
      }),
    );
    await pageB.goto("/");

    await pageB
      .locator("aside[aria-label='Task sidebar']")
      .getByRole("button", { name: "New task", exact: true })
      .first()
      .click();
    const dialogB = pageB.getByRole("dialog", { name: /New Task/ });
    await dialogB.getByRole("button", { name: "Next" }).click();
    await dialogB.getByRole("button", { name: "GitHub Issues" }).click();

    await expect(
      dialogB.getByText("No GitHub account connected"),
    ).toBeVisible();
    await dialogB
      .getByRole("button", { name: "Open Connector Settings" })
      .click();
    await expect(dialogB).toBeHidden();
    const settingsDialogB = pageB.getByRole("dialog", { name: "Settings" });
    await expect(settingsDialogB).toBeVisible();
    await expect(
      settingsDialogB.getByRole("heading", { level: 3, name: "Connectors" }),
    ).toBeVisible();
    await pageB.close();
    expect(errors).toEqual([]);
    expect(errorsB).toEqual([]);
  });

  test("T2.3 Missing local LLM {ai-title} warning, fallback slug, and Open LLMs shortcut", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(
      page,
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
    await page.goto("/");

    await page
      .locator("aside[aria-label='Task sidebar']")
      .getByRole("button", { name: "New task", exact: true })
      .first()
      .click();
    const dialog = page.getByRole("dialog", { name: /New Task/ });
    await dialog.getByRole("button", { name: "Next" }).click();
    await dialog.getByRole("button", { name: /SF-101/ }).click();
    await dialog.getByRole("button", { name: "Next" }).click();

    expect(await getCalls(page, "generate_branch_title")).toHaveLength(0);
    await expect(dialog.getByLabel("Branch & Worktree Name")).toHaveValue(
      "feat/SF-101-fix-authentication-redirect",
    );
    await expect(
      dialog.getByText(
        /This workflow uses .*\{ai-title\}.*no local LLM is installed/,
      ),
    ).toBeVisible();

    await dialog.getByRole("button", { name: "Open LLMs" }).click();
    const settingsDialog = page.getByRole("dialog", { name: "Settings" });
    await expect(settingsDialog).toBeVisible();
    await expect(
      settingsDialog.getByRole("heading", { level: 3, name: "LLMs" }),
    ).toBeVisible();

    await settingsDialog
      .getByRole("button", { name: "Close settings" })
      .click();
    await expect(settingsDialog).toBeHidden();
    await expect(
      dialog.getByRole("heading", { name: "New Task — Branch & Worktree" }),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("T2.4 generate_branch_title IPC failure falls back cleanly to slugified title", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(
      page,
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
    );
    await failCommand(page, "generate_branch_title", "GGUF runtime error");
    await page.goto("/");

    await page
      .locator("aside[aria-label='Task sidebar']")
      .getByRole("button", { name: "New task", exact: true })
      .first()
      .click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Next" }).click();
    await dialog.getByRole("button", { name: /SF-101/ }).click();
    await dialog.getByRole("button", { name: "Next" }).click();

    await expect(
      dialog.getByText(
        "AI branch title generation failed (GGUF runtime error). Using fallback title.",
      ),
    ).toBeVisible();
    await expect(dialog.getByLabel("Branch & Worktree Name")).toHaveValue(
      "feat/SF-101-fix-authentication-redirect",
    );

    const createBtn = dialog.getByRole("button", { name: "Create Task" });
    await expect(createBtn).toBeEnabled();
    await createBtn.click();
    await expect(dialog).toBeHidden();
    expect(errors).toEqual([]);
  });

  test("T2.5 Whitespace query, zero results state, and search IPC error handling", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(page, createPopulatedSeed());
    await page.goto("/");

    await page
      .locator("aside[aria-label='Task sidebar']")
      .getByRole("button", { name: "New task", exact: true })
      .first()
      .click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Next" }).click();

    const searchInput = dialog.getByPlaceholder(
      "Search by text, key (e.g. PROJ-123), or JQL",
    );
    await searchInput.fill("   ");
    await dialog.getByRole("button", { name: "Search", exact: true }).click();
    await expect
      .poll(async () => {
        const calls = await getCalls(page, "search_atlassian_issues");
        return calls.some((c) => c.args.query === "   ");
      })
      .toBe(true);

    await searchInput.fill("NONEXISTENT-999");
    await dialog.getByRole("button", { name: "Search", exact: true }).click();
    await expect(
      dialog.getByText("No issues found. Try adjusting your search query."),
    ).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Next" })).toBeDisabled();

    await failCommand(page, "search_atlassian_issues", "Jira API timeout");
    await dialog.getByRole("button", { name: "Search", exact: true }).click();
    await expect(dialog.getByText("Jira API timeout")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("T2.6 Empty worktree blocks submit; invalid git branch name preserves dialog/error for retry", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(page, createPopulatedSeed());
    await page.goto("/");

    await page
      .locator("aside[aria-label='Task sidebar']")
      .getByRole("button", { name: "New task", exact: true })
      .first()
      .click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Next" }).click();
    await dialog.getByRole("button", { name: /SF-101/ }).click();
    await dialog.getByRole("button", { name: "Next" }).click();

    const branchInput = dialog.getByLabel("Branch & Worktree Name");
    const createBtn = dialog.getByRole("button", { name: "Create Task" });

    await branchInput.fill("   ");
    await expect(dialog.getByText(/Worktree path:/)).toHaveCount(0);
    await expect(createBtn).toBeDisabled();

    await branchInput.fill("bad branch..name");
    await expect(createBtn).toBeEnabled();
    await createBtn.click();

    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("Invalid git branch name")).toBeVisible();
    await expect(createBtn).toBeEnabled();

    await branchInput.fill("feat/valid-retry");
    await createBtn.click();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "Fix authentication redirect",
      }),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("T2.7 Cancelled inline + Add project and duplicate worktree conflict error", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);

    // Part A: cancelled inline + Add project
    await installTauriMock(page, createEmptySeed({ dialogResult: null }));
    await page.goto("/");

    await page
      .locator("aside[aria-label='Task sidebar']")
      .getByRole("button", { name: "New task", exact: true })
      .first()
      .click();
    const emptyDialog = page.getByRole("dialog");
    await emptyDialog.getByRole("button", { name: "+ Add project" }).click();

    await expect
      .poll(async () => (await getCalls(page, "plugin:dialog|open")).length)
      .toBe(1);
    expect(await getCalls(page, "add_project")).toHaveLength(0);
    await expect(
      emptyDialog.getByText(/No projects added yet\./),
    ).toBeVisible();

    // Part B: duplicate worktree conflict
    await installTauriMock(page, createPopulatedSeed());
    await page.goto("/");

    await page
      .locator("aside[aria-label='Task sidebar']")
      .getByRole("button", { name: "New task", exact: true })
      .first()
      .click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "Next" }).click();
    await dialog.getByRole("button", { name: /SF-101/ }).click();
    await dialog.getByRole("button", { name: "Next" }).click();

    await dialog
      .getByLabel("Branch & Worktree Name")
      .fill("feat/SF-101-fix-auth-redirect");
    await dialog.getByRole("button", { name: "Create Task" }).click();

    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByText(
        "Worktree 'feat-SF-101-fix-auth-redirect' already exists",
      ),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });
});
