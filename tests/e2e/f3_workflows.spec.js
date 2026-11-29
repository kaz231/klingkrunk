import {
  createCodingAgents,
  createEmptySeed,
  createGitInfo,
  createPopulatedSeed,
  createProject,
  createProjectTechnologies,
  createWorkflow,
  expect,
  installSandboxDistRoute,
  test,
} from "./helpers/fixtures.js";
import {
  clearCalls,
  failCommand,
  getCalls,
  getMockState,
  installTauriMock,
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

async function openProjectWorkflows(page, projectIndex = 0) {
  await page
    .locator("aside[aria-label='Task sidebar']")
    .getByRole("button", { name: /^Projects/ })
    .click();
  await page
    .getByRole("button", { name: "Workflows", exact: true })
    .nth(projectIndex)
    .click();
  await expect(
    page.getByRole("heading", { level: 1, name: /— Workflows$/ }),
  ).toBeVisible();
}

test.describe("Tier 1 — F3 Workflows Builder Core Flows", () => {
  test("T1.1 Auto-draft empty state, branch placeholder chips, base branch, and workflow creation", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    const project = createProject({ id: 1, name: "klingkrunk" });
    await installTauriMock(
      page,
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
    await page.goto("/");

    await openProjectWorkflows(page);

    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "klingkrunk — Workflows",
      }),
    ).toBeVisible();
    await expect(page.getByText("Saved Workflows (0)")).toBeVisible();
    await expect(page.getByText("Unsaved draft")).toBeVisible();
    await expect(page.getByLabel("Workflow Name")).toHaveValue(
      "Default Workflow",
    );
    await expect(page.getByLabel("Default for this project")).toBeChecked();
    await expect(
      page.getByRole("button", { name: "Delete Workflow" }),
    ).toHaveCount(0);

    // Wait for remote branches to populate
    const baseBranchSelect = page.getByLabel(/Base Branch/);
    await expect(
      baseBranchSelect.locator("option[value='develop']"),
    ).toHaveCount(1);

    await page.getByLabel("Workflow Name").fill("Feature Flow");
    await page.getByLabel("Branch Naming Template").fill("feat/{key}");
    await page.getByRole("button", { name: "{ai-title}", exact: true }).click();
    await expect(page.getByLabel("Branch Naming Template")).toHaveValue(
      "feat/{key}-{ai-title}",
    );
    await expect(
      page.getByText("feat/PROJ-123-implement-user-login-flow"),
    ).toBeVisible();

    await baseBranchSelect.selectOption("develop");
    await page.getByRole("button", { name: "Add Script Step" }).click();
    const step1Card = page.locator("ol > li").nth(1);
    await step1Card.getByLabel("Command").fill("pnpm test");

    await page.getByRole("button", { name: "Create Workflow" }).click();

    await expect(page.getByText("Workflow saved.")).toBeVisible();
    await expect(page.getByText("Saved Workflows (1)")).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Feature Flow.*Default/ }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Delete Workflow" }),
    ).toBeVisible();

    const createCalls = await getCalls(page, "create_project_workflow");
    expect(createCalls).toHaveLength(1);
    expect(createCalls[0].args).toMatchObject({
      projectId: 1,
      name: "Feature Flow",
      isDefault: true,
      branchTemplate: "feat/{key}-{ai-title}",
      baseBranch: "develop",
    });
    expect(createCalls[0].args.steps).toHaveLength(1);
    expect(errors).toEqual([]);
  });

  test("T1.2 Select existing workflow, update fields, and toggle Default exclusivity", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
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
    await installTauriMock(
      page,
      createPopulatedSeed({
        workflows: [wf1, wf2],
      }),
    );
    await page.goto("/");

    await openProjectWorkflows(page);
    await expect(page.getByText("Saved Workflows (2)")).toBeVisible();
    await expect(page.getByLabel("Workflow Name")).toHaveValue("CI Pipeline");

    await page.getByRole("button", { name: /Release/ }).click();
    await expect(page.getByLabel("Workflow Name")).toHaveValue("Release");
    await expect(page.getByLabel(/Base Branch/)).toHaveValue("release/v1");
    await expect(
      page.getByText("release/v1 (not in remote refs)"),
    ).toBeAttached();

    await page.getByLabel("Workflow Name").fill("Release v2");
    await page.getByLabel("Default for this project").check();
    await page.getByRole("button", { name: "Save Changes" }).click();

    await expect(page.getByText("Workflow saved.")).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Release v2.*Default/ }),
    ).toBeVisible();

    const state = await getMockState(page);
    const updatedWf1 = state.workflows.find((w) => w.id === 1);
    const updatedWf2 = state.workflows.find((w) => w.id === 2);
    expect(updatedWf1.is_default).toBe(false);
    expect(updatedWf2.is_default).toBe(true);
    expect(updatedWf2.name).toBe("Release v2");

    const updateCalls = await getCalls(page, "update_project_workflow");
    expect(updateCalls).toHaveLength(1);
    expect(updateCalls[0].args).toMatchObject({
      workflowId: 2,
      name: "Release v2",
      isDefault: true,
    });
    expect(errors).toEqual([]);
  });

  test("T1.3 Delete workflow falls back to remaining workflow then auto-draft", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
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
    await installTauriMock(
      page,
      createPopulatedSeed({
        workflows: [wf1, wf2],
      }),
    );
    await page.goto("/");

    await openProjectWorkflows(page);
    await page.getByRole("button", { name: /Secondary/ }).click();
    await page.getByRole("button", { name: "Delete Workflow" }).click();

    await expect(page.getByText("Saved Workflows (1)")).toBeVisible();
    await expect(page.getByRole("button", { name: /Secondary/ })).toHaveCount(
      0,
    );
    await expect(page.getByLabel("Workflow Name")).toHaveValue("Primary");

    await page.getByRole("button", { name: "Delete Workflow" }).click();
    await expect(page.getByText("Saved Workflows (0)")).toBeVisible();
    await expect(page.getByText("Unsaved draft")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Delete Workflow" }),
    ).toHaveCount(0);

    const deleteCalls = await getCalls(page, "delete_project_workflow");
    expect(deleteCalls.map((c) => c.args.workflowId)).toEqual([2, 1]);
    expect(errors).toEqual([]);
  });

  test("T1.4 Author all 7 step types and save typed configurations", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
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
    await installTauriMock(page, seed);
    await page.goto("/");

    await openProjectWorkflows(page);

    // Wait for project context (tech buttons, remote branches, PR templates)
    await expect(
      page.getByRole("button", { name: "Install pnpm dependencies" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Run pnpm script" }),
    ).toBeVisible();

    await page.getByLabel("Workflow Name").fill("All 7 Steps");

    // 1. Script
    await page.getByRole("button", { name: "Add Script Step" }).click();
    const s1 = page.locator("ol > li").nth(1);
    await s1.getByLabel(/Label/).fill("Build");
    await s1.getByLabel("Command").fill("pnpm build");

    // 2. AI Agent
    await page.getByRole("button", { name: "Add AI Agent Step" }).click();
    const s2 = page.locator("ol > li").nth(2);
    await s2.getByLabel("Coding Agent").selectOption("claude");
    await s2.getByLabel("Model").selectOption("sonnet");
    await s2.getByLabel("Effort").selectOption("high");
    await s2.getByLabel("Permissions").selectOption("acceptEdits");
    await s2
      .getByLabel(
        "Run interactively in terminal (waits for session exit before next step)",
      )
      .check();
    await s2.getByLabel("Prompt").fill("Solve {key}");

    // 3. GitHub MCP
    await page.getByRole("button", { name: "Add GitHub MCP Step" }).click();
    const s3 = page.locator("ol > li").nth(3);
    await s3
      .getByLabel("GitHub MCP Tool")
      .selectOption("pull_request_review_write");
    await s3.getByLabel("Pull Request #").fill("42");
    await s3.getByLabel("Review Event").selectOption("APPROVE");

    // 4. Commit & Push
    await page.getByRole("button", { name: "Add Commit & Push Step" }).click();
    const s4 = page.locator("ol > li").nth(4);
    await expect(s4.getByLabel("AI Agent for Summary")).toHaveValue("local");
    await expect(s4.getByText(/Preview: PROJ-123:/)).toBeVisible();

    // 5. Create Pull Request
    await page
      .getByRole("button", { name: "Add Create Pull Request Step" })
      .click();
    const s5 = page.locator("ol > li").nth(5);
    await expect(s5.getByLabel("PR Template")).toHaveValue(
      ".github/pull_request_template.md",
    );
    await s5.getByLabel("PR Template").selectOption("");
    await expect(s5.getByLabel("Custom PR Description Template")).toBeVisible();
    await s5.getByLabel("PR State").selectOption("draft");

    // 6. JS Install
    await page
      .getByRole("button", { name: "Install pnpm dependencies" })
      .click();
    const s6 = page.locator("ol > li").nth(6);
    await s6.getByLabel(/Additional Arguments/).fill("--frozen-lockfile");
    await expect(s6.locator("code")).toContainText(
      "pnpm install --frozen-lockfile",
    );

    // 7. JS Script
    await page.getByRole("button", { name: "Run pnpm script" }).click();
    const s7 = page.locator("ol > li").nth(7);
    await s7.getByLabel(/Working Directory/).selectOption("apps/web");
    await expect(s7.locator("code").first()).toContainText("npm run dev");

    await page.getByRole("button", { name: "Create Workflow" }).click();
    await expect(page.getByText("Workflow saved.")).toBeVisible();

    const createCalls = await getCalls(page, "create_project_workflow");
    expect(createCalls).toHaveLength(1);
    const savedSteps = createCalls[0].args.steps;
    expect(savedSteps.map((s) => s.step_type)).toEqual([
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
    expect(errors).toEqual([]);
  });

  test("T1.5 Reorder steps (Move up / Move down) and remove step", async ({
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
            name: "Reorder Test",
            steps: [],
          }),
        ],
      }),
    );
    await page.goto("/");

    await openProjectWorkflows(page);

    await page.getByRole("button", { name: "Add Script Step" }).click();
    await page.getByRole("button", { name: "Add AI Agent Step" }).click();
    await page.getByRole("button", { name: "Add Script Step" }).click();

    const stepCard1 = page.locator("ol > li").nth(1);
    const stepCard2 = page.locator("ol > li").nth(2);
    const stepCard3 = page.locator("ol > li").nth(3);

    await stepCard1.getByLabel(/Label/).fill("Step A");
    await stepCard1.getByLabel("Command").fill("echo A");

    await stepCard2.getByLabel(/Label/).fill("Step B");
    await stepCard2.getByLabel("Prompt").fill("Do B");

    await stepCard3.getByLabel(/Label/).fill("Step C");
    await stepCard3.getByLabel("Command").fill("echo C");

    await expect(
      stepCard1.getByRole("button", { name: "Move step up" }),
    ).toBeDisabled();
    await expect(
      stepCard3.getByRole("button", { name: "Move step down" }),
    ).toBeDisabled();

    // Move Step A down -> Step B becomes first user step (index 1), Step A becomes second (index 2)
    await stepCard1.getByRole("button", { name: "Move step down" }).click();
    await expect(stepCard1.getByLabel(/Label/)).toHaveValue("Step B");
    await expect(stepCard2.getByLabel(/Label/)).toHaveValue("Step A");

    // Remove middle step (Step A)
    await stepCard2
      .getByRole("button", { name: "Remove step", exact: true })
      .click();
    await expect(page.locator("ol > li")).toHaveCount(3);

    await page.getByRole("button", { name: "Save Changes" }).click();
    await expect(page.getByText("Workflow saved.")).toBeVisible();

    const updateCalls = await getCalls(page, "update_project_workflow");
    expect(updateCalls).toHaveLength(1);
    expect(updateCalls[0].args.steps.map((s) => s.label)).toEqual([
      "Step B",
      "Step C",
    ]);
    expect(errors).toEqual([]);
  });

  test("T1.6 Slack sidekick toggle, Channel ID, 8 placeholder chips, and removal", async ({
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
    await page.goto("/");

    await openProjectWorkflows(page);
    const stepCard = page.locator("ol > li").nth(1);
    await stepCard
      .getByRole("button", { name: /Add Slack Notification Side-kick/ })
      .click();

    await expect(stepCard.getByText("Side-kick")).toBeVisible();
    await expect(stepCard.getByText("Slack Notification")).toBeVisible();
    const channelInput = stepCard.getByLabel("Channel ID");
    const msgInput = stepCard.getByLabel("Message Template");
    await expect(msgInput).toHaveValue(/\{step_label\}/);

    for (const token of [
      "{task_title}",
      "{issue_key}",
      "{branch}",
      "{project_name}",
      "{pr_url}",
      "{step_label}",
      "{step_status}",
      "{step_output}",
    ]) {
      await expect(
        stepCard.getByRole("button", { name: token, exact: true }),
      ).toBeVisible();
    }

    await channelInput.fill("C0123456789");
    await msgInput.fill("");
    await stepCard
      .getByRole("button", { name: "{pr_url}", exact: true })
      .click();
    await stepCard
      .getByRole("button", { name: "{step_status}", exact: true })
      .click();
    await expect(msgInput).toHaveValue("{pr_url}{step_status}");

    await page.getByRole("button", { name: "Save Changes" }).click();
    await expect(page.getByText("Workflow saved.")).toBeVisible();

    let updateCalls = await getCalls(page, "update_project_workflow");
    expect(updateCalls[0].args.steps[0].slack_notification).toEqual({
      channel_id: "C0123456789",
      message_template: "{pr_url}{step_status}",
    });

    await clearCalls(page);
    await stepCard.getByRole("button", { name: "Remove", exact: true }).click();
    await page.getByRole("button", { name: "Save Changes" }).click();
    await expect(page.getByText("Workflow saved.")).toBeVisible();

    updateCalls = await getCalls(page, "update_project_workflow");
    expect(updateCalls[0].args.steps[0].slack_notification).toBeNull();
    expect(errors).toEqual([]);
  });
});

