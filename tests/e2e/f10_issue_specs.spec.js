import {
  createAtlassianStatus,
  createGithubAccount,
  createPopulatedSeed,
  createProject,
  createWorkflow,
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
    await expect(app.issueSpecs.draftTitle).toHaveText(
      "Draft: Add rate limiting to the login endpoint",
    );
    await expect(
      app.issueSpecs.draftPreview.locator("input:not([type='checkbox'])"),
    ).toHaveCount(0);
    await expect(app.issueSpecs.draftPreview.locator("textarea")).toHaveCount(
      1,
    );

    await app.issueSpecs.approveAndCreateButton.click();

    await expect
      .poll(async () => (await app.getCalls("create_atlassian_issue")).length)
      .toBe(1);
    expect((await app.getCalls("create_atlassian_issue"))[0].args).toEqual({
      projectKey: "ENG",
      issueTypeName: "Story",
      summary: "Draft: Add rate limiting to the login endpoint",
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
    const link = app.toast.link("#101");
    await expect(link).toHaveAttribute(
      "href",
      "https://github.com/acme/klingkrunk/issues/101",
    );
    await expect(app.toast.link(/Open #101/)).toHaveCount(0);
    await expect(app.toast.actionButton("Run workflow")).toBeVisible();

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
      split_subtasks: false,
      split_prompt: "",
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
      split_subtasks: false,
      split_prompt: "",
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

  test("T1.5 renders inline GitHub issue link (or plain text without valid URL) and jumps from Run workflow to CreateTaskDialog step 2", async ({
    app,
  }) => {
    const jiraProject = createProject({
      id: 1,
      name: "alpha",
      path: "/Users/dev/alpha",
      issue_source: "jira",
    });
    const githubProject = createProject({
      id: 2,
      name: "klingkrunk",
      path: "/Users/dev/klingkrunk",
      issue_source: "github",
      github_connector_id: "github-1",
    });

    const defaultWorkflow = createWorkflow({
      id: 10,
      project_id: 2,
      name: "Feature Workflow",
      is_default: true,
      branch_template: "feat/{key}-{title}",
      base_branch: "main",
    });
    const hotfixWorkflow = createWorkflow({
      id: 11,
      project_id: 2,
      name: "Bugfix Workflow",
      is_default: false,
      branch_template: "fix/{key}-{title}",
      base_branch: "main",
    });

    const githubSpec = {
      id: 2,
      title: "GitHub Bug Spec",
      project_id: 2,
      project_name: "klingkrunk",
      project_path: "/Users/dev/klingkrunk",
      issue_hosting: "github",
      jira_project_key: null,
      jira_issue_type: null,
      github_repo: "acme/klingkrunk",
      labels: ["bug"],
      title_spec: "Prefix with [Bug]",
      description_spec: "Include repro steps",
      split_subtasks: false,
      split_prompt: "",
      agent_id: "claude",
      agent_model: null,
      agent_effort: null,
      updated_at: "2026-11-28T09:00:00Z",
      created_at: "2026-11-28T09:00:00Z",
    };

    await app.boot(
      createPopulatedSeed({
        projects: [jiraProject, githubProject],
        workflows: [defaultWorkflow, hotfixWorkflow],
        tasks: [],
        issueSpecs: [githubSpec],
        githubAccounts: [createGithubAccount({ id: "github-1" })],
        githubRepoByPath: { "/Users/dev/klingkrunk": ["acme", "klingkrunk"] },
        codingAgents: [
          { id: "claude", name: "Claude Code", path: "/usr/local/bin/claude" },
        ],
      }),
    );

    await app.sidebar.openIssueSpecs();

    // 1) When created GitHub issue has no valid HTTP(S) URL, issue number stays plain text
    await app.overrideCommand("create_github_issue", {
      once: true,
      result: {
        number: 100,
        key: "#100",
        repo: "acme/klingkrunk",
        title: "Handle missing url",
        url: null,
      },
    });
    await app.issueSpecs.taskDescriptionInput.fill("Handle missing url");
    await app.issueSpecs.reviewDraftCheckbox.uncheck();
    await app.issueSpecs.generateAndCreateButton.click();

    await expect(app.toast.root).toContainText("Created GitHub issue #100.");
    await expect(app.toast.links).toHaveCount(0);
    await expect(app.toast.actionButton("Run workflow")).toBeVisible();
    await app.toast.dismiss();

    // 2) Normal GitHub issue creation renders #101 as link and jumps to CreateTaskDialog step 2
    await app.issueSpecs.taskDescriptionInput.fill(
      "Fix crash when submitting empty form",
    );
    await app.issueSpecs.generateAndCreateButton.click();

    await expect(app.toast.root).toContainText("Created GitHub issue #101.");
    const issueLink = app.toast.link("#101");
    await expect(issueLink).toHaveAttribute(
      "href",
      "https://github.com/acme/klingkrunk/issues/101",
    );
    await expect(app.toast.link(/Open #101/)).toHaveCount(0);

    await app.toast.actionButton("Run workflow").click();

    await expect(app.toast.root).toHaveCount(0);
    await expect(app.createTaskDialog.root).toBeVisible();
    await expect(app.createTaskDialog.workflowStepHeading).toBeVisible();
    await expect(app.createTaskDialog.root).toContainText("#101");
    await expect(app.createTaskDialog.root).toContainText(
      "Draft: Fix crash when submitting empty form",
    );
    await expect(app.createTaskDialog.workflowSelect).toHaveValue("10");
    await expect(app.createTaskDialog.branchInput).toHaveValue(
      "feat/gh-101-draft-fix-crash-when-submitting-empty-form",
    );

    // Choose a different workflow and edit branch name without returning to step 1
    await app.createTaskDialog.selectWorkflow("11");
    await expect(app.createTaskDialog.branchInput).toHaveValue(
      "fix/gh-101-draft-fix-crash-when-submitting-empty-form",
    );
    await app.createTaskDialog.branchInput.fill("fix/gh-101-empty-form-guard");
    await app.createTaskDialog.submit();

    await expect(app.createTaskDialog.root).toBeHidden();
    await expect
      .poll(async () => (await app.getCalls("create_task")).length)
      .toBe(1);
    expect((await app.getCalls("create_task"))[0].args).toMatchObject({
      projectId: 2,
      issueProvider: "github",
      issueRepo: "acme/klingkrunk",
      issueKey: "#101",
      worktreeName: "fix/gh-101-empty-form-guard",
      workflowId: 11,
    });

    // Normal task creation starts back at step 1 after closing
    await app.sidebar.openNewTask();
    await expect(app.createTaskDialog.root).toBeVisible();
    await expect(app.createTaskDialog.taskStepHeading).toBeVisible();
    await expect(app.createTaskDialog.workflowStepHeading).toHaveCount(0);
    await app.createTaskDialog.cancel();
  });

  test("T1.6 truncates long issue spec names with ellipsis without overlapping controls and shows full name in tooltip", async ({
    app,
  }) => {
    const project = createProject({
      id: 1,
      name: "klingkrunk",
      path: "/Users/dev/klingkrunk",
    });

    const longTitle =
      "Implement comprehensive end-to-end authentication flow with OAuth2 token refresh and audit logging";

    const longJiraSpec = {
      id: 1,
      title: longTitle,
      project_id: 1,
      project_name: "klingkrunk",
      project_path: "/Users/dev/klingkrunk",
      issue_hosting: "jira",
      jira_project_key: "ENG",
      jira_issue_type: "Story",
      github_repo: null,
      labels: ["security"],
      title_spec: "Use imperative mood",
      description_spec: "Include AC",
      agent_id: "claude",
      agent_model: null,
      agent_effort: null,
      updated_at: "2026-11-28T10:00:00Z",
      created_at: "2026-11-28T10:00:00Z",
    };

    await app.boot(
      createPopulatedSeed({
        projects: [project],
        tasks: [],
        issueSpecs: [longJiraSpec],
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

    const specItem = app.issueSpecs.specItem(longTitle);
    const specButton = app.issueSpecs.specListItem(longTitle);
    const titleEl = app.issueSpecs.specTitle(longTitle);
    const badgeEl = app.issueSpecs.specHostingBadge(longTitle);
    const actionsEl = app.issueSpecs.specActionsButton(longTitle);

    await expect(titleEl).toBeVisible();
    await expect(badgeEl).toBeVisible();
    await expect(actionsEl).toBeVisible();

    await expect(titleEl).toHaveCSS("text-overflow", "ellipsis");
    await expect(titleEl).toHaveCSS("overflow-x", "hidden");
    await expect(titleEl).toHaveCSS("white-space", "nowrap");
    const isTruncated = await titleEl.evaluate(
      (el) => el.scrollWidth > el.clientWidth,
    );
    expect(isTruncated).toBe(true);

    const [itemBox, titleBox, badgeBox, actionsBox] = await Promise.all([
      specItem.boundingBox(),
      titleEl.boundingBox(),
      badgeEl.boundingBox(),
      actionsEl.boundingBox(),
    ]);

    expect(itemBox).toBeTruthy();
    expect(titleBox).toBeTruthy();
    expect(badgeBox).toBeTruthy();
    expect(actionsBox).toBeTruthy();
    expect(titleBox.x + titleBox.width).toBeLessThanOrEqual(badgeBox.x + 1);
    expect(badgeBox.x + badgeBox.width).toBeLessThanOrEqual(actionsBox.x + 1);
    expect(actionsBox.x + actionsBox.width).toBeLessThanOrEqual(
      itemBox.x + itemBox.width + 1,
    );

    // Hovering the truncated spec name reveals the full-title tooltip without clipping
    await titleEl.hover();
    await expect(app.issueSpecs.specTitleTooltip).toBeVisible();
    await expect(app.issueSpecs.specTitleTooltip).toHaveText(longTitle);

    const tooltipBox = await app.issueSpecs.specTitleTooltip.boundingBox();
    const viewport = app.page.viewportSize();
    expect(tooltipBox).toBeTruthy();
    expect(tooltipBox.x).toBeGreaterThanOrEqual(0);
    expect(tooltipBox.x + tooltipBox.width).toBeLessThanOrEqual(viewport.width);

    await app.issueSpecs.heading.hover();
    await expect(app.issueSpecs.specTitleTooltip).toHaveCount(0);

    // Focusing the spec item also reveals the tooltip and Escape dismisses it
    await specButton.focus();
    await expect(app.issueSpecs.specTitleTooltip).toBeVisible();
    await expect(app.issueSpecs.specTitleTooltip).toHaveText(longTitle);

    await app.page.keyboard.press("Escape");
    await expect(app.issueSpecs.specTitleTooltip).toHaveCount(0);
  });

  test("T1.7 hides task form during draft generation and preview, preserves input on cancel/error/discard, and submits multi-line feedback", async ({
    app,
  }) => {
    const project = createProject({
      id: 1,
      name: "klingkrunk",
      path: "/Users/dev/klingkrunk",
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

    await app.boot(
      createPopulatedSeed({
        projects: [project],
        tasks: [],
        issueSpecs: [jiraSpec],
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
    await expect(
      app.issueSpecs.runnerHeading("Backend Story Spec"),
    ).toBeVisible();

    const taskText = "Add rate limiting to login endpoint";
    await app.issueSpecs.taskDescriptionInput.fill(taskText);

    // 1. Clicking Generate Draft hides the task form while generation runs
    await app.overrideCommand(
      "generate_issue_draft",
      () => new Promise(() => {}),
    );
    await app.issueSpecs.generateDraftButton.click();

    await expect(app.issueSpecs.generationProgressBanner).toBeVisible();
    await expect(app.issueSpecs.taskDescriptionInput).toHaveCount(0);
    await expect(app.issueSpecs.reviewDraftCheckbox).toHaveCount(0);
    await expect(app.issueSpecs.generateDraftButton).toHaveCount(0);

    // 2. Cancelling generation without a draft restores task form with preserved text
    await app.issueSpecs.cancelGenerationButton.click();
    await expect
      .poll(async () => (await app.getCalls("cancel_issue_draft")).length)
      .toBe(1);
    await expect(app.issueSpecs.generationProgressBanner).toHaveCount(0);
    await expect(app.issueSpecs.taskDescriptionInput).toBeVisible();
    await expect(app.issueSpecs.taskDescriptionInput).toHaveValue(taskText);
    await expect(app.issueSpecs.reviewDraftCheckbox).toBeVisible();
    await expect(app.issueSpecs.generateDraftButton).toBeVisible();

    // 3. Error without a draft restores task form with preserved text
    await app.failCommand(
      "generate_issue_draft",
      "Draft generation timed out",
      { once: true },
    );
    await app.issueSpecs.generateDraftButton.click();
    await expect(app.issueSpecs.runnerErrorAlert).toContainText(
      "Draft generation timed out",
    );
    await expect(app.issueSpecs.taskDescriptionInput).toBeVisible();
    await expect(app.issueSpecs.taskDescriptionInput).toHaveValue(taskText);

    // 4. Generated draft keeps the task form hidden while preview is shown
    await app.issueSpecs.generateDraftButton.click();
    await expect(app.issueSpecs.draftPreview).toBeVisible();
    await expect(app.issueSpecs.taskDescriptionInput).toHaveCount(0);
    await expect(app.issueSpecs.reviewDraftCheckbox).toHaveCount(0);
    await expect(app.issueSpecs.generateDraftButton).toHaveCount(0);

    // 5. Discarding draft restores task form with preserved text
    await app.issueSpecs.discardDraftButton.click();
    await expect(app.issueSpecs.draftPreview).toHaveCount(0);
    await expect(app.issueSpecs.taskDescriptionInput).toBeVisible();
    await expect(app.issueSpecs.taskDescriptionInput).toHaveValue(taskText);

    // 6. Regenerating with multi-line feedback via <textarea> keeps task form hidden
    await app.issueSpecs.generateDraftButton.click();
    await expect(app.issueSpecs.draftPreview).toBeVisible();
    await expect(app.issueSpecs.regenFeedbackInput).toHaveAttribute(
      "placeholder",
      "Optional feedback to regenerate (e.g. 'add edge cases', 'make shorter')...",
    );
    const tagName = await app.issueSpecs.regenFeedbackInput.evaluate(
      (el) => el.tagName,
    );
    expect(tagName).toBe("TEXTAREA");

    const multiLineFeedback =
      "Add edge cases for 429 responses\nInclude Redis fallback plan";
    await app.issueSpecs.regenFeedbackInput.fill(multiLineFeedback);
    await app.issueSpecs.regenerateButton.click();

    await expect
      .poll(async () => (await app.getCalls("generate_issue_draft")).length)
      .toBe(4);
    const calls = await app.getCalls("generate_issue_draft");
    expect(calls[3].args.feedback).toBe(multiLineFeedback);
    expect(calls[3].args.previousDraft).toEqual({
      title: `Draft: ${taskText}`,
      description: expect.stringContaining(taskText),
    });
    await expect(app.issueSpecs.draftPreview).toBeVisible();
    await expect(app.issueSpecs.regenFeedbackInput).toHaveValue("");
    await expect(app.issueSpecs.taskDescriptionInput).toHaveCount(0);

    // 7. Approving and creating the issue restores empty task form
    await app.issueSpecs.approveAndCreateButton.click();
    await expect(app.toast.root).toContainText("Created Jira issue ENG-101.");
    await expect(app.issueSpecs.draftPreview).toHaveCount(0);
    await expect(app.issueSpecs.taskDescriptionInput).toBeVisible();
    await expect(app.issueSpecs.taskDescriptionInput).toHaveValue("");
  });

  test("T1.5 toggles split prompt, validates empty prompt, previews split accordions, and creates Jira main + sub-tasks", async ({
    app,
  }) => {
    const project = createProject({
      id: 1,
      name: "klingkrunk",
      path: "/Users/dev/klingkrunk",
    });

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
    await app.issueSpecs.newSpecButton.click();
    await app.issueSpecs.specTitleInput.fill("Split Feature Spec");
    await app.issueSpecs.jiraProjectField.selectOption("ENG");
    await app.issueSpecs.jiraIssueTypeField.selectOption("Story");
    await app.issueSpecs.labelsInput.fill("backend, ui");

    // Split prompt is hidden until checkbox is checked
    await expect(app.issueSpecs.splitSubtasksCheckbox).not.toBeChecked();
    await expect(app.issueSpecs.splitPromptInput).toHaveCount(0);

    await app.issueSpecs.splitSubtasksCheckbox.check();
    await expect(app.issueSpecs.splitPromptInput).toBeVisible();

    // Unchecking hides it again
    await app.issueSpecs.splitSubtasksCheckbox.uncheck();
    await expect(app.issueSpecs.splitPromptInput).toHaveCount(0);

    // Re-check and submit empty split prompt -> shows validation error
    await app.issueSpecs.splitSubtasksCheckbox.check();
    await app.issueSpecs.createSpecButton.click();
    await expect(app.issueSpecs.editorErrorAlert).toContainText(
      "Split prompt is required when splitting into sub-tasks.",
    );

    await app.issueSpecs.splitPromptInput.fill(
      "Split into backend API and frontend UI sub-tasks",
    );
    await app.issueSpecs.createSpecButton.click();

    await expect(
      app.issueSpecs.specListItem("Split Feature Spec"),
    ).toBeVisible();

    await app.issueSpecs.taskDescriptionInput.fill("Add two-factor auth");
    await app.issueSpecs.generateDraftButton.click();

    await expect(app.issueSpecs.draftPreview).toBeVisible();
    await expect(app.issueSpecs.mainStoryAccordionToggle).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await expect(app.issueSpecs.draftTitle).toBeVisible();
    await expect(app.issueSpecs.subtaskAccordionToggle(0)).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    await expect(app.issueSpecs.subtaskAccordionToggle(1)).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    await expect(app.issueSpecs.subtaskTitle(0)).toHaveCount(0);

    // Expand sub-task 1, verify read-only content, collapse main story, and approve
    await app.issueSpecs.subtaskAccordionToggle(0).click();
    await expect(app.issueSpecs.subtaskAccordionToggle(0)).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await expect(app.issueSpecs.subtaskTitle(0)).toBeVisible();
    await app.issueSpecs.mainStoryAccordionToggle.click();
    await expect(app.issueSpecs.mainStoryAccordionToggle).toHaveAttribute(
      "aria-expanded",
      "false",
    );

    await app.issueSpecs.approveAndCreateButton.click();

    await expect
      .poll(
        async () =>
          (await app.getCalls("create_atlassian_issue_with_subtasks")).length,
      )
      .toBe(1);
    const callArgs = (
      await app.getCalls("create_atlassian_issue_with_subtasks")
    )[0].args;
    expect(callArgs.projectKey).toBe("ENG");
    expect(callArgs.issueTypeName).toBe("Story");
    expect(callArgs.labels).toEqual(["backend", "ui"]);
    expect(callArgs.subtasks).toHaveLength(2);

    await expect(app.toast.root).toContainText(
      "Created Jira issue ENG-101 with 2 sub-tasks.",
    );
  });

  test("T1.5 refines standalone issues and sub-tasks, regenerates with feedback, updates existing issues via MCP, and handles no-changes/errors/cancellation", async ({
    app,
  }) => {
    const project = createProject({
      id: 1,
      name: "klingkrunk",
      path: "/Users/dev/klingkrunk",
      issue_source: "github",
      github_connector_id: "github-1",
    });

    const ghSpec = {
      id: 10,
      title: "GH Feature Spec",
      project_id: 1,
      project_name: "klingkrunk",
      project_path: "/Users/dev/klingkrunk",
      issue_hosting: "github",
      jira_project_key: null,
      jira_issue_type: null,
      github_repo: "acme/klingkrunk",
      labels: ["enhancement"],
      title_spec: "Imperative",
      description_spec: "Include Context and AC",
      split_subtasks: true,
      split_prompt: "Split work",
      agent_id: "claude",
      agent_model: null,
      agent_effort: null,
      updated_at: "2026-12-01T10:00:00Z",
      created_at: "2026-12-01T10:00:00Z",
    };

    const parentIssue = {
      key: "#100",
      number: 100,
      repo: "acme/klingkrunk",
      summary: "Parent epic issue",
      status: "open",
      assignee: "octocat",
      labels: [],
      url: "https://github.com/acme/klingkrunk/issues/100",
      description: "Parent description",
      sub_issues_summary: { total: 1, completed: 0, percent_completed: 0 },
    };
    const subtaskIssue = {
      key: "#101",
      number: 101,
      repo: "acme/klingkrunk",
      summary: "Implement backend rate limiter",
      status: "open",
      assignee: "octocat",
      labels: [],
      url: "https://github.com/acme/klingkrunk/issues/101",
      parent_key: "#100",
      parent_number: 100,
      description: "Legacy rate limiter notes",
    };
    const standaloneIssue = {
      key: "#102",
      number: 102,
      repo: "acme/klingkrunk",
      summary: "Up-to-date standalone issue",
      status: "open",
      assignee: "octocat",
      labels: [],
      url: "https://github.com/acme/klingkrunk/issues/102",
      description: "Already accurate description",
    };

    await app.boot(
      createPopulatedSeed({
        projects: [project],
        tasks: [],
        issueSpecs: [ghSpec],
        githubAccounts: [createGithubAccount({ id: "github-1" })],
        githubRepoByPath: { "/Users/dev/klingkrunk": ["acme", "klingkrunk"] },
        githubIssues: [parentIssue, subtaskIssue, standaloneIssue],
        codingAgents: [
          { id: "claude", name: "Claude Code", path: "/usr/local/bin/claude" },
        ],
      }),
    );

    await app.sidebar.openProjects();
    await app.projects.openProject("klingkrunk");
    await app.projectPage.selectIssues();

    // Parent issue with sub-tasks hides ActionMenu/Refine; standalone shows ActionMenu with Refine
    await expect(app.projectPage.issueItem("#100")).toBeVisible();
    await expect(app.projectPage.issueActionsTrigger("#100")).toHaveCount(0);
    await expect(app.projectPage.issueActionsTrigger("#102")).toBeVisible();

    // 1. Standalone issue needing no changes -> toast shown, edit view stays closed
    await app.overrideCommand("refine_issue_draft", {
      needs_refinement: false,
      title: standaloneIssue.summary,
      description: standaloneIssue.description,
    });
    await app.projectPage.refineIssue("#102");
    await expect(app.projectPage.refineDialog).toBeVisible();
    await expect(app.projectPage.refineSpecSelect).toHaveValue("10");
    await app.projectPage.refineSubmitButton.click();

    await expect(app.projectPage.refineDialog).toBeHidden();
    await expect(app.projectPage.activeIssueSpecPanel()).toHaveCount(0);
    await expect(app.toast.root).toContainText("Issue #102 needs no changes.");
    await app.toast.dismiss();

    // 2. Expand parent #100 -> sub-task #101 exposes ActionMenu with Refine; test cancel & refinement edit flow
    await app.projectPage.toggleIssueSubtasks("#100");
    await expect(app.projectPage.issueActionsTrigger("#101")).toBeVisible();

    // Cancel an in-flight refinement from the UI
    await app.overrideCommand(
      "refine_issue_draft",
      () => new Promise(() => {}),
    );
    await app.projectPage.refineIssue("#101");
    await app.projectPage.refineSubmitButton.click();
    await expect(app.projectPage.refineCancelButton).toBeVisible();
    await app.projectPage.refineCancelButton.click();
    await expect
      .poll(async () => (await app.getCalls("cancel_issue_draft")).length)
      .toBe(1);

    await app.overrideCommand("refine_issue_draft", (args) => {
      if (args?.feedback) {
        return {
          needs_refinement: true,
          title: `${args.previousDraft?.title || args.currentTitle} (Updated)`,
          description: `${args.previousDraft?.description || args.currentDescription}\n\n## Feedback Applied\n${args.feedback}`,
        };
      }
      return {
        needs_refinement: true,
        title: `Refined: ${args.currentTitle}`,
        description: `## Refined Context\n${args.currentDescription}\n\n## Codebase Check\n- Aligned with latest implementation`,
      };
    });

    // Run refinement -> opens IssueSpecRunner & IssueSpecDraftPreview in edit mode
    await app.projectPage.refineSubmitButton.click();
    await expect(app.projectPage.refineDialog).toBeHidden();

    const activePanel = app.projectPage.activeIssueSpecPanel();
    await expect(activePanel).toBeVisible();
    await expect(app.projectPage.tab("Refine #101")).toBeVisible();
    await expect(activePanel.getByText("Refined Issue")).toBeVisible();
    await expect(activePanel.getByTestId("draft-title")).toHaveText(
      "Refined: Implement backend rate limiter",
    );

    // Regenerate with feedback and save changes to existing issue #101
    await activePanel
      .getByLabel("Feedback to regenerate")
      .fill("Mention Redis store");
    await activePanel.getByRole("button", { name: "Regenerate" }).click();
    await expect(activePanel.getByTestId("draft-title")).toHaveText(
      "Refined: Implement backend rate limiter (Updated)",
    );
    await expect(activePanel.getByTestId("draft-description")).toContainText(
      "Mention Redis store",
    );

    await activePanel.getByRole("button", { name: "Save Changes" }).click();

    await expect
      .poll(
        async () => (await app.getCalls("update_github_issue_content")).length,
      )
      .toBe(1);
    expect((await app.getCalls("update_github_issue_content"))[0].args).toEqual(
      {
        owner: "acme",
        repo: "klingkrunk",
        issueNumber: 101,
        title: "Refined: Implement backend rate limiter (Updated)",
        body: expect.stringContaining("Mention Redis store"),
        connectorId: null,
        projectId: 1,
      },
    );
    expect(await app.getCalls("create_github_issue")).toHaveLength(0);

    await expect(app.toast.root).toContainText("Updated GitHub issue #101.");
    await app.projectPage.toggleIssueSubtasks("#100");
    await expect(
      app.projectPage.issueItem("#101").getByTestId("project-issue-title"),
    ).toHaveText("Refined: Implement backend rate limiter (Updated)");
  });

  test("T1.6 shows Refine errors when no matching Jira spec or write scope exists, and updates Jira issue via MCP", async ({
    app,
  }) => {
    const project = createProject({
      id: 2,
      name: "jira-app",
      path: "/Users/dev/jira-app",
      issue_source: "jira",
    });
    const ghMismatchSpec = {
      id: 20,
      title: "Wrong Hosting Spec",
      project_id: 2,
      project_name: "jira-app",
      project_path: "/Users/dev/jira-app",
      issue_hosting: "github",
      jira_project_key: null,
      jira_issue_type: null,
      github_repo: "acme/jira-app",
      labels: [],
      title_spec: "",
      description_spec: "",
      split_subtasks: false,
      split_prompt: "",
      agent_id: "claude",
      agent_model: null,
      agent_effort: null,
      updated_at: "2026-12-01T10:00:00Z",
      created_at: "2026-12-01T10:00:00Z",
    };
    const jiraSpec = {
      ...ghMismatchSpec,
      id: 21,
      title: "Jira Story Spec",
      issue_hosting: "jira",
      jira_project_key: "ENG",
      jira_issue_type: "Story",
      github_repo: null,
    };
    const jiraIssue = {
      key: "ENG-55",
      summary: "Old Jira story title",
      status: "To Do",
      priority: "Medium",
      issue_type: "Story",
      assignee: null,
      updated: "2026-12-01T10:00:00Z",
      url: "https://acme.atlassian.net/browse/ENG-55",
      description: "Old Jira body",
    };

    // 1. Missing matching Jira spec
    await app.boot(
      createPopulatedSeed({
        projects: [project],
        tasks: [],
        issueSpecs: [ghMismatchSpec],
        atlassianStatus: createAtlassianStatus({
          status: "connected",
          has_jira_write_scope: true,
        }),
        jiraIssues: [jiraIssue],
      }),
    );

    await app.sidebar.openProjects();
    await app.projects.openProject("jira-app");
    await app.projectPage.selectIssues();
    await app.projectPage.refineIssue("ENG-55");
    await expect(app.projectPage.refineNoSpecsError).toContainText(
      "No matching Jira Issue Spec exists",
    );
    await app.projectPage.refineDialog
      .getByRole("button", { name: "Close", exact: true })
      .click();

    // 2. Missing Jira MCP write access
    await app.boot(
      createPopulatedSeed({
        projects: [project],
        tasks: [],
        issueSpecs: [jiraSpec],
        atlassianStatus: createAtlassianStatus({
          status: "connected",
          has_jira_write_scope: false,
        }),
        jiraIssues: [jiraIssue],
      }),
    );
    await app.sidebar.openProjects();
    await app.projects.openProject("jira-app");
    await app.projectPage.selectIssues();
    await app.projectPage.refineIssue("ENG-55");
    await expect(app.projectPage.refineMcpError).toContainText(
      "Jira write permission",
    );
    await expect(app.projectPage.refineSubmitButton).toBeDisabled();

    // 3. Connected with write scope -> updates existing Jira issue
    await app.boot(
      createPopulatedSeed({
        projects: [project],
        tasks: [],
        issueSpecs: [jiraSpec],
        atlassianStatus: createAtlassianStatus({
          status: "connected",
          has_jira_write_scope: true,
        }),
        jiraIssues: [jiraIssue],
      }),
    );
    await app.sidebar.openProjects();
    await app.projects.openProject("jira-app");
    await app.projectPage.selectIssues();
    await app.projectPage.refineIssue("ENG-55");
    await app.projectPage.refineSubmitButton.click();

    const activePanel = app.projectPage.activeIssueSpecPanel();
    await expect(activePanel).toBeVisible();
    await expect(activePanel.getByTestId("draft-title")).toHaveText(
      "Refined: Old Jira story title",
    );
    await activePanel.getByRole("button", { name: "Save Changes" }).click();

    await expect
      .poll(
        async () =>
          (await app.getCalls("update_atlassian_issue_content")).length,
      )
      .toBe(1);
    expect(
      (await app.getCalls("update_atlassian_issue_content"))[0].args,
    ).toEqual({
      issueKey: "ENG-55",
      summary: "Refined: Old Jira story title",
      description: expect.stringContaining("Old Jira body"),
    });
    expect(await app.getCalls("create_atlassian_issue")).toHaveLength(0);
    await expect(app.toast.root).toContainText("Updated Jira issue ENG-55.");
  });

  test("T1.8 displays draft as read-only Markdown, regenerates via feedback, previews files in SideDrawer, and handles VS Code, Finder, errors, and drawer close", async ({
    app,
  }) => {
    const project = createProject({
      id: 1,
      name: "klingkrunk",
      path: "/Users/dev/klingkrunk",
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

    const secondSpec = {
      ...jiraSpec,
      id: 2,
      title: "Frontend Story Spec",
      updated_at: "2026-11-28T09:00:00Z",
      created_at: "2026-11-28T09:00:00Z",
    };

    await app.boot(
      createPopulatedSeed({
        projects: [project],
        tasks: [],
        issueSpecs: [jiraSpec, secondSpec],
        vscodeAvailable: true,
        projectFilesByPath: {
          "/Users/dev/klingkrunk": {
            "src/lib/markdown.js":
              "export function renderMarkdownToHtml(md) {\n  return md;\n}\n",
            "src/App.svelte": "<script>\n  const ready = true;\n</script>\n",
          },
        },
        atlassianStatus: createAtlassianStatus({
          status: "connected",
          has_jira_write_scope: true,
        }),
        codingAgents: [
          { id: "claude", name: "Claude Code", path: "/usr/local/bin/claude" },
        ],
      }),
    );

    await app.overrideCommand("generate_issue_draft", {
      once: true,
      result: {
        title: "Initial Markdown Draft",
        description:
          "## Overview\n\nUpdate `markdown.js` and [App](src/App.svelte), or see [docs](https://example.com) and `missing/file.js`.",
        files: [
          {
            name: "markdown.js",
            path: "src/lib/markdown.js",
            lines: "1-2",
          },
          {
            name: "App.svelte",
            path: "src/App.svelte",
          },
        ],
      },
    });

    await app.sidebar.openIssueSpecs();
    await app.issueSpecs.taskDescriptionInput.fill(
      "Improve markdown preview with file drawer",
    );
    await app.issueSpecs.generateDraftButton.click();

    await expect(app.issueSpecs.draftPreview).toBeVisible();
    await expect(app.issueSpecs.draftTitle).toHaveText(
      "Initial Markdown Draft",
    );
    await expect(app.issueSpecs.draftDescription.locator("h2")).toHaveText(
      "Overview",
    );
    await expect(app.issueSpecs.draftPreview.locator("input")).toHaveCount(0);
    await expect(app.issueSpecs.draftPreview.locator("textarea")).toHaveCount(
      1,
    );

    // External link stays an external anchor
    await expect(
      app.issueSpecs.draftDescription.getByRole("link", { name: "docs" }),
    ).toHaveAttribute("href", "https://example.com");

    // Clicking a project file link opens the right-side SideDrawer
    await app.issueSpecs.draftFileLink("src/lib/markdown.js").click();
    await expect(app.issueSpecs.fileDrawer).toBeVisible();
    await app.issueSpecs.waitForFileDrawerSettled();
    await expect(app.issueSpecs.fileDrawerPath).toHaveText(
      "src/lib/markdown.js",
    );
    await expect(app.issueSpecs.fileDrawerLines).toHaveText("L1-2");
    await expect(app.issueSpecs.fileDrawerContent).toContainText(
      "export function renderMarkdownToHtml(md)",
    );
    await expect(app.issueSpecs.fileDrawerOpenVscodeButton).toBeVisible();
    await expect(app.issueSpecs.fileDrawerRevealFinderButton).toBeVisible();

    // VS Code and Finder actions invoke backend commands
    await app.issueSpecs.fileDrawerOpenVscodeButton.click();
    await expect
      .poll(
        async () => (await app.getCalls("open_project_file_in_vscode")).length,
      )
      .toBe(1);
    expect((await app.getCalls("open_project_file_in_vscode"))[0].args).toEqual(
      {
        projectPath: "/Users/dev/klingkrunk",
        relativePath: "src/lib/markdown.js",
      },
    );

    await app.issueSpecs.fileDrawerRevealFinderButton.click();
    await expect
      .poll(
        async () =>
          (await app.getCalls("reveal_project_file_in_finder")).length,
      )
      .toBe(1);
    expect(
      (await app.getCalls("reveal_project_file_in_finder"))[0].args,
    ).toEqual({
      projectPath: "/Users/dev/klingkrunk",
      relativePath: "src/lib/markdown.js",
    });

    // Clicking a missing file displays an error alert in the drawer
    await app.issueSpecs.draftFileLink("missing/file.js").click();
    await expect(app.issueSpecs.fileDrawerError).toContainText(
      "File does not exist: missing/file.js",
    );

    // Close button dismisses the drawer
    await app.issueSpecs.fileDrawerCloseButton.click();
    await expect(app.issueSpecs.fileDrawer).toBeHidden();

    // Feedback + Regenerate updates the read-only draft
    await app.overrideCommand("generate_issue_draft", {
      once: true,
      result: {
        title: "Regenerated Markdown Draft",
        description: "## Updated\n\nInspect src/App.svelte for changes.",
      },
    });
    await app.issueSpecs.regenFeedbackInput.fill("Focus on App.svelte");
    await app.issueSpecs.regenerateButton.click();
    await expect(app.issueSpecs.draftTitle).toHaveText(
      "Regenerated Markdown Draft",
    );

    // Open file drawer again, then Discard closes it
    await app.issueSpecs.draftFileLink("src/App.svelte").click();
    await expect(app.issueSpecs.fileDrawer).toBeVisible();
    await expect(app.issueSpecs.fileDrawerPath).toHaveText("src/App.svelte");
    await app.issueSpecs.discardDraftButton.click();
    await expect(app.issueSpecs.draftPreview).toHaveCount(0);
    await expect(app.issueSpecs.fileDrawer).toBeHidden();

    // Generate again, open drawer, then switch specs (confirming guard) closes drawer
    await app.overrideCommand("generate_issue_draft", {
      once: true,
      result: {
        title: "Draft before spec switch",
        description: "Check `src/App.svelte`.",
      },
    });
    await app.issueSpecs.generateDraftButton.click();
    await app.issueSpecs.draftFileLink("src/App.svelte").click();
    await expect(app.issueSpecs.fileDrawer).toBeVisible();

    await app.issueSpecs.specListItem("Frontend Story Spec").click();
    await expect(app.confirmDialog.root).toBeVisible();
    await app.confirmDialog.confirm("Discard & Leave");
    await expect(
      app.issueSpecs.runnerHeading("Frontend Story Spec"),
    ).toBeVisible();
    await expect(app.issueSpecs.fileDrawer).toBeHidden();

    // When VS Code is unavailable, the VS Code action is hidden
    await app.boot(
      createPopulatedSeed({
        projects: [project],
        tasks: [],
        issueSpecs: [jiraSpec],
        vscodeAvailable: false,
        projectFilesByPath: {
          "/Users/dev/klingkrunk": {
            "src/App.svelte": "<script></script>",
          },
        },
        atlassianStatus: createAtlassianStatus({
          status: "connected",
          has_jira_write_scope: true,
        }),
        codingAgents: [
          { id: "claude", name: "Claude Code", path: "/usr/local/bin/claude" },
        ],
      }),
    );
    await app.overrideCommand("generate_issue_draft", {
      once: true,
      result: {
        title: "No VS Code Draft",
        description: "Inspect `src/App.svelte`.",
      },
    });
    await app.sidebar.openIssueSpecs();
    await app.issueSpecs.taskDescriptionInput.fill("Check VS Code hidden");
    await app.issueSpecs.generateDraftButton.click();
    await app.issueSpecs.draftFileLink("src/App.svelte").click();
    await expect(app.issueSpecs.fileDrawer).toBeVisible();
    await expect(app.issueSpecs.fileDrawerOpenVscodeButton).toHaveCount(0);
    await expect(app.issueSpecs.fileDrawerRevealFinderButton).toBeVisible();
  });

  test("T1.9 keeps IssueSpecRunner draft content at max-w-4xl without horizontal reflow when opening and closing file drawer on wide viewports", async ({
    app,
    page,
  }) => {
    await page.setViewportSize({ width: 1960, height: 900 });

    const project = createProject({
      id: 1,
      name: "klingkrunk",
      path: "/Users/dev/klingkrunk",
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

    await app.boot(
      createPopulatedSeed({
        projects: [project],
        tasks: [],
        issueSpecs: [jiraSpec],
        projectFilesByPath: {
          "/Users/dev/klingkrunk": {
            "src/App.svelte": "<script>\n  const ready = true;\n</script>\n",
          },
        },
        atlassianStatus: createAtlassianStatus({
          status: "connected",
          has_jira_write_scope: true,
        }),
        codingAgents: [
          { id: "claude", name: "Claude Code", path: "/usr/local/bin/claude" },
        ],
      }),
    );

    await app.overrideCommand("generate_issue_draft", {
      once: true,
      result: {
        title: "Wide Viewport Draft",
        description:
          "Inspect `src/App.svelte` and verify that long prose stays constrained to the same width before and after opening the file drawer.",
      },
    });

    await app.sidebar.openIssueSpecs();
    await app.issueSpecs.taskDescriptionInput.fill("Check wide viewport width");
    await app.issueSpecs.generateDraftButton.click();
    await expect(app.issueSpecs.draftPreview).toBeVisible();

    const boxBeforeOpen = await app.issueSpecs.draftPreview.boundingBox();
    expect(boxBeforeOpen).not.toBeNull();
    expect(boxBeforeOpen.width).toBe(896);

    await app.issueSpecs.draftFileLink("src/App.svelte").click();
    await expect(app.issueSpecs.fileDrawer).toBeVisible();
    await app.issueSpecs.waitForFileDrawerSettled();

    const boxWithDrawerOpen = await app.issueSpecs.draftPreview.boundingBox();
    expect(boxWithDrawerOpen).not.toBeNull();
    expect(boxWithDrawerOpen.width).toBe(boxBeforeOpen.width);

    await app.issueSpecs.fileDrawerCloseButton.click();
    await expect(app.issueSpecs.fileDrawer).toBeHidden();

    const boxAfterClose = await app.issueSpecs.draftPreview.boundingBox();
    expect(boxAfterClose).not.toBeNull();
    expect(boxAfterClose.width).toBe(boxBeforeOpen.width);
  });
});
