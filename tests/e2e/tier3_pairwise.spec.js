import {
  createCommitPushStep,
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

test.describe("Tier 3 — Pairwise Cross-Feature Integration (F1–F9)", () => {
  test("Pair 1 (F1 + F2): Onboarding add project, assign GitHub/Slack accounts, and sync Settings & Sidebar counts", async ({
    app,
  }) => {
    const projectPath = "/Users/dev/Projects/alpha-app";
    await app.boot(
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

    await expect(app.timeline.emptyStateHeading).toBeVisible();
    await expect(app.sidebar.projectsCount).toHaveText("0");
    await expect(app.sidebar.activeTasksCount).toHaveText("0");

    // Onboarding New Task -> inline + Add project inside CreateTaskDialog
    await app.timeline.clickOnboardingNewTask();
    const createDialog = app.createTaskDialog;
    await expect(
      createDialog.root.getByText("No projects added yet."),
    ).toBeVisible();
    await expect(createDialog.nextButton).toBeDisabled();

    await createDialog.addProjectInline();
    await expect
      .poll(async () => (await app.getCalls("add_project")).length)
      .toBe(1);
    expect((await app.getCalls("add_project"))[0].args).toEqual({
      path: projectPath,
    });
    await expect(createDialog.projectSelect).toHaveValue("1");
    await createDialog.cancel();
    await expect(createDialog.root).toBeHidden();

    // Sidebar badge syncs -> open Projects view & verify git/tech badges
    await expect(app.sidebar.projectsCount).toHaveText("1");
    await app.sidebar.openProjects();
    await expect(app.sidebar.seeAllProjectsButton).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(app.projects.heading).toBeVisible();
    await expect(app.projects.projectHeading("alpha-app")).toBeVisible();
    await expect(app.projects.javascriptBadges).toBeVisible();
    await expect(app.projects.main.getByText("pnpm")).toBeVisible();
    await expect(
      app.projects.main.getByText("main", { exact: true }),
    ).toBeVisible();

    // Assign GitHub & Slack accounts in ProjectPage Settings tab
    await app.projects.openProject("alpha-app");
    await app.projectPage.selectSettings();
    await app.projectPage.selectGithubAccount("gh-1");
    await app.projectPage.selectSlackWorkspace("slack-1");
    await expect
      .poll(
        async () => (await app.getCalls("set_project_github_account")).length,
      )
      .toBe(1);
    await expect
      .poll(
        async () => (await app.getCalls("set_project_slack_account")).length,
      )
      .toBe(1);
    expect((await app.getCalls("set_project_github_account"))[0].args).toEqual({
      projectId: 1,
      connectorId: "gh-1",
    });
    expect((await app.getCalls("set_project_slack_account"))[0].args).toEqual({
      projectId: 1,
      connectorId: "slack-1",
    });

    // Verify account assigned_project_count synced in Settings
    await app.sidebar.openSettings();
    await expect(app.settingsDialog.root.getByText("1 project")).toHaveCount(2);
    await app.settingsDialog.close();

    // Navigate away and back -> assignments & badge persist
    await app.sidebar.openIssueSpecs();
    await expect(app.issueSpecs.heading).toBeVisible();
    await app.sidebar.openProjects();
    await app.projects.openProject("alpha-app");
    await app.projectPage.selectSettings();
    await expect(app.projectPage.githubAccountSelect).toHaveValue("gh-1");
    await expect(app.projectPage.slackWorkspaceSelect).toHaveValue("slack-1");
    await expect(app.sidebar.projectsCount).toHaveText("1");
  });

  test("Pair 2 (F2 + F3): Projects to Workflows Builder using tech scripts, remote branches, PR template, and Slack sidekick", async ({
    app,
  }) => {
    await app.boot(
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

    await app.sidebar.openProjects();
    await app.projects.openProjectByIndex(0);
    await app.projectPage.openWorkflows();

    await expect(app.workflows.heading("klingkrunk")).toBeVisible();
    await expect(app.page.getByText("Saved Workflows (0)")).toBeVisible();
    await expect(app.page.getByText("Unsaved draft")).toBeVisible();

    // Async hydration barrier for projectCtx (techInfo + remoteBranches + prTemplates)
    await app.workflows.openStartConfig();
    await expect(
      app.workflows.baseBranchSelect.locator("option[value='develop']"),
    ).toHaveCount(1);

    await app.workflows.nameInput.fill("CI & PR Pipeline");
    await app.workflows.defaultCheckbox.check();
    await app.workflows.branchTemplateInput.fill("feat/{key}/{ai-title}");
    await app.workflows.baseBranchSelect.selectOption("develop");

    // Step 1: js_install
    await app.workflows.addStep("js_install");
    await app.workflows.drawer.getByLabel(/Label/).fill("Install deps");
    await app.workflows.drawer
      .getByLabel(/Additional Arguments/)
      .fill("--frozen-lockfile");
    await expect(app.workflows.drawer.locator("code")).toContainText(
      "pnpm install --frozen-lockfile",
    );

    // Step 2: js_script
    await app.workflows.addStep("js_script");
    await app.workflows.drawer.getByLabel(/Label/).fill("Run tests");
    await app.workflows.drawer.getByLabel("Script").selectOption("test");
    await expect(app.workflows.drawer.locator("code")).toContainText(
      "pnpm run test",
    );

    // Step 3: create_pull_request + Step 4: Slack notification branch
    await app.workflows.addStep("create_pull_request");
    await expect(app.workflows.drawer.getByLabel("PR Template")).toHaveValue(
      ".github/pull_request_template.md",
    );
    await expect(app.workflows.drawer.getByLabel("Base Branch")).toHaveValue(
      "main",
    );
    await app.workflows.drawer
      .getByLabel("Base Branch")
      .selectOption("develop");
    await app.workflows.drawer.getByLabel(/Step Label/).fill("Open PR");

    await app.workflows.addStep("slack_notification");
    await app.workflows.drawer.getByLabel("Channel ID").fill("C0123456789");
    const msgInput = app.workflows.drawer.getByLabel("Message Template");
    await msgInput.fill("");
    await app.workflows.openAddContext();
    await app.workflows.blackboardLeaf("task.key").click();
    await app.workflows.blackboardAddButton.click();
    await app.workflows.openAddContext();
    await app.workflows.blackboardLeaf("workflow.pr_url").click();
    await app.workflows.blackboardAddButton.click();

    await app.workflows.createWorkflow();
    await expect(app.page.getByText("Workflow saved.")).toBeVisible();
    await expect(app.page.getByText("Saved Workflows (1)")).toBeVisible();
    await expect(
      app.workflows.workflowButton(/CI & PR Pipeline.*Default/),
    ).toBeVisible();

    const saveCalls = await app.getCalls("create_project_workflow");
    expect(saveCalls).toHaveLength(1);
    expect(saveCalls[0].args).toMatchObject({
      projectId: 1,
      name: "CI & PR Pipeline",
      isDefault: true,
      branchTemplate: "feat/{key}/{ai-title}",
      baseBranch: "develop",
    });
    const stepNodes = saveCalls[0].args.nodes.filter(
      (n) => n.node_type !== "start" && n.node_type !== "end",
    );
    expect(stepNodes).toHaveLength(4);
    expect(stepNodes[0].node_type).toBe("js_install");
    expect(stepNodes[1].node_type).toBe("js_script");
    expect(stepNodes[2].node_type).toBe("create_pull_request");
    expect(stepNodes[2].create_pr_config.base_branch).toBe("develop");
    expect(stepNodes[3].node_type).toBe("slack_notification");
    expect(stepNodes[3].slack_notification).toMatchObject({
      channel_id: "C0123456789",
    });

    await app.workflows.backTo("klingkrunk");
    await app.projectPage.backToProjects();
    await expect(app.projects.heading).toBeVisible();
  });

  test("Pair 3 (F3 + F4): Default workflow with {ai-title} template preselected in Create Task wizard and AI branch generation", async ({
    app,
  }) => {
    await app.boot(
      createPopulatedSeed({
        workflows: [],
        llmModels: [createLlmModel({ status: "installed" })],
      }),
      {
        beforeGoto: () =>
          app.overrideCommand("generate_branch_title", {
            result: "oauth-query-fix",
          }),
      },
    );

    await app.sidebar.openProjects();
    await app.projects.openProjectByIndex(0);
    await app.projectPage.openWorkflows();

    await app.workflows.openStartConfig();
    await expect(
      app.workflows.baseBranchSelect.locator("option[value='develop']"),
    ).toHaveCount(1);
    await app.workflows.nameInput.fill("AI Branch Flow");
    await app.workflows.defaultCheckbox.check();
    await app.workflows.branchTemplateInput.fill("feat/{key}/{ai-title}");
    await app.workflows.addStep("script");
    await app.workflows.drawer.getByLabel(/^Label/).fill("Run checks");
    await app.workflows.drawer.getByLabel("Command").fill("pnpm test");
    await app.workflows.createWorkflow();
    await expect(app.page.getByText("Workflow saved.")).toBeVisible();

    // Open New task wizard from Sidebar -> Step 1 select Jira SF-101, Step 2 newly authored default workflow is preselected
    await app.sidebar.openNewTask();
    const dialog = app.createTaskDialog;
    await expect(dialog.taskStepHeading).toBeVisible();
    await dialog.selectIssue("SF-101");
    await dialog.next();

    // Step 2: verify default workflow, pipeline preview, AI branch title & sanitized worktree path
    await expect(dialog.workflowStepHeading).toBeVisible();
    await expect(dialog.workflowSelect).toHaveValue("1");
    await expect(dialog.workflowSelect.locator("option[value='1']")).toHaveText(
      "AI Branch Flow (Default)",
    );
    await expect(dialog.root).toContainText("Worktree");
    await expect(dialog.root).toContainText("Run checks");
    await expect(dialog.branchInput).toHaveValue("feat/SF-101/oauth-query-fix");
    await expect(dialog.root).toContainText(
      "~/.sfapp/worktrees/klingkrunk/feat-SF-101-oauth-query-fix",
    );

    await dialog.submit();
    await expect(dialog.root).toBeHidden();

    expect(await app.getCalls("generate_branch_title")).toHaveLength(1);
    const createCalls = await app.getCalls("create_task");
    expect(createCalls).toHaveLength(1);
    expect(createCalls[0].args).toMatchObject({
      projectId: 1,
      workflowId: 1,
      issueKey: "SF-101",
      worktreeName: "feat/SF-101/oauth-query-fix",
    });
  });

  test("Pair 4 (F4 + F5): Task Creation transitions to Timeline, streams step failure, retries from failed step, and completes with telemetry & PR", async ({
    app,
  }) => {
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

    await app.boot(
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

    // Create task via wizard
    await app.timeline.clickOnboardingNewTask();
    await app.createTaskDialog.selectIssue("SF-101");
    await app.createTaskDialog.next();
    await expect(app.createTaskDialog.workflowSelect).toHaveValue("1");
    await app.createTaskDialog.submit();
    await expect(app.createTaskDialog.root).toBeHidden();

    // Wait for TaskTimeline hydration
    await expect(app.pageHeading("Fix authentication redirect")).toBeVisible();
    await expect(app.timeline.heading).toBeVisible();
    await expect(app.timeline.main.getByText("Worktree created")).toBeVisible();
    await expect(app.timeline.main.getByText("Pending").first()).toBeVisible();

    const state = await app.getMockState();
    const step1 = state.stepsByTask[1][1];
    const step2 = state.stepsByTask[1][2];

    // Step 1 starts -> logs -> fails
    await app.emitEvent("task-step-updated", {
      task_id: 1,
      step: {
        ...step1,
        status: "in_progress",
        started_at: "2026-11-28T10:01:00Z",
      },
    });
    await app.emitEvent("task-step-log", {
      task_id: 1,
      step_key: "workflow_step_1",
      chunk: "Running lint...\nESLint error in auth.js\n",
    });

    const step1Card = app.timeline.stepCard("Lint");
    await app.timeline.openStepLogs("Lint");
    await expect(app.drawer.logs.output).toContainText("Running lint...");

    await app.emitEvent("task-step-updated", {
      task_id: 1,
      step: {
        ...step1,
        status: "failed",
        started_at: "2026-11-28T10:01:00Z",
        completed_at: "2026-11-28T10:01:15Z",
      },
    });
    await expect(step1Card.getByText("Failed")).toBeVisible();
    await expect(
      app.timeline.main.getByText("Duration 15s · Failed"),
    ).toBeVisible();

    // Retry from failed step -> resets both workflow steps to Pending
    await app.timeline.retryFromHere("Lint");
    await expect
      .poll(async () => (await app.getCalls("retry_task_workflow")).length)
      .toBe(1);
    expect((await app.getCalls("retry_task_workflow"))[0].args).toEqual({
      taskId: 1,
      stepKey: "workflow_step_1",
    });
    await expect(app.timeline.main.getByText("Pending")).toHaveCount(2);

    // Complete retried workflow with telemetry & PR update
    await app.emitEvent("task-step-updated", {
      task_id: 1,
      step: {
        ...step1,
        status: "completed",
        started_at: "2026-11-28T10:02:00Z",
        completed_at: "2026-11-28T10:02:20Z",
        logs: "Lint passed.\n",
      },
    });
    await app.emitEvent("task-telemetry-updated", {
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
    await app.emitEvent("task-step-updated", {
      task_id: 1,
      step: {
        ...step2,
        status: "completed",
        subtitle: prUrl,
        started_at: "2026-11-28T10:02:20Z",
        completed_at: "2026-11-28T10:02:40Z",
      },
    });
    await app.emitEvent("task-pr-updated", {
      taskId: 1,
      prUrl,
    });

    await expect(
      app.timeline.main.getByText("Workflow cost $0.12"),
    ).toBeVisible();
    await expect(app.timeline.main.getByText("1 skill used")).toBeVisible();
    await expect(app.timeline.main.getByText("MCP used")).toBeVisible();
    await expect(app.timeline.main.getByText("#88 · Open")).toBeVisible();
    await expect(app.timeline.main.getByText("Checks passed")).toBeVisible();
    await expect(
      app.timeline.main.getByText("Duration 40s · Completed"),
    ).toBeVisible();
  });

  test("Pair 5 (F5 + F6): 55+ task-step-log storm guard (get_git_info <= 1), diff hunk review, and PR duplicate check names", async ({
    app,
  }) => {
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

    await app.boot(
      createPopulatedSeed({
        stepsByTask: {
          1: [...createTaskSteps(1), createCommitPushStep()],
        },
        telemetryByTask: {
          1: [
            createTelemetry({ task_id: 1 }),
            createTelemetry({
              id: 22,
              task_id: 1,
              step_key: "workflow_step_3",
            }),
          ],
        },
        prDetailsByTask: { 1: prDup },
        prDetailsByUrl: { [prDup.url]: prDup },
      }),
    );

    await expect(app.timeline.main.getByText("Worktree created")).toBeVisible();
    await expect
      .poll(async () => {
        const calls = await app.getCalls("get_git_info");
        return calls.filter((c) => c.args?.path === worktreePath).length;
      })
      .toBe(1);
    await app.clearCalls();

    // Emit 55 task-step-log events cleanly inside a single evaluate loop
    await app.page.evaluate(() => {
      for (let i = 1; i <= 55; i += 1) {
        globalThis.__SF_E2E__.emit("task-step-log", {
          task_id: 1,
          step_key: "workflow_step_1",
          chunk: `Storm log line ${i}\n`,
        });
      }
    });

    const step1Card = app.timeline.stepCard("Implement ticket");
    await app.timeline.openStepLogs("Implement ticket");

    await expect(app.drawer.logs.root).toBeVisible();
    await expect(step1Card).toHaveAttribute("aria-pressed", "true");
    await expect(step1Card).not.toContainText(/View(ing)? logs/);
    await expect(app.drawer.logs.output).toContainText("Storm log line 1");
    await expect(app.drawer.logs.output).toContainText("Storm log line 55");

    // Switch to Review mode
    await app.timeline.openStepReview("Commit changes");
    const diffDrawer = app.drawer.diff;
    await expect(diffDrawer.root).toHaveAttribute("data-wide", "true");
    await expect(diffDrawer.root).toContainText(
      "Review Changes · Commit changes",
    );
    await expect(diffDrawer.root).toContainText("4 files changed");
    const authToggle = diffDrawer.fileToggle("src/auth.js");
    await diffDrawer.toggleFile("src/auth.js");
    await expect(authToggle).toContainText("▶");
    await diffDrawer.toggleFile("src/auth.js");
    await expect(authToggle).toContainText("▼");

    // Switch to PR details mode with duplicate check names
    await app.taskHeader.openPrDetails();
    const prDrawer = app.drawer.pr;
    await expect(prDrawer.root).toHaveAttribute("data-wide", "true");
    await expect(prDrawer.root).toContainText("Pull Request · #88");
    await expect(prDrawer.sectionHeading("Checks (3)")).toBeVisible();
    await expect(prDrawer.root.getByText("CI / unit-tests")).toHaveCount(3);

    const postStormGitInfo = (await app.getCalls("get_git_info")).filter(
      (c) => c.args?.path === worktreePath,
    );
    expect(postStormGitInfo.length).toBeLessThanOrEqual(1);
    expect(postStormGitInfo).toHaveLength(0);
  });

  test("Pair 6 (F5 + F7): task-agent-terminal auto-attaches tab, accepts PTY input, handles exit, and retries failed step", async ({
    app,
  }) => {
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
    await app.boot(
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
    await expect(app.timeline.main.getByText("Implement ticket")).toBeVisible();

    await app.emitEvent("task-agent-terminal", {
      task_id: 1,
      step_key: "workflow_step_1",
      terminal_id: "pty-step-1",
      title: "Implement ticket",
    });

    await expect(app.taskTabs.tab(/Implement ticket/)).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect
      .poll(async () => (await app.getCalls("attach_terminal")).length)
      .toBe(1);
    expect((await app.getCalls("attach_terminal"))[0].args).toEqual({
      id: "pty-step-1",
    });

    await expect(app.terminal.activeRows).toContainText("Agent started...");
    await app.terminal.typeCommand("echo debug");
    await expect
      .poll(async () => {
        const writes = await app.getCalls("write_terminal");
        return writes.map((w) => w.args.data).join("");
      })
      .toContain("echo debug\r");

    await app.emitEvent("terminal-exit-pty-step-1", null);
    await expect(app.terminal.activeRows).toContainText("[Process exited]");

    // Switch back to Overview -> step fails -> retry resets steps & opens logs
    await app.taskTabs.selectOverview();
    await app.emitEvent("task-step-updated", {
      task_id: 1,
      step: {
        ...steps[1],
        status: "failed",
        completed_at: "2026-11-28T10:02:00Z",
      },
    });

    const step1Card = app.timeline.stepCard("Implement ticket");
    await expect(step1Card.getByText("Failed")).toBeVisible();
    await app.timeline.retryFromHere("Implement ticket");

    await expect
      .poll(async () => (await app.getCalls("retry_task_workflow")).length)
      .toBe(1);
    await expect(app.drawer.logs.root).toBeVisible();

    // Closing an exited terminal tab does NOT invoke close_terminal
    await app.taskTabs.closeTerminalTab("Implement ticket");
    expect(await app.getCalls("close_terminal")).toHaveLength(0);
  });

  test("Pair 7 (F6 + F7): RightSidebar drawer and Terminal tab isolation across tab & task switches", async ({
    app,
  }) => {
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

    await app.boot(
      createPopulatedSeed({
        tasks: [task1, task2],
        stepsByTask: {
          1: [...createTaskSteps(1), createCommitPushStep()],
          2: [
            ...createTaskSteps(2),
            createCommitPushStep({ id: 15, task_id: 2 }),
          ],
        },
        telemetryByTask: {
          1: [
            createTelemetry({
              id: 21,
              task_id: 1,
              step_key: "workflow_step_1",
              diff_snapshot: createUnifiedDiff(),
            }),
            createTelemetry({
              id: 23,
              task_id: 1,
              step_key: "workflow_step_3",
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
            createTelemetry({
              id: 24,
              task_id: 2,
              step_key: "workflow_step_3",
              diff_snapshot: createUnifiedDiff(),
            }),
          ],
        },
      }),
    );

    // Open Review on Task 1 and collapse src/auth.js
    await app.timeline.openStepReview("Commit changes");
    const diffDrawer = app.drawer.diff;
    const authToggle = diffDrawer.fileToggle("src/auth.js");
    await diffDrawer.toggleFile("src/auth.js");
    await expect(authToggle).toContainText("▶");

    // Spawn Terminal on Task 1 -> diff drawer remains open & collapsed state preserved
    await app.taskTabs.openNewTerminalTab();
    await expect
      .poll(async () => (await app.getCalls("spawn_terminal")).length)
      .toBe(1);
    const term1 = (await app.getCalls("spawn_terminal"))[0].args.id;
    await app.emitEvent(
      `terminal-output-${term1}`,
      createTerminalBacklog("TASK1_PTY\r\n"),
    );
    await expect(app.terminal.activeRows).toContainText("TASK1_PTY");
    await expect(diffDrawer.root).toBeVisible();
    await expect(authToggle).toContainText("▶");

    // Overview <-> zsh tab switch preserves both diff collapse and terminal buffer
    await app.taskTabs.selectOverview();
    await expect(app.timeline.heading).toBeVisible();
    await expect(authToggle).toContainText("▶");
    await app.taskTabs.tab(/zsh/).click();
    await expect(app.terminal.activeRows).toContainText("TASK1_PTY");
    expect(await app.getCalls("spawn_terminal")).toHaveLength(1);

    // Switch to Task 2: Overview active, Task 1 terminal hidden, collapsedFiles resets
    await diffDrawer.close();
    await app.sidebar.selectTask("SF-202");
    await expect(app.pageHeading("Second isolated task")).toBeVisible();
    await expect(app.terminal.activeXterm).toHaveCount(0);

    await app.timeline.openStepReview("Commit changes");
    await expect(authToggle).toContainText("▼");

    // Spawn Terminal on Task 2; route outputs to both term1 and term2 simultaneously
    await app.taskTabs.openNewTerminalTab();
    await expect
      .poll(async () => (await app.getCalls("spawn_terminal")).length)
      .toBe(2);
    const term2 = (await app.getCalls("spawn_terminal"))[1].args.id;
    await app.emitEvent(
      `terminal-output-${term2}`,
      createTerminalBacklog("TASK2_PTY\r\n"),
    );
    await app.emitEvent(
      `terminal-output-${term1}`,
      createTerminalBacklog("TASK1_BG_LINE\r\n"),
    );

    await expect(app.terminal.activeRows).toContainText("TASK2_PTY");
    await expect(app.terminal.activeRows).not.toContainText("TASK1_PTY");
    await expect(app.terminal.activeRows).not.toContainText("TASK1_BG_LINE");

    // Switch back to Task 1 -> term1 auto-restored with background line
    await app.sidebar.selectTask("SF-101");
    await expect(app.terminal.activeRows).toContainText("TASK1_PTY");
    await expect(app.terminal.activeRows).toContainText("TASK1_BG_LINE");
    await expect(app.terminal.activeRows).not.toContainText("TASK2_PTY");
  });

  test("Pair 8 (F8 + F1/F5): Standalone issue browsers, Refresh Task Issue, Force-Archive dirty worktree, Archived expand & Delete", async ({
    app,
  }) => {
    await app.boot(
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

    // Browse Atlassian Issues & GitHub Issues routes directly (sidebar links hidden)
    await app.openAtlassianIssues();
    await app.issues.searchJira("SF-101");
    await app.issues.selectJiraResult("SF-101");
    await expect(app.issues.jiraDetail).toContainText("Fix auth redirect v2");

    await app.openGithubIssues();
    await app.issues.searchGithub("#42");
    await app.issues.selectGithubResult("#42");
    await expect(app.issues.githubDetail).toContainText(
      "Add OAuth retry backoff",
    );

    // Return to Task SF-101 & Refresh Issue
    await app.sidebar.selectTask("SF-101");
    await expect(app.taskHeader.issueBadge).toContainText(
      "SF-101 · In Progress",
    );

    await app.taskHeader.refreshIssue();
    await expect(app.pageHeading("Fix auth redirect v2")).toBeVisible();
    await expect(app.taskHeader.issueBadge).toContainText("SF-101 · Done");

    // Archive blocked by dirty worktree -> Force Archive
    await app.taskHeader.archiveTask();
    const forceDialog = app.page.getByRole("dialog", {
      name: "Worktree has uncommitted changes",
    });
    await expect(forceDialog).toBeVisible();
    await app.confirmDialog.confirm("Force Archive & Remove Worktree");
    await expect(forceDialog).toBeHidden();

    await expect(app.taskHeader.archivedBadge).toBeVisible();
    await expect(app.sidebar.activeTasksCount).toHaveText("0");
    await expect(app.sidebar.emptyStateMessage).toBeVisible();
    await expect(app.sidebar.taskItem("SF-101")).toHaveCount(0);
    await expect(app.sidebar.archivedToggle).toHaveCount(0);

    // Delete archived task -> no worktree checkbox -> returns to empty state
    await app.taskHeader.deleteTask();
    const deleteDialog = app.page.getByRole("dialog", { name: "Delete task" });
    await expect(
      deleteDialog.getByLabel(/Also remove git worktree/),
    ).toHaveCount(0);
    await app.confirmDialog.confirm("Delete Task");
    expect((await app.getCalls("delete_task"))[0].args).toEqual({
      id: 1,
      removeWorktree: false,
      forceWorktree: false,
    });
    await expect(app.timeline.emptyStateHeading).toBeVisible();
  });

  test("Pair 9 (F9 + F1/F4/F8): Settings 3 tabs unlock GitHub Issues, Notifications toggle, LLM download + toast/footer & AI branch profiler", async ({
    app,
  }) => {
    const project = createProject({ id: 1, issue_source: "github" });
    await app.page.clock.install();
    await app.boot(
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

    await expect(app.sidebar.githubIssuesButton).toHaveCount(0);

    // Settings -> Connectors: GitHub Device Flow & Slack OAuth
    await app.sidebar.openSettings();
    const settings = app.settingsDialog;

    await settings.githubCard.getByRole("button", { name: "Connect" }).click();
    await app.page.clock.fastForward(1000);
    await expect(settings.githubCard).toContainText("octocat");
    await expect(app.sidebar.githubIssuesButton).toHaveCount(0);

    await settings.slackCard.getByRole("button", { name: "Connect" }).click();
    await expect(settings.slackCard).toContainText("Acme Eng");

    // Notifications tab
    await settings.openTab("Notifications");
    const readySwitch = settings.notificationSwitch(
      "Toggle PR ready-to-merge notifications",
    );
    await readySwitch.click();
    await expect(readySwitch).toHaveAttribute("aria-checked", "false");
    expect(
      (await app.getCalls("set_pr_ready_notifications_enabled"))[0].args,
    ).toEqual({ enabled: false });

    // LLMs tab -> Download + Footer + Toast (no clock advance after completed!)
    await settings.openTab("LLMs");
    await settings.downloadModelButton.click();
    await expect
      .poll(async () => (await app.getCalls("download_llm_model")).length)
      .toBe(1);

    await app.emitEvent("llm-download-progress", {
      modelId: "qwen3-4b-instruct-2507",
      modelName: "Qwen3-4B-Instruct-2507",
      status: "downloading",
      downloadedBytes: 1248640560,
      totalBytes: 2497281120,
      error: null,
    });
    await expect(app.footer.root).toContainText(
      "Downloading Qwen3-4B-Instruct-2507",
    );
    await expect(app.footer.root).toContainText("50%");

    await app.emitEvent("llm-download-progress", {
      modelId: "qwen3-4b-instruct-2507",
      modelName: "Qwen3-4B-Instruct-2507",
      status: "verifying",
      downloadedBytes: 2497281120,
      totalBytes: 2497281120,
      error: null,
    });
    await expect(app.footer.root).toContainText(
      "Verifying Qwen3-4B-Instruct-2507...",
    );

    await app.emitEvent("llm-download-progress", {
      modelId: "qwen3-4b-instruct-2507",
      modelName: "Qwen3-4B-Instruct-2507",
      status: "completed",
      downloadedBytes: 2497281120,
      totalBytes: 2497281120,
      error: null,
    });
    await expect(settings.root).toContainText("Installed");
    await expect(app.toast.root).toContainText(
      "Qwen3-4B-Instruct-2507 downloaded and verified.",
    );
    await settings.close();

    // Standalone GitHub Issues unlocked -> search #42
    await app.openGithubIssues();
    await expect(app.issues.githubHeading).toBeVisible();
    await app.issues.searchGithub("#42");
    await expect(app.issues.githubResults).toContainText("#42");

    // Create Task wizard -> uses project's GitHub issue source -> AI branch title
    await app.sidebar.openNewTask();
    const createDialog = app.createTaskDialog;
    await createDialog.selectIssue("#42");
    await createDialog.next();
    await expect(createDialog.workflowSelect).toHaveValue("1");
    await expect(
      createDialog.root.getByText(/no local LLM is installed/),
    ).toHaveCount(0);
    await expect(createDialog.branchInput).toHaveValue(
      "feat/gh-42-add-oauth-retry-backoff",
    );
    await createDialog.submit();
    await expect(createDialog.root).toBeHidden();

    // Reopen Settings -> LLMs tab -> verify Profiler & Usage recorded run & live refresh
    await app.sidebar.openSettings();
    await settings.openTab("LLMs");
    await expect(settings.root).toContainText("add-oauth-retry-backoff");

    const extraRun = createLlmUsageLog({
      id: 2,
      outputText: "live-profiler-update",
    });
    await app.overrideCommand("list_llm_usage_logs", {
      result: [extraRun],
    });
    await app.emitEvent("llm-usage-recorded", null);
    await expect(settings.root).toContainText("live-profiler-update");
  });
});
