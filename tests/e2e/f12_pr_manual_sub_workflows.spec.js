import {
  createPopulatedSeed,
  createTaskSteps,
  expect,
  test,
} from "./helpers/fixtures.js";

test.describe("F12 — PR Manual Sub-Workflows", () => {
  test("defines multiple manual sub-workflows on a PR step, enforces name validation, and saves", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed());

    await app.sidebar.openProjects();
    await app.projects.openProjectByIndex(0);
    await app.projectPage.openWorkflows();
    await app.workflows.newWorkflowButton.click();

    await app.workflows.nameInput.fill("PR Manual Flow");
    await app.workflows.addStep("create_pull_request");

    // Add first manual sub-workflow and an AI agent step using {prompt}
    await app.workflows.attachToStep(0, "attach:manual_sub_workflow");
    await expect(app.workflows.manualTriggerNodes).toHaveCount(1);

    await app.workflows.openAddManualDialog();
    await app.workflows.addDialogOption("step:ai_agent").click();
    await app.workflows.confirmAddButton.click();
    await app.workflows.openAddContext();
    await app.workflows.blackboardBranch("steps.manual_event").click();
    await app.workflows.blackboardLeaf("steps.manual_event.prompt").click();
    await app.workflows.blackboardAddButton.click();
    await expect(app.workflows.drawer.getByLabel("Prompt")).toHaveValue(
      "{steps.manual_event.prompt}",
    );
    await expect(
      app.workflows.drawer.getByTestId("unresolved-placeholder-warning"),
    ).toHaveCount(0);
    await app.workflows.drawer
      .getByLabel("Prompt")
      .fill("Apply request: {steps.manual_event.prompt}");

    // Add Commit & Push and Update PR Description to the manual sub-workflow
    await app.workflows.openAddManualDialog();
    await app.workflows.addDialogOption("step:commit_push").click();
    await app.workflows.confirmAddButton.click();

    await app.workflows.openAddManualDialog();
    await app.workflows.addDialogOption("step:update_pr_description").click();
    await app.workflows.confirmAddButton.click();
    await app.workflows.drawer
      .getByLabel("Update Instructions Prompt")
      .fill("Update PR after manual changes: {prompt}");

    // Add second manual sub-workflow -> empty names block saving and show validation error
    await app.workflows.attachToStep(0, "attach:manual_sub_workflow");
    await expect(app.workflows.manualTriggerNodes).toHaveCount(2);
    const createBtn = app.page.getByRole("button", { name: "Create Workflow" });
    await expect(
      app.page.getByTestId("workflow-validation-error"),
    ).toBeVisible();
    await expect(createBtn).toBeDisabled();

    // Name second manual sub-workflow
    await app.page
      .getByTestId("manual-sub-workflow-name-input")
      .fill("Add Tests");
    await expect(createBtn).toBeDisabled();

    // Select first manual sub-workflow and name it
    await app.workflows.openManualTriggerConfig(0);
    await app.page
      .getByTestId("manual-sub-workflow-name-input")
      .fill("Fix Lint");

    await expect(app.page.getByTestId("workflow-validation-error")).toHaveCount(
      0,
    );
    await expect(createBtn).toBeEnabled();

    await app.workflows.createWorkflow();
    await expect(app.workflows.savedBanner).toBeVisible();

    const createCalls = await app.getCalls("create_project_workflow");
    expect(createCalls).toHaveLength(1);
    const prStep = createCalls[0].args.steps[0];
    expect(prStep.create_pr_config.manual_sub_workflows).toHaveLength(2);
    expect(prStep.create_pr_config.manual_sub_workflows[0].name).toBe(
      "Fix Lint",
    );
    expect(
      prStep.create_pr_config.manual_sub_workflows[0].steps.map(
        (s) => s.step_type,
      ),
    ).toEqual(["ai_agent", "commit_push", "update_pr_description"]);
    expect(prStep.create_pr_config.manual_sub_workflows[1].name).toBe(
      "Add Tests",
    );
  });

  test("triggers a manual sub-workflow from the task timeline play button with prompt validation", async ({
    app,
  }) => {
    const baseSteps = createTaskSteps(1).map((step) =>
      step.step_type === "create_pull_request"
        ? {
            ...step,
            config_json: JSON.stringify({
              agent: "claude",
              custom_template: "{title}\n\n{summary}",
              prompt: "Summarize PR",
              review_sub_workflow: [],
              manual_sub_workflows: [
                {
                  id: "fix_lint",
                  name: "Fix Lint",
                  steps: [
                    {
                      step_type: "ai_agent",
                      label: "Apply Prompt",
                      config: {
                        agent: "claude",
                        permission_mode: "default",
                        prompt: "Please do: {prompt}",
                      },
                    },
                  ],
                },
                {
                  id: "add_tests",
                  name: "Add Tests",
                  steps: [
                    {
                      step_type: "ai_agent",
                      label: "Write Tests",
                      config: {
                        agent: "claude",
                        permission_mode: "default",
                        prompt: "Write tests for: {prompt}",
                      },
                    },
                  ],
                },
              ],
            }),
          }
        : step,
    );

    const seed = createPopulatedSeed({
      stepsByTask: { 1: baseSteps },
    });
    await app.boot(seed);

    const playButton = app.page.getByTestId("timeline-manual-trigger-button");
    await expect(playButton).toBeVisible();
    await playButton.click();

    const dialog = app.page.getByTestId("manual-sub-workflow-dialog");
    await expect(dialog).toBeVisible();

    // Empty prompt blocks submission with validation error
    await app.page.getByTestId("manual-sub-workflow-submit").click();
    await expect(
      app.page.getByTestId("manual-sub-workflow-prompt-error"),
    ).toBeVisible();
    expect(await app.getCalls("trigger_manual_sub_workflow")).toHaveLength(0);

    // Select sub-workflow, fill prompt, and submit
    await app.page
      .getByTestId("manual-sub-workflow-select")
      .selectOption("add_tests");
    await app.page
      .getByTestId("manual-sub-workflow-prompt")
      .fill("Cover empty prompt validation");
    await app.page.getByTestId("manual-sub-workflow-submit").click();

    await expect(dialog).toBeHidden();
    const calls = await app.getCalls("trigger_manual_sub_workflow");
    expect(calls).toHaveLength(1);
    expect(calls[0].args).toEqual({
      taskId: 1,
      stepKey: "workflow_step_2",
      subWorkflowId: "add_tests",
      prompt: "Cover empty prompt validation",
    });

    await expect(
      app.page.getByTestId("manual-sub-workflow-branch"),
    ).toBeVisible();
  });
});
