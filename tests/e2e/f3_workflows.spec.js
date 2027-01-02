import {
  createAtlassianStatus,
  createCodingAgents,
  createEmptySeed,
  createGitInfo,
  createJiraIssue,
  createJiraIssueDetail,
  createPopulatedSeed,
  createProject,
  createProjectTechnologies,
  createWorkflow,
  expect,
  test,
} from "./helpers/fixtures.js";

async function openProjectWorkflows(app, projectIndex = 0) {
  await app.sidebar.openProjects();
  await app.projects.openProjectByIndex(projectIndex);
  await app.projectPage.openWorkflows();
  await expect(app.workflows.heading()).toBeVisible();
}

test.describe("Tier 1 — F3 Workflows Builder Core Flows", () => {
  test("T1.1 Auto-draft empty state, branch placeholder chips, base branch, and workflow creation", async ({
    app,
  }) => {
    const project = createProject({ id: 1, name: "klingkrunk" });
    await app.boot(
      createEmptySeed({
        projects: [project],
        gitInfoByPath: {
          [project.path]: createGitInfo({ branch: "main" }),
        },
        remoteBranchesByProject: {
          1: ["main", "develop"],
        },
      }),
    );

    await openProjectWorkflows(app);

    await expect(app.workflows.heading("klingkrunk")).toBeVisible();
    await expect(app.page.getByText("Saved Workflows (0)")).toBeVisible();
    await expect(app.page.getByText("Unsaved draft")).toBeVisible();
    await expect(app.workflows.nameInput).toHaveValue("Default Workflow");
    await expect(app.workflows.defaultCheckbox).toBeChecked();
    await expect(app.workflows.deleteWorkflowButton).toHaveCount(0);

    // Wait for remote branches to populate
    await app.workflows.openStartConfig();
    await expect(
      app.workflows.baseBranchSelect.locator("option[value='develop']"),
    ).toHaveCount(1);

    await app.workflows.nameInput.fill("Feature Flow");
    await app.workflows.branchTemplateInput.fill("feat/");
    await app.workflows.openAddContext();
    await app.workflows.blackboardLeaf("task.key").click();
    await app.workflows.blackboardAddButton.click();
    await expect(app.workflows.branchTemplateInput).toHaveValue(
      "feat/{task.key}",
    );
    await expect(app.workflows.branchPreview).toHaveText("feat/PROJ-123");

    await app.workflows.baseBranchSelect.selectOption("develop");
    await app.workflows.addStep("script");
    await app.workflows.drawer.getByLabel("Command").fill("pnpm test");

    await app.workflows.createWorkflow();

    await expect(app.page.getByText("Workflow saved.")).toBeVisible();
    await expect(app.page.getByText("Saved Workflows (1)")).toBeVisible();
    await expect(
      app.workflows.workflowButton(/Feature Flow.*Default/),
    ).toBeVisible();
    await expect(app.workflows.deleteWorkflowButton).toBeVisible();

    const createCalls = await app.getCalls("create_project_workflow");
    expect(createCalls).toHaveLength(1);
    expect(createCalls[0].args).toMatchObject({
      projectId: 1,
      name: "Feature Flow",
      isDefault: true,
      branchTemplate: "feat/{task.key}",
      baseBranch: "develop",
    });
    const stepNodes = createCalls[0].args.nodes.filter(
      (n) => n.node_type !== "start" && n.node_type !== "end",
    );
    expect(stepNodes).toHaveLength(1);
  });

  test("T1.2 Select existing workflow, update fields, and toggle Default exclusivity", async ({
    app,
  }) => {
    const wf1 = createWorkflow({
      id: 1,
      project_id: 1,
      name: "CI Pipeline",
      is_default: true,
      steps: [],
    });
    const wf2 = createWorkflow({
      id: 2,
      project_id: 1,
      name: "Release",
      is_default: false,
      base_branch: "release/v1",
      steps: [],
    });
    await app.boot(
      createPopulatedSeed({
        workflows: [wf1, wf2],
      }),
    );

    await openProjectWorkflows(app);
    await expect(app.page.getByText("Saved Workflows (2)")).toBeVisible();
    await expect(app.workflows.nameInput).toHaveValue("CI Pipeline");

    await app.workflows.selectWorkflow(/Release/);
    await expect(app.workflows.nameInput).toHaveValue("Release");
    await app.workflows.openStartConfig();
    await expect(app.workflows.baseBranchSelect).toHaveValue("release/v1");
    await expect(
      app.workflows.drawer.getByText("release/v1 (not in remote refs)"),
    ).toBeAttached();

    await app.workflows.nameInput.fill("Release v2");
    await app.workflows.defaultCheckbox.check();
    await app.workflows.saveChanges();

    await expect(app.page.getByText("Workflow saved.")).toBeVisible();
    await expect(
      app.workflows.workflowButton(/Release v2.*Default/),
    ).toBeVisible();

    const state = await app.getMockState();
    const updatedWf1 = state.workflows.find((w) => w.id === 1);
    const updatedWf2 = state.workflows.find((w) => w.id === 2);
    expect(updatedWf1.is_default).toBe(false);
    expect(updatedWf2.is_default).toBe(true);
    expect(updatedWf2.name).toBe("Release v2");

    const updateCalls = await app.getCalls("update_project_workflow");
    expect(updateCalls).toHaveLength(1);
    expect(updateCalls[0].args).toMatchObject({
      workflowId: 2,
      name: "Release v2",
      isDefault: true,
    });
  });

  test("T1.3 Delete workflow falls back to remaining workflow then auto-draft", async ({
    app,
  }) => {
    const wf1 = createWorkflow({
      id: 1,
      project_id: 1,
      name: "Primary",
      is_default: true,
      steps: [],
    });
    const wf2 = createWorkflow({
      id: 2,
      project_id: 1,
      name: "Secondary",
      is_default: false,
      steps: [],
    });
    await app.boot(
      createPopulatedSeed({
        workflows: [wf1, wf2],
      }),
    );

    await openProjectWorkflows(app);
    await app.workflows.selectWorkflow(/Secondary/);
    await app.workflows.deleteWorkflow();

    await expect(app.page.getByText("Saved Workflows (1)")).toBeVisible();
    await expect(app.workflows.workflowButton(/Secondary/)).toHaveCount(0);
    await expect(app.workflows.nameInput).toHaveValue("Primary");

    await app.workflows.deleteWorkflow();
    await expect(app.page.getByText("Saved Workflows (0)")).toBeVisible();
    await expect(app.page.getByText("Unsaved draft")).toBeVisible();
    await expect(app.workflows.deleteWorkflowButton).toHaveCount(0);

    const deleteCalls = await app.getCalls("delete_project_workflow");
    expect(deleteCalls.map((c) => c.args.workflowId)).toEqual([2, 1]);
  });

  test("T1.4 Author all 7 step types and save typed configurations", async ({
    app,
  }) => {
    const project = createProject({
      id: 1,
      name: "klingkrunk",
      github_connector_id: "gh-1",
    });
    const seed = createPopulatedSeed({
      projects: [project],
      workflows: [],
      codingAgents: createCodingAgents(),
      techInfoByPath: {
        [project.path]: createProjectTechnologies({
          javascript: {
            detected: true,
            primary_package_manager: "pnpm",
            packages: [
              {
                cwd: ".",
                name: "root",
                package_manager: "pnpm",
                scripts: [{ name: "test", command: "vitest run" }],
              },
              {
                cwd: "apps/web",
                name: "web",
                package_manager: "npm",
                scripts: [{ name: "dev", command: "vite" }],
              },
            ],
          },
        }),
      },
    });
    await app.boot(seed);

    await openProjectWorkflows(app);

    // Wait for project context (tech options, remote branches, PR templates)
    await app.workflows.openAddStartDialog();
    await expect(
      app.workflows.addDialogOption("step:js_install"),
    ).toBeVisible();
    await expect(app.workflows.addDialogOption("step:js_script")).toBeVisible();
    await app.workflows.cancelAddButton.click();

    await app.workflows.nameInput.fill("All 7 Steps");

    // 1. Script
    await app.workflows.addStep("script");
    await app.workflows.drawer.getByLabel(/Label/).fill("Build");
    await app.workflows.drawer.getByLabel("Command").fill("pnpm build");

    // 2. AI Agent
    await app.workflows.addStep("ai_agent");
    await app.workflows.drawer
      .getByLabel("Coding Agent")
      .selectOption("claude");
    await app.workflows.drawer.getByLabel("Model").selectOption("sonnet");
    await app.workflows.drawer.getByLabel("Effort").selectOption("high");
    await app.workflows.drawer
      .getByLabel("Permissions")
      .selectOption("acceptEdits");
    await app.workflows.drawer
      .getByLabel(
        "Run interactively in terminal (waits for session exit before next step)",
      )
      .check();
    await app.workflows.drawer.getByLabel("Prompt").fill("Solve {key}");

    // 3. GitHub MCP
    await app.workflows.addStep("github_mcp");
    await app.workflows.drawer
      .getByLabel("GitHub MCP Tool")
      .selectOption("pull_request_review_write");
    await app.workflows.drawer.getByLabel("Pull Request #").fill("42");
    await app.workflows.drawer
      .getByLabel("Review Event")
      .selectOption("APPROVE");

    // 4. Commit & Push
    await app.workflows.addStep("commit_push");
    await expect(
      app.workflows.drawer.getByLabel("AI Agent for Summary"),
    ).toHaveValue("claude");
    await expect(
      app.workflows.drawer.getByText(/Preview: PROJ-123:/),
    ).toBeVisible();

    // 5. Create Pull Request
    await app.workflows.addStep("create_pull_request");
    await expect(app.workflows.drawer.getByLabel("PR Template")).toHaveValue(
      ".github/pull_request_template.md",
    );
    await app.workflows.drawer.getByLabel("PR Template").selectOption("");
    await expect(
      app.workflows.drawer.getByLabel("Custom PR Description Template"),
    ).toBeVisible();
    await app.workflows.drawer.getByLabel("PR State").selectOption("draft");

    // 6. JS Install
    await app.workflows.addStep("js_install");
    await app.workflows.drawer
      .getByLabel(/Additional Arguments/)
      .fill("--frozen-lockfile");
    await expect(app.workflows.drawer.locator("code")).toContainText(
      "pnpm install --frozen-lockfile",
    );

    // 7. JS Script
    await app.workflows.addStep("js_script");
    await app.workflows.drawer
      .getByLabel(/Working Directory/)
      .selectOption("apps/web");
    await expect(app.workflows.drawer.locator("code").first()).toContainText(
      "npm run dev",
    );

    await app.workflows.createWorkflow();
    await expect(app.page.getByText("Workflow saved.")).toBeVisible();

    const createCalls = await app.getCalls("create_project_workflow");
    expect(createCalls).toHaveLength(1);
    const savedSteps = createCalls[0].args.nodes.filter(
      (n) => n.node_type !== "start" && n.node_type !== "end",
    );
    expect(savedSteps.map((s) => s.node_type)).toEqual([
      "script",
      "ai_agent",
      "github_mcp",
      "commit_push",
      "create_pull_request",
      "js_install",
      "js_script",
    ]);
    expect(savedSteps[1].config).toMatchObject({
      agent: "claude",
      model: "sonnet",
      effort: "high",
      permission_mode: "acceptEdits",
      interactive: true,
      prompt: "Solve {key}",
    });
    expect(savedSteps[2].github_config).toMatchObject({
      tool: "pull_request_review_write",
      pull_number: 42,
      event: "APPROVE",
    });
    expect(savedSteps[4].create_pr_config).toMatchObject({
      draft: true,
      template_path: null,
    });
    expect(savedSteps[5].js_install_config).toMatchObject({
      package_manager: "pnpm",
      args: "--frozen-lockfile",
    });
    expect(savedSteps[6].js_script_config).toMatchObject({
      package_manager: "npm",
      cwd: "apps/web",
      script: "dev",
    });
  });

  test("T1.5 Add multiple nodes, remove middle node cleanly, and persist graph edges", async ({
    app,
  }) => {
    await app.boot(
      createPopulatedSeed({
        workflows: [
          createWorkflow({
            id: 1,
            project_id: 1,
            name: "Reorder Test",
            steps: [],
          }),
        ],
      }),
    );

    await openProjectWorkflows(app);

    await app.workflows.addStep("script");
    await app.workflows.drawer.getByLabel(/Label/).fill("Step A");
    await app.workflows.drawer.getByLabel("Command").fill("echo A");

    await app.workflows.addStep("ai_agent");
    await app.workflows.drawer.getByLabel(/Label/).fill("Step B");
    await app.workflows.drawer.getByLabel("Prompt").fill("Do B");

    await app.workflows.addStep("script");
    await app.workflows.drawer.getByLabel(/Label/).fill("Step C");
    await app.workflows.drawer.getByLabel("Command").fill("echo C");
    await expect(app.workflows.stepNodes).toHaveCount(3);

    // Open middle node (Step B, index 1) and remove it
    await app.workflows.openStepConfig(1);
    await app.workflows.drawer
      .getByRole("button", { name: "Remove step", exact: true })
      .click();
    await expect(app.workflows.stepNodes).toHaveCount(2);

    await app.workflows.saveChanges();
    await expect(app.page.getByText("Workflow saved.")).toBeVisible();

    const updateCalls = await app.getCalls("update_project_workflow");
    expect(updateCalls).toHaveLength(1);
    const remainingNodes = updateCalls[0].args.nodes.filter(
      (n) => n.node_type !== "start" && n.node_type !== "end",
    );
    expect(remainingNodes.map((n) => n.label)).toEqual(["Step A", "Step C"]);
  });

  test("T1.6 Standalone Slack Notification node, Channel ID, blackboard chips, and removal", async ({
    app,
  }) => {
    await app.boot(
      createPopulatedSeed({
        workflows: [
          createWorkflow({
            id: 1,
            project_id: 1,
            name: "Slack Flow",
            steps: [
              {
                id: 101,
                workflow_id: 1,
                step_order: 0,
                step_type: "script",
                label: "Test",
                command: "pnpm test",
                slack_notification: null,
              },
            ],
          }),
        ],
      }),
    );

    await openProjectWorkflows(app);
    await app.workflows.addStep("slack_notification");
    await expect(app.workflows.stepNodes).toHaveCount(2);

    await expect(
      app.workflows.drawer.getByText("Slack Notification").first(),
    ).toBeVisible();
    const channelInput = app.workflows.drawer.getByLabel("Channel ID");
    const msgInput = app.workflows.drawer.getByLabel("Message Template");
    await expect(msgInput).toHaveValue(/\{task\.key\}/);
    await expect(
      app.workflows.drawer.getByTestId("add-context-button"),
    ).toBeVisible();

    await channelInput.fill("C0123456789");
    await msgInput.fill("");
    await app.workflows.openAddContext();
    await app.workflows.blackboardLeaf("workflow.pr_url").click();
    await app.workflows.blackboardAddButton.click();
    await app.workflows.openAddContext();
    await app.workflows.blackboardLeaf("task.key").click();
    await app.workflows.blackboardAddButton.click();
    await expect(msgInput).toHaveValue("{workflow.pr_url} {task.key}");

    await app.workflows.saveChanges();
    await expect(app.page.getByText("Workflow saved.")).toBeVisible();

    let updateCalls = await app.getCalls("update_project_workflow");
    const slackNode = updateCalls[0].args.nodes.find(
      (n) => n.node_type === "slack_notification",
    );
    expect(slackNode.slack_notification).toEqual({
      channel_id: "C0123456789",
      message_template: "{workflow.pr_url} {task.key}",
    });

    await app.clearCalls();
    await app.workflows.openStepConfig(1);
    await app.workflows.drawer
      .getByRole("button", { name: "Remove step", exact: true })
      .click();
    await expect(app.workflows.stepNodes).toHaveCount(1);
    await app.workflows.saveChanges();
    await expect(app.page.getByText("Workflow saved.")).toBeVisible();

    updateCalls = await app.getCalls("update_project_workflow");
    expect(
      updateCalls[0].args.nodes.filter(
        (n) => n.node_type === "slack_notification",
      ),
    ).toHaveLength(0);
  });

  test("T1.7 Duplicate workflow from sidebar three-dots menu preserves graph nodes and sets is_default to false", async ({
    app,
  }) => {
    const sourceWorkflow = createWorkflow({
      id: 1,
      project_id: 1,
      name: "Release Pipeline",
      is_default: true,
      branch_template: "release/{key}-{title}",
      base_branch: "develop",
      steps: [
        {
          id: 101,
          workflow_id: 1,
          step_order: 0,
          step_type: "script",
          label: "Run tests",
          command: "pnpm test",
        },
        {
          id: 102,
          workflow_id: 1,
          step_order: 1,
          step_type: "ai_agent",
          label: "Review diff",
          command: "",
          config: {
            agent: "claude",
            model: "sonnet",
            effort: "high",
            permission_mode: "acceptEdits",
            sandbox: false,
            interactive: false,
            prompt: "Review {key}",
          },
        },
      ],
    });
    await app.boot(
      createPopulatedSeed({
        workflows: [sourceWorkflow],
        codingAgents: createCodingAgents(),
      }),
    );

    await openProjectWorkflows(app);
    await expect(app.page.getByText("Saved Workflows (1)")).toBeVisible();

    // Open menu and close via Escape
    await app.workflows.openWorkflowActions(/Release Pipeline/);
    await expect(app.workflows.workflowActionsMenu).toBeVisible();
    await expect(app.workflows.duplicateMenuItem).toBeVisible();
    await app.page.keyboard.press("Escape");
    await expect(app.workflows.workflowActionsMenu).toHaveCount(0);

    // Open menu and close via outside click
    await app.workflows.openWorkflowActions(/Release Pipeline/);
    await expect(app.workflows.workflowActionsMenu).toBeVisible();
    await app.workflows.heading().click();
    await expect(app.workflows.workflowActionsMenu).toHaveCount(0);

    // Duplicate the workflow
    await app.workflows.duplicateWorkflow(/Release Pipeline/);
    await expect(app.workflows.workflowActionsMenu).toHaveCount(0);
    await expect(app.page.getByText("Saved Workflows (2)")).toBeVisible();
    await expect(
      app.workflows.workflowButton(/Release Pipeline - Copy/),
    ).toBeVisible();
    await expect(app.workflows.nameInput).toHaveValue(
      "Release Pipeline - Copy",
    );
    await expect(app.workflows.defaultCheckbox).not.toBeChecked();
    await app.workflows.openStartConfig();
    await expect(app.workflows.branchTemplateInput).toHaveValue(
      "release/{key}-{title}",
    );
    await expect(app.workflows.baseBranchSelect).toHaveValue("develop");
    await expect(app.workflows.stepNodes).toHaveCount(2);

    const createCalls = await app.getCalls("create_project_workflow");
    expect(createCalls).toHaveLength(1);
    expect(createCalls[0].args).toMatchObject({
      projectId: 1,
      name: "Release Pipeline - Copy",
      isDefault: false,
      branchTemplate: "release/{key}-{title}",
      baseBranch: "develop",
    });
    const copiedStepNodes = createCalls[0].args.nodes.filter(
      (n) => n.node_type !== "start" && n.node_type !== "end",
    );
    expect(copiedStepNodes).toHaveLength(2);
    expect(copiedStepNodes[0]).toMatchObject({
      node_type: "script",
      label: "Run tests",
      command: "pnpm test",
    });
    expect(copiedStepNodes[1]).toMatchObject({
      node_type: "ai_agent",
      label: "Review diff",
      config: {
        agent: "claude",
        model: "sonnet",
        effort: "high",
        permission_mode: "acceptEdits",
        sandbox: false,
        interactive: false,
        prompt: "Review {key}",
      },
    });

    // Original workflow remains unchanged and still Default
    const state = await app.getMockState();
    const original = state.workflows.find((w) => w.id === 1);
    const copy = state.workflows.find(
      (w) => w.name === "Release Pipeline - Copy",
    );
    expect(original.name).toBe("Release Pipeline");
    expect(original.is_default).toBe(true);
    expect(
      original.nodes.filter(
        (n) => n.node_type !== "start" && n.node_type !== "end",
      ),
    ).toHaveLength(2);
    expect(copy).toBeTruthy();
    expect(copy.is_default).toBe(false);

    // Duplication failure shows error in workflow-error-banner
    await app.failCommand(
      "create_project_workflow",
      "Failed to duplicate workflow",
    );
    await app.workflows.duplicateWorkflow(/^Release Pipeline(?! - Copy)/);
    await expect(app.workflows.errorBanner).toContainText(
      "Failed to duplicate workflow",
    );
  });

  test("T1.8 Flow canvas renders compact nodes, preserves unsaved SideDrawer edits on close, and filters events by source node", async ({
    app,
  }) => {
    const wf = createWorkflow({
      id: 1,
      project_id: 1,
      name: "Flow Canvas WF",
      is_default: true,
      branch_template: "feat/{key}",
      steps: [
        {
          id: 101,
          workflow_id: 1,
          step_order: 0,
          step_type: "script",
          label: "Run Lint",
          command: "pnpm lint",
          slack_notification: null,
          issue_update: null,
        },
      ],
    });
    const otherWf = createWorkflow({
      id: 2,
      project_id: 1,
      name: "Other WF",
      is_default: false,
      branch_template: "fix/{key}",
      steps: [],
    });

    await app.boot(
      createPopulatedSeed({
        workflows: [wf, otherWf],
        codingAgents: createCodingAgents(),
      }),
    );

    await openProjectWorkflows(app);

    // Compact nodes rendered on the @xyflow/svelte canvas
    await expect(app.workflows.canvas).toBeVisible();
    await expect(app.workflows.startNode).toContainText("Input Task");
    await expect(app.workflows.startNode).toContainText("feat/{key}");
    await expect(app.workflows.stepNodes).toHaveCount(1);
    await expect(app.workflows.stepNodes.first()).toContainText("Run Lint");
    await expect(app.workflows.stepNodes.first()).toContainText("pnpm lint");

    // Open SideDrawer, make unsaved edit, close drawer -> edit stays in memory and reflects on node
    await app.workflows.openStepConfig(0);
    await expect(app.workflows.drawer).toBeVisible();
    await app.workflows.drawer.getByLabel("Command").fill("pnpm lint --fix");
    await app.workflows.closeDrawer();
    await expect(app.workflows.drawer).toBeHidden();
    await expect(app.workflows.stepNodes.first()).toContainText(
      "pnpm lint --fix",
    );

    // Reopening the node shows the unsaved edit still in memory
    await app.workflows.openStepConfig(0);
    await expect(app.workflows.drawer.getByLabel("Command")).toHaveValue(
      "pnpm lint --fix",
    );
    await app.workflows.closeDrawer();

    // Plus-button on a Script node exposes completed & failed events, NOT PR events
    await app.workflows.openAddStepDialog(0);
    await expect(app.workflows.addDialog).toBeVisible();
    await expect(app.workflows.confirmAddButton).toBeDisabled();
    await expect(app.workflows.addDialogEvent("completed")).toBeVisible();
    await expect(app.workflows.addDialogEvent("failed")).toBeVisible();
    await expect(
      app.workflows.addDialogEvent("code_review_assigned"),
    ).toHaveCount(0);
    await expect(
      app.workflows.addDialogOption("step:slack_notification"),
    ).toBeVisible();
    await expect(
      app.workflows.addDialogOption("step:issue_update"),
    ).toBeVisible();

    // Confirm Slack notification -> node appears and is automatically selected in SideDrawer
    await app.workflows.confirmAddOption("step:slack_notification");
    await expect(app.workflows.stepNodes).toHaveCount(2);
    await expect(app.workflows.drawer).toBeVisible();
    await app.workflows.drawer.getByLabel("Channel ID").fill("C_FLOW");
    await app.workflows.closeDrawer();

    // Add Create Pull Request step, then add branch on code_review_assigned event
    await app.workflows.addStep("create_pull_request");
    await expect(app.workflows.stepNodes).toHaveCount(3);
    await app.workflows.openAddStepDialog(2);
    await app.workflows.addDialogEvent("code_review_assigned").click();
    await expect(app.workflows.addDialogOption("step:ai_agent")).toBeVisible();
    await expect(
      app.workflows.addDialogOption("step:commit_push"),
    ).toBeVisible();
    await app.workflows.confirmAddOption("step:commit_push");
    await expect(app.workflows.stepNodes).toHaveCount(4);
    await expect(app.workflows.drawer).toBeVisible();

    // Switching workflows discards unsaved edits and closes drawer
    await app.workflows.selectWorkflow(/Other WF/);
    await expect(app.workflows.drawer).toBeHidden();
    await expect(app.workflows.stepNodes).toHaveCount(0);
    await app.workflows.selectWorkflow(/Flow Canvas WF/);
    await expect(app.workflows.stepNodes).toHaveCount(1);
    await expect(app.workflows.stepNodes.first()).toContainText("pnpm lint");
  });
});

