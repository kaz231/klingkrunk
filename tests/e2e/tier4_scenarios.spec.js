import {
  createCodingAgents,
  createEmptySeed,
  createGithubIssue,
  createGithubIssueDetail,
  createGitInfo,
  createJiraIssue,
  createJiraIssueDetail,
  createLlmModel,
  createLlmUsageLog,
  createPopulatedSeed,
  createPrDetails,
  createProject,
  createProjectTechnologies,
  createTask,
  createTaskSteps,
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

test.describe("Tier 4 — Real-World End-to-End Application Scenarios", () => {
  test("Scenario 1 (F1, F2, F3, F4): Cold-start onboarding — connectors, LLM, add project, assign accounts, author workflow w/ Slack sidekick, create task w/ AI branch", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    const projectPath = "/Users/dev/Projects/acme-web";
    await page.clock.install();
    await installTauriMock(
      page,
      createEmptySeed({
        dialogResult: projectPath,
        gitInfoByPath: { [projectPath]: createGitInfo({ branch: "main" }) },
        techInfoByPath: { [projectPath]: createProjectTechnologies() },
        prTemplatesByProject: {
          1: [
            {
              name: "pull_request_template.md",
              relative_path: ".github/pull_request_template.md",
            },
          ],
        },
        remoteBranchesByProject: { 1: ["main", "develop"] },
        codingAgents: createCodingAgents(),
        jiraIssues: [createJiraIssue()],
        jiraIssueDetails: { "SF-101": createJiraIssueDetail() },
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
      page.getByRole("heading", { level: 2, name: "No tasks yet" }),
    ).toBeVisible();
    await expect(
      sidebar.getByRole("button", { name: /^Projects/ }),
    ).toContainText("0");
    await expect(
      sidebar.getByRole("button", { name: "GitHub Issues" }),
    ).toHaveCount(0);

    // 1. Settings: connect Atlassian, GitHub Device Flow, Slack, and download local LLM
    await sidebar
      .getByRole("button", { name: "Settings", exact: true })
      .click();
    const settingsDialog = page.getByRole("dialog", { name: "Settings" });
    const nav = settingsDialog.getByRole("complementary", {
      name: "Settings navigation",
    });

    await settingsDialog
      .locator("div.rounded-xl")
      .filter({
        has: page.getByRole("heading", { level: 4, name: "Atlassian MCP v2" }),
      })
      .getByRole("button", { name: "Connect" })
      .click();
    await expect(settingsDialog).toContainText("Ada Lovelace");

    const ghCard = settingsDialog.locator("div.rounded-xl").filter({
      has: page.getByRole("heading", { level: 4, name: "GitHub MCP" }),
    });
    await ghCard.getByRole("button", { name: "Connect" }).click();
    await page.clock.fastForward(1000);
    await expect(ghCard).toContainText("octocat");
    await expect(
      sidebar.getByRole("button", { name: "GitHub Issues" }),
    ).toBeVisible();

    await settingsDialog
      .locator("div.rounded-xl")
      .filter({
        has: page.getByRole("heading", { level: 4, name: "Slack MCP" }),
      })
      .getByRole("button", { name: "Connect" })
      .click();
    await expect(settingsDialog).toContainText("Acme Eng");

    await nav.getByRole("button", { name: "LLMs" }).click();
    await settingsDialog.getByRole("button", { name: "Download" }).click();
    await emitTauriEvent(page, "llm-download-progress", {
      modelId: "qwen3-4b-instruct-2507",
      modelName: "Qwen3-4B-Instruct-2507",
      status: "completed",
      downloadedBytes: 2497281120,
      totalBytes: 2497281120,
      error: null,
    });
    await expect(settingsDialog).toContainText("Installed");
    await expect(page.getByRole("status")).toContainText(
      "Qwen3-4B-Instruct-2507 downloaded and verified.",
    );
    await page.clock.fastForward(4500);
    await expect(page.getByRole("status")).toHaveCount(0);
    await settingsDialog
      .getByRole("button", { name: "Close settings" })
      .click();

    // 2. Projects: add acme-web and assign GitHub & Slack accounts
    await sidebar.getByRole("button", { name: /^Projects/ }).click();
    await page
      .getByRole("button", { name: "Add Project", exact: true })
      .first()
      .click();
    await expect(
      page.getByRole("heading", { level: 2, name: "acme-web" }),
    ).toBeVisible();
    await expect(
      sidebar.getByRole("button", { name: /^Projects/ }),
    ).toContainText("1");
    await page.getByLabel("GitHub account for acme-web").selectOption("gh-1");
    await page
      .getByLabel("Slack workspace for acme-web")
      .selectOption("slack-1");

    // 3. Workflows: author multi-step workflow with Slack sidekick
    await page.getByRole("button", { name: "Workflows", exact: true }).click();
    const installBtn = page.getByRole("button", {
      name: "Install pnpm dependencies",
    });
    await expect(installBtn).toBeVisible();
    await expect(
      page.getByLabel(/Base Branch/).locator("option[value='develop']"),
    ).toHaveCount(1);

    await page.getByLabel("Workflow Name").fill("Full Onboarding Flow");
    await page.getByLabel("Default for this project").check();
    await page
      .getByLabel("Branch Naming Template")
      .fill("feat/{key}/{ai-title}");

    await installBtn.click();
    await page
      .locator("ol > li")
      .nth(1)
      .getByLabel(/Label/)
      .fill("Install deps");

    await page.getByRole("button", { name: "Add AI Agent Step" }).click();
    const aiStep = page.locator("ol > li").nth(2);
    await aiStep.getByLabel(/^Label/).fill("Implement");
    await aiStep.getByLabel("Prompt").fill("Solve {key}: {title}");

    await page
      .getByRole("button", { name: "Add Create Pull Request Step" })
      .click();
    const prStep = page.locator("ol > li").nth(3);
    await prStep.getByLabel(/Step Label/).fill("Open PR");
    await prStep
      .getByRole("button", { name: /Add Slack Notification Side-kick/ })
      .click();
    await prStep.getByLabel("Channel ID").fill("C0123456789");

    await page.getByRole("button", { name: "Create Workflow" }).click();
    await expect(page.getByText("Workflow saved.")).toBeVisible();

    // 4. Task Creation Wizard: Jira SF-101 + AI branch title
    await sidebar
      .getByRole("button", { name: "New task", exact: true })
      .first()
      .click();
    const taskDialog = page.getByRole("dialog", { name: /New Task/ });
    await expect(taskDialog.getByLabel("Workflow")).toHaveValue("1");
    await taskDialog.getByRole("button", { name: "Next" }).click();
    await taskDialog.getByRole("button", { name: /SF-101/ }).click();
    await taskDialog.getByRole("button", { name: "Next" }).click();
    await expect(taskDialog.getByLabel("Branch & Worktree Name")).toHaveValue(
      "feat/SF-101/fix-authentication-redirect",
    );
    await taskDialog.getByRole("button", { name: "Create Task" }).click();
    await expect(taskDialog).toBeHidden();

    // 5. Verify TaskTimeline hydrated with all authored steps + Slack sidekick
    const main = page.locator("main");
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "Fix authentication redirect",
      }),
    ).toBeVisible();
    await expect(main.getByText("Worktree created")).toBeVisible();
    await expect(main.getByText("Install deps")).toBeVisible();
    await expect(main.getByText("Implement")).toBeVisible();
    await expect(main.getByText("Open PR")).toBeVisible();
    await expect(main.getByText("Slack notification")).toBeVisible();
    await expect(
      sidebar.locator("h2", { hasText: "Tasks" }).locator("..").locator("span"),
    ).toHaveText("1");
    expect(errors).toEqual([]);
  });

  test("Scenario 2 (F5, F6, F8): Full task execution lifecycle — streaming logs, telemetry/cost, diff review, PR duplicate checks & clean archive", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    const prUrl = "https://github.com/acme/klingkrunk/pull/88";
    const worktreePath =
      "/Users/dev/.sfapp/worktrees/klingkrunk/feat-SF-101-fix-auth-redirect";
    const steps = createTaskSteps(1, {
      workflow_step_1: {
        status: "pending",
        started_at: null,
        completed_at: null,
        logs: "",
      },
      workflow_step_2: {
        status: "pending",
        started_at: null,
        completed_at: null,
        logs: "",
      },
    }).filter((s) => s.step_key !== "workflow_step_1_notify");

    const openPrDup = createPrDetails({
      url: prUrl,
      state: "open",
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

    await installTauriMock(
      page,
      createPopulatedSeed({
        tasks: [createTask({ id: 1, pr_url: null })],
        stepsByTask: { 1: steps },
        telemetryByTask: { 1: [] },
        prDetailsByTask: {},
        prDetailsByUrl: { [prUrl]: openPrDup },
      }),
    );
    await page.goto("/");

    const main = page.locator("main");
    await expect(main.getByText("Pending").first()).toBeVisible();
    await expect
      .poll(async () => {
        const calls = await getCalls(page, "get_git_info");
        return calls.filter((c) => c.args?.path === worktreePath).length;
      })
      .toBe(1);
    await clearCalls(page);

    // Stream step 1 start + 50 log chunks
    await emitTauriEvent(page, "task-step-updated", {
      task_id: 1,
      step: {
        ...steps[1],
        status: "in_progress",
        started_at: "2026-11-28T10:01:00Z",
      },
    });
    await page.evaluate(() => {
      for (let i = 1; i <= 50; i += 1) {
        globalThis.__SF_E2E__.emit("task-step-log", {
          task_id: 1,
          step_key: "workflow_step_1",
          chunk: `Agent output line ${i}\n`,
        });
      }
    });

    const step1Card = main
      .getByRole("button")
      .filter({ hasText: "Implement ticket" })
      .first();
    await step1Card.click();
    const logDrawer = page.locator("aside[aria-label='Execution log stream']");
    await expect(logDrawer.locator("pre")).toContainText(
      "Agent output line 50",
    );

    // Telemetry + diff snapshot
    await emitTauriEvent(page, "task-telemetry-updated", {
      id: 31,
      task_id: 1,
      step_key: "workflow_step_1",
      claude_session_id: "sess-s2",
      cost_usd: 0.0825,
      skills: [
        { name: "svelte-5", trigger: "invoked", failed: false },
        { name: "vitest", trigger: "auto", failed: false },
      ],
      mcp_used: true,
      base_commit: "b1c2d3e4",
      diff_snapshot: createUnifiedDiff(),
      updated_at: "2026-11-28T10:02:00Z",
      created_at: "2026-11-28T10:01:00Z",
    });
    await expect(main.getByText("Workflow cost $0.08")).toBeVisible();
    await expect(main.getByText("2 skills used")).toBeVisible();
    await expect(main.getByText("MCP used")).toBeVisible();

    // Complete step 1 -> Review diff -> complete step 2 -> open PR
    await emitTauriEvent(page, "task-step-updated", {
      task_id: 1,
      step: {
        ...steps[1],
        status: "completed",
        started_at: "2026-11-28T10:01:00Z",
        completed_at: "2026-11-28T10:02:00Z",
      },
    });
    await step1Card
      .getByRole("button", { name: "Review", exact: true })
      .click();
    const diffDrawer = page.locator("aside[aria-label='Code changes review']");
    await expect(diffDrawer).toContainText("4 files changed");
    const authToggle = diffDrawer.getByRole("button", {
      name: /src\/auth\.js/,
    });
    await authToggle.click();
    await expect(authToggle).toContainText("▶");
    await authToggle.click();
    await expect(authToggle).toContainText("▼");

    await emitTauriEvent(page, "task-step-updated", {
      task_id: 1,
      step: {
        ...steps[2],
        status: "completed",
        subtitle: prUrl,
        started_at: "2026-11-28T10:02:00Z",
        completed_at: "2026-11-28T10:02:30Z",
      },
    });
    await emitTauriEvent(page, "task-pr-updated", { taskId: 1, prUrl });
    await expect(main.getByText("#88 · Open")).toBeVisible();

    await page
      .getByRole("button", { name: "PR details →", exact: true })
      .click();
    const prDrawer = page.locator("aside[aria-label='Pull request details']");
    await expect(
      prDrawer.getByRole("heading", { level: 3, name: "Checks (3)" }),
    ).toBeVisible();
    await expect(prDrawer.getByText("CI / unit-tests")).toHaveCount(3);

    const postStormGitInfo = (await getCalls(page, "get_git_info")).filter(
      (c) => c.args?.path === worktreePath,
    );
    expect(postStormGitInfo).toHaveLength(0);

    // PR merged -> Archive & Remove Worktree
    await overrideCommand(page, "get_task_pr_details", {
      result: { ...openPrDup, state: "merged" },
    });
    await emitTauriEvent(page, "pr-updated", {
      task_id: 1,
      pr_url: prUrl,
      pr_state: "merged",
      merged: true,
      draft: false,
      last_error: null,
    });
    await expect(
      page.getByRole("heading", { level: 3, name: "PR merged" }),
    ).toBeVisible();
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
      page
        .locator("aside[aria-label='Task sidebar']")
        .getByRole("button", { name: /Archived \(1\)/ }),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("Scenario 3 (F5, F6, F7): Failure recovery & interactive debugging — attach PTY, send commands, inspect failed logs, retry & succeed", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    const steps = createTaskSteps(1, {
      workflow_step_1: {
        status: "in_progress",
        completed_at: null,
        logs: "Step running...\n",
      },
      workflow_step_2: {
        status: "pending",
        started_at: null,
        completed_at: null,
        logs: "",
      },
    }).filter((s) => s.step_key !== "workflow_step_1_notify");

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
          "dbg-pty-1": {
            id: "dbg-pty-1",
            backlog: createTerminalBacklog("Debug PTY attached\r\n"),
            writes: [],
            closed: false,
          },
        },
      }),
    );
    await page.goto("/");
    await expect(page.getByText("Implement ticket")).toBeVisible();

    // Attach live agent terminal and run interactive diagnostic command
    await emitTauriEvent(page, "task-agent-terminal", {
      task_id: 1,
      step_key: "workflow_step_1",
      terminal_id: "dbg-pty-1",
      title: "Debug Agent",
    });
    const tablist = page.getByRole("tablist", { name: "Task tabs" });
    await expect(
      tablist.getByRole("tab", { name: /Debug Agent/ }),
    ).toHaveAttribute("aria-selected", "true");

    const activePanel = page.locator('[role="tabpanel"]:not(.hidden)');
    await expect(activePanel.locator(".xterm-rows")).toContainText(
      "Debug PTY attached",
    );
    await activePanel.locator(".xterm").click();
    await page.keyboard.type("pnpm test");
    await page.keyboard.press("Enter");
    await expect
      .poll(async () => {
        const writes = await getCalls(page, "write_terminal");
        return writes.map((w) => w.args.data).join("");
      })
      .toContain("pnpm test\r");

    await emitTauriEvent(page, "terminal-exit-dbg-pty-1", null);
    await expect(activePanel.locator(".xterm-rows")).toContainText(
      "[Process exited]",
    );

    // Switch to Overview -> step fails -> inspect logs -> Retry from here -> succeed
    await tablist.getByRole("tab", { name: "Overview" }).click();
    await emitTauriEvent(page, "task-step-updated", {
      task_id: 1,
      step: {
        ...steps[1],
        status: "failed",
        completed_at: "2026-11-28T10:01:30Z",
        logs: "AssertionError: expected redirect to preserve query\n",
      },
    });

    const main = page.locator("main");
    const step1Card = main
      .getByRole("button")
      .filter({ hasText: "Implement ticket" })
      .first();
    await step1Card.click();
    const logDrawer = page.locator("aside[aria-label='Execution log stream']");
    await expect(logDrawer.locator("pre")).toContainText(
      "AssertionError: expected redirect to preserve query",
    );

    await step1Card.getByRole("button", { name: "Retry from here" }).click();
    await expect
      .poll(async () => (await getCalls(page, "retry_task_workflow")).length)
      .toBe(1);
    expect((await getCalls(page, "retry_task_workflow"))[0].args).toEqual({
      taskId: 1,
      stepKey: "workflow_step_1",
    });
    await expect(main.getByText("Pending")).toHaveCount(2);

    const refreshed = (await getMockState(page)).stepsByTask[1];
    await emitTauriEvent(page, "task-step-updated", {
      task_id: 1,
      step: {
        ...refreshed[1],
        status: "completed",
        started_at: "2026-11-28T10:02:00Z",
        completed_at: "2026-11-28T10:02:15Z",
      },
    });
    await emitTauriEvent(page, "task-step-updated", {
      task_id: 1,
      step: {
        ...refreshed[2],
        status: "completed",
        started_at: "2026-11-28T10:02:15Z",
        completed_at: "2026-11-28T10:02:30Z",
      },
    });
    await expect(main.getByText("Duration 30s · Completed")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("Scenario 4 (F1, F4, F8, F9): Settings & multi-connector setup — Device Flow, Slack, notifications, LLM download/profiler, GitHub Issues & AI task", async ({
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
    await sidebar
      .getByRole("button", { name: "Settings", exact: true })
      .click();
    const dialog = page.getByRole("dialog", { name: "Settings" });
    const nav = dialog.getByRole("complementary", {
      name: "Settings navigation",
    });

    // Connect GitHub Device Flow & Slack OAuth
    await dialog
      .locator("div.rounded-xl")
      .filter({
        has: page.getByRole("heading", { level: 4, name: "GitHub MCP" }),
      })
      .getByRole("button", { name: "Connect" })
      .click();
    await page.clock.fastForward(1000);
    await expect(
      sidebar.getByRole("button", { name: "GitHub Issues" }),
    ).toBeVisible();

    await dialog
      .locator("div.rounded-xl")
      .filter({
        has: page.getByRole("heading", { level: 4, name: "Slack MCP" }),
      })
      .getByRole("button", { name: "Connect" })
      .click();
    await expect(dialog).toContainText("Acme Eng");

    // Notifications tab
    await nav.getByRole("button", { name: "Notifications" }).click();
    const mergedSwitch = dialog.getByRole("switch", {
      name: "Toggle PR merged notifications",
    });
    await mergedSwitch.click();
    await expect(mergedSwitch).toHaveAttribute("aria-checked", "false");

    // LLMs tab -> download lifecycle (StatusFooter + ToastBanner)
    await nav.getByRole("button", { name: "LLMs" }).click();
    await dialog.getByRole("button", { name: "Download" }).click();
    const footer = page.locator("footer[aria-live='polite']");
    await emitTauriEvent(page, "llm-download-progress", {
      modelId: "qwen3-4b-instruct-2507",
      modelName: "Qwen3-4B-Instruct-2507",
      status: "downloading",
      downloadedBytes: 1248640560,
      totalBytes: 2497281120,
      error: null,
    });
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
    await expect(page.getByRole("status")).toContainText(
      "Qwen3-4B-Instruct-2507 downloaded and verified.",
    );
    await dialog.getByRole("button", { name: "Close settings" }).click();

    // Browse standalone GitHub Issues #42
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

    // Create task w/ GitHub #42 & AI branch title -> task auto-selected
    await sidebar
      .getByRole("button", { name: "New task", exact: true })
      .first()
      .click();
    const createDialog = page.getByRole("dialog", { name: /New Task/ });
    await expect(createDialog.getByLabel("Workflow")).toHaveValue("1");
    await createDialog.getByRole("button", { name: "Next" }).click();
    await createDialog.getByRole("button", { name: /#42/ }).click();
    await createDialog.getByRole("button", { name: "Next" }).click();
    await expect(createDialog.getByLabel("Branch & Worktree Name")).toHaveValue(
      "feat/gh-42-add-oauth-retry-backoff",
    );
    await createDialog.getByRole("button", { name: "Create Task" }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: "Add OAuth retry backoff" }),
    ).toBeVisible();

    // Reopen Settings -> LLMs -> verify Profiler & Usage recorded run & live refresh
    await sidebar
      .getByRole("button", { name: "Settings", exact: true })
      .click();
    await nav.getByRole("button", { name: "LLMs" }).click();
    await expect(dialog).toContainText("add-oauth-retry-backoff");

    await overrideCommand(page, "list_llm_usage_logs", {
      result: [
        createLlmUsageLog({ id: 2, outputText: "profiler-live-refresh" }),
      ],
    });
    await emitTauriEvent(page, "llm-usage-recorded", null);
    await expect(dialog).toContainText("profiler-live-refresh");
    expect(errors).toEqual([]);
  });

  test("Scenario 5 (F1, F5, F6, F8): Dirty worktree & PR merge wrap-up — merged PR, blocked archive, terminal/diff inspection, force-archive, archived delete", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    const prUrl = "https://github.com/acme/klingkrunk/pull/88";
    const openPr = createPrDetails({ url: prUrl, state: "open" });

    await installTauriMock(
      page,
      createPopulatedSeed({
        dirtyTaskIds: [1],
        prDetailsByTask: { 1: openPr },
        prDetailsByUrl: { [prUrl]: openPr },
      }),
    );
    await page.goto("/");

    // PR merged notification/event -> PR merged final card appears
    await overrideCommand(page, "get_task_pr_details", {
      result: { ...openPr, state: "merged" },
    });
    await emitTauriEvent(page, "pr-updated", {
      task_id: 1,
      pr_url: prUrl,
      pr_state: "merged",
      merged: true,
      draft: false,
      last_error: null,
    });
    await expect(
      page.getByRole("heading", { level: 3, name: "PR merged" }),
    ).toBeVisible();

    // Archive blocked by uncommitted changes -> Cancel keeps task active
    await page
      .getByRole("button", { name: "Archive & Remove Worktree" })
      .click();
    const forceDialog = page.getByRole("dialog", {
      name: "Worktree has uncommitted changes",
    });
    await expect(forceDialog).toBeVisible();
    await forceDialog.getByRole("button", { name: "Cancel" }).click();
    await expect(forceDialog).toBeHidden();

    // Inspect diff drawer & open terminal to verify dirty state
    await page
      .locator("main")
      .getByRole("button")
      .filter({ hasText: "Implement ticket" })
      .first()
      .getByRole("button", { name: "Review", exact: true })
      .click();
    await expect(
      page.locator("aside[aria-label='Code changes review']"),
    ).toContainText("4 files changed");

    await page
      .getByRole("button", { name: "Open Terminal in Worktree" })
      .click();
    await expect
      .poll(async () => (await getCalls(page, "spawn_terminal")).length)
      .toBe(1);
    const termId = (await getCalls(page, "spawn_terminal"))[0].args.id;
    await emitTauriEvent(
      page,
      `terminal-output-${termId}`,
      createTerminalBacklog("M src/auth.js\r\n"),
    );
    await expect(
      page.locator('[role="tabpanel"]:not(.hidden) .xterm-rows'),
    ).toContainText("M src/auth.js");

    // Force-archive -> closes active terminal tab, resets to Overview, shows archived state
    await page
      .getByRole("button", { name: "Archive task and remove worktree" })
      .click();
    await expect(forceDialog).toBeVisible();
    await forceDialog
      .getByRole("button", { name: "Force Archive & Remove Worktree" })
      .click();
    await expect(forceDialog).toBeHidden();

    await expect
      .poll(async () => (await getCalls(page, "close_terminal")).length)
      .toBe(1);
    await expect(
      page.getByRole("heading", {
        level: 3,
        name: "Task archived & worktree removed",
      }),
    ).toBeVisible();

    // Expand Archived (1) in Sidebar & delete task -> empty state
    const sidebar = page.locator("aside[aria-label='Task sidebar']");
    const archivedToggle = sidebar.getByRole("button", {
      name: /Archived \(1\)/,
    });
    await archivedToggle.click();
    await expect(
      sidebar.locator(
        "button[title='SF-101: Fix authentication redirect (Archived)']",
      ),
    ).toHaveAttribute("aria-current", "page");

    await page.getByRole("button", { name: "Delete", exact: true }).click();
    const deleteDialog = page.getByRole("dialog", { name: "Delete task" });
    await deleteDialog.getByRole("button", { name: "Delete Task" }).click();
    await expect(
      page.getByRole("heading", { level: 2, name: "No tasks yet" }),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });
});
