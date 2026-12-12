import {
  createCodingAgents,
  createCommitPushStep,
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
  createTelemetry,
  createTerminalBacklog,
  createUnifiedDiff,
  createWorkflow,
  expect,
  test,
} from "./helpers/fixtures.js";

test.describe("Tier 4 — Real-World End-to-End Application Scenarios", () => {
  test("Scenario 1 (F1, F2, F3, F4): Cold-start onboarding — connectors, LLM, add project, assign accounts, author workflow w/ Slack sidekick, create task w/ AI branch", async ({
    app,
  }) => {
    const projectPath = "/Users/dev/Projects/acme-web";
    await app.page.clock.install();
    await app.boot(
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

    await expect(app.timeline.emptyStateHeading).toBeVisible();
    await expect(app.sidebar.projectsCount).toHaveText("0");
    await expect(app.sidebar.githubIssuesButton).toHaveCount(0);

    // 1. Settings: connect Atlassian, GitHub Device Flow, Slack, and download local LLM
    await app.sidebar.openSettings();
    const settings = app.settingsDialog;

    await settings.atlassianCard
      .getByRole("button", { name: "Connect" })
      .click();
    await expect(settings.root).toContainText("Ada Lovelace");

    await settings.githubCard.getByRole("button", { name: "Connect" }).click();
    await app.page.clock.fastForward(1000);
    await expect(settings.githubCard).toContainText("octocat");
    await expect(app.sidebar.githubIssuesButton).toHaveCount(0);

    await settings.slackCard.getByRole("button", { name: "Connect" }).click();
    await expect(settings.root).toContainText("Acme Eng");

    await settings.openTab("LLMs");
    await settings.downloadModelButton.click();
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
    await app.page.clock.fastForward(4500);
    await expect(app.toast.root).toHaveCount(0);
    await settings.close();

    // 2. Projects: add acme-web and assign GitHub & Slack accounts in ProjectPage Settings tab
    await app.sidebar.openProjects();
    await app.projects.addProject();
    await expect(app.projects.projectHeading("acme-web")).toBeVisible();
    await expect(app.sidebar.projectsCount).toHaveText("1");
    await app.projects.openProject("acme-web");
    await app.projectPage.selectSettings();
    await app.projectPage.selectGithubAccount("gh-1");
    await app.projectPage.selectSlackWorkspace("slack-1");

    // 3. Workflows: author multi-step workflow with Slack sidekick
    await app.projectPage.openWorkflows();
    await app.workflows.openWorktreeConfig();
    await expect(
      app.workflows.baseBranchSelect.locator("option[value='develop']"),
    ).toHaveCount(1);

    await app.workflows.nameInput.fill("Full Onboarding Flow");
    await app.workflows.defaultCheckbox.check();
    await app.workflows.branchTemplateInput.fill("feat/{key}/{ai-title}");

    await app.workflows.addStep("js_install");
    await app.workflows.drawer.getByLabel(/Label/).fill("Install deps");

    await app.workflows.addStep("ai_agent");
    await app.workflows.drawer.getByLabel(/^Label/).fill("Implement");
    await app.workflows.drawer
      .getByLabel("Prompt")
      .fill("Solve {key}: {title}");

    await app.workflows.addStep("create_pull_request");
    await app.workflows.drawer.getByLabel(/Step Label/).fill("Open PR");
    await app.workflows.attachToStep(2, "attach:slack_notification");
    await app.workflows.drawer.getByLabel("Channel ID").fill("C0123456789");

    await app.workflows.createWorkflow();
    await expect(app.page.getByText("Workflow saved.")).toBeVisible();

    // 4. Task Creation Wizard: Jira SF-101 + AI branch title
    await app.sidebar.openNewTask();
    const taskDialog = app.createTaskDialog;
    await taskDialog.selectIssue("SF-101");
    await taskDialog.next();
    await expect(taskDialog.workflowSelect).toHaveValue("1");
    await expect(taskDialog.branchInput).toHaveValue(
      "feat/SF-101/fix-authentication-redirect",
    );
    await taskDialog.submit();
    await expect(taskDialog.root).toBeHidden();

    // 5. Verify TaskTimeline hydrated with all authored steps + Slack sidekick
    await expect(app.pageHeading("Fix authentication redirect")).toBeVisible();
    await expect(app.timeline.main.getByText("Worktree created")).toBeVisible();
    await expect(app.timeline.main.getByText("Install deps")).toBeVisible();
    await expect(app.timeline.main.getByText("Implement")).toBeVisible();
    await expect(app.timeline.main.getByText("Open PR")).toBeVisible();
    await expect(
      app.timeline.main.getByText("Slack notification"),
    ).toBeVisible();
    await expect(app.sidebar.activeTasksCount).toHaveText("1");
  });

  test("Scenario 2 (F5, F6, F8): Full task execution lifecycle — streaming logs, telemetry/cost, diff review, PR duplicate checks & clean archive", async ({
    app,
  }) => {
    const prUrl = "https://github.com/acme/klingkrunk/pull/88";
    const worktreePath =
      "/Users/dev/.sfapp/worktrees/klingkrunk/feat-SF-101-fix-auth-redirect";
    const steps = [
      ...createTaskSteps(1, {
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
      }).filter((s) => s.step_key !== "workflow_step_1_notify"),
      createCommitPushStep({
        status: "pending",
        started_at: null,
        completed_at: null,
        logs: "",
      }),
    ];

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

    await app.boot(
      createPopulatedSeed({
        tasks: [createTask({ id: 1, pr_url: null })],
        stepsByTask: { 1: steps },
        telemetryByTask: { 1: [] },
        prDetailsByTask: {},
        prDetailsByUrl: { [prUrl]: openPrDup },
      }),
    );

    await expect(app.timeline.main.getByText("Pending").first()).toBeVisible();
    await expect
      .poll(async () => {
        const calls = await app.getCalls("get_git_info");
        return calls.filter((c) => c.args?.path === worktreePath).length;
      })
      .toBe(1);
    await app.clearCalls();

    // Stream step 1 start + 50 log chunks
    await app.emitEvent("task-step-updated", {
      task_id: 1,
      step: {
        ...steps[1],
        status: "in_progress",
        started_at: "2026-11-28T10:01:00Z",
      },
    });
    await app.page.evaluate(() => {
      for (let i = 1; i <= 50; i += 1) {
        globalThis.__SF_E2E__.emit("task-step-log", {
          task_id: 1,
          step_key: "workflow_step_1",
          chunk: `Agent output line ${i}\n`,
        });
      }
    });

    await app.timeline.openStepLogs("Implement ticket");
    await expect(app.drawer.logs.output).toContainText("Agent output line 50");

    // Telemetry + diff snapshot
    await app.emitEvent("task-telemetry-updated", {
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
    await expect(
      app.timeline.main.getByText("Workflow cost $0.08"),
    ).toBeVisible();
    await expect(app.timeline.main.getByText("2 skills used")).toBeVisible();
    await expect(app.timeline.main.getByText("MCP used")).toBeVisible();

    // Complete step 1 & commit_push step -> Review diff -> complete step 2 -> open PR
    await app.emitEvent("task-step-updated", {
      task_id: 1,
      step: {
        ...steps[1],
        status: "completed",
        started_at: "2026-11-28T10:01:00Z",
        completed_at: "2026-11-28T10:02:00Z",
      },
    });
    await app.emitEvent("task-telemetry-updated", {
      id: 32,
      task_id: 1,
      step_key: "workflow_step_3",
      claude_session_id: null,
      cost_usd: null,
      skills: [],
      mcp_used: false,
      base_commit: "b1c2d3e4",
      diff_snapshot: createUnifiedDiff(),
      updated_at: "2026-11-28T10:02:15Z",
      created_at: "2026-11-28T10:02:00Z",
    });
    await app.emitEvent("task-step-updated", {
      task_id: 1,
      step: {
        ...steps[3],
        status: "completed",
        started_at: "2026-11-28T10:02:00Z",
        completed_at: "2026-11-28T10:02:15Z",
      },
    });
    await app.timeline.openStepReview("Commit changes");
    await expect(app.drawer.diff.root).toContainText("4 files changed");
    const authToggle = app.drawer.diff.fileToggle("src/auth.js");
    await app.drawer.diff.toggleFile("src/auth.js");
    await expect(authToggle).toContainText("▶");
    await app.drawer.diff.toggleFile("src/auth.js");
    await expect(authToggle).toContainText("▼");

    await app.emitEvent("task-step-updated", {
      task_id: 1,
      step: {
        ...steps[2],
        status: "completed",
        subtitle: prUrl,
        started_at: "2026-11-28T10:02:00Z",
        completed_at: "2026-11-28T10:02:30Z",
      },
    });
    await app.emitEvent("task-pr-updated", { taskId: 1, prUrl });
    await expect(app.timeline.main.getByText("#88 · Open")).toBeVisible();

    await app.taskHeader.openPrDetails();
    await expect(app.drawer.pr.sectionHeading("Checks (3)")).toBeVisible();
    await expect(app.drawer.pr.root.getByText("CI / unit-tests")).toHaveCount(
      3,
    );

    const postStormGitInfo = (await app.getCalls("get_git_info")).filter(
      (c) => c.args?.path === worktreePath,
    );
    expect(postStormGitInfo).toHaveLength(0);

    // PR merged -> Archive & Remove Worktree
    await app.overrideCommand("get_task_pr_details", {
      result: { ...openPrDup, state: "merged" },
    });
    await app.emitEvent("pr-updated", {
      task_id: 1,
      pr_url: prUrl,
      pr_state: "merged",
      merged: true,
      draft: false,
      last_error: null,
    });
    await expect(app.timeline.prMergedHeading).toBeVisible();
    await app.timeline.archiveAndRemoveWorktree();
    await expect(app.timeline.archivedFinalHeading).toBeVisible();
    await expect(app.sidebar.activeTasksCount).toHaveText("0");
    await expect(app.sidebar.emptyStateMessage).toBeVisible();
    await expect(app.sidebar.archivedToggle).toHaveCount(0);
  });

  test("Scenario 3 (F5, F6, F7): Failure recovery & interactive debugging — attach PTY, send commands, inspect failed logs, retry & succeed", async ({
    app,
  }) => {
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
          "dbg-pty-1": {
            id: "dbg-pty-1",
            backlog: createTerminalBacklog("Debug PTY attached\r\n"),
            writes: [],
            closed: false,
          },
        },
      }),
    );
    await expect(app.timeline.main.getByText("Implement ticket")).toBeVisible();

    // Attach live agent terminal and run interactive diagnostic command
    await app.emitEvent("task-agent-terminal", {
      task_id: 1,
      step_key: "workflow_step_1",
      terminal_id: "dbg-pty-1",
      title: "Debug Agent",
    });
    await expect(app.taskTabs.tab(/Debug Agent/)).toHaveAttribute(
      "aria-selected",
      "true",
    );

    await expect(app.terminal.activeRows).toContainText("Debug PTY attached");
    await app.terminal.typeCommand("pnpm test");
    await expect
      .poll(async () => {
        const writes = await app.getCalls("write_terminal");
        return writes.map((w) => w.args.data).join("");
      })
      .toContain("pnpm test\r");

    await app.emitEvent("terminal-exit-dbg-pty-1", null);
    await expect(app.terminal.activeRows).toContainText("[Process exited]");

    // Switch to Overview -> step fails -> inspect logs -> Retry from here -> succeed
    await app.taskTabs.selectOverview();
    await app.emitEvent("task-step-updated", {
      task_id: 1,
      step: {
        ...steps[1],
        status: "failed",
        completed_at: "2026-11-28T10:01:30Z",
        logs: "AssertionError: expected redirect to preserve query\n",
      },
    });

    await app.timeline.openStepLogs("Implement ticket");
    await expect(app.drawer.logs.output).toContainText(
      "AssertionError: expected redirect to preserve query",
    );

    await app.timeline.retryFromHere("Implement ticket");
    await expect
      .poll(async () => (await app.getCalls("retry_task_workflow")).length)
      .toBe(1);
    expect((await app.getCalls("retry_task_workflow"))[0].args).toEqual({
      taskId: 1,
      stepKey: "workflow_step_1",
    });
    await expect(app.timeline.main.getByText("Pending")).toHaveCount(2);

    const refreshed = (await app.getMockState()).stepsByTask[1];
    await app.emitEvent("task-step-updated", {
      task_id: 1,
      step: {
        ...refreshed[1],
        status: "completed",
        started_at: "2026-11-28T10:02:00Z",
        completed_at: "2026-11-28T10:02:15Z",
      },
    });
    await app.emitEvent("task-step-updated", {
      task_id: 1,
      step: {
        ...refreshed[2],
        status: "completed",
        started_at: "2026-11-28T10:02:15Z",
        completed_at: "2026-11-28T10:02:30Z",
      },
    });
    await expect(
      app.timeline.main.getByText("Duration 30s · Completed"),
    ).toBeVisible();
  });

  test("Scenario 4 (F1, F4, F8, F9): Settings & multi-connector setup — Device Flow, Slack, notifications, LLM download/profiler, GitHub Issues & AI task", async ({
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

    await app.sidebar.openSettings();
    const settings = app.settingsDialog;

    // Connect GitHub Device Flow & Slack OAuth
    await settings.githubCard.getByRole("button", { name: "Connect" }).click();
    await app.page.clock.fastForward(1000);
    await expect(app.sidebar.githubIssuesButton).toHaveCount(0);

    await settings.slackCard.getByRole("button", { name: "Connect" }).click();
    await expect(settings.root).toContainText("Acme Eng");

    // Notifications tab
    await settings.openTab("Notifications");
    const mergedSwitch = settings.notificationSwitch(
      "Toggle PR merged notifications",
    );
    await mergedSwitch.click();
    await expect(mergedSwitch).toHaveAttribute("aria-checked", "false");

    // LLMs tab -> download lifecycle (StatusFooter + ToastBanner)
    await settings.openTab("LLMs");
    await settings.downloadModelButton.click();
    await app.emitEvent("llm-download-progress", {
      modelId: "qwen3-4b-instruct-2507",
      modelName: "Qwen3-4B-Instruct-2507",
      status: "downloading",
      downloadedBytes: 1248640560,
      totalBytes: 2497281120,
      error: null,
    });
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
    await expect(app.toast.root).toContainText(
      "Qwen3-4B-Instruct-2507 downloaded and verified.",
    );
    await settings.close();

    // Browse standalone GitHub Issues #42 (route kept while sidebar link hidden)
    await app.openGithubIssues();
    await app.issues.searchGithub("#42");
    await app.issues.selectGithubResult("#42");
    await expect(app.issues.githubDetail).toContainText(
      "Add OAuth retry backoff",
    );

    // Create task w/ GitHub #42 & AI branch title -> task auto-selected
    await app.sidebar.openNewTask();
    const createDialog = app.createTaskDialog;
    await createDialog.selectIssue("#42");
    await createDialog.next();
    await expect(createDialog.workflowSelect).toHaveValue("1");
    await expect(createDialog.branchInput).toHaveValue(
      "feat/gh-42-add-oauth-retry-backoff",
    );
    await createDialog.submit();
    await expect(app.pageHeading("Add OAuth retry backoff")).toBeVisible();

    // Reopen Settings -> LLMs -> verify Profiler & Usage recorded run & live refresh
    await app.sidebar.openSettings();
    await settings.openTab("LLMs");
    await expect(settings.root).toContainText("add-oauth-retry-backoff");

    await app.overrideCommand("list_llm_usage_logs", {
      result: [
        createLlmUsageLog({ id: 2, outputText: "profiler-live-refresh" }),
      ],
    });
    await app.emitEvent("llm-usage-recorded", null);
    await expect(settings.root).toContainText("profiler-live-refresh");
  });

  test("Scenario 5 (F1, F5, F6, F8): Dirty worktree & PR merge wrap-up — merged PR, blocked archive, terminal/diff inspection, force-archive, archived delete", async ({
    app,
  }) => {
    const prUrl = "https://github.com/acme/klingkrunk/pull/88";
    const openPr = createPrDetails({ url: prUrl, state: "open" });

    await app.boot(
      createPopulatedSeed({
        dirtyTaskIds: [1],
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
        prDetailsByTask: { 1: openPr },
        prDetailsByUrl: { [prUrl]: openPr },
      }),
    );

    // PR merged notification/event -> PR merged final card appears
    await app.overrideCommand("get_task_pr_details", {
      result: { ...openPr, state: "merged" },
    });
    await app.emitEvent("pr-updated", {
      task_id: 1,
      pr_url: prUrl,
      pr_state: "merged",
      merged: true,
      draft: false,
      last_error: null,
    });
    await expect(app.timeline.prMergedHeading).toBeVisible();

    // Archive blocked by uncommitted changes -> Cancel keeps task active
    await app.timeline.archiveAndRemoveWorktree();
    const forceDialog = app.page.getByRole("dialog", {
      name: "Worktree has uncommitted changes",
    });
    await expect(forceDialog).toBeVisible();
    await app.confirmDialog.cancel();
    await expect(forceDialog).toBeHidden();

    // Inspect diff drawer & open terminal to verify dirty state
    await app.timeline.openStepReview("Commit changes");
    await expect(app.drawer.diff.root).toContainText("4 files changed");

    await app.taskTabs.openNewTerminalTab();
    await expect
      .poll(async () => (await app.getCalls("spawn_terminal")).length)
      .toBe(1);
    const termId = (await app.getCalls("spawn_terminal"))[0].args.id;
    await app.emitEvent(
      `terminal-output-${termId}`,
      createTerminalBacklog("M src/auth.js\r\n"),
    );
    await expect(app.terminal.activeRows).toContainText("M src/auth.js");

    // Force-archive -> closes active terminal tab, resets to Overview, shows archived state
    await app.taskHeader.archiveTask();
    await expect(forceDialog).toBeVisible();
    await app.confirmDialog.confirm("Force Archive & Remove Worktree");
    await expect(forceDialog).toBeHidden();

    await expect
      .poll(async () => (await app.getCalls("close_terminal")).length)
      .toBe(1);
    await expect(app.timeline.archivedFinalHeading).toBeVisible();

    // Archived task removed from sidebar -> delete currently open task -> empty state
    await expect(app.sidebar.activeTasksCount).toHaveText("0");
    await expect(app.sidebar.emptyStateMessage).toBeVisible();
    await expect(app.sidebar.archivedToggle).toHaveCount(0);

    await app.taskHeader.deleteTask();
    await app.confirmDialog.confirm("Delete Task");
    await expect(app.timeline.emptyStateHeading).toBeVisible();
  });
});
