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
});
