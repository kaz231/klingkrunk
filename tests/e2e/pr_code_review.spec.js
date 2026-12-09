import {
  createPopulatedSeed,
  createPrDetails,
  createUnifiedDiff,
  expect,
  test,
} from "./helpers/fixtures.js";

test.describe("PR Fullscreen Code Review", () => {
  test("shows Code review button only in PR mode, opens fullscreen diff, selects files, and restores previous view on Return", async ({
    app,
  }) => {
    const seed = createPopulatedSeed({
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
    await app.taskHeader.toggleIssueDescription();
    await expect(app.drawer.issue.root).toBeVisible();
    await expect(
      app.drawer.root.getByRole("button", { name: "Code review" }),
    ).toHaveCount(0);

    await app.timeline.openStepLogs("Implement ticket");
    await expect(app.drawer.logs.root).toBeVisible();
    await expect(
      app.drawer.root.getByRole("button", { name: "Code review" }),
    ).toHaveCount(0);

    await app.timeline.openStepReview("Implement ticket");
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
});
