import {
  createAtlassianStatus,
  createGithubAccount,
  createPopulatedSeed,
  createProject,
  expect,
  test,
} from "./helpers/fixtures.js";

test.describe("Tier 1 — F10 Issue Specs Happy Paths", () => {
  test("T1.1 creates a Jira spec, generates and edits a draft, approves it, and shows toast with issue link", async ({
    app,
  }) => {
    const project = createProject({
      id: 1,
      name: "klingkrunk",
      path: "/Users/dev/klingkrunk",
    });

    await app.page.clock.install();
    await app.boot(
      createPopulatedSeed({
        projects: [project],
        tasks: [],
        atlassianStatus: createAtlassianStatus({
          status: "connected",
          has_jira_write_scope: true,
        }),
        codingAgents: [
          { id: "claude", name: "Claude Code", path: "/usr/local/bin/claude" },
        ],
      }),
    );

    await app.sidebar.openIssueSpecs();
    await expect(app.issueSpecs.heading).toBeVisible();

    await app.issueSpecs.newSpecButton.click();
    await app.issueSpecs.specTitleInput.fill("Backend Story Spec");
    await app.issueSpecs.jiraProjectField.selectOption("ENG");
    await app.issueSpecs.jiraIssueTypeField.selectOption("Story");
    await app.issueSpecs.labelsInput.fill("backend, api");
    await app.issueSpecs.titleSpecInput.fill("Use imperative mood");
    await app.issueSpecs.descriptionSpecInput.fill(
      "Include Context and Acceptance Criteria",
    );
    await app.issueSpecs.createSpecButton.click();

    await expect(
      app.issueSpecs.specListItem("Backend Story Spec"),
    ).toBeVisible();

    await app.issueSpecs.taskDescriptionInput.fill(
      "Add rate limiting to the login endpoint",
    );
    await expect(app.issueSpecs.reviewDraftCheckbox).toBeChecked();
    await app.issueSpecs.generateDraftButton.click();

    await expect(app.issueSpecs.draftPreview).toBeVisible();
    await expect(app.issueSpecs.draftTitleInput).toHaveValue(
      "Draft: Add rate limiting to the login endpoint",
    );

    await app.issueSpecs.draftTitleInput.fill(
      "Add rate limiting to login endpoint",
    );
    await app.issueSpecs.approveAndCreateButton.click();

    await expect
      .poll(async () => (await app.getCalls("create_atlassian_issue")).length)
      .toBe(1);
    expect((await app.getCalls("create_atlassian_issue"))[0].args).toEqual({
      projectKey: "ENG",
      issueTypeName: "Story",
      summary: "Add rate limiting to login endpoint",
      description: expect.stringContaining("## Context"),
      labels: ["backend", "api"],
    });

    await expect(app.toast.root).toContainText("Created Jira issue ENG-101.");
    const link = app.toast.root.getByRole("link", { name: /Open ENG-101/ });
    await expect(link).toHaveAttribute(
      "href",
      "https://acme.atlassian.net/browse/ENG-101",
    );

    await app.page.clock.fastForward(10000);
    await expect(app.toast.root).toBeVisible();
    await expect(app.toast.root).toContainText("Created Jira issue ENG-101.");

    await app.toast.dismiss();
    await expect(app.toast.root).toHaveCount(0);
  });

  test("T1.2 creates a GitHub spec and directly creates an issue when draft preview is unchecked", async ({
    app,
  }) => {
    const project = createProject({
      id: 1,
      name: "klingkrunk",
      path: "/Users/dev/klingkrunk",
      github_connector_id: "github-1",
    });

    await app.page.clock.install();
    await app.boot(
      createPopulatedSeed({
        projects: [project],
        tasks: [],
        githubAccounts: [createGithubAccount({ id: "github-1" })],
        githubRepoByPath: { "/Users/dev/klingkrunk": ["acme", "klingkrunk"] },
        codingAgents: [
          { id: "claude", name: "Claude Code", path: "/usr/local/bin/claude" },
        ],
      }),
    );

    await app.sidebar.openIssueSpecs();
    await app.issueSpecs.newSpecButton.click();

    await app.issueSpecs.specTitleInput.fill("GitHub Bug Spec");
    await app.issueSpecs.githubHostingButton.click();
    await expect(app.issueSpecs.githubRepoInput).toHaveValue("acme/klingkrunk");
    await app.issueSpecs.labelsInput.fill("bug");
    await app.issueSpecs.titleSpecInput.fill("Prefix with [Bug]");
    await app.issueSpecs.createSpecButton.click();

    await expect(app.issueSpecs.specListItem("GitHub Bug Spec")).toBeVisible();

    await app.issueSpecs.taskDescriptionInput.fill(
      "Fix crash when submitting empty form",
    );
    await app.issueSpecs.reviewDraftCheckbox.uncheck();
    await app.issueSpecs.generateAndCreateButton.click();

    await expect
      .poll(async () => (await app.getCalls("create_github_issue")).length)
      .toBe(1);
    expect((await app.getCalls("create_github_issue"))[0].args).toEqual({
      owner: "acme",
      repo: "klingkrunk",
      title: "Draft: Fix crash when submitting empty form",
      body: expect.stringContaining("## Context"),
      labels: ["bug"],
      connectorId: null,
      projectId: 1,
    });

    await expect(app.toast.root).toContainText("Created GitHub issue #101.");
    const link = app.toast.root.getByRole("link", { name: /Open #101/ });
    await expect(link).toHaveAttribute(
      "href",
      "https://github.com/acme/klingkrunk/issues/101",
    );

    await app.page.clock.fastForward(10000);
    await expect(app.toast.root).toBeVisible();
    await expect(app.toast.root).toContainText("Created GitHub issue #101.");

    await app.toast.dismiss();
    await expect(app.toast.root).toHaveCount(0);
  });

  test("T1.3 guards exiting IssueSpecRunner on active work, keeps state on cancel, and navigates on confirm", async ({
    app,
  }) => {
    const project = createProject({
      id: 1,
      name: "klingkrunk",
      path: "/Users/dev/klingkrunk",
      github_connector_id: "github-1",
    });

    const jiraSpec = {
      id: 1,
      title: "Backend Story Spec",
      project_id: 1,
      project_name: "klingkrunk",
      project_path: "/Users/dev/klingkrunk",
      issue_hosting: "jira",
      jira_project_key: "ENG",
      jira_issue_type: "Story",
      github_repo: null,
      labels: ["backend"],
      title_spec: "Use imperative mood",
      description_spec: "Include AC",
      agent_id: "claude",
      agent_model: null,
      agent_effort: null,
      updated_at: "2026-11-28T10:00:00Z",
      created_at: "2026-11-28T10:00:00Z",
    };

    const githubSpec = {
      id: 2,
      title: "GitHub Bug Spec",
      project_id: 1,
      project_name: "klingkrunk",
      project_path: "/Users/dev/klingkrunk",
      issue_hosting: "github",
      jira_project_key: null,
      jira_issue_type: null,
      github_repo: "acme/klingkrunk",
      labels: ["bug"],
      title_spec: "Prefix with [Bug]",
      description_spec: "Include repro",
      agent_id: "claude",
      agent_model: null,
      agent_effort: null,
      updated_at: "2026-11-28T09:00:00Z",
      created_at: "2026-11-28T09:00:00Z",
    };

    await app.boot(
      createPopulatedSeed({
        projects: [project],
        tasks: [],
        issueSpecs: [jiraSpec, githubSpec],
        atlassianStatus: createAtlassianStatus({
          status: "connected",
          has_jira_write_scope: true,
        }),
        githubAccounts: [createGithubAccount({ id: "github-1" })],
        codingAgents: [
          { id: "claude", name: "Claude Code", path: "/usr/local/bin/claude" },
        ],
      }),
    );

    await app.sidebar.openIssueSpecs();
    await expect(
      app.issueSpecs.runnerHeading("Backend Story Spec"),
    ).toBeVisible();

    // Clean state allows immediate spec switch and sidebar view switch without dialog
    await app.issueSpecs.specListItem("GitHub Bug Spec").click();
    await expect(app.confirmDialog.root).toHaveCount(0);
    await expect(app.issueSpecs.runnerHeading("GitHub Bug Spec")).toBeVisible();

    await app.sidebar.openProjects();
    await expect(app.confirmDialog.root).toHaveCount(0);
    await expect(app.pageHeading("Projects")).toBeVisible();

    await app.sidebar.openIssueSpecs();
    await app.issueSpecs.specListItem("Backend Story Spec").click();

    // Typed task description triggers confirmation; Cancel keeps state intact
    await app.issueSpecs.taskDescriptionInput.fill("Add audit logging");
    await app.issueSpecs.specListItem("GitHub Bug Spec").click();
    await expect(app.confirmDialog.root).toBeVisible();
    await app.confirmDialog.cancel();
    await expect(app.confirmDialog.root).toHaveCount(0);
    await expect(
      app.issueSpecs.runnerHeading("Backend Story Spec"),
    ).toBeVisible();
    await expect(app.issueSpecs.taskDescriptionInput).toHaveValue(
      "Add audit logging",
    );

    // Generated draft also guards Edit and sidebar navigation; Confirm executes navigation
    await app.issueSpecs.generateDraftButton.click();
    await expect(app.issueSpecs.draftPreview).toBeVisible();
    await app.issueSpecs.editButton.click();
    await expect(app.confirmDialog.root).toBeVisible();
    await app.confirmDialog.cancel();
    await expect(app.issueSpecs.draftPreview).toBeVisible();

    await app.issueSpecs.specListItem("GitHub Bug Spec").click();
    await expect(app.confirmDialog.root).toBeVisible();
    await app.confirmDialog.confirm("Discard & Leave");
    await expect(app.issueSpecs.runnerHeading("GitHub Bug Spec")).toBeVisible();
    await expect(app.issueSpecs.taskDescriptionInput).toHaveValue("");

    // Active draft generation cancels request via cancel_issue_draft when confirmed
    await app.overrideCommand(
      "generate_issue_draft",
      () => new Promise(() => {}),
    );
    await app.issueSpecs.taskDescriptionInput.fill("Slow draft generation");
    await app.issueSpecs.generateDraftButton.click();

    await app.sidebar.openProjects();
    await expect(app.confirmDialog.root).toBeVisible();
    await app.confirmDialog.cancel();
    await expect(app.issueSpecs.runnerHeading("GitHub Bug Spec")).toBeVisible();
    expect(await app.getCalls("cancel_issue_draft")).toHaveLength(0);

    await app.sidebar.openProjects();
    await expect(app.confirmDialog.root).toBeVisible();
    await app.confirmDialog.confirm("Discard & Leave");
    await expect(app.pageHeading("Projects")).toBeVisible();
    await expect
      .poll(async () => (await app.getCalls("cancel_issue_draft")).length)
      .toBe(1);
  });

  test("T1.4 duplicates an issue spec from the three-dot menu, selects the copy, and keeps selection on failure", async ({
    app,
  }) => {
    const project = createProject({
      id: 1,
      name: "klingkrunk",
      path: "/Users/dev/klingkrunk",
      github_connector_id: "github-1",
    });

    const jiraSpec = {
      id: 1,
      title: "Backend Story Spec",
      project_id: 1,
      project_name: "klingkrunk",
      project_path: "/Users/dev/klingkrunk",
      issue_hosting: "jira",
      jira_project_key: "ENG",
      jira_issue_type: "Story",
      github_repo: null,
      labels: ["backend"],
      title_spec: "Use imperative mood",
      description_spec: "Include AC",
      agent_id: "claude",
      agent_model: "sonnet",
      agent_effort: "high",
      updated_at: "2026-11-28T10:00:00Z",
      created_at: "2026-11-28T10:00:00Z",
    };

    const githubSpec = {
      id: 2,
      title: "GitHub Bug Spec",
      project_id: 1,
      project_name: "klingkrunk",
      project_path: "/Users/dev/klingkrunk",
      issue_hosting: "github",
      jira_project_key: null,
      jira_issue_type: null,
      github_repo: "acme/klingkrunk",
      labels: ["bug", "frontend"],
      title_spec: "Prefix with [Bug]",
      description_spec: "Include repro steps",
      agent_id: "claude",
      agent_model: "sonnet",
      agent_effort: "medium",
      updated_at: "2026-11-28T09:00:00Z",
      created_at: "2026-11-28T09:00:00Z",
    };

    await app.boot(
      createPopulatedSeed({
        projects: [project],
        tasks: [],
        issueSpecs: [jiraSpec, githubSpec],
        atlassianStatus: createAtlassianStatus({
          status: "connected",
          has_jira_write_scope: true,
        }),
        githubAccounts: [createGithubAccount({ id: "github-1" })],
        codingAgents: [
          { id: "claude", name: "Claude Code", path: "/usr/local/bin/claude" },
        ],
      }),
    );

    await app.sidebar.openIssueSpecs();
    await expect(app.issueSpecs.sidebar).toContainText("2 templates");
    await expect(
      app.issueSpecs.runnerHeading("Backend Story Spec"),
    ).toBeVisible();

    // Open menu on non-selected spec without changing selection, then close via Escape
    await app.issueSpecs.openSpecActions(/^GitHub Bug Spec(?! - Copy)/);
    await expect(app.issueSpecs.specActionsMenu).toBeVisible();
    await expect(app.issueSpecs.duplicateMenuItem).toBeVisible();
    await expect(
      app.issueSpecs.runnerHeading("Backend Story Spec"),
    ).toBeVisible();
    await app.page.keyboard.press("Escape");
    await expect(app.issueSpecs.specActionsMenu).toHaveCount(0);

    // Open menu and close via outside click
    await app.issueSpecs.openSpecActions(/^GitHub Bug Spec(?! - Copy)/);
    await expect(app.issueSpecs.specActionsMenu).toBeVisible();
    await app.issueSpecs.heading.click();
    await expect(app.issueSpecs.specActionsMenu).toHaveCount(0);

    // Duplicate GitHub Bug Spec and verify the new copy is selected
    await app.issueSpecs.duplicateSpec(/^GitHub Bug Spec(?! - Copy)/);
    await expect(app.issueSpecs.specActionsMenu).toHaveCount(0);
    await expect(app.issueSpecs.sidebar).toContainText("3 templates");
    await expect(
      app.issueSpecs.specListItem(/^GitHub Bug Spec - Copy/),
    ).toBeVisible();
    await expect(
      app.issueSpecs.runnerHeading("GitHub Bug Spec - Copy"),
    ).toBeVisible();

    const createCalls = await app.getCalls("create_issue_spec");
    expect(createCalls).toHaveLength(1);
    expect(createCalls[0].args.input).toEqual({
      title: "GitHub Bug Spec - Copy",
      project_id: 1,
      issue_hosting: "github",
      jira_project_key: null,
      jira_issue_type: null,
      github_repo: "acme/klingkrunk",
      labels: ["bug", "frontend"],
      title_spec: "Prefix with [Bug]",
      description_spec: "Include repro steps",
      agent_id: "claude",
      agent_model: "sonnet",
      agent_effort: "medium",
    });

    // Original spec remains untouched in state alongside the copy
    const state = await app.getMockState();
    const original = state.issueSpecs.find((s) => s.id === 2);
    const copy = state.issueSpecs.find(
      (s) => s.title === "GitHub Bug Spec - Copy",
    );
    expect(original.title).toBe("GitHub Bug Spec");
    expect(original.labels).toEqual(["bug", "frontend"]);
    expect(copy).toBeTruthy();

    // Duplication failure shows error banner and preserves current selection
    await app.failCommand(
      "create_issue_spec",
      "Failed to duplicate issue spec",
    );
    await app.issueSpecs.duplicateSpec(/^Backend Story Spec(?! - Copy)/);
    await expect(app.issueSpecs.errorBanner).toContainText(
      "Failed to duplicate issue spec",
    );
    await expect(
      app.issueSpecs.runnerHeading("GitHub Bug Spec - Copy"),
    ).toBeVisible();
  });
});
