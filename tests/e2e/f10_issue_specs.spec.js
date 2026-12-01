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
});