test.describe("Tier 2 — F3 Workflows Boundary & Error Cases", () => {
  test("T2.1 canSaveWorkflow validation gates Save on invalid inputs while allowing 0-step workflows", async ({
    app,
  }) => {
    await app.boot(
      createEmptySeed({
        projects: [createProject({ id: 1 })],
        codingAgents: createCodingAgents(),
      }),
    );

    await openProjectWorkflows(app);
    const saveBtn = app.workflows.createWorkflowButton;
    await expect(saveBtn).toBeEnabled();

    await app.workflows.nameInput.fill("   ");
    await expect(saveBtn).toBeDisabled();
    await app.workflows.nameInput.fill("Valid Name");
    await expect(saveBtn).toBeEnabled();

    await app.workflows.openStartConfig();
    await app.workflows.branchTemplateInput.fill("   ");
    await expect(saveBtn).toBeDisabled();
    await app.workflows.branchTemplateInput.fill("{key}-{title}");
    await expect(saveBtn).toBeEnabled();

    // Script step requires command
    await app.workflows.addStep("script");
    await expect(saveBtn).toBeDisabled();
    await app.workflows.drawer.getByLabel("Command").fill("echo ok");
    await expect(saveBtn).toBeEnabled();

    // AI Agent step requires prompt
    await app.workflows.addStep("ai_agent");
    await expect(saveBtn).toBeDisabled();
    await app.workflows.drawer.getByLabel("Prompt").fill("Fix bug");
    await expect(saveBtn).toBeEnabled();

    // Create Pull Request with custom template cleared
    await app.workflows.addStep("create_pull_request");
    await app.workflows.drawer
      .getByLabel("Custom PR Description Template")
      .fill("");
    await expect(saveBtn).toBeDisabled();
    await app.workflows.drawer
      .getByLabel("Custom PR Description Template")
      .fill("## Summary");
    await expect(saveBtn).toBeEnabled();

    // Slack notification node requires Channel ID & Message Template
    await app.workflows.addStep("slack_notification");
    await expect(saveBtn).toBeDisabled();
    await app.workflows.drawer.getByLabel("Channel ID").fill("C99");
    await expect(saveBtn).toBeEnabled();
    await app.workflows.drawer.getByLabel("Message Template").fill("   ");
    await expect(saveBtn).toBeDisabled();
    await app.workflows.drawer.getByLabel("Message Template").fill("Done!");
    await expect(saveBtn).toBeEnabled();
  });

  test("T2.2 Switching projects mid-edit resets dirty draft, banners, and tech buttons cleanly", async ({
    app,
  }) => {
    const projA = createProject({
      id: 1,
      name: "Project A",
      path: "/Users/dev/Projects/proj-a",
      updated_at: "2026-11-28T10:05:00Z",
    });
    const projB = createProject({
      id: 2,
      name: "Project B",
      path: "/Users/dev/Projects/proj-b",
      updated_at: "2026-11-28T10:00:00Z",
    });
    const wfA = createWorkflow({
      id: 1,
      project_id: 1,
      name: "Alpha WF",
      steps: [],
    });
    const wfB = createWorkflow({
      id: 2,
      project_id: 2,
      name: "Beta WF",
      steps: [],
    });
    await app.boot(
      createEmptySeed({
        projects: [projA, projB],
        workflows: [wfA, wfB],
        techInfoByPath: {
          [projA.path]: createProjectTechnologies(),
          [projB.path]: createProjectTechnologies({ javascript: null }),
        },
      }),
    );

    await openProjectWorkflows(app, 0);
    await expect(app.workflows.heading("Project A")).toBeVisible();
    await app.workflows.openAddStartDialog();
    await expect(
      app.workflows.addDialogOption("step:js_install"),
    ).toBeVisible();
    await app.workflows.cancelAddButton.click();

    await app.workflows.saveChanges();
    await expect(app.page.getByText("Workflow saved.")).toBeVisible();

    await app.workflows.nameInput.fill("Dirty Draft A");
    await app.workflows.addStep("script");
    await app.workflows.backTo("Project A");
    await app.projectPage.backToProjects();

    await app.projects.openProject("Project B");
    await app.projectPage.openWorkflows();
    await expect(app.workflows.heading("Project B")).toBeVisible();
    await expect(app.workflows.nameInput).toHaveValue("Beta WF");
    await expect(app.page.getByText("Workflow saved.")).toHaveCount(0);
    await app.workflows.openAddStartDialog();
    await expect(app.workflows.addDialogOption("step:js_install")).toHaveCount(
      0,
    );
    await app.workflows.cancelAddButton.click();

    const state = await app.getMockState();
    expect(state.workflows.find((w) => w.id === 1).name).toBe("Alpha WF");
  });

  test("T2.3 create_project_workflow, update_project_workflow, and delete_project_workflow IPC failures", async ({
    app,
  }) => {
    await app.boot(
      createPopulatedSeed({
        workflows: [
          createWorkflow({
            id: 1,
            project_id: 1,
            name: "Existing WF",
            steps: [],
          }),
        ],
      }),
    );

    await openProjectWorkflows(app);

    // 1. Update failure
    await app.failCommand(
      "update_project_workflow",
      "Backend validation failed",
    );
    await app.workflows.saveChanges();
    await expect(app.workflows.errorBanner).toContainText(
      "Backend validation failed",
    );
    await expect(app.page.getByText("Workflow saved.")).toHaveCount(0);
    await expect(app.workflows.saveChangesButton).toBeEnabled();

    // 2. Delete failure
    await app.failCommand("delete_project_workflow", "Cannot delete workflow");
    await app.workflows.deleteWorkflow();
    await expect(app.workflows.errorBanner).toContainText(
      "Cannot delete workflow",
    );
    await expect(app.workflows.workflowButton(/Existing WF/)).toBeVisible();
    await expect(app.workflows.deleteWorkflowButton).toBeEnabled();

    // 3. Create failure
    await app.workflows.newWorkflowButton.click();
    await app.failCommand("create_project_workflow", "Duplicate name");
    await app.workflows.nameInput.fill("Bad WF");
    await app.workflows.createWorkflow();
    await expect(app.workflows.errorBanner).toContainText("Duplicate name");
    await expect(app.workflows.createWorkflowButton).toBeEnabled();
  });

  test("T2.4 insertAtCursor middle-of-text caret insertion and branch template sanitization", async ({
    app,
  }) => {
    await app.boot(
      createPopulatedSeed({
        workflows: [],
        codingAgents: createCodingAgents(),
      }),
    );

    await openProjectWorkflows(app);

    // Branch template sanitization & length cap
    await app.workflows.openStartConfig();
    await app.workflows.branchTemplateInput.fill(
      "feat//..{key}:*{title} test.lock/",
    );
    await expect(app.workflows.branchPreview).toHaveText(
      "feat/PROJ-123-add-user-login-flow-test-lock",
    );

    await app.workflows.branchTemplateInput.fill("feat/@{bad}/{key}");
    await expect(app.workflows.branchPreview).toHaveText("feat/bad/PROJ-123");

    const longPrefix = "a".repeat(260);
    await app.workflows.branchTemplateInput.fill(`${longPrefix}-{title}`);
    const previewText = (await app.workflows.branchPreview.innerText()).trim();
    expect(previewText.length).toBeLessThanOrEqual(240);

    // Blackboard context dialog on AI Agent Prompt (textarea) + unresolved warning
    await app.workflows.addStep("ai_agent");
    await app.workflows.drawer.getByLabel(/Label/).fill("Implement");
    const promptEl = app.workflows.drawer.getByLabel("Prompt");
    await promptEl.fill("Legacy {key}");
    await expect(
      app.workflows.drawer.getByTestId("unresolved-placeholder-warning"),
    ).toContainText("{key}");

    await promptEl.fill("Hello");
    await app.workflows.openAddContext();
    await expect(app.workflows.blackboardAddButton).toBeDisabled();
    await app.workflows.blackboardLeaf("task.key").click();
    await expect(app.workflows.blackboardAddButton).toBeEnabled();
    await app.workflows.blackboardAddButton.click();
    await expect(app.workflows.blackboardDialog).toBeHidden();
    await expect(promptEl).toHaveValue("Hello {task.key}");
    await expect(
      app.workflows.drawer.getByTestId("unresolved-placeholder-warning"),
    ).toHaveCount(0);

    // Blackboard context dialog on Commit & Push single-line input with prior step output
    await app.workflows.addStep("commit_push");
    const msgFormatEl = app.workflows.drawer.getByLabel(
      "Commit Message Format",
    );
    await msgFormatEl.fill("fix: {missing.path}");
    await expect(
      app.workflows.drawer.getByTestId("unresolved-placeholder-commit-message"),
    ).toContainText("{missing.path}");

    await msgFormatEl.fill("feat:");
    await app.workflows.openAddContext("add-context-commit-message");
    await app.workflows.blackboardBranch("steps.implement_1").click();
    await app.workflows.blackboardLeaf("steps.implement_1.output").click();
    await app.workflows.blackboardAddButton.click();
    await expect(msgFormatEl).toHaveValue("feat: {steps.implement_1.output}");
    await expect(
      app.workflows.drawer.getByTestId("unresolved-placeholder-commit-message"),
    ).toHaveCount(0);

    // Blackboard context dialog on Slack Message Template (includes upstream step)
    await app.workflows.addStep("slack_notification");
    const slackMsg = app.workflows.drawer.getByLabel("Message Template");
    await slackMsg.fill("Done:");
    await app.workflows.openAddContext();
    await app.workflows.blackboardBranch("steps.implement_1").click();
    await app.workflows.blackboardLeaf("steps.implement_1.name").click();
    await app.workflows.blackboardAddButton.click();
    await expect(slackMsg).toHaveValue("Done: {steps.implement_1.name}");
  });

  test("T2.5 Graceful fallbacks when codingAgents, remoteBranches, and prTemplates are empty", async ({
    app,
  }) => {
    await app.boot(
      createEmptySeed({
        projects: [createProject({ id: 1 })],
        codingAgents: [],
        remoteBranchesByProject: {},
        prTemplatesByProject: {},
      }),
    );

    await openProjectWorkflows(app);

    await app.workflows.openStartConfig();
    const baseBranchOptions = app.workflows.baseBranchSelect.locator("option");
    await expect(baseBranchOptions).toHaveCount(1);
    await expect(baseBranchOptions.first()).toHaveText(
      "Current HEAD (default)",
    );
    await app.workflows.openAddStartDialog();
    await expect(app.workflows.addDialogOption("step:js_install")).toHaveCount(
      0,
    );
    await app.workflows.cancelAddButton.click();

    // AI Agent without detected agents disables save
    await app.workflows.addStep("ai_agent");
    await expect(
      app.workflows.drawer.getByText(
        "No supported coding agents detected (e.g. Claude Code, Antigravity).",
      ),
    ).toBeVisible();
    await expect(app.workflows.createWorkflowButton).toBeDisabled();

    await app.workflows.drawer
      .getByRole("button", { name: "Remove step", exact: true })
      .click();

    // Create PR without repo templates defaults to custom template & main base branch, and disables save when no agent is detected
    await app.workflows.addStep("create_pull_request");
    await expect(
      app.workflows.drawer.getByText("No PR template found in repository"),
    ).toBeVisible();
    await expect(app.workflows.drawer.getByLabel("PR Template")).toHaveValue(
      "",
    );
    await expect(app.workflows.drawer.getByLabel("Base Branch")).toHaveValue(
      "main",
    );
    await expect(app.workflows.createWorkflowButton).toBeDisabled();

    await app.workflows.drawer
      .getByRole("button", { name: "Remove step", exact: true })
      .click();

    // Commit & Push with a static message works without any detected coding agent
    await app.workflows.addStep("commit_push");
    await app.workflows.drawer
      .getByLabel("Commit Message Format")
      .fill("chore: release {task.key}");
    await expect(app.workflows.createWorkflowButton).toBeEnabled();
  });

  test("T2.6 list_project_workflows initial failure and secondary context failure resilience", async ({
    app,
    openAppPage,
  }) => {
    // Case A: list_project_workflows fails
    await app.boot(createEmptySeed({ projects: [createProject({ id: 1 })] }), {
      beforeGoto: () => app.failCommand("list_project_workflows", "DB offline"),
    });

    await openProjectWorkflows(app);
    await expect(app.workflows.errorBanner).toContainText("DB offline");
    await expect(
      app.page.getByText("No workflows configured yet."),
    ).toBeVisible();

    // Case B: secondary context commands fail quietly (fresh page)
    const appB = await openAppPage();
    await appB.boot(createPopulatedSeed(), {
      beforeGoto: async () => {
        await appB.failCommand("detect_coding_agents", "Agent probe failed");
        await appB.failCommand("list_project_pr_templates", "PR template fail");
        await appB.failCommand("list_project_remote_branches", "Branch fail");
      },
    });

    await openProjectWorkflows(appB);
    await expect(appB.workflows.nameInput).toHaveValue(
      "Full Delivery Pipeline",
    );
    await expect(appB.workflows.errorBanner).toHaveCount(0);
  });

  test("T2.7 Antigravity coding agent step loads dynamic models, shows agent-specific modes & sandbox, and saves", async ({
    app,
  }) => {
    await app.boot(
      createEmptySeed({
        projects: [createProject({ id: 1 })],
        codingAgents: [
          { id: "claude", name: "Claude Code", path: "/usr/local/bin/claude" },
          {
            id: "antigravity",
            name: "Antigravity",
            path: "/opt/homebrew/bin/agy",
          },
        ],
      }),
    );

    await openProjectWorkflows(app);
    await app.workflows.nameInput.fill("Antigravity Pipeline");
    await app.workflows.addStep("ai_agent");

    await app.workflows.drawer
      .getByLabel("Coding Agent")
      .selectOption("antigravity");

    await expect(app.workflows.drawer.getByLabel("Effort")).toHaveCount(0);
    await expect(
      app.workflows.drawer.getByLabel(
        "Run in sandbox (terminal restrictions enabled)",
      ),
    ).toBeVisible();

    await app.workflows.drawer
      .getByLabel("Model")
      .selectOption("gemini-4-neon-high");
    await app.workflows.drawer
      .getByLabel("Permissions")
      .selectOption("accept-edits");
    await app.workflows.drawer
      .getByLabel("Run in sandbox (terminal restrictions enabled)")
      .check();
    await app.workflows.drawer.getByLabel("Prompt").fill("Implement {key}");

    await app.workflows.createWorkflow();
    await expect(app.page.getByText("Workflow saved.")).toBeVisible();

    const createCall = (await app.getCalls("create_project_workflow")).at(-1);
    const aiNode = createCall.args.nodes.find(
      (n) => n.node_type === "ai_agent",
    );
    expect(aiNode.config).toEqual({
      agent: "antigravity",
      model: "gemini-4-neon-high",
      effort: null,
      permission_mode: "accept-edits",
      sandbox: true,
      interactive: false,
      prompt: "Implement {key}",
    });
  });

  test("T2.7b Codex coding agent step shows Codex models, effort levels, permissions & sandbox, and saves", async ({
    app,
  }) => {
    await app.boot(
      createEmptySeed({
        projects: [createProject({ id: 1 })],
        codingAgents: [
          { id: "claude", name: "Claude Code", path: "/usr/local/bin/claude" },
          { id: "codex", name: "Codex", path: "/opt/homebrew/bin/codex" },
        ],
      }),
    );

    await openProjectWorkflows(app);
    await app.workflows.nameInput.fill("Codex Pipeline");
    await app.workflows.addStep("ai_agent");

    await app.workflows.drawer.getByLabel("Coding Agent").selectOption("codex");

    await expect(app.workflows.drawer.getByLabel("Effort")).toBeVisible();
    await expect(
      app.workflows.drawer.getByLabel(
        "Run in sandbox (terminal restrictions enabled)",
      ),
    ).toBeVisible();

    await app.workflows.drawer.getByLabel("Model").selectOption("gpt-6.2-sol");
    await app.workflows.drawer.getByLabel("Effort").selectOption("xhigh");
    await app.workflows.drawer.getByLabel("Permissions").selectOption("plan");
    await app.workflows.drawer
      .getByLabel("Run in sandbox (terminal restrictions enabled)")
      .check();
    await app.workflows.drawer.getByLabel("Prompt").fill("Implement {key}");

    await app.workflows.createWorkflow();
    await expect(app.page.getByText("Workflow saved.")).toBeVisible();

    const createCall = (await app.getCalls("create_project_workflow")).at(-1);
    const aiNode = createCall.args.nodes.find(
      (n) => n.node_type === "ai_agent",
    );
    expect(aiNode.config).toEqual({
      agent: "codex",
      model: "gpt-6.2-sol",
      effort: "xhigh",
      permission_mode: "plan",
      sandbox: true,
      interactive: false,
      prompt: "Implement {key}",
    });
  });

  test("T2.8 Attach issue update sub-step for Jira and GitHub projects and view failed sub-step error in drawer", async ({
    app,
  }) => {
    await app.boot(
      createEmptySeed({
        projects: [
          createProject({ id: 1, name: "Jira Project", issue_source: "jira" }),
          createProject({
            id: 2,
            name: "GitHub Project",
            path: "/Users/test/gh-repo",
            issue_source: "github",
          }),
        ],
        tasks: [
          {
            id: 101,
            project_id: 1,
            project_name: "Jira Project",
            project_path: "/Users/test/repo",
            issue_provider: "jira",
            issue_repo: null,
            issue_key: "SF-43",
            issue_summary: "Issue update sub-step",
            issue_status: "To Do",
            issue_priority: "Medium",
            issue_type: "Story",
            issue_assignee: "Alice",
            issue_description: "Desc",
            issue_url: "https://acme.atlassian.net/browse/SF-43",
            worktree_name: "SF-43-issue-update",
            worktree_path: "/Users/test/repo/.worktrees/SF-43",
            pr_url: null,
            archived_at: null,
            created_at: "2026-12-06T10:00:00Z",
            updated_at: "2026-12-06T10:00:00Z",
            has_in_progress_step: false,
          },
        ],
        stepsByTask: {
          101: [
            {
              id: 1,
              task_id: 101,
              step_key: "workflow_step_1",
              step_type: "script",
              title: "Build",
              status: "completed",
              subtitle: "pnpm build",
              logs: "Build ok\n",
              config_json: null,
              started_at: "2026-12-06T10:00:01Z",
              completed_at: "2026-12-06T10:00:05Z",
              created_at: "2026-12-06T10:00:01Z",
            },
            {
              id: 2,
              task_id: 101,
              step_key: "workflow_step_1_issue_update",
              step_type: "issue_update",
              title: "Issue → In Progress",
              status: "failed",
              subtitle: "Jira 403 Forbidden",
              logs: "Failed: Jira 403 Forbidden\n",
              config_json: JSON.stringify({
                provider: "jira",
                issue_key: "SF-43",
                status: "In Progress",
                assign_to_me: true,
                skip_if_failed: true,
                status_condition: "completed",
                parent_step_key: "workflow_step_1",
                error: "Jira 403 Forbidden",
              }),
              started_at: "2026-12-06T10:00:05Z",
              completed_at: "2026-12-06T10:00:06Z",
              created_at: "2026-12-06T10:00:05Z",
            },
          ],
        },
      }),
    );

    // 1. Jira project loads Jira statuses via list_project_issue_statuses.
    await openProjectWorkflows(app, 1);
    await app.workflows.nameInput.fill("Jira Issue Flow");
    await app.workflows.addStep("script");
    await app.workflows.drawer.getByLabel("Command").fill("pnpm build");
    await app.workflows.addStep("issue_update");
    await expect(app.workflows.stepNodes).toHaveCount(2);

    await expect(
      app.workflows.drawer
        .getByLabel("Target Status")
        .locator("option", { hasText: "In Progress" }),
    ).toBeAttached();
    await app.workflows.drawer
      .getByLabel("Target Status")
      .selectOption("In Progress");
    await app.workflows.drawer.getByLabel("Assign to me").check();
    await app.workflows.drawer.getByLabel("Skip if failed").check();
    await app.workflows.drawer
      .getByLabel("Previous Step Status Condition")
      .selectOption("completed");

    await app.workflows.createWorkflow();
    await expect(app.page.getByText("Workflow saved.")).toBeVisible();

    const jiraCall = (await app.getCalls("create_project_workflow")).at(-1);
    const jiraIssueNode = jiraCall.args.nodes.find(
      (n) => n.node_type === "issue_update",
    );
    expect(jiraIssueNode.issue_update).toEqual({
      status: "In Progress",
      assign_to_me: true,
      skip_if_failed: true,
      status_condition: "completed",
    });

    // 2. GitHub project shows planning statuses without calling list_project_issue_statuses.
    const statusCallsBeforeGh = (
      await app.getCalls("list_project_issue_statuses")
    ).length;
    await openProjectWorkflows(app, 0);
    await app.workflows.nameInput.fill("GH Issue Flow");
    await app.workflows.addStep("script");
    await app.workflows.drawer.getByLabel("Command").fill("pnpm test");
    await app.workflows.addStep("issue_update");
    const ghTargetStatus = app.workflows.drawer.getByLabel("Target Status");
    await expect(ghTargetStatus.locator("option")).toHaveText([
      "Select status...",
      "Backlog",
      "Todo",
      "In progress",
      "In review",
      "Done",
    ]);
    await ghTargetStatus.selectOption("In review");
    await app.workflows.createWorkflow();
    await expect(app.page.getByText("Workflow saved.")).toBeVisible();
    const ghCall = (await app.getCalls("create_project_workflow")).at(-1);
    const ghIssueNode = ghCall.args.nodes.find(
      (n) => n.node_type === "issue_update",
    );
    expect(ghIssueNode.issue_update).toEqual({
      status: "In review",
      assign_to_me: false,
      skip_if_failed: false,
      status_condition: "",
    });
    expect((await app.getCalls("list_project_issue_statuses")).length).toBe(
      statusCallsBeforeGh,
    );

    // 3. Viewing failed skip_if_failed issue update sub-step in the timeline drawer shows error details.
    await app.page.getByRole("button", { name: /SF-43/i }).click();
    const issueNode = app.page.getByTestId("timeline-issue-update-node");
    await expect(issueNode).toBeVisible();
    await issueNode
      .getByRole("button", { name: /Issue → In Progress/i })
      .click();
    await expect(
      app.page.getByTestId("issue-update-drawer-meta"),
    ).toBeVisible();
    await expect(
      app.page.getByTestId("issue-update-drawer-error"),
    ).toContainText("Jira 403 Forbidden");
  });

  test("T2.9 Go project detection, configuring a Makefile step, and running it in a task workflow", async ({
    app,
  }) => {
    const goProject = createProject({
      id: 1,
      name: "go-service",
      path: "/Users/dev/Projects/go-service",
    });
    const jiraIssue = createJiraIssue({
      key: "GO-42",
      summary: "Add healthcheck endpoint",
    });

    await app.boot(
      createEmptySeed({
        projects: [goProject],
        gitInfoByPath: {
          [goProject.path]: createGitInfo({ branch: "main" }),
        },
        techInfoByPath: {
          [goProject.path]: createProjectTechnologies({
            javascript: null,
            go: {
              detected: true,
              makefiles: [
                {
                  cwd: ".",
                  filename: "Makefile",
                  targets: ["build", "test"],
                },
                {
                  cwd: "services/api",
                  filename: "makefile",
                  targets: ["lint", "run"],
                },
              ],
            },
          }),
        },
        remoteBranchesByProject: { [goProject.id]: ["main"] },
        atlassianStatus: createAtlassianStatus(),
        jiraIssues: [jiraIssue],
        jiraIssueDetails: {
          [jiraIssue.key]: createJiraIssueDetail({ key: jiraIssue.key }),
        },
      }),
    );

    // 1. Go badge is shown in Projects panel
    await app.sidebar.openProjects();
    await expect(app.projects.goBadges).toHaveCount(1);
    await expect(app.projects.javascriptBadges).toHaveCount(0);

    // 2. Workflow editor detects Go Makefiles and hides JS step options
    await app.projects.openProject("go-service");
    await app.projectPage.openWorkflows();
    await expect(app.workflows.heading("go-service")).toBeVisible();
    await app.workflows.openAddStartDialog();
    await expect(app.workflows.addDialogOption("step:makefile")).toBeVisible();
    await expect(app.workflows.addDialogOption("step:js_script")).toHaveCount(
      0,
    );
    await expect(app.workflows.addDialogOption("step:js_install")).toHaveCount(
      0,
    );
    await app.workflows.cancelAddButton.click();

    await app.workflows.nameInput.fill("Go CI");
    await app.workflows.addStep("makefile");

    const drawer = app.workflows.drawer;
    await drawer.getByLabel(/Label/).fill("Run API");
    await drawer.getByLabel("Makefile").selectOption("services/api/makefile");
    await expect(drawer.getByLabel("Target", { exact: true })).toHaveValue(
      "lint",
    );
    await drawer.getByLabel("Target", { exact: true }).selectOption("run");
    await drawer.getByLabel(/Additional Arguments/).fill("PORT=8080");
    await expect(drawer.locator("code").first()).toContainText(
      "make -f makefile run PORT=8080",
    );
    await expect(drawer.locator("code").nth(1)).toContainText("services/api");

    await app.workflows.createWorkflow();
    await expect(app.page.getByText("Workflow saved.")).toBeVisible();

    const createWfCalls = await app.getCalls("create_project_workflow");
    expect(createWfCalls).toHaveLength(1);
    const createdStepNodes = createWfCalls[0].args.nodes.filter(
      (n) => n.node_type !== "start" && n.node_type !== "end",
    );
    expect(createdStepNodes).toHaveLength(1);
    expect(createdStepNodes[0]).toMatchObject({
      node_type: "makefile",
      label: "Run API",
      makefile_config: {
        makefile_path: "services/api/makefile",
        target: "run",
        args: "PORT=8080",
      },
    });

    // 3. Create a task using the Go workflow and inspect Makefile step execution + logs
    await app.sidebar.openNewTask();
    await app.createTaskDialog.selectIssue("GO-42");
    await app.createTaskDialog.next();
    await expect(app.createTaskDialog.workflowSelect).toHaveValue("1");
    await expect(app.createTaskDialog.root.getByText("Run API")).toBeVisible();
    await app.createTaskDialog.submit();

    await expect(app.timeline.heading).toBeVisible();
    const stepCard = app.timeline.stepCard("Run API");
    await expect(stepCard).toContainText("Pending");

    const state = await app.getMockState();
    const createdTask = state.tasks[0];
    const mkTaskStep = state.stepsByTask[createdTask.id].find(
      (s) => s.step_key === "workflow_step_1",
    );
    expect(mkTaskStep.step_type).toBe("makefile");

    await app.emitEvent("task-step-log", {
      task_id: createdTask.id,
      step_key: "workflow_step_1",
      chunk: "go run ./cmd/api PORT=8080\nListening on :8080\n",
    });
    await app.emitEvent("task-step-updated", {
      task_id: createdTask.id,
      step: {
        ...mkTaskStep,
        status: "completed",
        started_at: "2026-12-08T10:00:00Z",
        completed_at: "2026-12-08T10:00:05Z",
      },
    });

    await expect(stepCard).toContainText("Completed");
    await app.timeline.openStepLogs("Run API");
    await expect(app.drawer.logs.root).toBeVisible();
    await expect(app.drawer.logs.output).toContainText("Listening on :8080");
  });

  test("T2.10 Adding, configuring, and saving a standalone issue_update step in the unified graph", async ({
    app,
  }) => {
    const jiraProject = createProject({
      id: 1,
      name: "jira-standalone",
      path: "/Users/dev/Projects/jira-standalone",
      issue_source: "jira",
    });

    await app.boot(
      createEmptySeed({
        projects: [jiraProject],
        codingAgents: createCodingAgents(),
        gitInfoByPath: {
          [jiraProject.path]: createGitInfo({ branch: "main" }),
        },
        issueStatusesByProject: {
          [jiraProject.id]: ["To Do", "In Progress", "In Review", "Done"],
        },
        atlassianStatus: createAtlassianStatus(),
      }),
    );

    await openProjectWorkflows(app, 0);
    await app.workflows.nameInput.fill("Standalone Issue Flow");

    // 1. Add Create PR step and verify standalone issue_update is available for unified event branches.
    await app.workflows.addStep("create_pull_request");
    await app.workflows.openAddStepDialog(0);
    await app.workflows.addDialogEvent("merged").click();
    await expect(
      app.workflows.addDialogOption("step:issue_update"),
    ).toBeVisible();
    await app.workflows.cancelAddButton.click();

    // 2. Add standalone issue_update node, configure it, and save.
    await app.workflows.addStep("issue_update");
    await expect(app.workflows.stepNodes).toHaveCount(2);

    const drawer = app.workflows.drawer;
    await drawer.getByLabel(/Label/).fill("Move Jira to In Review");
    await drawer.getByLabel("Target Status").selectOption("In Review");
    await drawer
      .getByLabel("Previous Step Status Condition")
      .selectOption("completed");
    await drawer.getByLabel("Assign to me").check();
    await drawer.getByLabel("Skip if failed").check();

    await app.workflows.createWorkflow();
    await expect(app.workflows.savedBanner).toBeVisible();

    const saveCall = (await app.getCalls("create_project_workflow")).at(-1);
    const savedStepNodes = saveCall.args.nodes.filter(
      (n) => n.node_type !== "start" && n.node_type !== "end",
    );
    expect(savedStepNodes).toHaveLength(2);
    expect(savedStepNodes[1]).toMatchObject({
      node_type: "issue_update",
      label: "Move Jira to In Review",
      issue_update: {
        status: "In Review",
        assign_to_me: true,
        skip_if_failed: true,
        status_condition: "completed",
      },
    });
  });

  test("T2.11 Blackboard example preview dialog renders Markdown examples and disables empty keys with tooltip", async ({
    app,
  }) => {
    const project = createProject({ id: 1, name: "klingkrunk" });
    await app.boot(
      createEmptySeed({
        projects: [project],
        codingAgents: createCodingAgents(),
        gitInfoByPath: {
          [project.path]: createGitInfo({ branch: "main" }),
        },
        blackboardExamplesByProject: {
          1: {
            "task.key": ["SF-101", "SF-100"],
            "task.description": [
              "### Fix timeout\n\nHandle **retry** in `client.rs`",
              "- Add E2E check\n- Update docs",
              "Third recent description",
            ],
          },
        },
      }),
    );

    await openProjectWorkflows(app);
    await app.workflows.addStep("ai_agent");
    await app.workflows.openAddContext();

    const calls = await app.getCalls("list_project_blackboard_examples");
    expect(calls).toHaveLength(1);
    expect(calls[0].args).toEqual({ projectId: 1 });

    // Key with no examples has a disabled spectacle button and shows an explanatory tooltip
    const missingPreviewBtn =
      app.workflows.blackboardPreviewButton("workflow.pr_url");
    await expect(missingPreviewBtn).toBeDisabled();
    await app.workflows
      .blackboardPreviewTooltipWrapper("workflow.pr_url")
      .hover();
    await expect(
      app.workflows.blackboardPreviewTooltip("workflow.pr_url"),
    ).toContainText("No example exists from recent workflow executions.");

    // Key with examples opens the secondary Markdown preview dialog
    const descPreviewBtn =
      app.workflows.blackboardPreviewButton("task.description");
    await expect(descPreviewBtn).toBeEnabled();
    await descPreviewBtn.click();

    await expect(app.workflows.blackboardExamplesDialog).toBeVisible();
    await expect(
      app.workflows.blackboardExamplesDialog.getByTestId(
        "blackboard-examples-key",
      ),
    ).toContainText("{task.description}");
    await expect(
      app.workflows.blackboardExampleItem(0).locator("h3"),
    ).toHaveText("Fix timeout");
    await expect(
      app.workflows.blackboardExampleItem(0).locator("strong"),
    ).toHaveText("retry");
    await expect(
      app.workflows.blackboardExampleItem(0).locator("code"),
    ).toHaveText("client.rs");
    await expect(
      app.workflows.blackboardExampleItem(1).locator("ul li"),
    ).toHaveCount(2);
    await expect(app.workflows.blackboardExampleItem(2)).toContainText(
      "Third recent description",
    );

    await app.workflows.blackboardExamplesCloseButton.click();
    await expect(app.workflows.blackboardExamplesDialog).toBeHidden();
    await expect(app.workflows.blackboardDialog).toBeVisible();

    // Placeholder selection remains functional
    await app.workflows.blackboardLeaf("task.key").click();
    await app.workflows.blackboardAddButton.click();
    await expect(app.workflows.drawer.getByLabel("Prompt")).toHaveValue(
      "{task.key}",
    );
  });
});