test.describe("Tier 2 — F3 Workflows Boundary & Error Cases", () => {
  test("T2.1 canSaveWorkflow validation gates Save on invalid inputs while allowing 0-step workflows", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(
      page,
      createEmptySeed({
        projects: [createProject({ id: 1 })],
        codingAgents: createCodingAgents(),
      }),
    );
    await page.goto("/");

    await openProjectWorkflows(page);
    const saveBtn = page.getByRole("button", { name: "Create Workflow" });
    await expect(saveBtn).toBeEnabled();

    await page.getByLabel("Workflow Name").fill("   ");
    await expect(saveBtn).toBeDisabled();
    await page.getByLabel("Workflow Name").fill("Valid Name");
    await expect(saveBtn).toBeEnabled();

    await page.getByLabel("Branch Naming Template").fill("   ");
    await expect(saveBtn).toBeDisabled();
    await page.getByLabel("Branch Naming Template").fill("{key}-{title}");
    await expect(saveBtn).toBeEnabled();

    // Script step requires command
    await page.getByRole("button", { name: "Add Script Step" }).click();
    const s1 = page.locator("ol > li").nth(1);
    await expect(saveBtn).toBeDisabled();
    await s1.getByLabel("Command").fill("echo ok");
    await expect(saveBtn).toBeEnabled();

    // AI Agent step requires prompt
    await page.getByRole("button", { name: "Add AI Agent Step" }).click();
    const s2 = page.locator("ol > li").nth(2);
    await expect(saveBtn).toBeDisabled();
    await s2.getByLabel("Prompt").fill("Fix bug");
    await expect(saveBtn).toBeEnabled();

    // Create Pull Request with custom template cleared
    await page
      .getByRole("button", { name: "Add Create Pull Request Step" })
      .click();
    const s3 = page.locator("ol > li").nth(3);
    await s3.getByLabel("Custom PR Description Template").fill("");
    await expect(saveBtn).toBeDisabled();
    await s3.getByLabel("Custom PR Description Template").fill("## Summary");
    await expect(saveBtn).toBeEnabled();

    // Slack sidekick requires Channel ID & Message Template
    await s1
      .getByRole("button", { name: /Add Slack Notification Side-kick/ })
      .click();
    await expect(saveBtn).toBeDisabled();
    await s1.getByLabel("Channel ID").fill("C99");
    await expect(saveBtn).toBeEnabled();
    await s1.getByLabel("Message Template").fill("   ");
    await expect(saveBtn).toBeDisabled();
    await s1.getByLabel("Message Template").fill("Done!");
    await expect(saveBtn).toBeEnabled();
    expect(errors).toEqual([]);
  });

  test("T2.2 Switching projects mid-edit resets dirty draft, banners, and tech buttons cleanly", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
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
    await installTauriMock(
      page,
      createEmptySeed({
        projects: [projA, projB],
        workflows: [wfA, wfB],
        techInfoByPath: {
          [projA.path]: createProjectTechnologies(),
          [projB.path]: createProjectTechnologies({ javascript: null }),
        },
      }),
    );
    await page.goto("/");

    await openProjectWorkflows(page, 0);
    await expect(
      page.getByRole("heading", { level: 1, name: "Project A — Workflows" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Install pnpm dependencies" }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Save Changes" }).click();
    await expect(page.getByText("Workflow saved.")).toBeVisible();

    await page.getByLabel("Workflow Name").fill("Dirty Draft A");
    await page.getByRole("button", { name: "Add Script Step" }).click();
    await page.getByRole("button", { name: "Projects", exact: true }).click();

    await page
      .getByRole("button", { name: "Workflows", exact: true })
      .nth(1)
      .click();
    await expect(
      page.getByRole("heading", { level: 1, name: "Project B — Workflows" }),
    ).toBeVisible();
    await expect(page.getByLabel("Workflow Name")).toHaveValue("Beta WF");
    await expect(page.getByText("Workflow saved.")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Install pnpm dependencies" }),
    ).toHaveCount(0);

    const state = await getMockState(page);
    expect(state.workflows.find((w) => w.id === 1).name).toBe("Alpha WF");
    expect(errors).toEqual([]);
  });

  test("T2.3 create_project_workflow, update_project_workflow, and delete_project_workflow IPC failures", async ({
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
            name: "Existing WF",
            steps: [],
          }),
        ],
      }),
    );
    await page.goto("/");

    await openProjectWorkflows(page);

    // 1. Update failure
    await failCommand(
      page,
      "update_project_workflow",
      "Backend validation failed",
    );
    await page.getByRole("button", { name: "Save Changes" }).click();
    await expect(page.getByText("Backend validation failed")).toBeVisible();
    await expect(page.getByText("Workflow saved.")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Save Changes" }),
    ).toBeEnabled();

    // 2. Delete failure
    await failCommand(
      page,
      "delete_project_workflow",
      "Cannot delete workflow",
    );
    await page.getByRole("button", { name: "Delete Workflow" }).click();
    await expect(page.getByText("Cannot delete workflow")).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Existing WF/ }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Delete Workflow" }),
    ).toBeEnabled();

    // 3. Create failure
    await page.getByRole("button", { name: "New Workflow" }).click();
    await failCommand(page, "create_project_workflow", "Duplicate name");
    await page.getByLabel("Workflow Name").fill("Bad WF");
    await page.getByRole("button", { name: "Create Workflow" }).click();
    await expect(page.getByText("Duplicate name")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Create Workflow" }),
    ).toBeEnabled();
    expect(errors).toEqual([]);
  });

  test("T2.4 insertAtCursor middle-of-text caret insertion and branch template sanitization", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(
      page,
      createPopulatedSeed({
        workflows: [],
        codingAgents: createCodingAgents(),
      }),
    );
    await page.goto("/");

    await openProjectWorkflows(page);

    // Branch template sanitization & length cap
    const branchInput = page.getByLabel("Branch Naming Template");
    await branchInput.fill("feat//..{key}:*{title} test.lock/");
    await expect(
      page.getByText("feat/PROJ-123-add-user-login-flow-test-lock"),
    ).toBeVisible();

    await branchInput.fill("feat/@{bad}/{key}");
    await expect(page.getByText("feat/bad/PROJ-123")).toBeVisible();

    const longPrefix = "a".repeat(260);
    await branchInput.fill(`${longPrefix}-{title}`);
    const previewSpan = page
      .locator("p", { hasText: /Preview for PROJ-123/ })
      .locator("span")
      .last();
    const previewText = (await previewSpan.innerText()).trim();
    expect(previewText.length).toBeLessThanOrEqual(240);

    // insertAtCursor on AI Agent Prompt
    await page.getByRole("button", { name: "Add AI Agent Step" }).click();
    const stepCard = page.locator("ol > li").nth(1);
    const promptEl = stepCard.getByLabel("Prompt");
    await promptEl.fill("Hello world");
    await promptEl.evaluate((el) => {
      el.focus();
      el.setSelectionRange(6, 6);
    });
    await stepCard.getByRole("button", { name: "{key}", exact: true }).click();
    await expect(promptEl).toHaveValue("Hello {key}world");

    // insertAtCursor on Slack Message Template
    await stepCard
      .getByRole("button", { name: /Add Slack Notification Side-kick/ })
      .click();
    const slackMsg = stepCard.getByLabel("Message Template");
    await slackMsg.fill("Status:  done");
    await slackMsg.evaluate((el) => {
      el.focus();
      el.setSelectionRange(8, 8);
    });
    await stepCard
      .getByRole("button", { name: "{step_status}", exact: true })
      .click();
    await expect(slackMsg).toHaveValue("Status: {step_status} done");
    expect(errors).toEqual([]);
  });

  test("T2.5 Graceful fallbacks when codingAgents, remoteBranches, and prTemplates are empty", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(
      page,
      createEmptySeed({
        projects: [createProject({ id: 1 })],
        codingAgents: [],
        remoteBranchesByProject: {},
        prTemplatesByProject: {},
      }),
    );
    await page.goto("/");

    await openProjectWorkflows(page);

    const baseBranchOptions = page.getByLabel(/Base Branch/).locator("option");
    await expect(baseBranchOptions).toHaveCount(1);
    await expect(baseBranchOptions.first()).toHaveText(
      "Current HEAD (default)",
    );
    await expect(page.getByRole("button", { name: /Install/ })).toHaveCount(0);

    // AI Agent without detected agents disables save
    await page.getByRole("button", { name: "Add AI Agent Step" }).click();
    const s1 = page.locator("ol > li").nth(1);
    await expect(
      s1.getByText("No supported coding agents detected (e.g. Claude Code)."),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Create Workflow" }),
    ).toBeDisabled();

    await s1.getByRole("button", { name: "Remove step", exact: true }).click();

    // Create PR without repo templates defaults to custom template & main base branch
    await page
      .getByRole("button", { name: "Add Create Pull Request Step" })
      .click();
    const prStep = page.locator("ol > li").nth(1);
    await expect(
      prStep.getByText("No PR template found in repository"),
    ).toBeVisible();
    await expect(prStep.getByLabel("PR Template")).toHaveValue("");
    await expect(prStep.getByLabel("Base Branch")).toHaveValue("main");
    await expect(
      page.getByRole("button", { name: "Create Workflow" }),
    ).toBeEnabled();
    expect(errors).toEqual([]);
  });

  test("T2.6 list_project_workflows initial failure and secondary context failure resilience", async ({
    page,
    context,
  }) => {
    const errors = attachErrorGuards(page);

    // Case A: list_project_workflows fails
    await installTauriMock(
      page,
      createEmptySeed({ projects: [createProject({ id: 1 })] }),
    );
    await failCommand(page, "list_project_workflows", "DB offline");
    await page.goto("/");

    await openProjectWorkflows(page);
    await expect(page.getByText("DB offline")).toBeVisible();
    await expect(page.getByText("No workflows configured yet.")).toBeVisible();
    expect(errors).toEqual([]);

    // Case B: secondary context commands fail quietly (fresh page)
    const pageB = await context.newPage();
    await installSandboxDistRoute(pageB);
    const errorsB = attachErrorGuards(pageB);
    await installTauriMock(pageB, createPopulatedSeed());
    await failCommand(pageB, "detect_coding_agents", "Agent probe failed");
    await failCommand(pageB, "list_project_pr_templates", "PR template fail");
    await failCommand(pageB, "list_project_remote_branches", "Branch fail");
    await pageB.goto("/");

    await openProjectWorkflows(pageB);
    await expect(pageB.getByLabel("Workflow Name")).toHaveValue(
      "Full Delivery Pipeline",
    );
    await expect(pageB.locator("div.border-rose-500\\/30")).toHaveCount(0);
    await pageB.close();
    expect(errorsB).toEqual([]);
  });
});
