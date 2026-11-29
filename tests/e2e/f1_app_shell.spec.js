import {
  createAtlassianStatus,
  createEmptySeed,
  createGithubAccount,
  createLlmModel,
  createPopulatedSeed,
  createTask,
  createTaskSteps,
  expect,
  installSandboxDistRoute,
  test,
} from "./helpers/fixtures.js";
import {
  emitTauriEvent,
  failCommand,
  getCalls,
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

test.describe("Tier 1 — F1 App Shell Core Flows", () => {
  test("T1.1 Cold-start empty state and onboarding CTA opens Create Task dialog", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(page, createEmptySeed());
    await page.goto("/");

    const sidebar = page.locator("aside[aria-label='Task sidebar']");
    await expect(sidebar.getByText("KlingKrunk")).toBeVisible();
    await expect(
      sidebar.locator("h2", { hasText: "Tasks" }).locator("..").locator("span"),
    ).toHaveText("0");
    await expect(sidebar.getByText("No tasks yet")).toBeVisible();

    await expect(
      page.getByRole("heading", { level: 2, name: "No tasks yet" }),
    ).toBeVisible();
    await expect(
      sidebar.getByRole("button", { name: "GitHub Issues" }),
    ).toHaveCount(0);

    await expect
      .poll(async () => {
        const calls = await getCalls(page);
        const cmds = new Set(calls.filter((c) => c.ok).map((c) => c.cmd));
        return [
          "list_tasks",
          "list_projects",
          "get_atlassian_connector_status",
          "list_github_accounts",
          "list_slack_accounts",
          "list_llm_models",
          "get_pr_poll_status",
        ].every((cmd) => cmds.has(cmd));
      })
      .toBe(true);

    await page.getByRole("button", { name: "New Task", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole("heading", { name: "New Task — Select Project" }),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("T1.2 Sidebar navigation switching, aria-current='page', and GitHub Issues visibility", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(page, createPopulatedSeed());
    await page.goto("/");

    const sidebar = page.locator("aside[aria-label='Task sidebar']");
    const taskBtn = sidebar.getByRole("button", {
      name: /SF-101/,
    });
    const projectsBtn = sidebar.getByRole("button", { name: /^Projects/ });
    const atlassianBtn = sidebar.getByRole("button", {
      name: "Atlassian Issues",
    });
    const githubBtn = sidebar.getByRole("button", { name: "GitHub Issues" });
    const settingsBtn = sidebar.getByRole("button", {
      name: "Settings",
      exact: true,
    });

    await expect(githubBtn).toBeVisible();
    await expect(
      atlassianBtn.locator("[title='Atlassian MCP v2 connected']"),
    ).toBeVisible();
    await expect(githubBtn.locator("[title='GitHub connected']")).toBeVisible();
    await expect(taskBtn).toHaveAttribute("aria-current", "page");

    await projectsBtn.click();
    await expect(
      page.getByRole("heading", { level: 1, name: "Projects" }),
    ).toBeVisible();
    await expect(projectsBtn).toHaveAttribute("aria-current", "page");
    await expect(taskBtn).not.toHaveAttribute("aria-current", "page");

    await atlassianBtn.click();
    await expect(
      page.getByRole("heading", { level: 1, name: "Atlassian Issues" }),
    ).toBeVisible();
    await expect(atlassianBtn).toHaveAttribute("aria-current", "page");
    await expect(projectsBtn).not.toHaveAttribute("aria-current", "page");

    await githubBtn.click();
    await expect(
      page.getByRole("heading", { level: 1, name: "GitHub Issues" }),
    ).toBeVisible();
    await expect(githubBtn).toHaveAttribute("aria-current", "page");
    await expect(atlassianBtn).not.toHaveAttribute("aria-current", "page");

    await taskBtn.click();
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "Fix authentication redirect",
      }),
    ).toBeVisible();
    await expect(taskBtn).toHaveAttribute("aria-current", "page");

    await settingsBtn.click();
    const settingsDialog = page.getByRole("dialog", { name: "Settings" });
    await expect(settingsDialog).toBeVisible();
    await expect(
      settingsDialog.getByRole("heading", { level: 2, name: "Settings" }),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("T1.3 Active task list items, in-progress pulse indicator, and multi-task selection", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    const task1 = createTask({
      id: 1,
      issue_key: "SF-101",
      issue_summary: "Fix authentication redirect",
      has_in_progress_step: true,
    });
    const task2 = createTask({
      id: 2,
      issue_key: "SF-102",
      issue_summary: "Fix rate limiter",
      worktree_name: "feat-SF-102-rate-limiter",
      worktree_path:
        "/Users/dev/.sfapp/worktrees/klingkrunk/feat-SF-102-rate-limiter",
      pr_url: null,
      has_in_progress_step: false,
      updated_at: "2026-11-28T09:30:00Z",
    });
    const seed = createPopulatedSeed({
      tasks: [task1, task2],
      stepsByTask: {
        1: createTaskSteps(1, {
          workflow_step_1: {
            status: "in_progress",
            completed_at: null,
          },
        }),
        2: createTaskSteps(2),
      },
      telemetryByTask: { 1: [], 2: [] },
    });

    await installTauriMock(page, seed);
    await page.goto("/");

    const sidebar = page.locator("aside[aria-label='Task sidebar']");
    await expect(
      sidebar.locator("h2", { hasText: "Tasks" }).locator("..").locator("span"),
    ).toHaveText("2");

    const task1Btn = sidebar.locator(
      "button[title='SF-101: Fix authentication redirect']",
    );
    const task2Btn = sidebar.locator(
      "button[title='SF-102: Fix rate limiter']",
    );
    await expect(task1Btn.locator(".animate-pulse")).toHaveCount(1);
    await expect(task1Btn).toContainText(
      "klingkrunk · feat-SF-101-fix-auth-redirect",
    );
    await expect(task2Btn.locator(".animate-pulse")).toHaveCount(0);

    await task2Btn.click();
    await expect(
      page.getByRole("heading", { level: 1, name: "Fix rate limiter" }),
    ).toBeVisible();
    await expect(task2Btn).toHaveAttribute("aria-current", "page");

    await expect
      .poll(async () => {
        const stepCalls = await getCalls(page, "list_task_steps");
        const telCalls = await getCalls(page, "list_task_telemetry");
        return (
          stepCalls.some((c) => c.args.taskId === 2) &&
          telCalls.some((c) => c.args.taskId === 2)
        );
      })
      .toBe(true);
    expect(errors).toEqual([]);
  });

  test("T1.4 Collapsed Archived (N) section expand/collapse and archived task selection", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    const activeTask = createTask({ id: 1, issue_key: "SF-101" });
    const archived1 = createTask({
      id: 2,
      issue_key: "SF-102",
      issue_summary: "Legacy OAuth cleanup",
      archived_at: "2026-11-28T09:00:00Z",
      worktree_name: "",
      worktree_path: "",
      pr_url: null,
    });
    const archived2 = createTask({
      id: 3,
      issue_key: "SF-103",
      issue_summary: "Migrate sqlite pragmas",
      archived_at: "2026-11-28T08:00:00Z",
      worktree_name: "",
      worktree_path: "",
      pr_url: null,
    });
    const seed = createPopulatedSeed({
      tasks: [activeTask, archived1, archived2],
      stepsByTask: {
        1: createTaskSteps(1),
        2: createTaskSteps(2),
        3: createTaskSteps(3),
      },
    });

    await installTauriMock(page, seed);
    await page.goto("/");

    const sidebar = page.locator("aside[aria-label='Task sidebar']");
    await expect(
      sidebar.locator("h2", { hasText: "Tasks" }).locator("..").locator("span"),
    ).toHaveText("1");

    const archivedToggle = sidebar.getByRole("button", {
      name: /Archived \(2\)/,
    });
    await expect(archivedToggle).toBeVisible();
    await expect(archivedToggle).toContainText("▸");

    const archivedItem1 = sidebar.locator(
      "button[title='SF-102: Legacy OAuth cleanup (Archived)']",
    );
    const archivedItem2 = sidebar.locator(
      "button[title='SF-103: Migrate sqlite pragmas (Archived)']",
    );
    await expect(archivedItem1).toHaveCount(0);

    await archivedToggle.click();
    await expect(archivedToggle).toContainText("▾");
    await expect(archivedItem1).toBeVisible();
    await expect(archivedItem2).toBeVisible();

    await archivedItem1.click();
    await expect(
      page.getByRole("heading", { level: 1, name: "Legacy OAuth cleanup" }),
    ).toBeVisible();
    await expect(archivedItem1).toHaveAttribute("aria-current", "page");
    await expect(
      page.locator("header").getByText("Archived", { exact: true }),
    ).toBeVisible();

    await archivedToggle.click();
    await expect(archivedToggle).toContainText("▸");
    await expect(archivedItem1).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("T1.5 StatusFooter pr-poll-status transitions and llm-download-progress Cancel", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    const seed = createPopulatedSeed({
      llmModels: [createLlmModel({ status: "not_installed" })],
    });
    await installTauriMock(page, seed);
    await page.goto("/");

    const footer = page.locator("footer");
    await emitTauriEvent(page, "pr-poll-status", {
      status: "idle",
      completed: 0,
      total: 1,
      lastPolledAtMs: null,
      rateLimitedUntilMs: null,
    });
    await expect(footer.getByText("GitHub: Idle")).toBeVisible();
    await expect(footer.getByText("· 1 PR")).toBeVisible();

    await emitTauriEvent(page, "pr-poll-status", {
      status: "polling",
      completed: 2,
      total: 5,
      lastPolledAtMs: null,
      rateLimitedUntilMs: null,
    });
    await expect(footer.getByText("GitHub: Polling (2/5)")).toBeVisible();
    const progressbar = footer.getByRole("progressbar", {
      name: "GitHub polling progress",
    });
    await expect(progressbar).toHaveAttribute("aria-valuenow", "2");
    await expect(progressbar).toHaveAttribute("aria-valuemax", "5");

    await emitTauriEvent(page, "pr-poll-status", {
      status: "rate_limited",
      completed: 2,
      total: 5,
      lastPolledAtMs: null,
      rateLimitedUntilMs: Date.now() + 25_000,
    });
    await expect(footer.getByText("GitHub: Rate limited")).toBeVisible();
    await expect(footer.getByText(/retry in \d+s/)).toBeVisible();

    await emitTauriEvent(page, "llm-download-progress", {
      modelId: "qwen3-4b-instruct-2507",
      modelName: "Qwen3-4B-Instruct-2507",
      status: "downloading",
      downloadedBytes: 1248640560,
      totalBytes: 2497281120,
      error: null,
    });
    await expect(
      footer.getByText("Downloading Qwen3-4B-Instruct-2507"),
    ).toBeVisible();
    await expect(footer.getByText("50%")).toBeVisible();

    const cancelBtn = footer.getByRole("button", { name: "Cancel" });
    await expect(cancelBtn).toBeEnabled();
    await cancelBtn.click();

    await expect
      .poll(async () => (await getCalls(page, "cancel_llm_download")).length)
      .toBe(1);
    const cancelCalls = await getCalls(page, "cancel_llm_download");
    expect(cancelCalls[0].args).toEqual({
      modelId: "qwen3-4b-instruct-2507",
    });
    await expect(
      footer.getByText("Downloading Qwen3-4B-Instruct-2507"),
    ).toHaveCount(0);
    await expect(page.getByRole("status")).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("T1.6 Global external link capture invokes open_external_url for https:// and http:// links", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    const seed = createPopulatedSeed({
      tasks: [
        createTask({
          id: 1,
          issue_url: "https://acme.atlassian.net/browse/SF-101",
          issue_description:
            "Logs at [Staging](http://staging.example.com/logs)",
        }),
      ],
    });
    await installTauriMock(page, seed);
    await page.goto("/");

    await page
      .getByRole("button", { name: "Toggle issue description" })
      .click();
    const drawer = page.locator("aside[aria-label='Jira description']");
    await expect(drawer).toBeVisible();

    await drawer.getByRole("link", { name: /Open/ }).click();
    await drawer.getByRole("link", { name: "Staging" }).click();

    await expect
      .poll(async () => (await getCalls(page, "open_external_url")).length)
      .toBe(2);
    const urlCalls = await getCalls(page, "open_external_url");
    expect(urlCalls.map((c) => c.args.url)).toEqual([
      "https://acme.atlassian.net/browse/SF-101",
      "http://staging.example.com/logs",
    ]);
    expect(errors).toEqual([]);
  });
});

test.describe("Tier 2 — F1 App Shell Boundary & Error Cases", () => {
  test("T2.1 Disconnected GitHub hides GitHub Issues, 0 archived omits section, all-archived hides empty state", async ({
    page,
    context,
  }) => {
    const errors = attachErrorGuards(page);
    // Sub-case A: disconnected GitHub account + 0 archived tasks
    await installTauriMock(
      page,
      createPopulatedSeed({
        githubAccounts: [createGithubAccount({ status: "disconnected" })],
      }),
    );
    await page.goto("/");

    const sidebar = page.locator("aside[aria-label='Task sidebar']");
    await expect(
      sidebar.getByRole("button", { name: "GitHub Issues" }),
    ).toHaveCount(0);
    await expect(sidebar.getByRole("button", { name: /Archived/ })).toHaveCount(
      0,
    );

    // Sub-case B: only archived tasks present (fresh page)
    const pageB = await context.newPage();
    await installSandboxDistRoute(pageB);
    const errorsB = attachErrorGuards(pageB);
    await installTauriMock(
      pageB,
      createPopulatedSeed({
        tasks: [
          createTask({
            id: 1,
            issue_key: "SF-101",
            issue_summary: "Archived only task",
            archived_at: "2026-11-28T09:00:00Z",
            worktree_name: "",
            worktree_path: "",
            pr_url: null,
          }),
        ],
      }),
    );
    await pageB.goto("/");

    const sidebarB = pageB.locator("aside[aria-label='Task sidebar']");
    await expect(
      sidebarB
        .locator("h2", { hasText: "Tasks" })
        .locator("..")
        .locator("span"),
    ).toHaveText("0");
    await expect(sidebarB.getByText("No tasks yet")).toHaveCount(0);
    await expect(
      sidebarB.getByRole("button", { name: /Archived \(1\)/ }),
    ).toBeVisible();
    await expect(
      pageB.getByRole("heading", { level: 1, name: "Archived only task" }),
    ).toBeVisible();
    await pageB.close();
    expect(errors).toEqual([]);
    expect(errorsB).toEqual([]);
  });

  test("T2.2 llm-download-progress verifying state, error toast, completed toast, and 4500ms auto-dismiss", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await page.clock.install();
    await installTauriMock(
      page,
      createPopulatedSeed({
        llmModels: [createLlmModel({ status: "not_installed" })],
      }),
    );
    await page.goto("/");

    const footer = page.locator("footer");
    await emitTauriEvent(page, "llm-download-progress", {
      modelId: "qwen3-4b-instruct-2507",
      modelName: "Qwen3-4B-Instruct-2507",
      status: "verifying",
      downloadedBytes: 2497281120,
      totalBytes: 2497281120,
      error: null,
    });

    await expect(
      footer.getByText("Verifying Qwen3-4B-Instruct-2507..."),
    ).toBeVisible();
    await expect(footer.getByText("100%")).toBeVisible();
    await expect(footer.getByText(/\//)).toHaveCount(0);
    await expect(footer.getByRole("button", { name: "Cancel" })).toBeDisabled();

    await emitTauriEvent(page, "llm-download-progress", {
      modelId: "qwen3-4b-instruct-2507",
      modelName: "Qwen3-4B-Instruct-2507",
      status: "error",
      downloadedBytes: 0,
      totalBytes: 2497281120,
      error: "Checksum mismatch",
    });

    const toast = page.getByRole("status");
    await expect(toast).toContainText("Checksum mismatch");
    await expect(toast).toHaveClass(/border-rose-500\/40/);

    await emitTauriEvent(page, "llm-download-progress", {
      modelId: "qwen3-4b-instruct-2507",
      modelName: "Qwen3-4B-Instruct-2507",
      status: "completed",
      downloadedBytes: 2497281120,
      totalBytes: 2497281120,
      error: null,
    });
    await expect(toast).toContainText(
      "Qwen3-4B-Instruct-2507 downloaded and verified.",
    );
    await expect(toast).toHaveClass(/border-emerald-500\/40/);

    await page.clock.fastForward(4600);
    await expect(toast).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("T2.3 StatusFooter rate_limited boundaries (null, expired, >=60s) and 0 PRs pluralization", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(page, createPopulatedSeed());
    await page.goto("/");

    const footer = page.locator("footer");
    await emitTauriEvent(page, "pr-poll-status", {
      status: "rate_limited",
      completed: 0,
      total: 2,
      lastPolledAtMs: null,
      rateLimitedUntilMs: null,
    });
    await expect(footer.getByText("GitHub: Rate limited")).toBeVisible();
    await expect(footer.getByText(/retry/)).toHaveCount(0);

    await emitTauriEvent(page, "pr-poll-status", {
      status: "rate_limited",
      completed: 0,
      total: 2,
      lastPolledAtMs: null,
      rateLimitedUntilMs: Date.now() - 5_000,
    });
    await expect(footer.getByText(/retrying\.\.\./)).toBeVisible();

    await emitTauriEvent(page, "pr-poll-status", {
      status: "rate_limited",
      completed: 0,
      total: 2,
      lastPolledAtMs: null,
      rateLimitedUntilMs: Date.now() + 90_000,
    });
    await expect(footer.getByText(/retry in 2m/)).toBeVisible();

    await emitTauriEvent(page, "pr-poll-status", {
      status: "idle",
      completed: 0,
      total: 0,
      lastPolledAtMs: Date.now(),
      rateLimitedUntilMs: null,
    });
    await expect(footer.getByText("GitHub: Idle")).toBeVisible();
    await expect(footer.getByText("· 0 PRs")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("T2.4 Global external link handler ignores mailto:, #, empty href, missing href, and middle-click", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    const seed = createPopulatedSeed({
      tasks: [
        createTask({
          id: 1,
          issue_url: "https://acme.atlassian.net/browse/SF-101",
          issue_description: "Email [Team](mailto:dev@example.com)",
        }),
      ],
    });
    await installTauriMock(page, seed);
    await page.goto("/");

    await page
      .getByRole("button", { name: "Toggle issue description" })
      .click();
    const drawer = page.locator("aside[aria-label='Jira description']");
    await expect(drawer).toBeVisible();

    // Middle-click on https:// link must be ignored
    await drawer
      .getByRole("link", { name: /Open/ })
      .click({ button: "middle" });

    // Prevent native browser navigation for mailto: in bubble phase after App's capture handler runs
    await page.evaluate(() => {
      const container = globalThis.document.createElement("div");
      container.id = "e2e-ignored-links";
      const anchors = [
        { href: "#frag", text: "Hash Link" },
        { href: "", text: "Empty Link" },
        { href: null, text: "Bare Link" },
        { href: "mailto:dev@example.com", text: "Mail Link" },
      ];
      for (const spec of anchors) {
        const a = globalThis.document.createElement("a");
        if (spec.href !== null) a.setAttribute("href", spec.href);
        a.textContent = spec.text;
        a.addEventListener("click", (e) => e.preventDefault());
        container.appendChild(a);
      }
      globalThis.document.body.appendChild(container);
    });

    for (const label of ["Hash Link", "Empty Link", "Bare Link", "Mail Link"]) {
      await page.locator("#e2e-ignored-links").getByText(label).click();
    }

    const calls = await getCalls(page, "open_external_url");
    expect(calls).toHaveLength(0);
    expect(errors).toEqual([]);
  });

  test("T2.5 Startup IPC failure resilience for list_tasks and list_projects", async ({
    page,
    context,
  }) => {
    const errors = attachErrorGuards(page);

    // Sub-case A: list_tasks fails
    await installTauriMock(page, createEmptySeed());
    await failCommand(page, "list_tasks", "SQLite disk I/O error");
    await page.goto("/");

    await expect(page.getByText("SQLite disk I/O error")).toBeVisible();
    await expect(page.getByText("Loading tasks...")).toHaveCount(0);
    await expect(
      page.getByRole("heading", { level: 2, name: "No tasks yet" }),
    ).toBeVisible();
    await page
      .locator("aside[aria-label='Task sidebar']")
      .getByRole("button", { name: /^Projects/ })
      .click();
    await expect(
      page.getByRole("heading", { level: 1, name: "Projects" }),
    ).toBeVisible();
    expect(errors).toEqual([]);

    // Sub-case B: list_projects fails (fresh page)
    const pageB = await context.newPage();
    await installSandboxDistRoute(pageB);
    const errorsB = attachErrorGuards(pageB);
    await installTauriMock(pageB, createEmptySeed());
    await failCommand(pageB, "list_projects", "Projects query failed");
    await pageB.goto("/");

    await expect(pageB.getByText("Projects query failed")).toBeVisible();
    await expect(pageB.getByText("Loading tasks...")).toHaveCount(0);
    await pageB.close();
    expect(errorsB).toEqual([]);
  });

  test("T2.6 Startup connector/poller failures and open_external_url rejection resilience", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(
      page,
      createPopulatedSeed({
        atlassianStatus: createAtlassianStatus({ status: "connected" }),
      }),
    );
    await failCommand(page, "get_atlassian_connector_status", "Atlassian down");
    await failCommand(page, "list_github_accounts", "GitHub down");
    await failCommand(page, "list_slack_accounts", "Slack down");
    await failCommand(page, "list_llm_models", "LLM list down");
    await failCommand(page, "get_pr_poll_status", "Poller down");
    await failCommand(page, "open_external_url", "Opener unavailable");

    await page.goto("/");

    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "Fix authentication redirect",
      }),
    ).toBeVisible();
    const sidebar = page.locator("aside[aria-label='Task sidebar']");
    await expect(
      sidebar.getByRole("button", { name: "GitHub Issues" }),
    ).toHaveCount(0);
    await expect(
      page.locator("footer").getByText("GitHub: Idle"),
    ).toBeVisible();
    await expect(page.locator("footer").getByText("· 0 PRs")).toBeVisible();
    expect(errors).toEqual([]);

    await page
      .getByRole("button", { name: "Toggle issue description" })
      .click();
    const drawer = page.locator("aside[aria-label='Jira description']");
    await drawer.getByRole("link", { name: /Open/ }).click();

    await expect
      .poll(async () => (await getCalls(page, "open_external_url")).length)
      .toBe(1);
    const urlCalls = await getCalls(page, "open_external_url");
    expect(urlCalls[0].ok).toBe(false);
    expect(urlCalls[0].error).toBe("Opener unavailable");
    expect(errors.filter((e) => e.startsWith("pageerror:"))).toEqual([]);
  });
});
