import {
  createEmptySeed,
  createGitInfo,
  createGithubAccount,
  createPopulatedSeed,
  createProject,
  createProjectTechnologies,
  createSlackAccount,
  expect,
  test,
} from "./helpers/fixtures.js";
import {
  clearCalls,
  failCommand,
  getCalls,
  getMockState,
  installTauriMock,
  setDialogResult,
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

test.describe("Tier 1 — F2 Projects Management Core Flows", () => {
  test("T1.1 Empty Projects state and Add Project flow with git and tech detection", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    const newPath = "/Users/dev/Projects/alpha-app";
    await installTauriMock(
      page,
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
    await page.goto("/");

    const sidebar = page.locator("aside[aria-label='Task sidebar']");
    await sidebar.getByRole("button", { name: /^Projects/ }).click();

    await expect(
      page.getByRole("heading", { level: 1, name: "Projects" }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { level: 2, name: "No projects added yet" }),
    ).toBeVisible();
    const addButtons = page.getByRole("button", { name: "Add Project" });
    await expect(addButtons).toHaveCount(2);

    await addButtons.first().click();

    await expect(
      page.getByRole("heading", { level: 2, name: "alpha-app" }),
    ).toBeVisible();
    await expect(page.getByText("feat/init")).toBeVisible();
    await expect(page.getByText("npm")).toBeVisible();
    await expect(page.locator("img[alt='JavaScript']")).toBeVisible();
    await expect(page.getByRole("button", { name: newPath })).toBeVisible();
    await expect(
      sidebar.getByRole("button", { name: /^Projects/ }),
    ).toContainText("1");

    const dialogCalls = await getCalls(page, "plugin:dialog|open");
    expect(dialogCalls).toHaveLength(1);
    expect(dialogCalls[0].args.options).toEqual({
      directory: true,
      multiple: false,
      title: "Select Project Folder",
    });

    const addCalls = await getCalls(page, "add_project");
    expect(addCalls).toHaveLength(1);
    expect(addCalls[0].args).toEqual({ path: newPath });

    await expect
      .poll(async () => {
        const gitCalls = await getCalls(page, "get_git_info");
        const techCalls = await getCalls(page, "detect_project_technologies");
        return (
          gitCalls.some((c) => c.args.path === newPath) &&
          techCalls.some((c) => c.args.path === newPath)
        );
      })
      .toBe(true);
    expect(errors).toEqual([]);
  });

  test("T1.2 Cancelled folder dialog skips add_project and keeps empty state", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(page, createEmptySeed({ dialogResult: null }));
    await page.goto("/");

    await page
      .locator("aside[aria-label='Task sidebar']")
      .getByRole("button", { name: /^Projects/ })
      .click();
    await page.getByRole("button", { name: "Add Project" }).first().click();

    await expect
      .poll(async () => (await getCalls(page, "plugin:dialog|open")).length)
      .toBe(1);
    expect(await getCalls(page, "add_project")).toHaveLength(0);
    await expect(
      page.getByRole("heading", { level: 2, name: "No projects added yet" }),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("T1.3 Remove project succeeds when unreferenced by tasks", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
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
    await installTauriMock(page, seed);
    await page.goto("/");

    const sidebar = page.locator("aside[aria-label='Task sidebar']");
    await sidebar.getByRole("button", { name: /^Projects/ }).click();

    await expect(
      page.getByRole("heading", { level: 2, name: "beta-lib" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Remove project beta-lib" }).click();

    await expect(
      page.getByRole("heading", { level: 2, name: "beta-lib" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("heading", { level: 2, name: "klingkrunk" }),
    ).toBeVisible();
    await expect(
      sidebar.getByRole("button", { name: /^Projects/ }),
    ).toContainText("1");

    const removeCalls = await getCalls(page, "remove_project");
    expect(removeCalls).toHaveLength(1);
    expect(removeCalls[0].args).toEqual({ id: 2 });
    expect(errors).toEqual([]);
  });

  test("T1.4 Open project folder invokes open_project_folder", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(page, createPopulatedSeed());
    await page.goto("/");

    await page
      .locator("aside[aria-label='Task sidebar']")
      .getByRole("button", { name: /^Projects/ })
      .click();
    await page
      .getByRole("button", { name: "/Users/dev/Projects/klingkrunk" })
      .click();

    await expect
      .poll(async () => (await getCalls(page, "open_project_folder")).length)
      .toBe(1);
    const calls = await getCalls(page, "open_project_folder");
    expect(calls[0].args).toEqual({
      path: "/Users/dev/Projects/klingkrunk",
    });
    const state = await getMockState(page);
    expect(state.openedFolders).toContain("/Users/dev/Projects/klingkrunk");
    expect(errors).toEqual([]);
  });

  test("T1.5 Assign and unassign GitHub account and Slack workspace dropdowns", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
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
    await installTauriMock(page, seed);
    await page.goto("/");

    await page
      .locator("aside[aria-label='Task sidebar']")
      .getByRole("button", { name: /^Projects/ })
      .click();
    await clearCalls(page);

    const ghSelect = page.getByLabel("GitHub account for klingkrunk");
    const slackSelect = page.getByLabel("Slack workspace for klingkrunk");

    await ghSelect.selectOption("gh-2");
    await ghSelect.selectOption("");
    await slackSelect.selectOption("slack-2");
    await slackSelect.selectOption("");

    await expect
      .poll(
        async () =>
          (await getCalls(page, "set_project_github_account")).length === 2 &&
          (await getCalls(page, "set_project_slack_account")).length === 2,
      )
      .toBe(true);

    const ghCalls = await getCalls(page, "set_project_github_account");
    expect(ghCalls.map((c) => c.args)).toEqual([
      { projectId: 1, connectorId: "gh-2" },
      { projectId: 1, connectorId: null },
    ]);

    const slackCalls = await getCalls(page, "set_project_slack_account");
    expect(slackCalls.map((c) => c.args)).toEqual([
      { projectId: 1, connectorId: "slack-2" },
      { projectId: 1, connectorId: null },
    ]);

    expect((await getCalls(page, "list_github_accounts")).length).toBe(2);
    expect((await getCalls(page, "list_slack_accounts")).length).toBe(2);
    expect(errors).toEqual([]);
  });

  test("T1.6 Workflows navigation opens ProjectWorkflowsView and Back returns to Projects", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(page, createPopulatedSeed());
    await page.goto("/");

    await page
      .locator("aside[aria-label='Task sidebar']")
      .getByRole("button", { name: /^Projects/ })
      .click();
    await page.getByRole("button", { name: "Workflows", exact: true }).click();

    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "klingkrunk — Workflows",
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "New Workflow" }),
    ).toBeVisible();
    const backBtn = page.getByRole("button", { name: "Projects", exact: true });
    await expect(backBtn).toBeVisible();

    const wfCalls = await getCalls(page, "list_project_workflows");
    expect(wfCalls.some((c) => c.args.projectId === 1)).toBe(true);

    await backBtn.click();
    await expect(
      page.getByRole("heading", { level: 1, name: "Projects" }),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });
});

test.describe("Tier 2 — F2 Projects Boundary & Error Cases", () => {
  test("T2.1 Git and Tech badge variations (non-repo, detached HEAD, named detached, no JS)", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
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

    await installTauriMock(
      page,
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
    await page.goto("/");

    await page
      .locator("aside[aria-label='Task sidebar']")
      .getByRole("button", { name: /^Projects/ })
      .click();

    await expect(page.getByText("Not a git repo")).toBeVisible();
    await expect(page.locator("[title='Detached HEAD at HEAD']")).toContainText(
      "(detached)",
    );
    await expect(
      page.locator("[title='Detached HEAD at release/v2']"),
    ).toContainText("release/v2");
    await expect(page.locator("img[alt='JavaScript']")).toHaveCount(1);
    expect(errors).toEqual([]);
  });

  test("T2.2 add_project error rejection and re-adding existing path deduplication", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(
      page,
      createPopulatedSeed({
        dialogResult: "/bad/path",
        invalidPaths: ["/bad/path"],
      }),
    );
    await page.goto("/");

    const sidebar = page.locator("aside[aria-label='Task sidebar']");
    await sidebar.getByRole("button", { name: /^Projects/ }).click();

    // Sub-case A: invalid path fails
    await page.getByRole("button", { name: "Add Project" }).first().click();
    await expect(
      page.getByText("Path does not exist: /bad/path"),
    ).toBeVisible();

    // Sub-case B: existing path clears error and deduplicates
    await setDialogResult(page, "/Users/dev/Projects/klingkrunk");
    await page.getByRole("button", { name: "Add Project" }).first().click();

    await expect(page.getByText("Path does not exist: /bad/path")).toHaveCount(
      0,
    );
    await expect(
      page.getByRole("heading", { level: 2, name: "klingkrunk" }),
    ).toHaveCount(1);
    await expect(
      sidebar.getByRole("button", { name: /^Projects/ }),
    ).toContainText("1");
    expect(errors).toEqual([]);
  });

  test("T2.3 Remove project guarded failure when referenced by tasks", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(page, createPopulatedSeed());
    await page.goto("/");

    const sidebar = page.locator("aside[aria-label='Task sidebar']");
    await sidebar.getByRole("button", { name: /^Projects/ }).click();

    await page
      .getByRole("button", { name: "Remove project klingkrunk" })
      .click();

    await expect(
      page.getByText(
        "Cannot remove project while 1 task(s) still reference it. Delete those tasks first.",
      ),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { level: 2, name: "klingkrunk" }),
    ).toBeVisible();
    await expect(
      sidebar.getByRole("button", { name: /^Projects/ }),
    ).toContainText("1");
    expect(errors).toEqual([]);
  });

  test("T2.4 Missing GitHub/Slack connectors render deep-links opening Settings Connectors tab", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(
      page,
      createPopulatedSeed({ githubAccounts: [], slackAccounts: [] }),
    );
    await page.goto("/");

    await page
      .locator("aside[aria-label='Task sidebar']")
      .getByRole("button", { name: /^Projects/ })
      .click();

    await expect(page.locator("main select")).toHaveCount(0);

    await page
      .getByRole("button", { name: "Connect a GitHub account in Settings" })
      .click();
    const settingsDialog = page.getByRole("dialog", { name: "Settings" });
    await expect(settingsDialog).toBeVisible();
    await expect(
      settingsDialog.getByRole("heading", { level: 3, name: "Connectors" }),
    ).toBeVisible();
    await settingsDialog
      .getByRole("button", { name: "Close settings" })
      .click();
    await expect(settingsDialog).toBeHidden();

    await page
      .getByRole("button", { name: "Connect a Slack workspace in Settings" })
      .click();
    await expect(settingsDialog).toBeVisible();
    await expect(
      settingsDialog.getByRole("heading", { level: 3, name: "Connectors" }),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("T2.5 Connector assignment IPC failures display error and preserve persisted assignment", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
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
    await installTauriMock(page, seed);
    await page.goto("/");

    const sidebar = page.locator("aside[aria-label='Task sidebar']");
    await sidebar.getByRole("button", { name: /^Projects/ }).click();
    await clearCalls(page);

    await failCommand(
      page,
      "set_project_github_account",
      "GitHub account disabled",
    );
    await page.getByLabel("GitHub account for klingkrunk").selectOption("gh-2");
    await expect(page.getByText("GitHub account disabled")).toBeVisible();
    expect(await getCalls(page, "list_github_accounts")).toHaveLength(0);

    await failCommand(
      page,
      "set_project_slack_account",
      "Slack workspace missing",
    );
    await page
      .getByLabel("Slack workspace for klingkrunk")
      .selectOption("slack-2");
    await expect(page.getByText("Slack workspace missing")).toBeVisible();
    expect(await getCalls(page, "list_slack_accounts")).toHaveLength(0);

    const state = await getMockState(page);
    expect(state.projects[0].github_connector_id).toBe("gh-1");
    expect(state.projects[0].slack_connector_id).toBe("slack-1");

    // Remount ProjectsPanel and verify select elements reflect persisted assignments
    await sidebar.getByRole("button", { name: "Atlassian Issues" }).click();
    await sidebar.getByRole("button", { name: /^Projects/ }).click();
    await expect(page.getByLabel("GitHub account for klingkrunk")).toHaveValue(
      "gh-1",
    );
    await expect(page.getByLabel("Slack workspace for klingkrunk")).toHaveValue(
      "slack-1",
    );
    expect(errors).toEqual([]);
  });

  test("T2.6 projectErrorMsg clears on sidebar navigation and open_project_folder failure routes cleanly", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(
      page,
      createPopulatedSeed({
        invalidPaths: ["/Users/dev/Projects/klingkrunk"],
      }),
    );
    await page.goto("/");

    const sidebar = page.locator("aside[aria-label='Task sidebar']");
    await sidebar.getByRole("button", { name: /^Projects/ }).click();

    await page
      .getByRole("button", { name: "Remove project klingkrunk" })
      .click();
    const guardMsg =
      "Cannot remove project while 1 task(s) still reference it. Delete those tasks first.";
    await expect(page.getByText(guardMsg)).toBeVisible();

    await sidebar.getByRole("button", { name: "Atlassian Issues" }).click();
    await sidebar.getByRole("button", { name: /^Projects/ }).click();
    await expect(page.getByText(guardMsg)).toHaveCount(0);

    await page
      .getByRole("button", { name: "/Users/dev/Projects/klingkrunk" })
      .click();
    await expect
      .poll(async () => (await getCalls(page, "open_project_folder")).length)
      .toBe(1);
    const folderErr = "Folder does not exist: /Users/dev/Projects/klingkrunk";
    await expect(page.getByText(folderErr)).toHaveCount(0);
    const openCalls = await getCalls(page, "open_project_folder");
    expect(openCalls[0].ok).toBe(false);
    expect(openCalls[0].error).toBe(folderErr);
    expect(errors).toEqual([]);
  });
});
