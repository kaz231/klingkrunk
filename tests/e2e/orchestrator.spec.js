import { createEmptySeed, expect, test } from "./helpers/fixtures.js";

test.describe("Project Orchestrator", () => {
  test("configures orchestrator settings with defaults, blocks invalid config, launches from issue with subtasks, and syncs sidebar", async ({
    app,
  }) => {
    const seed = createEmptySeed();
    seed.codingAgents = [
      { id: "claude", name: "Claude Code", path: "/usr/local/bin/claude" },
    ];
    seed.atlassianStatus = {
      id: "atlassian",
      provider: "atlassian",
      endpoint: "https://mcp.atlassian.com/v2/mcp",
      status: "connected",
      account_name: "Kamil",
      account_email: "kamil@example.com",
      tenant_id: "tenant-1",
      tenant_name: "Acme",
      tenant_url: "https://acme.atlassian.net",
      sites: [],
      last_error: null,
      updated_at: "2026-12-17T10:00:00Z",
    };
    seed.projects = [
      {
        id: 1,
        name: "klingkrunk",
        path: "/repos/klingkrunk",
        issue_source: "jira",
        orchestrator_agent_id: "claude",
        orchestrator_model: "sonnet",
        orchestrator_workflow_id: null,
        created_at: "2026-12-17T10:00:00Z",
        updated_at: "2026-12-17T10:00:00Z",
      },
    ];
    seed.workflows = [
      {
        id: 10,
        project_id: 1,
        name: "Implement",
        is_default: true,
        branch_template: "{key}-{title}",
        base_branch: "main",
        steps: [
          {
            id: 101,
            workflow_id: 10,
            step_order: 1,
            step_type: "script",
            label: "Run tests",
            command: "pnpm test",
          },
        ],
        created_at: "2026-12-17T10:00:00Z",
        updated_at: "2026-12-17T10:00:00Z",
      },
      {
        id: 11,
        project_id: 1,
        name: "Quick Fix",
        is_default: false,
        branch_template: "{key}",
        base_branch: "main",
        steps: [
          {
            id: 102,
            workflow_id: 11,
            step_order: 1,
            step_type: "script",
            label: "Lint",
            command: "pnpm lint",
          },
        ],
        created_at: "2026-12-17T10:00:00Z",
        updated_at: "2026-12-17T10:00:00Z",
      },
    ];
    seed.jiraIssues = [
      {
        key: "SF-200",
        summary: "Add project orchestrator",
        status: "In Progress",
        priority: "High",
        issue_type: "Story",
        assignee: "Kamil",
        description: "Orchestrate subtasks sequentially.",
        url: "https://acme.atlassian.net/browse/SF-200",
        parent_key: null,
        is_subtask: false,
      },
      {
        key: "SF-201",
        summary: "Backend schema",
        status: "To Do",
        priority: "Medium",
        issue_type: "Sub-task",
        assignee: "Kamil",
        description: "Add tables",
        url: "https://acme.atlassian.net/browse/SF-201",
        parent_key: "SF-200",
        is_subtask: true,
      },
      {
        key: "SF-202",
        summary: "Frontend UI",
        status: "To Do",
        priority: "Medium",
        issue_type: "Sub-task",
        assignee: "Kamil",
        description: "Add view",
        url: "https://acme.atlassian.net/browse/SF-202",
        parent_key: "SF-200",
        is_subtask: true,
      },
      {
        key: "SF-203",
        summary: "Standalone ticket",
        status: "To Do",
        priority: "Low",
        issue_type: "Task",
        assignee: "Kamil",
        description: "No subtasks",
        url: "https://acme.atlassian.net/browse/SF-203",
        parent_key: null,
        is_subtask: false,
      },
    ];

    await app.boot(seed);

    // Sidebar renders Orchestrators section above Projects.
    await expect(app.sidebar.orchestratorsSection).toBeVisible();
    await expect(app.sidebar.activeOrchestratorsCount).toHaveText("0");
    const orchBox = await app.sidebar.orchestratorsSection.boundingBox();
    const projectsBox = await app.sidebar.projectsSectionHeading.boundingBox();
    expect(orchBox).not.toBeNull();
    expect(projectsBox).not.toBeNull();
    expect(orchBox.y + orchBox.height).toBeLessThanOrEqual(projectsBox.y);

    // Open Project -> Issues tab.
    await app.sidebar.selectProject("klingkrunk");
    await app.projectPage.issuesTab.click();
    await expect(app.projectPage.issuesList).toBeVisible();

    // Run Orchestrator button appears ONLY on SF-200 (has subtasks), not SF-203.
    await expect(
      app.projectPage.issueRunOrchestratorButton("SF-200"),
    ).toBeVisible();
    await expect(
      app.projectPage.issueRunOrchestratorButton("SF-203"),
    ).toHaveCount(0);

    // Attempting to start without a workflow selected shows an error and prevents navigation.
    await app.projectPage.issueRunOrchestratorButton("SF-200").click();
    await expect(app.projectPage.issuesOrchestratorError).toContainText(
      "no valid workflow type",
    );
    await expect(app.orchestrator.root).toHaveCount(0);

    // Configure AI model and workflow type in Project Settings.
    await app.projectPage.settingsTab.click();
    await expect(app.projectPage.orchestratorSettingsSection).toBeVisible();
    await expect(app.projectPage.orchestratorModelSelect).toHaveValue(
      "claude:sonnet",
    );
    await expect(app.projectPage.orchestratorWorkflowSelect).toHaveValue("");

    await app.projectPage.orchestratorModelSelect.selectOption("claude:opus");
    await app.projectPage.orchestratorWorkflowSelect.selectOption("10");

    // Re-open Settings tab / switch tabs to confirm persisted settings load back.
    await app.projectPage.overviewTab.click();
    await app.projectPage.settingsTab.click();
    await expect(app.projectPage.orchestratorModelSelect).toHaveValue(
      "claude:opus",
    );
    await expect(app.projectPage.orchestratorWorkflowSelect).toHaveValue("10");

    // Launch orchestrator from SF-200 on the Issues tab.
    await app.projectPage.issuesTab.click();
    await app.projectPage.issueRunOrchestratorButton("SF-200").click();

    // Navigates to Orchestrator view with parent details and ordered subtasks.
    await expect(app.orchestrator.root).toBeVisible();
    await expect(app.orchestrator.parentSummary).toHaveText(
      "Add project orchestrator",
    );
    await expect(app.orchestrator.workflowName).toContainText("Implement");
    await expect(app.orchestrator.modelLabel).toContainText(
      "Claude Code (opus)",
    );
    await expect(app.orchestrator.subtaskItems).toHaveCount(2);
    await expect(app.orchestrator.subtaskStatus("SF-201")).toHaveText(
      "running",
    );
    await expect(app.orchestrator.subtaskStatus("SF-202")).toHaveText(
      "pending",
    );

    // Sidebar shows active orchestrator; navigating away and clicking it returns to OrchestratorView.
    await expect(app.sidebar.activeOrchestratorsCount).toHaveText("1");
    await expect(app.sidebar.orchestratorItem("SF-200")).toBeVisible();

    await app.sidebar.selectProject("klingkrunk");
    await expect(app.projectPage.root).toBeVisible();
    await app.sidebar.selectOrchestrator("SF-200");
    await expect(app.orchestrator.root).toBeVisible();

    // When backend emits orchestrator-updated with archived status, sidebar removes it automatically.
    const state = await app.getMockState();
    const orch = state.orchestrators[0];
    await app.emitEvent("orchestrator-updated", {
      ...orch,
      status: "archived",
      archived_at: "2026-12-17T12:00:00Z",
      subtasks: orch.subtasks.map((s) => ({ ...s, status: "archived" })),
    });

    await expect(app.orchestrator.archivedBanner).toBeVisible();
    await expect(app.sidebar.activeOrchestratorsCount).toHaveText("0");
    await expect(app.sidebar.orchestratorItem("SF-200")).toHaveCount(0);
  });

  test("archives orchestrator from header menu with force checkbox for dirty worktree and hides orchestrator and workflows from left panel", async ({
    app,
  }) => {
    const seed = createEmptySeed();
    seed.projects = [
      {
        id: 1,
        name: "klingkrunk",
        path: "/repos/klingkrunk",
        issue_source: "jira",
        orchestrator_agent_id: "claude",
        orchestrator_model: "sonnet",
        orchestrator_workflow_id: 10,
        created_at: "2026-12-18T10:00:00Z",
        updated_at: "2026-12-18T10:00:00Z",
      },
    ];
    seed.tasks = [
      {
        id: 201,
        project_id: 1,
        project_name: "klingkrunk",
        issue_key: "SF-301",
        issue_summary: "Completed subtask workflow",
        worktree_name: "wt-sf-301",
        worktree_path: "/Users/dev/.sfapp/worktrees/klingkrunk/wt-sf-301",
        archived_at: null,
        has_in_progress_step: false,
        created_at: "2026-12-18T10:00:00Z",
        updated_at: "2026-12-18T10:00:00Z",
      },
      {
        id: 202,
        project_id: 1,
        project_name: "klingkrunk",
        issue_key: "SF-302",
        issue_summary: "Running dirty subtask workflow",
        worktree_name: "wt-sf-302",
        worktree_path: "/Users/dev/.sfapp/worktrees/klingkrunk/wt-sf-302",
        archived_at: null,
        has_in_progress_step: true,
        created_at: "2026-12-18T10:01:00Z",
        updated_at: "2026-12-18T10:01:00Z",
      },
      {
        id: 203,
        project_id: 1,
        project_name: "klingkrunk",
        issue_key: "SF-999",
        issue_summary: "Unrelated active task",
        worktree_name: "wt-sf-999",
        worktree_path: "/Users/dev/.sfapp/worktrees/klingkrunk/wt-sf-999",
        archived_at: null,
        has_in_progress_step: false,
        created_at: "2026-12-18T10:02:00Z",
        updated_at: "2026-12-18T10:02:00Z",
      },
    ];
    seed.dirtyTaskIds = [202];
    seed.orchestrators = [
      {
        id: 50,
        project_id: 1,
        project_name: "klingkrunk",
        project_path: "/repos/klingkrunk",
        workflow_id: 10,
        workflow_name: "Implement",
        agent_id: "claude",
        agent_model: "sonnet",
        issue_provider: "jira",
        issue_repo: null,
        parent_issue_key: "SF-300",
        parent_issue_summary: "Manual archive target",
        parent_issue_status: "In Progress",
        parent_issue_priority: "High",
        parent_issue_type: "Story",
        parent_issue_assignee: "Kamil",
        parent_issue_description: "Orchestrator to archive manually.",
        parent_issue_url: "https://acme.atlassian.net/browse/SF-300",
        status: "running",
        error: null,
        archived_at: null,
        subtasks: [
          {
            id: 501,
            orchestrator_id: 50,
            position: 0,
            issue_provider: "jira",
            issue_repo: null,
            issue_key: "SF-301",
            issue_summary: "Completed subtask workflow",
            issue_status: "Done",
            issue_priority: "Medium",
            issue_type: "Sub-task",
            issue_assignee: "Kamil",
            issue_description: "",
            issue_url: null,
            task_id: 201,
            status: "completed",
            error: null,
            created_at: "2026-12-18T10:00:00Z",
            updated_at: "2026-12-18T10:00:00Z",
          },
          {
            id: 502,
            orchestrator_id: 50,
            position: 1,
            issue_provider: "jira",
            issue_repo: null,
            issue_key: "SF-302",
            issue_summary: "Running dirty subtask workflow",
            issue_status: "In Progress",
            issue_priority: "Medium",
            issue_type: "Sub-task",
            issue_assignee: "Kamil",
            issue_description: "",
            issue_url: null,
            task_id: 202,
            status: "running",
            error: null,
            created_at: "2026-12-18T10:01:00Z",
            updated_at: "2026-12-18T10:01:00Z",
          },
          {
            id: 503,
            orchestrator_id: 50,
            position: 2,
            issue_provider: "jira",
            issue_repo: null,
            issue_key: "SF-303",
            issue_summary: "Pending subtask",
            issue_status: "To Do",
            issue_priority: "Low",
            issue_type: "Sub-task",
            issue_assignee: "Kamil",
            issue_description: "",
            issue_url: null,
            task_id: null,
            status: "pending",
            error: null,
            created_at: "2026-12-18T10:02:00Z",
            updated_at: "2026-12-18T10:02:00Z",
          },
        ],
        created_at: "2026-12-18T10:00:00Z",
        updated_at: "2026-12-18T10:01:00Z",
      },
    ];

    await app.boot(seed);

    await expect(app.sidebar.activeOrchestratorsCount).toHaveText("1");
    await expect(app.sidebar.orchestratorItem("SF-300")).toBeVisible();
    await expect(app.sidebar.activeTasksCount).toHaveText("3");
    await expect(app.sidebar.taskItem("SF-301")).toBeVisible();
    await expect(app.sidebar.taskItem("SF-302")).toBeVisible();
    await expect(app.sidebar.taskItem("SF-999")).toBeVisible();

    await app.sidebar.selectOrchestrator("SF-300");
    await expect(app.orchestrator.root).toBeVisible();

    await app.orchestrator.openArchiveDialog();
    await expect(app.orchestrator.archiveDialog).toBeVisible();
    await expect(app.orchestrator.archiveForceCheckbox).not.toBeChecked();

    // First attempt without force fails on dirty worktree and displays error inside dialog.
    await app.orchestrator.archiveConfirmButton.click();
    await expect(app.orchestrator.archiveError).toContainText(
      "contains modified or untracked files",
    );
    await expect(app.orchestrator.archiveDialog).toBeVisible();
    await expect(app.sidebar.orchestratorItem("SF-300")).toBeVisible();

    // Checking force discards dirty changes and archives orchestrator + linked tasks.
    await app.orchestrator.archiveForceCheckbox.check();
    await app.orchestrator.archiveConfirmButton.click();

    await expect(app.orchestrator.archiveDialog).toBeHidden();
    await expect(app.orchestrator.archivedBanner).toBeVisible();
    await expect(app.orchestrator.actionsTrigger).toHaveCount(0);

    await expect(app.sidebar.activeOrchestratorsCount).toHaveText("0");
    await expect(app.sidebar.orchestratorItem("SF-300")).toHaveCount(0);
    await expect(app.sidebar.activeTasksCount).toHaveText("1");
    await expect(app.sidebar.taskItem("SF-301")).toHaveCount(0);
    await expect(app.sidebar.taskItem("SF-302")).toHaveCount(0);
    await expect(app.sidebar.taskItem("SF-999")).toBeVisible();

    const calls = await app.getCalls("archive_orchestrator");
    expect(calls.map((c) => ({ args: c.args, ok: c.ok }))).toEqual([
      { args: { orchestratorId: 50, forceWorktree: false }, ok: false },
      { args: { orchestratorId: 50, forceWorktree: true }, ok: true },
    ]);
  });

  test("displays parallel workflow status, stacked pull requests, PR-triggered advancement, and partial failure blocking", async ({
    app,
  }) => {
    const seed = createEmptySeed();
    seed.projects = [
      {
        id: 1,
        name: "klingkrunk",
        path: "/repos/klingkrunk",
        issue_source: "jira",
        orchestrator_agent_id: "claude",
        orchestrator_model: "sonnet",
        orchestrator_workflow_id: 10,
        created_at: "2026-12-22T10:00:00Z",
        updated_at: "2026-12-22T10:00:00Z",
      },
    ];
    seed.tasks = [
      {
        id: 301,
        project_id: 1,
        project_name: "klingkrunk",
        issue_key: "SF-401",
        issue_summary: "Schema migration",
        worktree_name: "sf-401-schema",
        worktree_path: "/Users/dev/.sfapp/worktrees/klingkrunk/sf-401-schema",
        archived_at: null,
        has_in_progress_step: true,
        created_at: "2026-12-22T10:00:00Z",
        updated_at: "2026-12-22T10:00:00Z",
      },
      {
        id: 302,
        project_id: 1,
        project_name: "klingkrunk",
        issue_key: "SF-402",
        issue_summary: "Auth service",
        worktree_name: "sf-402-auth",
        worktree_path: "/Users/dev/.sfapp/worktrees/klingkrunk/sf-402-auth",
        archived_at: null,
        has_in_progress_step: false,
        created_at: "2026-12-22T10:01:00Z",
        updated_at: "2026-12-22T10:01:00Z",
      },
    ];

    const initialOrchestrator = {
      id: 75,
      project_id: 1,
      project_name: "klingkrunk",
      project_path: "/repos/klingkrunk",
      workflow_id: 10,
      workflow_name: "Implement",
      agent_id: "claude",
      agent_model: "sonnet",
      issue_provider: "jira",
      issue_repo: null,
      parent_issue_key: "SF-400",
      parent_issue_summary: "Parallel stacked epic",
      parent_issue_status: "In Progress",
      parent_issue_priority: "High",
      parent_issue_type: "Story",
      parent_issue_assignee: "Kamil",
      parent_issue_description:
        "Run independent subtasks in parallel and stack PRs.",
      parent_issue_url: "https://acme.atlassian.net/browse/SF-400",
      status: "running",
      error: null,
      archived_at: null,
      subtasks: [
        {
          id: 701,
          orchestrator_id: 75,
          position: 0,
          issue_provider: "jira",
          issue_repo: null,
          issue_key: "SF-401",
          issue_summary: "Schema migration",
          issue_status: "In Progress",
          issue_priority: "High",
          issue_type: "Sub-task",
          issue_assignee: "Kamil",
          issue_description: "",
          issue_url: null,
          task_id: 301,
          status: "running",
          error: null,
          depends_on: [],
          source_branch: "main",
          branch_name: "sf-401-schema",
          pr_url: null,
          created_at: "2026-12-22T10:00:00Z",
          updated_at: "2026-12-22T10:00:00Z",
        },
        {
          id: 702,
          orchestrator_id: 75,
          position: 1,
          issue_provider: "jira",
          issue_repo: null,
          issue_key: "SF-402",
          issue_summary: "Auth service",
          issue_status: "In Progress",
          issue_priority: "High",
          issue_type: "Sub-task",
          issue_assignee: "Kamil",
          issue_description: "",
          issue_url: null,
          task_id: 302,
          status: "failed",
          error: "Step 'Test' failed",
          depends_on: [],
          source_branch: "main",
          branch_name: "sf-402-auth",
          pr_url: null,
          created_at: "2026-12-22T10:01:00Z",
          updated_at: "2026-12-22T10:01:00Z",
        },
        {
          id: 703,
          orchestrator_id: 75,
          position: 2,
          issue_provider: "jira",
          issue_repo: null,
          issue_key: "SF-403",
          issue_summary: "Stacked UI on schema",
          issue_status: "To Do",
          issue_priority: "Medium",
          issue_type: "Sub-task",
          issue_assignee: "Kamil",
          issue_description: "",
          issue_url: null,
          task_id: null,
          status: "pending",
          error: null,
          depends_on: ["SF-401"],
          source_branch: "sf-401-schema",
          branch_name: null,
          pr_url: null,
          created_at: "2026-12-22T10:02:00Z",
          updated_at: "2026-12-22T10:02:00Z",
        },
        {
          id: 704,
          orchestrator_id: 75,
          position: 3,
          issue_provider: "jira",
          issue_repo: null,
          issue_key: "SF-404",
          issue_summary: "Stacked UI on auth",
          issue_status: "To Do",
          issue_priority: "Medium",
          issue_type: "Sub-task",
          issue_assignee: "Kamil",
          issue_description: "",
          issue_url: null,
          task_id: null,
          status: "pending",
          error: null,
          depends_on: ["SF-402"],
          source_branch: "sf-402-auth",
          branch_name: null,
          pr_url: null,
          created_at: "2026-12-22T10:03:00Z",
          updated_at: "2026-12-22T10:03:00Z",
        },
      ],
      created_at: "2026-12-22T10:00:00Z",
      updated_at: "2026-12-22T10:03:00Z",
    };

    seed.orchestrators = [initialOrchestrator];
    await app.boot(seed);

    await app.sidebar.selectOrchestrator("SF-400");
    await expect(app.orchestrator.root).toBeVisible();
    await expect(app.orchestrator.statusBadge).toHaveText("running");
    await expect(app.orchestrator.parallelStatus).toHaveText(
      "1/5 workflows running",
    );
    await expect(app.orchestrator.partialFailureBanner).toContainText(
      "1 subtask failed while sibling workflows continue running",
    );
    await expect(app.orchestrator.progressSummary).toContainText("1 running");

    await expect(app.orchestrator.subtaskDependencies("SF-401")).toHaveText(
      "Independent",
    );
    await expect(app.orchestrator.subtaskSourceBranch("SF-401")).toHaveText(
      "From: main",
    );
    await expect(app.orchestrator.subtaskBranch("SF-401")).toHaveText(
      "Branch: sf-401-schema",
    );
    await expect(app.orchestrator.subtaskDependencies("SF-403")).toHaveText(
      "Depends on: SF-401",
    );
    await expect(app.orchestrator.subtaskSourceBranch("SF-403")).toHaveText(
      "From: sf-401-schema",
    );
    await expect(app.orchestrator.subtaskBlocked("SF-404")).toHaveText(
      "blocked",
    );
    await expect(app.orchestrator.subtaskBlocked("SF-403")).toHaveCount(0);

    // Emit PR-triggered advancement: SF-401 creates a PR and SF-403 starts running in parallel.
    await app.emitEvent("orchestrator-updated", {
      ...initialOrchestrator,
      subtasks: [
        {
          ...initialOrchestrator.subtasks[0],
          pr_url: "https://github.com/acme/web/pull/401",
        },
        initialOrchestrator.subtasks[1],
        {
          ...initialOrchestrator.subtasks[2],
          task_id: 303,
          status: "running",
          branch_name: "sf-403-stacked-ui-on-schema",
        },
        initialOrchestrator.subtasks[3],
      ],
    });

    await expect(app.orchestrator.parallelStatus).toHaveText(
      "2/5 workflows running",
    );
    await expect(app.orchestrator.subtaskPrLink("SF-401")).toHaveAttribute(
      "href",
      "https://github.com/acme/web/pull/401",
    );
    await expect(app.orchestrator.subtaskStatus("SF-403")).toHaveText(
      "running",
    );
    await expect(app.orchestrator.subtaskBranch("SF-403")).toHaveText(
      "Branch: sf-403-stacked-ui-on-schema",
    );
    await expect(app.orchestrator.subtaskBlocked("SF-404")).toHaveText(
      "blocked",
    );
  });
});
