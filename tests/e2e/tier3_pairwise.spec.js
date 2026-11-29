import {
  createEmptySeed,
  createGithubAccount,
  createGithubIssue,
  createGithubIssueDetail,
  createGitInfo,
  createJiraIssueDetail,
  createLlmModel,
  createLlmUsageLog,
  createPopulatedSeed,
  createPrDetails,
  createProject,
  createProjectTechnologies,
  createSlackAccount,
  createTask,
  createTaskSteps,
  createTelemetry,
  createTerminalBacklog,
  createUnifiedDiff,
  createWorkflow,
  expect,
  test,
} from "./helpers/fixtures.js";
import {
  clearCalls,
  emitTauriEvent,
  getCalls,
  getMockState,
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

test.describe("Tier 3 — Pairwise Cross-Feature Integration (F1–F9)", () => {
  test("Pair 1 (F1 + F2): Onboarding add project, assign GitHub/Slack accounts, and sync Settings & Sidebar counts", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    const projectPath = "/Users/dev/Projects/alpha-app";
    await installTauriMock(
      page,
      createEmptySeed({
        dialogResult: projectPath,
        gitInfoByPath: { [projectPath]: createGitInfo({ branch: "main" }) },
        techInfoByPath: { [projectPath]: createProjectTechnologies() },
        githubAccounts: [
          createGithubAccount({
            id: "gh-1",
            account_name: "octocat",
            assigned_project_count: 0,
          }),
        ],
        slackAccounts: [
          createSlackAccount({
            id: "slack-1",
            workspace_name: "Acme Eng",
            account_name: "ada",
            assigned_project_count: 0,
          }),
        ],
      }),
    );
    await page.goto("/");

    const sidebar = page.locator("aside[aria-label='Task sidebar']");
    const projectsNav = sidebar.getByRole("button", { name: /^Projects/ });
    await expect(
      page.getByRole("heading", { level: 2, name: "No tasks yet" }),
    ).toBeVisible();
    await expect(projectsNav).toContainText("0");
    await expect(
      sidebar.locator("h2", { hasText: "Tasks" }).locator("..").locator("span"),
    ).toHaveText("0");

    // Onboarding New Task -> inline + Add project inside CreateTaskDialog
    await page.getByRole("button", { name: "New Task", exact: true }).click();
    const createDialog = page.getByRole("dialog", { name: /New Task/ });
    await expect(
      createDialog.getByText("No projects added yet."),
    ).toBeVisible();
    await expect(
      createDialog.getByRole("button", { name: "Next" }),
    ).toBeDisabled();

    await createDialog.getByRole("button", { name: "+ Add project" }).click();
    await expect
      .poll(async () => (await getCalls(page, "add_project")).length)
      .toBe(1);
    expect((await getCalls(page, "add_project"))[0].args).toEqual({
      path: projectPath,
    });
    await expect(createDialog.getByLabel("Project")).toHaveValue("1");
    await createDialog.getByRole("button", { name: "Cancel" }).click();
    await expect(createDialog).toBeHidden();

    // Sidebar badge syncs -> open Projects view & verify git/tech badges
    await expect(projectsNav).toContainText("1");
    await projectsNav.click();
    await expect(projectsNav).toHaveAttribute("aria-current", "page");
    await expect(
      page.getByRole("heading", { level: 1, name: "Projects" }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { level: 2, name: "alpha-app" }),
    ).toBeVisible();
    await expect(page.locator("img[alt='JavaScript']")).toBeVisible();
    await expect(page.getByText("pnpm")).toBeVisible();
    await expect(page.getByText("main", { exact: true })).toBeVisible();

    // Assign GitHub & Slack accounts
    await page.getByLabel("GitHub account for alpha-app").selectOption("gh-1");
    await page
      .getByLabel("Slack workspace for alpha-app")
      .selectOption("slack-1");
    await expect
      .poll(
        async () => (await getCalls(page, "set_project_github_account")).length,
      )
      .toBe(1);
    await expect
      .poll(
        async () => (await getCalls(page, "set_project_slack_account")).length,
      )
      .toBe(1);
    expect(
      (await getCalls(page, "set_project_github_account"))[0].args,
    ).toEqual({
      projectId: 1,
      connectorId: "gh-1",
    });
    expect((await getCalls(page, "set_project_slack_account"))[0].args).toEqual(
      {
        projectId: 1,
        connectorId: "slack-1",
      },
    );

    // Verify account assigned_project_count synced in Settings
    await sidebar
      .getByRole("button", { name: "Settings", exact: true })
      .click();
    const settingsDialog = page.getByRole("dialog", { name: "Settings" });
    await expect(settingsDialog.getByText("1 project")).toHaveCount(2);
    await settingsDialog
      .getByRole("button", { name: "Close settings" })
      .click();

    // Navigate away and back -> assignments & badge persist
    await sidebar.getByRole("button", { name: "Atlassian Issues" }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: "Atlassian Issues" }),
    ).toBeVisible();
    await projectsNav.click();
    await expect(page.getByLabel("GitHub account for alpha-app")).toHaveValue(
      "gh-1",
    );
    await expect(page.getByLabel("Slack workspace for alpha-app")).toHaveValue(
      "slack-1",
    );
    await expect(projectsNav).toContainText("1");
    expect(errors).toEqual([]);
  });

  test("Pair 2 (F2 + F3): Projects to Workflows Builder using tech scripts, remote branches, PR template, and Slack sidekick", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(
      page,
      createPopulatedSeed({
        workflows: [],
        remoteBranchesByProject: { 1: ["main", "develop"] },
        prTemplatesByProject: {
          1: [
            {
              name: "pull_request_template.md",
              relative_path: ".github/pull_request_template.md",
            },
          ],
        },
        techInfoByPath: {
          "/Users/dev/Projects/klingkrunk": createProjectTechnologies(),
        },
      }),
    );
    await page.goto("/");

    const sidebar = page.locator("aside[aria-label='Task sidebar']");
    await sidebar.getByRole("button", { name: /^Projects/ }).click();
    await page.getByRole("button", { name: "Workflows", exact: true }).click();

    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "klingkrunk — Workflows",
      }),
    ).toBeVisible();
    await expect(page.getByText("Saved Workflows (0)")).toBeVisible();
    await expect(page.getByText("Unsaved draft")).toBeVisible();

    // Async hydration barrier for projectCtx (techInfo + remoteBranches + prTemplates)
    const installBtn = page.getByRole("button", {
      name: "Install pnpm dependencies",
    });
    await expect(installBtn).toBeVisible();
    await expect(
      page.getByLabel(/Base Branch/).locator("option[value='develop']"),
    ).toHaveCount(1);

    await page.getByLabel("Workflow Name").fill("CI & PR Pipeline");
    await page.getByLabel("Default for this project").check();
    await page
      .getByLabel("Branch Naming Template")
      .fill("feat/{key}/{ai-title}");
    await page.getByLabel(/Base Branch/).selectOption("develop");

    // Step 2 (index 1): js_install
    await installBtn.click();
    const jsInstallStep = page.locator("ol > li").nth(1);
    await jsInstallStep.getByLabel(/Label/).fill("Install deps");
    await jsInstallStep
      .getByLabel(/Additional Arguments/)
      .fill("--frozen-lockfile");
    await expect(jsInstallStep.locator("code")).toContainText(
      "pnpm install --frozen-lockfile",
    );

    // Step 3 (index 2): js_script
    await page.getByRole("button", { name: "Run pnpm script" }).click();
    const jsScriptStep = page.locator("ol > li").nth(2);
    await jsScriptStep.getByLabel(/Label/).fill("Run tests");
    await jsScriptStep.getByLabel("Script").selectOption("test");
    await expect(jsScriptStep.locator("code")).toContainText("pnpm run test");

    // Step 4 (index 3): create_pull_request + Slack sidekick
    await page
      .getByRole("button", { name: "Add Create Pull Request Step" })
      .click();
    const prStep = page.locator("ol > li").nth(3);
    await expect(prStep.getByLabel("PR Template")).toHaveValue(
      ".github/pull_request_template.md",
    );
    await expect(prStep.getByLabel("Base Branch")).toHaveValue("main");
    await prStep.getByLabel("Base Branch").selectOption("develop");
    await prStep.getByLabel(/Step Label/).fill("Open PR");

    await prStep
      .getByRole("button", { name: /Add Slack Notification Side-kick/ })
      .click();
    await prStep.getByLabel("Channel ID").fill("C0123456789");
    const msgInput = prStep.getByLabel("Message Template");
    await msgInput.fill("");
    await prStep
      .getByRole("button", { name: "{issue_key}", exact: true })
      .click();
    await prStep.getByRole("button", { name: "{pr_url}", exact: true }).click();

    await page.getByRole("button", { name: "Create Workflow" }).click();
    await expect(page.getByText("Workflow saved.")).toBeVisible();
    await expect(page.getByText("Saved Workflows (1)")).toBeVisible();
    await expect(
      page.locator("aside").getByText(/CI & PR Pipeline.*Default/),
    ).toBeVisible();

    const saveCalls = await getCalls(page, "create_project_workflow");
    expect(saveCalls).toHaveLength(1);
    expect(saveCalls[0].args).toMatchObject({
      projectId: 1,
      name: "CI & PR Pipeline",
      isDefault: true,
      branchTemplate: "feat/{key}/{ai-title}",
      baseBranch: "develop",
    });
    expect(saveCalls[0].args.steps).toHaveLength(3);
    expect(saveCalls[0].args.steps[0].step_type).toBe("js_install");
    expect(saveCalls[0].args.steps[1].step_type).toBe("js_script");
    expect(saveCalls[0].args.steps[2].step_type).toBe("create_pull_request");
    expect(saveCalls[0].args.steps[2].create_pr_config.base_branch).toBe(
      "develop",
    );
    expect(saveCalls[0].args.steps[2].slack_notification).toMatchObject({
      channel_id: "C0123456789",
    });

    await page.getByRole("button", { name: "Projects", exact: true }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: "Projects" }),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("Pair 3 (F3 + F4): Default workflow with {ai-title} template preselected in Create Task wizard and AI branch generation", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(
      page,
      createPopulatedSeed({
        workflows: [],
        llmModels: [createLlmModel({ status: "installed" })],
      }),
    );
    await overrideCommand(page, "generate_branch_title", {
      result: "oauth-query-fix",
    });
    await page.goto("/");

    const sidebar = page.locator("aside[aria-label='Task sidebar']");
    await sidebar.getByRole("button", { name: /^Projects/ }).click();
    await page.getByRole("button", { name: "Workflows", exact: true }).click();

    await expect(
      page.getByLabel(/Base Branch/).locator("option[value='develop']"),
    ).toHaveCount(1);
    await page.getByLabel("Workflow Name").fill("AI Branch Flow");
    await page.getByLabel("Default for this project").check();
    await page
      .getByLabel("Branch Naming Template")
      .fill("feat/{key}/{ai-title}");
    await page.getByRole("button", { name: "Add Script Step" }).click();
    const step1 = page.locator("ol > li").nth(1);
    await step1.getByLabel(/^Label/).fill("Run checks");
    await step1.getByLabel("Command").fill("pnpm test");
    await page.getByRole("button", { name: "Create Workflow" }).click();
    await expect(page.getByText("Workflow saved.")).toBeVisible();

    // Open New task wizard from Sidebar -> newly authored default workflow is preselected
    await sidebar
      .getByRole("button", { name: "New task", exact: true })
      .first()
      .click();
    const dialog = page.getByRole("dialog", { name: /New Task/ });
    await expect(dialog.getByLabel("Workflow")).toHaveValue("1");
    await expect(
      dialog.getByLabel("Workflow").locator("option[value='1']"),
    ).toHaveText("AI Branch Flow (Default)");
    await expect(dialog).toContainText("Worktree");
    await expect(dialog).toContainText("Run checks");
    await dialog.getByRole("button", { name: "Next" }).click();

    // Step 2: select Jira SF-101
    await expect(
      dialog.getByRole("heading", { level: 2, name: /Select Issue/ }),
    ).toBeVisible();
    await dialog.getByRole("button", { name: /SF-101/ }).click();
    await dialog.getByRole("button", { name: "Next" }).click();

    // Step 3: verify AI branch title & sanitized worktree path
    await expect(
      dialog.getByRole("heading", { level: 2, name: /Branch & Worktree/ }),
    ).toBeVisible();
    await expect(dialog.getByLabel("Branch & Worktree Name")).toHaveValue(
      "feat/SF-101/oauth-query-fix",
    );
    await expect(dialog).toContainText(
      "~/.sfapp/worktrees/klingkrunk/feat-SF-101-oauth-query-fix",
    );

    await dialog.getByRole("button", { name: "Create Task" }).click();
    await expect(dialog).toBeHidden();

    expect(await getCalls(page, "generate_branch_title")).toHaveLength(1);
    const createCalls = await getCalls(page, "create_task");
    expect(createCalls).toHaveLength(1);
    expect(createCalls[0].args).toMatchObject({
      projectId: 1,
      workflowId: 1,
      issueKey: "SF-101",
      worktreeName: "feat/SF-101/oauth-query-fix",
    });
    expect(errors).toEqual([]);
  });

  test("Pair 4 (F4 + F5): Task Creation transitions to Timeline, streams step failure, retries from failed step, and completes with telemetry & PR", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    const prUrl = "https://github.com/acme/klingkrunk/pull/88";
    const workflow = createWorkflow({
      id: 1,
      project_id: 1,
      steps: [
        {
          id: 101,
          workflow_id: 1,
          step_order: 0,
          step_type: "script",
          label: "Lint",
          command: "pnpm lint",
          config: null,
          github_config: null,
          commit_push_config: null,
          create_pr_config: null,
          js_script_config: null,
          js_install_config: null,
          slack_notification: null,
        },
        {
          id: 102,
          workflow_id: 1,
          step_order: 1,
          step_type: "create_pull_request",
          label: "Open Pull Request",
          command: "create_pull_request: main",
          config: null,
          github_config: null,
          commit_push_config: null,
          js_script_config: null,
          js_install_config: null,
          create_pr_config: {
            template_path: "",
            custom_template: "",
            prompt: "Generate PR",
            agent: "local",
            model: "qwen3-4b-instruct-2507",
            effort: null,
            base_branch: "main",
            draft: false,
          },
          slack_notification: null,
        },
      ],
    });

    await installTauriMock(
      page,
      createPopulatedSeed({
        workflows: [workflow],
        tasks: [],
        stepsByTask: {},
        telemetryByTask: {},
        prDetailsByTask: {},
        prDetailsByUrl: {
          [prUrl]: createPrDetails({ url: prUrl, checks_status: "passed" }),
        },
      }),
    );
    await page.goto("/");

    // Create task via wizard
    await page.getByRole("button", { name: "New Task", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: /New Task/ });
    await expect(dialog.getByLabel("Workflow")).toHaveValue("1");
    await dialog.getByRole("button", { name: "Next" }).click();
    await dialog.getByRole("button", { name: /SF-101/ }).click();
    await dialog.getByRole("button", { name: "Next" }).click();
    await dialog.getByRole("button", { name: "Create Task" }).click();
    await expect(dialog).toBeHidden();

    // Wait for TaskTimeline hydration
    const main = page.locator("main");
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "Fix authentication redirect",
      }),
    ).toBeVisible();
    await expect(
      main.getByRole("heading", { level: 2, name: "Execution Timeline" }),
    ).toBeVisible();
    await expect(main.getByText("Worktree created")).toBeVisible();
    await expect(main.getByText("Pending").first()).toBeVisible();

    const state = await getMockState(page);
    const step1 = state.stepsByTask[1][1];
    const step2 = state.stepsByTask[1][2];

    // Step 1 starts -> logs -> fails
    await emitTauriEvent(page, "task-step-updated", {
      task_id: 1,
      step: {
        ...step1,
        status: "in_progress",
        started_at: "2026-11-28T10:01:00Z",
      },
    });
    await emitTauriEvent(page, "task-step-log", {
      task_id: 1,
      step_key: "workflow_step_1",
      chunk: "Running lint...\nESLint error in auth.js\n",
    });

    const step1Card = main
      .getByRole("button")
      .filter({ hasText: "Lint" })
      .first();
    await step1Card.click();
    const logDrawer = page.locator("aside[aria-label='Execution log stream']");
    await expect(logDrawer.locator("pre")).toContainText("Running lint...");

    await emitTauriEvent(page, "task-step-updated", {
      task_id: 1,
      step: {
        ...step1,
        status: "failed",
        started_at: "2026-11-28T10:01:00Z",
        completed_at: "2026-11-28T10:01:15Z",
      },
    });
    await expect(step1Card.getByText("Failed")).toBeVisible();
    await expect(main.getByText("Duration 15s · Failed")).toBeVisible();

    // Retry from failed step -> resets both workflow steps to Pending
    await step1Card.getByRole("button", { name: "Retry from here" }).click();
    await expect
      .poll(async () => (await getCalls(page, "retry_task_workflow")).length)
      .toBe(1);
    expect((await getCalls(page, "retry_task_workflow"))[0].args).toEqual({
      taskId: 1,
      stepKey: "workflow_step_1",
    });
    await expect(main.getByText("Pending")).toHaveCount(2);

    // Complete retried workflow with telemetry & PR update
    await emitTauriEvent(page, "task-step-updated", {
      task_id: 1,
      step: {
        ...step1,
        status: "completed",
        started_at: "2026-11-28T10:02:00Z",
        completed_at: "2026-11-28T10:02:20Z",
        logs: "Lint passed.\n",
      },
    });
    await emitTauriEvent(page, "task-telemetry-updated", {
      id: 99,
      task_id: 1,
      step_key: "workflow_step_1",
      claude_session_id: null,
      cost_usd: 0.12,
      skills: [{ name: "lint-fix", trigger: "invoked", failed: false }],
      mcp_used: true,
      base_commit: "a1b2c3d4",
      diff_snapshot: null,
      updated_at: "2026-11-28T10:02:20Z",
      created_at: "2026-11-28T10:02:00Z",
    });
    await emitTauriEvent(page, "task-step-updated", {
      task_id: 1,
      step: {
        ...step2,
        status: "completed",
        subtitle: prUrl,
        started_at: "2026-11-28T10:02:20Z",
        completed_at: "2026-11-28T10:02:40Z",
      },
    });
    await emitTauriEvent(page, "task-pr-updated", {
      taskId: 1,
      prUrl,
    });

    await expect(main.getByText("Workflow cost $0.12")).toBeVisible();
    await expect(main.getByText("1 skill used")).toBeVisible();
    await expect(main.getByText("MCP used")).toBeVisible();
    await expect(main.getByText("#88 · Open")).toBeVisible();
    await expect(main.getByText("Checks passed")).toBeVisible();
    await expect(main.getByText("Duration 40s · Completed")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("Pair 5 (F5 + F6): 55+ task-step-log storm guard (get_git_info <= 1), diff hunk review, and PR duplicate check names", async ({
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
    const worktreePath =
      "/Users/dev/.sfapp/worktrees/klingkrunk/feat-SF-101-fix-auth-redirect";

    await installTauriMock(
      page,
      createPopulatedSeed({
        prDetailsByTask: { 1: prDup },
        prDetailsByUrl: { [prDup.url]: prDup },
      }),
    );
    await page.goto("/");

    await expect(page.getByText("Worktree created")).toBeVisible();
    await expect
      .poll(async () => {
        const calls = await getCalls(page, "get_git_info");
        return calls.filter((c) => c.args?.path === worktreePath).length;
      })
      .toBe(1);
    await clearCalls(page);

    // Emit 55 task-step-log events cleanly inside a single evaluate loop
    await page.evaluate(() => {
      for (let i = 1; i <= 55; i += 1) {
        globalThis.__SF_E2E__.emit("task-step-log", {
          task_id: 1,
          step_key: "workflow_step_1",
          chunk: `Storm log line ${i}\n`,
        });
      }
    });

    const step1Card = page
      .locator("main")
      .getByRole("button")
      .filter({ hasText: "Implement ticket" })
      .first();
    await step1Card.click();

    const logDrawer = page.locator("aside[aria-label='Execution log stream']");
    await expect(logDrawer).toBeVisible();
    await expect(step1Card).toContainText("Viewing logs");
    await expect(logDrawer.locator("pre")).toContainText("Storm log line 1");
    await expect(logDrawer.locator("pre")).toContainText("Storm log line 55");

    // Switch to Review mode
    await step1Card
      .getByRole("button", { name: "Review", exact: true })
      .click();
    const diffDrawer = page.locator("aside[aria-label='Code changes review']");
    await expect(diffDrawer).toHaveAttribute("data-wide", "true");
    await expect(diffDrawer).toContainText("Review Changes · Implement ticket");
    await expect(diffDrawer).toContainText("4 files changed");
    const authToggle = diffDrawer.getByRole("button", {
      name: /src\/auth\.js/,
    });
    await authToggle.click();
    await expect(authToggle).toContainText("▶");
    await authToggle.click();
    await expect(authToggle).toContainText("▼");

    // Switch to PR details mode with duplicate check names
    await page
      .getByRole("button", { name: "PR details →", exact: true })
      .click();
    const prDrawer = page.locator("aside[aria-label='Pull request details']");
    await expect(prDrawer).toHaveAttribute("data-wide", "true");
    await expect(prDrawer).toContainText("Pull Request · #88");
    await expect(
      prDrawer.getByRole("heading", { level: 3, name: "Checks (3)" }),
    ).toBeVisible();
    await expect(prDrawer.getByText("CI / unit-tests")).toHaveCount(3);

    const postStormGitInfo = (await getCalls(page, "get_git_info")).filter(
      (c) => c.args?.path === worktreePath,
    );
    expect(postStormGitInfo.length).toBeLessThanOrEqual(1);
    expect(postStormGitInfo).toHaveLength(0);
    expect(errors).toEqual([]);
  });

  test("Pair 6 (F5 + F7): task-agent-terminal auto-attaches tab, accepts PTY input, handles exit, and retries failed step", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    const steps = createTaskSteps(1, {
      workflow_step_1: {
        status: "in_progress",
        completed_at: null,
        logs: "Starting agent...\n",
      },
      workflow_step_2: {
        status: "pending",
        started_at: null,
        completed_at: null,
        logs: "",
      },
    });
    await installTauriMock(
      page,
      createPopulatedSeed({
        tasks: [
          createTask({ id: 1, pr_url: null, has_in_progress_step: true }),
        ],
        stepsByTask: { 1: steps },
        telemetryByTask: { 1: [] },
        prDetailsByTask: {},
        prDetailsByUrl: {},
        terminals: {
          "pty-step-1": {
            id: "pty-step-1",
            backlog: createTerminalBacklog("Agent started...\r\n"),
            writes: [],
            closed: false,
          },
        },
      }),
    );
    await page.goto("/");
    await expect(page.getByText("Implement ticket")).toBeVisible();

    await emitTauriEvent(page, "task-agent-terminal", {
      task_id: 1,
      step_key: "workflow_step_1",
      terminal_id: "pty-step-1",
      title: "Implement ticket",
    });

    const tablist = page.getByRole("tablist", { name: "Task tabs" });
    await expect(
      tablist.getByRole("tab", { name: /Implement ticket/ }),
    ).toHaveAttribute("aria-selected", "true");
    await expect
      .poll(async () => (await getCalls(page, "attach_terminal")).length)
      .toBe(1);
    expect((await getCalls(page, "attach_terminal"))[0].args).toEqual({
      id: "pty-step-1",
    });

    const activePanel = page.locator('[role="tabpanel"]:not(.hidden)');
    await expect(activePanel.locator(".xterm-rows")).toContainText(
      "Agent started...",
    );
    await activePanel.locator(".xterm").click();
    await page.keyboard.type("echo debug");
    await page.keyboard.press("Enter");
    await expect
      .poll(async () => {
        const writes = await getCalls(page, "write_terminal");
        return writes.map((w) => w.args.data).join("");
      })
      .toContain("echo debug\r");

    await emitTauriEvent(page, "terminal-exit-pty-step-1", null);
    await expect(activePanel.locator(".xterm-rows")).toContainText(
      "[Process exited]",
    );

    // Switch back to Overview -> step fails -> retry resets steps & opens logs
    await tablist.getByRole("tab", { name: "Overview" }).click();
    await emitTauriEvent(page, "task-step-updated", {
      task_id: 1,
      step: {
        ...steps[1],
        status: "failed",
        completed_at: "2026-11-28T10:02:00Z",
      },
    });

    const step1Card = page
      .locator("main")
      .getByRole("button")
      .filter({ hasText: "Implement ticket" })
      .first();
    await expect(step1Card.getByText("Failed")).toBeVisible();
    await step1Card.getByRole("button", { name: "Retry from here" }).click();

    await expect
      .poll(async () => (await getCalls(page, "retry_task_workflow")).length)
      .toBe(1);
    await expect(
      page.locator("aside[aria-label='Execution log stream']"),
    ).toBeVisible();

    // Closing an exited terminal tab does NOT invoke close_terminal
    await page
      .getByRole("button", { name: "Close Implement ticket tab" })
      .click();
    expect(await getCalls(page, "close_terminal")).toHaveLength(0);
    expect(errors).toEqual([]);
  });

  test("Pair 7 (F6 + F7): RightSidebar drawer and Terminal tab isolation across tab & task switches", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    const task1 = createTask({ id: 1 });
    const task2 = createTask({
      id: 2,
      issue_key: "SF-202",
      issue_summary: "Second isolated task",
      worktree_name: "feat-SF-202",
      worktree_path: "/Users/dev/.sfapp/worktrees/klingkrunk/feat-SF-202",
      pr_url: null,
      updated_at: "2026-11-28T09:30:00Z",
    });

    await installTauriMock(
      page,
      createPopulatedSeed({
        tasks: [task1, task2],
        stepsByTask: {
          1: createTaskSteps(1),
          2: createTaskSteps(2),
        },
        telemetryByTask: {
          1: [
            createTelemetry({
              id: 21,
              task_id: 1,
              step_key: "workflow_step_1",
              diff_snapshot: createUnifiedDiff(),
            }),
          ],
          2: [
            createTelemetry({
              id: 22,
              task_id: 2,
              step_key: "workflow_step_1",
              diff_snapshot: createUnifiedDiff(),
            }),
          ],
        },
      }),
    );
    await page.goto("/");

    // Open Review on Task 1 and collapse src/auth.js
    const step1Card = page
      .locator("main")
      .getByRole("button")
      .filter({ hasText: "Implement ticket" })
      .first();
    await step1Card
      .getByRole("button", { name: "Review", exact: true })
      .click();
    const diffDrawer = page.locator("aside[aria-label='Code changes review']");
    const authToggle = diffDrawer.getByRole("button", {
      name: /src\/auth\.js/,
    });
    await authToggle.click();
    await expect(authToggle).toContainText("▶");

    // Spawn Terminal on Task 1 -> diff drawer remains open & collapsed state preserved
    await page
      .getByRole("button", { name: "Open Terminal in Worktree" })
      .click();
    await expect
      .poll(async () => (await getCalls(page, "spawn_terminal")).length)
      .toBe(1);
    const term1 = (await getCalls(page, "spawn_terminal"))[0].args.id;
    await emitTauriEvent(
      page,
      `terminal-output-${term1}`,
      createTerminalBacklog("TASK1_PTY\r\n"),
    );
    await expect(
      page.locator('[role="tabpanel"]:not(.hidden) .xterm-rows'),
    ).toContainText("TASK1_PTY");
    await expect(diffDrawer).toBeVisible();
    await expect(authToggle).toContainText("▶");

    // Overview <-> zsh tab switch preserves both diff collapse and terminal buffer
    const tablist = page.getByRole("tablist", { name: "Task tabs" });
    await tablist.getByRole("tab", { name: "Overview" }).click();
    await expect(
      page.getByRole("heading", { level: 2, name: "Execution Timeline" }),
    ).toBeVisible();
    await expect(authToggle).toContainText("▶");
    await tablist.getByRole("tab", { name: /zsh/ }).click();
    await expect(
      page.locator('[role="tabpanel"]:not(.hidden) .xterm-rows'),
    ).toContainText("TASK1_PTY");
    expect(await getCalls(page, "spawn_terminal")).toHaveLength(1);

    // Switch to Task 2: Overview active, Task 1 terminal hidden, collapsedFiles resets
    await diffDrawer.getByRole("button", { name: "Close sidebar" }).click();
    const sidebar = page.locator("aside[aria-label='Task sidebar']");
    await sidebar
      .locator("button[title='SF-202: Second isolated task']")
      .click();
    await expect(
      page.getByRole("heading", { level: 1, name: "Second isolated task" }),
    ).toBeVisible();
    await expect(
      page.locator('[role="tabpanel"]:not(.hidden) .xterm'),
    ).toHaveCount(0);

    await page
      .locator("main")
      .getByRole("button")
      .filter({ hasText: "Implement ticket" })
      .first()
      .getByRole("button", { name: "Review", exact: true })
      .click();
    await expect(authToggle).toContainText("▼");

    // Spawn Terminal on Task 2; route outputs to both term1 and term2 simultaneously
    await page
      .getByRole("button", { name: "Open Terminal in Worktree" })
      .click();
    await expect
      .poll(async () => (await getCalls(page, "spawn_terminal")).length)
      .toBe(2);
    const term2 = (await getCalls(page, "spawn_terminal"))[1].args.id;
    await emitTauriEvent(
      page,
      `terminal-output-${term2}`,
      createTerminalBacklog("TASK2_PTY\r\n"),
    );
    await emitTauriEvent(
      page,
      `terminal-output-${term1}`,
      createTerminalBacklog("TASK1_BG_LINE\r\n"),
    );

    const activeRows = page.locator(
      '[role="tabpanel"]:not(.hidden) .xterm-rows',
    );
    await expect(activeRows).toContainText("TASK2_PTY");
    await expect(activeRows).not.toContainText("TASK1_PTY");
    await expect(activeRows).not.toContainText("TASK1_BG_LINE");

    // Switch back to Task 1 -> term1 auto-restored with background line
    await sidebar
      .locator("button[title='SF-101: Fix authentication redirect']")
      .click();
    await expect(activeRows).toContainText("TASK1_PTY");
    await expect(activeRows).toContainText("TASK1_BG_LINE");
    await expect(activeRows).not.toContainText("TASK2_PTY");
    expect(errors).toEqual([]);
  });

  test("Pair 8 (F8 + F1/F5): Standalone issue browsers, Refresh Task Issue, Force-Archive dirty worktree, Archived expand & Delete", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(
      page,
      createPopulatedSeed({
        dirtyTaskIds: [1],
        jiraIssueDetails: {
          "SF-101": createJiraIssueDetail({
            key: "SF-101",
            summary: "Fix auth redirect v2",
            status: "Done",
            description: "Updated remote description",
          }),
        },
      }),
    );
    await page.goto("/");

    const sidebar = page.locator("aside[aria-label='Task sidebar']");
    // Browse Atlassian Issues & GitHub Issues
    await sidebar.getByRole("button", { name: "Atlassian Issues" }).click();
    await page.getByPlaceholder(/Search issues by text, key/).fill("SF-101");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page
      .getByRole("region", { name: "Issue search results" })
      .getByRole("button", { name: /SF-101/ })
      .click();
    await expect(
      page.getByRole("region", { name: "Issue details" }),
    ).toContainText("Fix auth redirect v2");

    await sidebar.getByRole("button", { name: "GitHub Issues" }).click();
    await page.getByPlaceholder(/Search issues by text, #number/).fill("#42");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page
      .getByRole("region", { name: "GitHub issue search results" })
      .getByRole("button", { name: /#42/ })
      .click();
    await expect(
      page.getByRole("region", { name: "GitHub issue details" }),
    ).toContainText("Add OAuth retry backoff");

    // Return to Task SF-101, open Jira drawer & Refresh Issue
    await sidebar
      .locator("button[title='SF-101: Fix authentication redirect']")
      .click();
    await page
      .getByRole("button", { name: "Toggle issue description" })
      .click();
    const issueDrawer = page.locator("aside[aria-label='Jira description']");
    await expect(issueDrawer).toBeVisible();

    await page.getByRole("button", { name: "Refresh Issue" }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: "Fix auth redirect v2" }),
    ).toBeVisible();
    await expect(issueDrawer.locator("dl")).toContainText("Done");
    await expect(issueDrawer).toContainText("Updated remote description");

    // Archive blocked by dirty worktree -> Force Archive
    await page
      .getByRole("button", { name: "Archive task and remove worktree" })
      .click();
    const forceDialog = page.getByRole("dialog", {
      name: "Worktree has uncommitted changes",
    });
    await expect(forceDialog).toBeVisible();
    await forceDialog
      .getByRole("button", { name: "Force Archive & Remove Worktree" })
      .click();
    await expect(forceDialog).toBeHidden();

    await expect(
      page.locator("header").getByText("Archived", { exact: true }),
    ).toBeVisible();
    await expect(
      sidebar.locator("h2", { hasText: "Tasks" }).locator("..").locator("span"),
    ).toHaveText("0");
    const archivedToggle = sidebar.getByRole("button", {
      name: /Archived \(1\)/,
    });
    await expect(archivedToggle).toContainText("▸");
    await archivedToggle.click();
    await expect(archivedToggle).toContainText("▾");
    await expect(
      sidebar.locator(
        "button[title='SF-101: Fix auth redirect v2 (Archived)']",
      ),
    ).toHaveAttribute("aria-current", "page");

    // Delete archived task -> no worktree checkbox -> returns to empty state
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    const deleteDialog = page.getByRole("dialog", { name: "Delete task" });
    await expect(
      deleteDialog.getByLabel(/Also remove git worktree/),
    ).toHaveCount(0);
    await deleteDialog.getByRole("button", { name: "Delete Task" }).click();
    expect((await getCalls(page, "delete_task"))[0].args).toEqual({
      id: 1,
      removeWorktree: false,
      forceWorktree: false,
    });
    await expect(
      page.getByRole("heading", { level: 2, name: "No tasks yet" }),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("Pair 9 (F9 + F1/F4/F8): Settings 3 tabs unlock GitHub Issues, Notifications toggle, LLM download + toast/footer & AI branch profiler", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    const project = createProject({ id: 1 });
    await page.clock.install();
    await installTauriMock(
      page,
      createEmptySeed({
        projects: [project],
        githubRepoByPath: { [project.path]: ["acme", "klingkrunk"] },
        workflows: [
          createWorkflow({
            id: 1,
            project_id: 1,
            branch_template: "feat/{key}-{ai-title}",
          }),
        ],
        githubIssues: [createGithubIssue({ number: 42 })],
        githubIssueDetails: {
          "acme/klingkrunk#42": createGithubIssueDetail({ number: 42 }),
        },
        llmModels: [createLlmModel({ status: "not_installed" })],
        llmUsageLogs: [],
        githubDeviceFlow: {
          interval: 1,
          status: "connected",
          account: {
            account_name: "octocat",
            account_email: "octocat@github.com",
          },
        },
      }),
    );
    await page.goto("/");

    const sidebar = page.locator("aside[aria-label='Task sidebar']");
    await expect(
      sidebar.getByRole("button", { name: "GitHub Issues" }),
    ).toHaveCount(0);

    // Settings -> Connectors: GitHub Device Flow & Slack OAuth
    await sidebar
      .getByRole("button", { name: "Settings", exact: true })
      .click();
    const dialog = page.getByRole("dialog", { name: "Settings" });
    const nav = dialog.getByRole("complementary", {
      name: "Settings navigation",
    });

    const ghCard = dialog.locator("div.rounded-xl").filter({
      has: page.getByRole("heading", { level: 4, name: "GitHub MCP" }),
    });
    await ghCard.getByRole("button", { name: "Connect" }).click();
    await page.clock.fastForward(1000);
    await expect(ghCard).toContainText("octocat");
    await expect(
      sidebar.getByRole("button", { name: "GitHub Issues" }),
    ).toBeVisible();

    const slackCard = dialog.locator("div.rounded-xl").filter({
      has: page.getByRole("heading", { level: 4, name: "Slack MCP" }),
    });
    await slackCard.getByRole("button", { name: "Connect" }).click();
    await expect(slackCard).toContainText("Acme Eng");

    // Notifications tab
    await nav.getByRole("button", { name: "Notifications" }).click();
    const readySwitch = dialog.getByRole("switch", {
      name: "Toggle PR ready-to-merge notifications",
    });
    await readySwitch.click();
    await expect(readySwitch).toHaveAttribute("aria-checked", "false");
    expect(
      (await getCalls(page, "set_pr_ready_notifications_enabled"))[0].args,
    ).toEqual({ enabled: false });

    // LLMs tab -> Download + Footer + Toast (no clock advance after completed!)
    await nav.getByRole("button", { name: "LLMs" }).click();
    await dialog.getByRole("button", { name: "Download" }).click();
    await expect
      .poll(async () => (await getCalls(page, "download_llm_model")).length)
      .toBe(1);

    const footer = page.locator("footer[aria-live='polite']");
    await emitTauriEvent(page, "llm-download-progress", {
      modelId: "qwen3-4b-instruct-2507",
      modelName: "Qwen3-4B-Instruct-2507",
      status: "downloading",
      downloadedBytes: 1248640560,
      totalBytes: 2497281120,
      error: null,
    });
    await expect(footer).toContainText("Downloading Qwen3-4B-Instruct-2507");
    await expect(footer).toContainText("50%");

    await emitTauriEvent(page, "llm-download-progress", {
      modelId: "qwen3-4b-instruct-2507",
      modelName: "Qwen3-4B-Instruct-2507",
      status: "verifying",
      downloadedBytes: 2497281120,
      totalBytes: 2497281120,
      error: null,
    });
    await expect(footer).toContainText("Verifying Qwen3-4B-Instruct-2507...");

    await emitTauriEvent(page, "llm-download-progress", {
      modelId: "qwen3-4b-instruct-2507",
      modelName: "Qwen3-4B-Instruct-2507",
      status: "completed",
      downloadedBytes: 2497281120,
      totalBytes: 2497281120,
      error: null,
    });
    await expect(dialog).toContainText("Installed");
    await expect(page.getByRole("status")).toContainText(
      "Qwen3-4B-Instruct-2507 downloaded and verified.",
    );
    await dialog.getByRole("button", { name: "Close settings" }).click();

    // Standalone GitHub Issues unlocked -> search #42
    await sidebar.getByRole("button", { name: "GitHub Issues" }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: "GitHub Issues" }),
    ).toBeVisible();
    await page.getByPlaceholder(/Search issues by text, #number/).fill("#42");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(
      page.getByRole("region", { name: "GitHub issue search results" }),
    ).toContainText("#42");

    // Create Task wizard -> auto-switches to GitHub provider -> AI branch title
    await sidebar
      .getByRole("button", { name: "New task", exact: true })
      .first()
      .click();
    const createDialog = page.getByRole("dialog", { name: /New Task/ });
    await expect(createDialog.getByLabel("Workflow")).toHaveValue("1");
    await createDialog.getByRole("button", { name: "Next" }).click();
    await createDialog.getByRole("button", { name: /#42/ }).click();
    await createDialog.getByRole("button", { name: "Next" }).click();
    await expect(
      createDialog.getByText(/no local LLM is installed/),
    ).toHaveCount(0);
    await expect(createDialog.getByLabel("Branch & Worktree Name")).toHaveValue(
      "feat/gh-42-add-oauth-retry-backoff",
    );
    await createDialog.getByRole("button", { name: "Create Task" }).click();
    await expect(createDialog).toBeHidden();

    // Reopen Settings -> LLMs tab -> verify Profiler & Usage recorded run & live refresh
    await sidebar
      .getByRole("button", { name: "Settings", exact: true })
      .click();
    await nav.getByRole("button", { name: "LLMs" }).click();
    await expect(dialog).toContainText("add-oauth-retry-backoff");

    const extraRun = createLlmUsageLog({
      id: 2,
      outputText: "live-profiler-update",
    });
    await overrideCommand(page, "list_llm_usage_logs", {
      result: [extraRun],
    });
    await emitTauriEvent(page, "llm-usage-recorded", null);
    await expect(dialog).toContainText("live-profiler-update");
    expect(errors).toEqual([]);
  });
});
