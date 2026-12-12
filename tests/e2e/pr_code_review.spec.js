import {
  createCommitPushStep,
  createPopulatedSeed,
  createPrDetails,
  createTask,
  createTaskSteps,
  createTelemetry,
  createUnifiedDiff,
  expect,
  test,
} from "./helpers/fixtures.js";

test.describe("PR Fullscreen Code Review", () => {
  test("shows Code review button only in PR mode, opens fullscreen diff, selects files, and restores previous view on Return", async ({
    app,
  }) => {
    const seed = createPopulatedSeed({
      stepsByTask: {
        1: [...createTaskSteps(1), createCommitPushStep()],
      },
      telemetryByTask: {
        1: [
          createTelemetry({ task_id: 1 }),
          createTelemetry({ id: 22, task_id: 1, step_key: "workflow_step_3" }),
        ],
      },
      prDetailsByUrl: {
        "https://github.com/acme/klingkrunk/pull/88": createPrDetails({
          number: 88,
          title: "Fix authentication redirect query params",
          url: "https://github.com/acme/klingkrunk/pull/88",
          head_ref: "feat/SF-101-fix-auth-redirect",
          base_ref: "main",
        }),
      },
      prDiffByTask: {
        1: createUnifiedDiff(),
      },
    });

    await app.boot(seed);

    // Other drawer modes must not render the Code review button
    await app.timeline.openStepLogs("Implement ticket");
    await expect(app.drawer.logs.root).toBeVisible();
    await expect(
      app.drawer.root.getByRole("button", { name: "Code review" }),
    ).toHaveCount(0);

    await app.timeline.openStepReview("Commit changes");
    await expect(app.drawer.diff.root).toBeVisible();
    await expect(
      app.drawer.root.getByRole("button", { name: "Code review" }),
    ).toHaveCount(0);

    // PR mode shows the Code review icon button with tooltip in the header
    await app.taskHeader.openPrDetails();
    await expect(app.drawer.pr.root).toBeVisible();
    await expect(app.drawer.pr.codeReviewButton).toBeVisible();
    await expect(app.drawer.pr.codeReviewButton).toHaveAttribute(
      "title",
      "Code review",
    );

    // Open fullscreen code review
    await app.clearCalls();
    await app.drawer.pr.openCodeReview();

    const modal = app.prCodeReviewModal;
    await expect(modal.root).toBeVisible();
    await expect(
      modal.titleHeading("Fix authentication redirect query params"),
    ).toBeVisible();
    await expect(modal.githubLink).toHaveAttribute(
      "href",
      "https://github.com/acme/klingkrunk/pull/88",
    );
    await expect(modal.returnButton).toBeVisible();

    await expect
      .poll(async () => (await app.getCalls("get_task_pr_diff")).length)
      .toBe(1);
    const diffCalls = await app.getCalls("get_task_pr_diff");
    expect(diffCalls[0].args).toEqual({
      taskId: 1,
      baseRef: "main",
      headRef: "feat/SF-101-fix-auth-redirect",
    });

    // Verify file tree and selecting files
    await expect(modal.fileTree).toBeVisible();
    await expect(modal.fileTreeItem("src/lib/authRedirect.js")).toBeVisible();
    await expect(modal.fileTreeItem("src/auth.js")).toBeVisible();
    await expect(modal.fileTreeItem("src/legacyAuth.js")).toBeVisible();
    await expect(modal.fileTreeItem("src/sessionStore.js")).toBeVisible();

    await modal.selectFile("src/auth.js");
    await expect(modal.selectedFileHeader).toContainText("src/auth.js");
    await expect(modal.diffPane).toContainText(
      "const target = preserveQueryParams(nextUrl, req.search);",
    );

    // Syntax highlighting + distinct added/removed line styling
    await expect(modal.diffLines("add").first()).toHaveClass(
      /bg-status-success-subtle/,
    );
    await expect(modal.diffLines("del").first()).toHaveClass(
      /bg-status-danger-subtle/,
    );
    await expect(
      modal.diffLines("add").first().locator(".sh__token--keyword"),
    ).toBeVisible();

    // Renamed file shows oldPath -> newPath
    await modal.selectFile("src/sessionStore.js");
    await expect(modal.selectedFileHeader).toContainText(
      "src/oldSession.js → src/sessionStore.js",
    );

    // Read-only: no comment or review submission controls
    await expect(modal.root.getByRole("textbox")).toHaveCount(0);
    await expect(
      modal.root.getByRole("button", { name: /submit review|comment/i }),
    ).toHaveCount(0);

    // Clicking GitHub link triggers open_external_url
    await modal.githubLink.click();
    await expect
      .poll(async () => (await app.getCalls("open_external_url")).length)
      .toBe(1);

    // Clicking Return closes fullscreen view and restores the PR drawer
    await modal.returnToPrevious();
    await expect(modal.root).toBeHidden();
    await expect(app.drawer.pr.root).toBeVisible();
    await expect(app.drawer.pr.root).toContainText("Pull Request · #88");
  });

  test("handles loading, error recovery, and empty diff states", async ({
    app,
  }) => {
    await app.boot(
      createPopulatedSeed({
        prDiffByTask: {
          1: "",
        },
      }),
    );

    await app.taskHeader.openPrDetails();
    await expect(app.drawer.pr.root).toBeVisible();

    // First fail get_task_pr_diff to verify loading/error state
    await app.failCommand("get_task_pr_diff", "Base branch 'main' not found", {
      once: true,
    });
    await app.drawer.pr.openCodeReview();

    const modal = app.prCodeReviewModal;
    await expect(modal.error).toBeVisible();
    await expect(modal.error).toContainText("Base branch 'main' not found");

    // Retry succeeds and shows empty state when git diff returns no files
    await modal.root.getByRole("button", { name: "Retry" }).click();
    await expect(modal.empty).toBeVisible();
    await expect(modal.empty).toContainText("No changed files");

    await modal.returnToPrevious();
    await expect(modal.root).toBeHidden();
    await expect(app.drawer.pr.root).toBeVisible();
  });

  test("prepares updated diffs in real time when reopening code review", async ({
    app,
  }) => {
    const seed = createPopulatedSeed({
      stepsByTask: {
        1: [...createTaskSteps(1), createCommitPushStep()],
      },
      telemetryByTask: {
        1: [
          createTelemetry({ task_id: 1 }),
          createTelemetry({ id: 22, task_id: 1, step_key: "workflow_step_3" }),
        ],
      },
      prDetailsByUrl: {
        "https://github.com/acme/klingkrunk/pull/88": createPrDetails({
          number: 88,
          title: "Real-time diff PR",
          url: "https://github.com/acme/klingkrunk/pull/88",
          head_ref: "feat/SF-101-fix-auth-redirect",
          base_ref: "main",
        }),
      },
      prDiffByTask: {
        1: createUnifiedDiff(),
      },
    });

    await app.boot(seed);
    await app.taskHeader.openPrDetails();
    await app.drawer.pr.openCodeReview();

    const modal = app.prCodeReviewModal;
    await expect(modal.fileTreeItem("src/auth.js")).toBeVisible();
    await expect(modal.fileTreeItem("src/realtimeUpdate.js")).toHaveCount(0);

    await modal.returnToPrevious();
    await expect(modal.root).toBeHidden();

    // Simulate new commits added to the branch after initial review
    await app.overrideCommand("get_task_pr_diff", {
      result: [
        "diff --git a/src/realtimeUpdate.js b/src/realtimeUpdate.js",
        "new file mode 100644",
        "--- /dev/null",
        "+++ b/src/realtimeUpdate.js",
        "@@ -0,0 +1,2 @@",
        "+export const realTime = true;",
        "+export const updatedAt = 'now';",
      ].join("\n"),
    });

    await app.drawer.pr.openCodeReview();
    await expect(modal.fileTreeItem("src/realtimeUpdate.js")).toBeVisible();
    await expect(modal.diffPane).toContainText("export const realTime = true;");
  });

  test("hides code review for merged PRs and archived workflows, and auto-closes on merge or archive", async ({
    app,
  }) => {
    const baseSeed = createPopulatedSeed();
    const project = baseSeed.projects[0];

    const openTask = createTask({
      id: 1,
      project_id: project.id,
      project_name: project.name,
      project_path: project.path,
      issue_key: "SF-101",
      issue_summary: "Open PR task",
      pr_url: "https://github.com/acme/klingkrunk/pull/101",
      archived_at: null,
    });
    const mergedTask = createTask({
      id: 2,
      project_id: project.id,
      project_name: project.name,
      project_path: project.path,
      issue_key: "SF-102",
      issue_summary: "Merged PR task",
      pr_url: "https://github.com/acme/klingkrunk/pull/102",
      archived_at: null,
    });
    const archivedTask = createTask({
      id: 3,
      project_id: project.id,
      project_name: project.name,
      project_path: project.path,
      issue_key: "SF-103",
      issue_summary: "Archived PR task",
      pr_url: "https://github.com/acme/klingkrunk/pull/103",
      archived_at: "2026-12-09T12:00:00Z",
    });
    const archiveTargetTask = createTask({
      id: 4,
      project_id: project.id,
      project_name: project.name,
      project_path: project.path,
      issue_key: "SF-104",
      issue_summary: "Archive while open task",
      pr_url: "https://github.com/acme/klingkrunk/pull/104",
      archived_at: null,
    });

    const openDetails = createPrDetails({
      number: 101,
      state: "open",
      title: "Open PR",
      url: openTask.pr_url,
    });
    const mergedDetails = createPrDetails({
      number: 102,
      state: "merged",
      title: "Merged PR",
      url: mergedTask.pr_url,
    });
    const archivedDetails = createPrDetails({
      number: 103,
      state: "open",
      title: "Archived Task PR",
      url: archivedTask.pr_url,
    });
    const archiveTargetDetails = createPrDetails({
      number: 104,
      state: "open",
      title: "Archive Target PR",
      url: archiveTargetTask.pr_url,
    });

    await app.boot({
      ...baseSeed,
      tasks: [openTask, mergedTask, archivedTask, archiveTargetTask],
      stepsByTask: {
        1: createTaskSteps(1),
        2: createTaskSteps(2),
        3: createTaskSteps(3),
        4: createTaskSteps(4),
      },
      prDetailsByTask: {
        1: openDetails,
        2: mergedDetails,
        3: archivedDetails,
        4: archiveTargetDetails,
      },
      prDetailsByUrl: {
        [openTask.pr_url]: openDetails,
        [mergedTask.pr_url]: mergedDetails,
        [archivedTask.pr_url]: archivedDetails,
        [archiveTargetTask.pr_url]: archiveTargetDetails,
      },
      prDiffByTask: {
        1: createUnifiedDiff(),
        4: createUnifiedDiff(),
      },
    });

    // 1) Open PR shows the button and opens fullscreen code review
    await app.sidebar.selectTask("SF-101");
    await app.taskHeader.openPrDetails();
    await expect(app.drawer.pr.root).toBeVisible();
    await expect(app.drawer.pr.codeReviewButton).toBeVisible();
    await app.drawer.pr.openCodeReview();

    const modal = app.prCodeReviewModal;
    await expect(modal.root).toBeVisible();
    await expect(modal.fileTree).toBeVisible();

    // 2) Merging the PR while code review is open closes the view and hides the button
    await app.overrideCommand("get_task_pr_details", ({ prUrl }, state) => {
      const details = state.prDetailsByUrl[prUrl];
      if (prUrl === "https://github.com/acme/klingkrunk/pull/101" && details) {
        return { ...details, state: "merged" };
      }
      return details;
    });
    await app.emitEvent("pr-updated", {
      task_id: openTask.id,
      pr_state: "merged",
      draft: false,
      merged: true,
    });
    await expect(modal.root).toBeHidden();
    await expect(app.drawer.pr.codeReviewButton).toHaveCount(0);

    // 3) Merged PR task hides the code review button
    await app.sidebar.selectTask("SF-102");
    await app.taskHeader.openPrDetails();
    await expect(app.drawer.pr.root).toContainText("Merged");
    await expect(app.drawer.pr.codeReviewButton).toHaveCount(0);

    // 4) Archived workflow hides the code review button
    await app.sidebar.selectProject("klingkrunk");
    await app.projectPage.selectArchived();
    await app.projectPage.openArchivedWorkflow("SF-103");
    await app.taskHeader.openPrDetails();
    await expect(app.drawer.pr.root).toContainText("Pull Request · #103");
    await expect(app.drawer.pr.codeReviewButton).toHaveCount(0);

    // 5) Archiving an active workflow hides the code review button immediately
    await app.sidebar.selectTask("SF-104");
    await app.taskHeader.openPrDetails();
    await expect(app.drawer.pr.codeReviewButton).toBeVisible();
    await app.taskHeader.archiveTask();
    await expect(app.taskHeader.archivedBadge).toBeVisible();
    await expect(app.drawer.pr.codeReviewButton).toHaveCount(0);
  });
});