test.describe("Tier 3 — Unified Graph Branches, Loop Groups & Validation", () => {
  test("T3.1 Multi-branch authoring on the same event and multiple user-defined end nodes", async ({
    app,
  }) => {
    const project = createProject({
      id: 1,
      name: "klingkrunk",
      github_connector_id: "gh-1",
      slack_connector_id: "slack-1",
    });
    await app.boot(
      createEmptySeed({
        projects: [project],
        codingAgents: createCodingAgents(),
        gitInfoByPath: {
          [project.path]: createGitInfo({ branch: "main" }),
        },
      }),
    );

    await openProjectWorkflows(app);
    await app.workflows.nameInput.fill("Multi-Branch Delivery");

    // Root AI Agent node
    await app.workflows.addStep("ai_agent");
    await app.workflows.drawer.getByLabel(/Label/).fill("Implement Changes");
    await app.workflows.drawer
      .getByLabel("Prompt")
      .fill("Implement {task.key}");

    // Two parallel branches from the SAME `code_modified` event
    await app.workflows.addBranchFromStep(0, {
      event: "code_modified",
      stepType: "script",
      mode: "parallel",
    });
    await app.workflows.drawer.getByLabel("Command").fill("pnpm test");

    await app.workflows.addBranchFromStep(0, {
      event: "code_modified",
      stepType: "slack_notification",
      mode: "parallel",
    });
    await app.workflows.drawer.getByLabel("Channel ID").fill("C-MODIFIED");

    // Separate `not_modified` branch terminating at a dedicated user-defined End node
    await app.workflows.addBranchFromStep(0, {
      event: "not_modified",
      endLabel: "No Changes Needed",
    });

    await expect(app.workflows.stepNodes).toHaveCount(3);
    await expect(app.workflows.endNodes).toHaveCount(2);
    await expect(app.workflows.endNodes.nth(1)).toContainText(
      "No Changes Needed",
    );

    // Edit primary End node label
    await app.workflows.openEndConfig(0);
    await app.workflows.drawer
      .getByTestId("end-node-label-input")
      .fill("Shipped");
    await expect(app.workflows.endNodes.first()).toContainText("Shipped");

    await app.workflows.createWorkflow();
    await expect(app.workflows.savedBanner).toBeVisible();

    const createCall = (await app.getCalls("create_project_workflow")).at(-1);
    const { nodes, edges } = createCall.args;
    const endNodes = nodes.filter((n) => n.node_type === "end");
    expect(endNodes).toHaveLength(2);
    expect(endNodes.map((n) => n.label)).toEqual([
      "Shipped",
      "No Changes Needed",
    ]);

    const aiNode = nodes.find((n) => n.node_type === "ai_agent");
    const codeModifiedEdges = edges.filter(
      (e) =>
        e.source_node_key === aiNode.node_key && e.event === "code_modified",
    );
    expect(codeModifiedEdges).toHaveLength(2);
    expect(
      edges.some(
        (e) =>
          e.source_node_key === aiNode.node_key && e.event === "not_modified",
      ),
    ).toBe(true);
  });

  test("T3.2 Bounded loop group container, iteration limit validation, loop-back and exit edge wiring", async ({
    app,
  }) => {
    await app.boot(
      createEmptySeed({
        projects: [createProject({ id: 1, name: "klingkrunk" })],
        codingAgents: createCodingAgents(),
      }),
    );

    await openProjectWorkflows(app);
    await app.workflows.nameInput.fill("Retry Loop Flow");

    await app.workflows.addStep("script");
    await app.workflows.drawer.getByLabel(/Label/).fill("Run Tests");
    await app.workflows.drawer.getByLabel("Command").fill("pnpm test");

    await app.workflows.addBranchFromStep(0, {
      event: "failed",
      stepType: "ai_agent",
      mode: "parallel",
    });
    await app.workflows.drawer.getByLabel(/Label/).fill("Fix Failures");
    await app.workflows.drawer.getByLabel("Prompt").fill("Fix failing tests");

    // Create a loop group from Run Tests (entry node)
    await app.workflows.openStepConfig(0);
    await app.workflows.drawer
      .getByTestId("create-loop-group-from-node")
      .click();
    await expect(app.workflows.loopGroupNodes).toHaveCount(1);

    // Include Fix Failures in the loop group and test iteration limit validation
    await app.workflows.drawer
      .getByTestId("loop-group-label-input")
      .fill("Test Repair Loop");
    await app.workflows.drawer.getByTestId("loop-group-member-step_2").check();

    const limitInput = app.workflows.drawer.getByTestId(
      "loop-group-limit-input",
    );
    await limitInput.fill("-2");
    await expect(
      app.workflows.drawer.getByTestId("loop-group-limit-error"),
    ).toBeVisible();
    await expect(app.workflows.createWorkflowButton).toBeDisabled();

    await limitInput.fill("5");
    await expect(
      app.workflows.drawer.getByTestId("loop-group-limit-error"),
    ).toHaveCount(0);

    // Wire loop-back edge (Fix Failures --completed--> Run Tests) and verify exit edge to End
    await app.workflows.drawer
      .getByTestId("loop-back-source-select")
      .selectOption("step_2");
    await app.workflows.drawer
      .getByTestId("loop-back-event-select")
      .selectOption("completed");
    await app.workflows.drawer.getByTestId("loop-group-add-loopback").click();

    await app.workflows.drawer
      .getByTestId("loop-exit-source-select")
      .selectOption("step_1");
    await app.workflows.drawer
      .getByTestId("loop-exit-event-select")
      .selectOption("completed");
    await app.workflows.drawer
      .getByTestId("loop-exit-target-select")
      .selectOption("end");
    await app.workflows.drawer.getByTestId("loop-group-add-exit").click();

    await expect(app.workflows.createWorkflowButton).toBeEnabled();
    await app.workflows.createWorkflow();
    await expect(app.workflows.savedBanner).toBeVisible();

    const createCall = (await app.getCalls("create_project_workflow")).at(-1);
    const { nodes, edges, loopGroups } = createCall.args;
    expect(loopGroups).toHaveLength(1);
    expect(loopGroups[0]).toMatchObject({
      label: "Test Repair Loop",
      iteration_limit: 5,
      entry_node_key: "step_1",
    });
    const memberKeys = nodes
      .filter((n) => n.loop_group_key === loopGroups[0].group_key)
      .map((n) => n.node_key);
    expect(memberKeys).toEqual(["step_1", "step_2"]);
    expect(edges).toContainEqual({
      source_node_key: "step_2",
      event: "completed",
      target_node_key: "step_1",
    });
  });

  test("T3.3 Validation feedback for missing end nodes, invalid events, and invalid loop groups", async ({
    app,
  }) => {
    const invalidEventWorkflow = createWorkflow({
      id: 1,
      project_id: 1,
      name: "Broken Event Graph",
      is_default: true,
      nodes: [
        {
          id: 101,
          workflow_id: 1,
          node_key: "start",
          node_type: "start",
          label: null,
          command: "",
          loop_group_key: null,
          start_config: {},
          end_config: null,
        },
        {
          id: 102,
          workflow_id: 1,
          node_key: "step_1",
          node_type: "script",
          label: "Build",
          command: "pnpm build",
          loop_group_key: null,
        },
        {
          id: 103,
          workflow_id: 1,
          node_key: "end",
          node_type: "end",
          label: "Done",
          command: "",
          loop_group_key: null,
          end_config: {},
        },
      ],
      edges: [
        {
          id: 201,
          workflow_id: 1,
          source_node_key: "start",
          event: "completed",
          target_node_key: "step_1",
          edge_order: 1,
        },
        {
          id: 202,
          workflow_id: 1,
          source_node_key: "step_1",
          event: "pr_conflict",
          target_node_key: "end",
          edge_order: 2,
        },
      ],
      loop_groups: [],
    });

    await app.boot(
      createEmptySeed({
        projects: [createProject({ id: 1, name: "klingkrunk" })],
        workflows: [invalidEventWorkflow],
      }),
    );

    await openProjectWorkflows(app);

    // 1. Invalid event on source node shows validation alert and blocks save
    await expect(app.workflows.validationError).toBeVisible();
    await expect(app.workflows.validationError).toContainText(/event/i);
    await expect(app.workflows.saveChangesButton).toBeDisabled();

    // Fix invalid edge event -> validation clears
    await app.workflows.openStepConfig(0);
    await app.workflows.drawer
      .getByLabel("Edge event")
      .selectOption("completed");
    await expect(app.workflows.validationError).toHaveCount(0);
    await expect(app.workflows.saveChangesButton).toBeEnabled();

    // 2. Removing the only End node shows validation error and blocks save
    await app.workflows.openEndConfig(0);
    await app.workflows.drawer.getByTestId("remove-end-node-button").click();
    await expect(app.workflows.validationError).toBeVisible();
    await expect(app.workflows.validationError).toContainText(/end node/i);
    await expect(app.workflows.saveChangesButton).toBeDisabled();

    // Re-add an End node from step_1 -> validation clears
    await app.workflows.addBranchFromStep(0, {
      event: "completed",
      endLabel: "Done",
    });
    await expect(app.workflows.validationError).toHaveCount(0);

    // 3. Creating an empty loop group shows validation feedback for invalid loop group
    await app.workflows.newLoopGroupButton.click();
    await expect(app.workflows.validationError).toBeVisible();
    await expect(app.workflows.validationError).toContainText(/loop group/i);
    await expect(app.workflows.saveChangesButton).toBeDisabled();
  });

  test("T3.4 Hover/focus + event menus, friendly event labels, and defaultEvent preselection with raw persisted keys", async ({
    app,
  }) => {
    await app.boot(
      createEmptySeed({
        projects: [
          createProject({
            id: 1,
            name: "klingkrunk",
            github_connector_id: "gh-1",
          }),
        ],
        codingAgents: createCodingAgents(),
      }),
    );

    await openProjectWorkflows(app);
    await app.workflows.nameInput.fill("Friendly Menu Flow");

    // '+' button on start node is hidden until hover, keyboard focus, or open menu
    await expect(app.workflows.addStartButton).toHaveCSS("opacity", "0");
    await app.workflows.startNode.hover();
    await expect(app.workflows.addStartButton).toHaveCSS("opacity", "1");

    // Moving pointer away hides '+' again
    await app.workflows.heading("klingkrunk").hover();
    await expect(app.workflows.addStartButton).toHaveCSS("opacity", "0");

    // Keyboard focus reveals '+'
    await app.workflows.nodeButton(app.workflows.startNode).focus();
    await expect(app.workflows.addStartButton).toHaveCSS("opacity", "1");
    await app.page.keyboard.press("Tab");
    await expect(app.workflows.addStartButton).toBeFocused();
    await expect(app.workflows.addStartButton).toHaveCSS("opacity", "1");

    // Clicking '+' opens event menu with only allowed start events and keeps '+' visible while open
    await app.workflows.addStartButton.click();
    await expect(app.workflows.nodeEventMenu).toBeVisible();
    await app.workflows.heading("klingkrunk").hover();
    await expect(app.workflows.addStartButton).toHaveCSS("opacity", "1");
    await expect(app.workflows.nodeEventMenu.getByRole("menuitem")).toHaveCount(
      1,
    );
    await expect(
      app.workflows.nodeEventMenu.getByRole("menuitem", { name: "Completed" }),
    ).toBeVisible();

    // Selecting Completed opens AddWorkflowNodeDialog with 'completed' preselected
    await app.workflows.nodeEventMenuItem("completed").click();
    await expect(app.workflows.addDialog).toBeVisible();
    await expect(app.workflows.addDialogEvent("completed")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(app.workflows.addDialogEvent("completed")).toContainText(
      "Completed",
    );
    await app.workflows.confirmAddOption("step:create_pull_request");
    await expect(app.workflows.stepNodes).toHaveCount(1);

    // StartNodeConfig shows friendly event label
    await app.workflows.openStartConfig();
    await expect(
      app.workflows.drawer.getByTestId("start-outgoing-edges-section"),
    ).toContainText("Completed");
    await app.workflows.closeDrawer();

    // Step node '+' is hidden when unhovered and revealed on hover
    await app.workflows.heading("klingkrunk").hover();
    await expect(app.workflows.addStepButtons.first()).toHaveCSS(
      "opacity",
      "0",
    );
    await app.workflows.openAddStepMenu(0);
    await expect(app.workflows.nodeEventMenu).toBeVisible();
    await expect(app.workflows.nodeEventMenu.getByRole("menuitem")).toHaveCount(
      7,
    );
    await expect(
      app.workflows.nodeEventMenu.getByRole("menuitem", { name: "PR Merged" }),
    ).toBeVisible();
    await expect(
      app.workflows.nodeEventMenu.getByRole("menuitem", {
        name: "PR Ready for Review",
      }),
    ).toBeVisible();
    await expect(
      app.workflows.nodeEventMenu.getByRole("menuitem", {
        name: "Code Modified",
      }),
    ).toHaveCount(0);

    // Clicking 'PR Merged' preselects 'merged' in AddWorkflowNodeDialog
    await app.workflows.nodeEventMenuItem("merged").click();
    await expect(app.workflows.addDialog).toBeVisible();
    await expect(app.workflows.addDialogEvent("merged")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(app.workflows.addDialog).toContainText("PR Merged");
    await app.workflows.confirmAddOption("step:script");
    await app.workflows.drawer.getByLabel("Command").fill("echo merged");

    // Edge pills and WorkflowStepConfig display friendly labels while keeping raw option values
    await expect(app.workflows.edgeLabelByEvent("merged")).toContainText(
      "PR Merged",
    );
    await app.workflows.openStepConfig(0);
    await expect(
      app.workflows.drawer.getByTestId("node-outgoing-edges-section"),
    ).toContainText("PR Merged");

    // Persisted IPC payload keeps raw event keys unchanged
    await app.workflows.createWorkflow();
    await expect(app.workflows.savedBanner).toBeVisible();
    const createCall = (await app.getCalls("create_project_workflow")).at(-1);
    expect(createCall.args.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ event: "completed" }),
        expect.objectContaining({ event: "merged" }),
      ]),
    );
  });

  test("T3.5 Edge context menu confirms cascading edge removal while retaining shared downstream nodes", async ({
    app,
  }) => {
    await app.boot(
      createEmptySeed({
        projects: [
          createProject({
            id: 1,
            name: "klingkrunk",
            slack_connector_id: "slack-1",
          }),
        ],
        codingAgents: createCodingAgents(),
      }),
    );

    await openProjectWorkflows(app);
    await app.workflows.nameInput.fill("Cascade Edge Removal");

    // start -> AI Agent (step 0) -> end
    await app.workflows.addStep("ai_agent");
    await app.workflows.drawer.getByLabel(/Label/).fill("Implement");
    await app.workflows.drawer.getByLabel("Prompt").fill("Implement task");

    // step 0 --completed--> Shared Check (step 1) -> end
    await app.workflows.addBranchFromStep(0, {
      event: "completed",
      stepType: "script",
      mode: "insert",
    });
    await app.workflows.drawer.getByLabel(/Label/).fill("Shared Check");
    await app.workflows.drawer.getByLabel("Command").fill("pnpm check");

    // step 0 --failed--> Unshared Fix (step 2)
    await app.workflows.addBranchFromStep(0, {
      event: "failed",
      stepType: "script",
      mode: "parallel",
    });
    await app.workflows.drawer.getByLabel(/Label/).fill("Unshared Fix");
    await app.workflows.drawer.getByLabel("Command").fill("pnpm lint --fix");

    // step 2 --completed--> Unshared Notify (step 3)
    await app.workflows.addBranchFromStep(2, {
      event: "completed",
      stepType: "slack_notification",
      mode: "parallel",
    });
    await app.workflows.drawer.getByLabel("Channel ID").fill("C-FAIL");

    // Also connect step 2 --failed--> existing Shared Check (step_2) so Shared Check has 2 incoming paths
    await app.workflows.addBranchFromStep(2, {
      event: "failed",
      existingNodeKey: "step_2",
    });
    await app.workflows.closeDrawer();

    await expect(app.workflows.stepNodes).toHaveCount(4);

    // Click the 'failed' edge from Implement -> Unshared Fix
    const failedEdgePill = app.workflows.edgeLabels
      .filter({ hasText: "Failed" })
      .first();
    await failedEdgePill.click();

    // Context menu has only a Delete action
    await expect(app.workflows.edgeContextMenu).toBeVisible();
    await expect(
      app.workflows.edgeContextMenu.getByRole("menuitem"),
    ).toHaveCount(1);
    await expect(app.workflows.edgeDeleteAction).toHaveText("Delete");

    // Clicking Delete opens confirmation Dialog.svelte listing unshared downstream nodes
    await app.workflows.edgeDeleteAction.click();
    await expect(app.workflows.deleteEdgeDialog).toBeVisible();
    await expect(app.workflows.deleteEdgeRemovedNodes).toContainText(
      "Unshared Fix",
    );
    await expect(app.workflows.deleteEdgeRemovedNodes).toContainText(
      "Slack Notification",
    );
    await expect(app.workflows.deleteEdgeRemovedNodes).not.toContainText(
      "Shared Check",
    );

    // Cancelling leaves graph completely unchanged
    await app.workflows.cancelDeleteEdgeButton.click();
    await expect(app.workflows.deleteEdgeDialog).toBeHidden();
    await expect(app.workflows.stepNodes).toHaveCount(4);

    // Confirming deletes the edge and unshared nodes while keeping Shared Check
    await failedEdgePill.click();
    await app.workflows.edgeDeleteAction.click();
    await app.workflows.confirmDeleteEdgeButton.click();

    await expect(app.workflows.deleteEdgeDialog).toBeHidden();
    await expect(app.workflows.stepNodes).toHaveCount(2);
    await expect(app.workflows.stepNodes.nth(0)).toContainText("Implement");
    await expect(app.workflows.stepNodes.nth(1)).toContainText("Shared Check");

    await app.workflows.createWorkflow();
    await expect(app.workflows.savedBanner).toBeVisible();
    const createCall = (await app.getCalls("create_project_workflow")).at(-1);
    expect(
      createCall.args.nodes
        .filter((n) => n.node_type !== "start" && n.node_type !== "end")
        .map((n) => n.label),
    ).toEqual(["Implement", "Shared Check"]);
  });

  test("T3.6 Highlight incoming edges on step/end node selection, keep direct edge highlight, and reset on deselection", async ({
    app,
  }) => {
    const workflow = createWorkflow({
      id: 1,
      project_id: 1,
      name: "Edge Highlight Flow",
      is_default: true,
      nodes: [
        {
          id: 101,
          workflow_id: 1,
          node_key: "start",
          node_type: "start",
          label: "Start",
          command: "",
          loop_group_key: null,
          start_config: {},
          end_config: null,
        },
        {
          id: 102,
          workflow_id: 1,
          node_key: "step_1",
          node_type: "script",
          label: "Run Tests",
          command: "pnpm test",
          loop_group_key: "loop_1",
        },
        {
          id: 103,
          workflow_id: 1,
          node_key: "step_2",
          node_type: "ai_agent",
          label: "Fix Failures",
          command: "",
          loop_group_key: "loop_1",
          config: { agent: "claude", prompt: "Fix failing tests" },
        },
        {
          id: 104,
          workflow_id: 1,
          node_key: "end",
          node_type: "end",
          label: "Done",
          command: "",
          loop_group_key: null,
          end_config: {},
        },
      ],
      edges: [
        {
          id: 201,
          workflow_id: 1,
          source_node_key: "start",
          event: "completed",
          target_node_key: "step_1",
          edge_order: 1,
        },
        {
          id: 202,
          workflow_id: 1,
          source_node_key: "step_1",
          event: "failed",
          target_node_key: "step_2",
          edge_order: 2,
        },
        {
          id: 203,
          workflow_id: 1,
          source_node_key: "step_2",
          event: "completed",
          target_node_key: "step_1",
          edge_order: 3,
        },
        {
          id: 204,
          workflow_id: 1,
          source_node_key: "step_1",
          event: "completed",
          target_node_key: "end",
          edge_order: 4,
        },
      ],
      loop_groups: [
        {
          id: 301,
          workflow_id: 1,
          group_key: "loop_1",
          label: "Retry Loop",
          iteration_limit: 3,
          entry_node_key: "step_1",
        },
      ],
    });

    await app.boot(
      createEmptySeed({
        projects: [createProject({ id: 1, name: "klingkrunk" })],
        workflows: [workflow],
      }),
    );

    await openProjectWorkflows(app);
    await expect(app.workflows.edgeLabels).toHaveCount(4);
    await expect(app.workflows.edgePaths).toHaveCount(4);
    await expect(app.workflows.highlightedEdgeLabels()).toHaveCount(0);
    await expect(app.workflows.highlightedEdgePaths()).toHaveCount(0);

    const defaultStroke = await app.workflows.edgePaths
      .first()
      .locator(".svelte-flow__edge-path")
      .evaluate(
        (el) => el.ownerDocument.defaultView.getComputedStyle(el).stroke,
      );

    // 1. Selecting step_1 highlights both incoming edges (start->step_1 and loop-back step_2->step_1)
    await app.workflows.openStepConfig(0);
    await expect(app.workflows.highlightedEdgeLabels()).toHaveCount(2);
    await expect(app.workflows.highlightedEdgePaths()).toHaveCount(2);
    await expect(app.workflows.edgeLabelFor("start", "step_1")).toHaveAttribute(
      "data-edge-highlighted",
      "true",
    );
    const loopBackLabel = app.workflows.edgeLabelFor("step_2", "step_1");
    await expect(loopBackLabel).toHaveAttribute(
      "data-edge-highlighted",
      "true",
    );
    await expect(loopBackLabel).toContainText("↺ Completed");

    await expect(
      app.workflows
        .highlightedEdgePaths()
        .first()
        .locator(".svelte-flow__edge-path"),
    ).not.toHaveCSS("stroke", defaultStroke);

    // 2. Selecting end node clears step_1 highlights and highlights incoming exit edge
    await app.workflows.openEndConfig(0);
    await expect(app.workflows.highlightedEdgeLabels()).toHaveCount(1);
    await expect(app.workflows.highlightedEdgePaths()).toHaveCount(1);
    await expect(
      app.workflows.edgeLabelFor("start", "step_1"),
    ).not.toHaveAttribute("data-edge-highlighted", "true");
    const exitLabel = app.workflows.edgeLabelFor("step_1", "end");
    await expect(exitLabel).toHaveAttribute("data-edge-highlighted", "true");
    await expect(exitLabel).toContainText("↪ Completed");

    // 3. Direct edge label selection highlights only that edge
    const failedLabel = app.workflows.edgeLabelFor("step_1", "step_2");
    await failedLabel.click();
    await expect(app.workflows.highlightedEdgeLabels()).toHaveCount(1);
    await expect(app.workflows.highlightedEdgePaths()).toHaveCount(1);
    await expect(failedLabel).toHaveAttribute("data-edge-highlighted", "true");
    await expect(failedLabel).toHaveAttribute("data-edge-selected", "true");

    // 4. Deselecting clears all edge highlights
    await app.workflows.closeDrawer();
    await expect(app.workflows.highlightedEdgeLabels()).toHaveCount(0);
    await expect(app.workflows.highlightedEdgePaths()).toHaveCount(0);

    // 5. Hovering a node highlights both incoming and outgoing connected edges while keeping all labels visible
    await app.workflows.stepNodes.nth(1).hover();
    await expect(app.workflows.edgeLabels).toHaveCount(4);
    await expect(app.workflows.highlightedEdgeLabels()).toHaveCount(2);
    await expect(app.workflows.highlightedEdgePaths()).toHaveCount(2);
    await expect(
      app.workflows.edgeLabelFor("step_1", "step_2"),
    ).toHaveAttribute("data-edge-hovered", "true");
    await expect(
      app.workflows.edgeLabelFor("step_2", "step_1"),
    ).toHaveAttribute("data-edge-hovered", "true");

    // 6. Hovering an edge label highlights that edge and leaving clears the hover highlight
    await app.workflows.edgeLabelFor("step_1", "end").hover();
    await expect(app.workflows.highlightedEdgeLabels()).toHaveCount(1);
    await expect(app.workflows.highlightedEdgePaths()).toHaveCount(1);
    await expect(app.workflows.edgeLabelFor("step_1", "end")).toHaveAttribute(
      "data-edge-hovered",
      "true",
    );

    await app.workflows.canvas.locator(".svelte-flow__controls").hover();
    await expect(app.workflows.highlightedEdgeLabels()).toHaveCount(0);
    await expect(app.workflows.highlightedEdgePaths()).toHaveCount(0);

    // 7. Loop-back edge routes around member nodes with rounded corners without overlapping step cards
    const loopEdgePathD = await app.workflows.canvas
      .locator(
        '[data-testid="workflow-edge-path"][data-edge-source="node:step_2"][data-edge-target="node:step_1"] .svelte-flow__edge-path',
      )
      .first()
      .getAttribute("d");
    expect(loopEdgePathD).toMatch(/^M /);
    expect(loopEdgePathD).toContain(" Q ");

    const loopLabelBox = await loopBackLabel.boundingBox();
    const step1Box = await app.workflows.stepNodes.nth(0).boundingBox();
    const step2Box = await app.workflows.stepNodes.nth(1).boundingBox();
    expect(loopLabelBox).toBeTruthy();
    expect(step1Box).toBeTruthy();
    expect(step2Box).toBeTruthy();
    const loopCenterX = loopLabelBox.x + loopLabelBox.width / 2;
    const loopCenterY = loopLabelBox.y + loopLabelBox.height / 2;
    for (const box of [step1Box, step2Box]) {
      const overlaps =
        loopCenterX >= box.x &&
        loopCenterX <= box.x + box.width &&
        loopCenterY >= box.y &&
        loopCenterY <= box.y + box.height;
      expect(overlaps).toBe(false);
    }
  });
});
