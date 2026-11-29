import {
  createPopulatedSeed,
  createTask,
  createTaskSteps,
  createTerminalBacklog,
  expect,
  installSandboxDistRoute,
  test,
} from "./helpers/fixtures.js";
import {
  clearCalls,
  emitTauriEvent,
  failCommand,
  getCalls,
  installTauriMock,
  overrideCommand,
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

test.describe("Tier 1 — F7 Embedded PTY Terminal & Tabs Core Flows", () => {
  test("T1.1 Spawn zsh terminal from TaskHeader, render output, and send interactive input", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(page, createPopulatedSeed());
    await page.goto("/");

    await page
      .getByRole("button", { name: "Open Terminal in Worktree" })
      .click();

    await expect
      .poll(async () => (await getCalls(page, "spawn_terminal")).length)
      .toBe(1);
    const spawnCalls = await getCalls(page, "spawn_terminal");
    const termId = spawnCalls[0].args.id;
    expect(spawnCalls[0].args.cwd).toBe(
      "/Users/dev/.sfapp/worktrees/klingkrunk/feat-SF-101-fix-auth-redirect",
    );
    expect(spawnCalls[0].args.cols).toBeGreaterThanOrEqual(40);
    expect(spawnCalls[0].args.rows).toBeGreaterThanOrEqual(10);

    const tablist = page.getByRole("tablist", { name: "Task tabs" });
    await expect(tablist.getByRole("tab", { name: /zsh/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    const activePanel = page.locator('[role="tabpanel"]:not(.hidden)');
    await expect(activePanel.locator(".xterm")).toBeVisible();

    await emitTauriEvent(
      page,
      `terminal-output-${termId}`,
      createTerminalBacklog("dev@sf % "),
    );
    await expect(activePanel.locator(".xterm-rows")).toContainText("dev@sf %");

    await activePanel.locator(".xterm").click();
    await page.keyboard.type("pwd");
    await page.keyboard.press("Enter");

    await expect
      .poll(async () => {
        const writes = await getCalls(page, "write_terminal");
        return writes.map((w) => w.args.data).join("");
      })
      .toContain("pwd\r");
    expect(errors).toEqual([]);
  });

  test("T1.2 Open additional terminal tab via + and switch between Overview and terminal tabs", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(page, createPopulatedSeed());
    await page.goto("/");

    await page
      .getByRole("button", { name: "Open Terminal in Worktree" })
      .click();
    await expect
      .poll(async () => (await getCalls(page, "spawn_terminal")).length)
      .toBe(1);
    const firstId = (await getCalls(page, "spawn_terminal"))[0].args.id;
    await emitTauriEvent(
      page,
      `terminal-output-${firstId}`,
      createTerminalBacklog("TAB_ONE_READY\r\n"),
    );

    await page.getByRole("button", { name: "New terminal tab" }).click();
    await expect
      .poll(async () => (await getCalls(page, "spawn_terminal")).length)
      .toBe(2);

    const tablist = page.getByRole("tablist", { name: "Task tabs" });
    const zshTabs = tablist.getByRole("tab", { name: /zsh/ });
    await expect(zshTabs).toHaveCount(2);
    await expect(zshTabs.nth(1)).toHaveAttribute("aria-selected", "true");

    // Switch to Overview tab -> Execution Timeline visible, terminal panels hidden
    await tablist.getByRole("tab", { name: "Overview" }).click();
    await expect(
      page.getByRole("heading", { level: 2, name: "Execution Timeline" }),
    ).toBeVisible();
    await expect(
      page.locator('[role="tabpanel"]:not(.hidden) .xterm'),
    ).toHaveCount(0);

    // Switch back to first terminal tab -> buffer preserved, no extra spawn_terminal
    await zshTabs.nth(0).click();
    await expect(zshTabs.nth(0)).toHaveAttribute("aria-selected", "true");
    await expect(
      page.locator('[role="tabpanel"]:not(.hidden) .xterm-rows'),
    ).toContainText("TAB_ONE_READY");
    expect(await getCalls(page, "spawn_terminal")).toHaveLength(2);
    expect(errors).toEqual([]);
  });

  test("T1.3 Resume Claude Session from completed AI step opens tab and runs claude --resume", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(page, createPopulatedSeed());
    await page.goto("/");

    await page
      .getByRole("button", { name: "Claude Session", exact: true })
      .click();

    const tablist = page.getByRole("tablist", { name: "Task tabs" });
    await expect(
      tablist.getByRole("tab", { name: /Claude Session/ }),
    ).toHaveAttribute("aria-selected", "true");

    await expect
      .poll(async () => (await getCalls(page, "write_terminal")).length)
      .toBe(1);
    const spawnCalls = await getCalls(page, "spawn_terminal");
    expect(spawnCalls[0].args.cwd).toBe(
      "/Users/dev/.sfapp/worktrees/klingkrunk/feat-SF-101-fix-auth-redirect",
    );
    const writeCalls = await getCalls(page, "write_terminal");
    expect(writeCalls[0].args.data).toBe(
      "claude --resume 'sess-claude-abc123'\n",
    );
    expect(errors).toEqual([]);
  });

  test("T1.4 Live task-agent-terminal attach renders pre-seeded backlog and live output", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    const seed = createPopulatedSeed({
      terminals: {
        "agent-pty-1": {
          id: "agent-pty-1",
          backlog: createTerminalBacklog("Initial backlog line\r\n"),
          writes: [],
          closed: false,
        },
      },
    });
    await installTauriMock(page, seed);
    await page.goto("/");

    await emitTauriEvent(page, "task-agent-terminal", {
      task_id: 1,
      step_key: "workflow_step_1",
      terminal_id: "agent-pty-1",
      title: "Agent PTY",
    });

    const tablist = page.getByRole("tablist", { name: "Task tabs" });
    await expect(
      tablist.getByRole("tab", { name: /Agent PTY/ }),
    ).toHaveAttribute("aria-selected", "true");

    await expect
      .poll(async () => (await getCalls(page, "attach_terminal")).length)
      .toBe(1);
    expect((await getCalls(page, "attach_terminal"))[0].args).toEqual({
      id: "agent-pty-1",
    });
    await expect
      .poll(async () => (await getCalls(page, "resize_terminal")).length)
      .toBeGreaterThanOrEqual(1);

    const activeRows = page.locator(
      '[role="tabpanel"]:not(.hidden) .xterm-rows',
    );
    await expect(activeRows).toContainText("Initial backlog line");

    await emitTauriEvent(
      page,
      "terminal-output-agent-pty-1",
      createTerminalBacklog("Live streamed chunk\r\n"),
    );
    await expect(activeRows).toContainText("Live streamed chunk");
    expect(errors).toEqual([]);
  });

  test("T1.5 terminal-exit-<id> marker and closing exited vs active tabs", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(page, createPopulatedSeed());
    await page.goto("/");

    // Open tab 1 and emit exit
    await page
      .getByRole("button", { name: "Open Terminal in Worktree" })
      .click();
    await expect
      .poll(async () => (await getCalls(page, "spawn_terminal")).length)
      .toBe(1);
    const id1 = (await getCalls(page, "spawn_terminal"))[0].args.id;

    await emitTauriEvent(page, `terminal-exit-${id1}`, null);
    await expect(
      page.locator('[role="tabpanel"]:not(.hidden) .xterm-rows'),
    ).toContainText("[Process exited]");

    // Closing exited tab must NOT invoke close_terminal
    await page.getByRole("button", { name: "Close zsh tab" }).click();
    expect(await getCalls(page, "close_terminal")).toHaveLength(0);
    await expect(
      page.getByRole("heading", { level: 2, name: "Execution Timeline" }),
    ).toBeVisible();

    // Open active tab 2 and close immediately -> MUST invoke close_terminal
    await page
      .getByRole("button", { name: "Open Terminal in Worktree" })
      .click();
    await expect
      .poll(async () => (await getCalls(page, "spawn_terminal")).length)
      .toBe(2);
    const id2 = (await getCalls(page, "spawn_terminal"))[1].args.id;

    await page.getByRole("button", { name: "Close zsh tab" }).click();
    await expect
      .poll(async () => (await getCalls(page, "close_terminal")).length)
      .toBe(1);
    expect((await getCalls(page, "close_terminal"))[0].args).toEqual({
      id: id2,
    });
    await expect(
      page.getByRole("heading", { level: 2, name: "Execution Timeline" }),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("T1.6 Viewport resize triggers ResizeObserver and invokes resize_terminal", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(page, createPopulatedSeed());
    await page.goto("/");

    await page
      .getByRole("button", { name: "Open Terminal in Worktree" })
      .click();
    await expect
      .poll(async () => (await getCalls(page, "spawn_terminal")).length)
      .toBe(1);
    const termId = (await getCalls(page, "spawn_terminal"))[0].args.id;

    await clearCalls(page);
    await page.setViewportSize({ width: 960, height: 600 });

    await expect
      .poll(async () => (await getCalls(page, "resize_terminal")).length)
      .toBeGreaterThanOrEqual(1);
    const resizeCalls = await getCalls(page, "resize_terminal");
    expect(resizeCalls[0].args.id).toBe(termId);
    expect(resizeCalls[0].args.cols).toBeGreaterThan(0);
    expect(resizeCalls[0].args.rows).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  });
});

test.describe("Tier 2 — F7 Embedded PTY Terminal Boundary & Error Cases", () => {
  test("T2.1 spawn_terminal and attach_terminal failures render inline error without close_terminal", async ({
    page,
    context,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(page, createPopulatedSeed());
    await failCommand(page, "spawn_terminal", "PTY allocation failed");
    await page.goto("/");

    await page
      .getByRole("button", { name: "Open Terminal in Worktree" })
      .click();
    await expect(
      page.locator('[role="tabpanel"]:not(.hidden) .xterm-rows'),
    ).toContainText("Failed to start zsh: PTY allocation failed");

    await page.getByRole("button", { name: "Close zsh tab" }).click();
    expect(await getCalls(page, "close_terminal")).toHaveLength(0);
    expect(errors).toEqual([]);

    // Sub-case B: attach_terminal failure when missing pre-seeded terminal
    const pageB = await context.newPage();
    await installSandboxDistRoute(pageB);
    const errorsB = attachErrorGuards(pageB);
    await installTauriMock(pageB, createPopulatedSeed());
    await pageB.goto("/");

    await emitTauriEvent(pageB, "task-agent-terminal", {
      task_id: 1,
      step_key: "workflow_step_1",
      terminal_id: "missing-pty",
      title: "Missing PTY",
    });
    await expect(
      pageB.locator('[role="tabpanel"]:not(.hidden) .xterm-rows'),
    ).toContainText(
      "Failed to start zsh: Terminal session not found: missing-pty",
    );
    await pageB.getByRole("button", { name: "Close Missing PTY tab" }).click();
    expect(await getCalls(pageB, "close_terminal")).toHaveLength(0);
    await pageB.close();
    expect(errorsB).toEqual([]);
  });

  test("T2.2 write_terminal failure on initialCommand and interactive typing without crashes", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(page, createPopulatedSeed());
    await failCommand(page, "write_terminal", "Broken pipe");
    await page.goto("/");

    await page
      .getByRole("button", { name: "Claude Session", exact: true })
      .click();
    const activePanel = page.locator('[role="tabpanel"]:not(.hidden)');
    await expect(activePanel.locator(".xterm-rows")).toContainText(
      "Failed to send initial command: Broken pipe",
    );

    // Interactive typing while write_terminal still fails must not throw pageerror or console.error
    await activePanel.locator(".xterm").click();
    await page.keyboard.type("ls");
    await page.keyboard.press("Enter");
    await expect
      .poll(async () => (await getCalls(page, "write_terminal")).length)
      .toBeGreaterThanOrEqual(2);
    expect(errors).toEqual([]);
  });

  test("T2.3 Multi-task activeTabByTask and terminal buffer isolation", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    const task1 = createTask({ id: 1, issue_key: "SF-101" });
    const task2 = createTask({
      id: 2,
      issue_key: "SF-202",
      issue_summary: "Second task",
      worktree_name: "feat-SF-202",
      worktree_path: "/Users/dev/.sfapp/worktrees/klingkrunk/feat-SF-202",
      pr_url: null,
      updated_at: "2026-11-28T09:30:00Z",
    });

    await installTauriMock(
      page,
      createPopulatedSeed({
        tasks: [task1, task2],
        stepsByTask: { 1: createTaskSteps(1), 2: createTaskSteps(2) },
      }),
    );
    await page.goto("/");

    await page
      .getByRole("button", { name: "Open Terminal in Worktree" })
      .click();
    await expect
      .poll(async () => (await getCalls(page, "spawn_terminal")).length)
      .toBe(1);
    const id1 = (await getCalls(page, "spawn_terminal"))[0].args.id;
    await emitTauriEvent(
      page,
      `terminal-output-${id1}`,
      createTerminalBacklog("TASK1_OUTPUT\r\n"),
    );
    await expect(
      page.locator('[role="tabpanel"]:not(.hidden) .xterm-rows'),
    ).toContainText("TASK1_OUTPUT");

    // Switch to Task 2 -> Overview active, Task 1 terminal hidden
    const sidebar = page.locator("aside[aria-label='Task sidebar']");
    await sidebar.locator("button[title='SF-202: Second task']").click();
    await expect(
      page.getByRole("heading", { level: 2, name: "Execution Timeline" }),
    ).toBeVisible();

    await page
      .getByRole("button", { name: "Open Terminal in Worktree" })
      .click();
    await expect
      .poll(async () => (await getCalls(page, "spawn_terminal")).length)
      .toBe(2);
    const spawnCalls = await getCalls(page, "spawn_terminal");
    expect(spawnCalls[1].args.cwd).toBe(
      "/Users/dev/.sfapp/worktrees/klingkrunk/feat-SF-202",
    );
    const id2 = spawnCalls[1].args.id;
    await emitTauriEvent(
      page,
      `terminal-output-${id2}`,
      createTerminalBacklog("TASK2_OUTPUT\r\n"),
    );

    const activeRows = page.locator(
      '[role="tabpanel"]:not(.hidden) .xterm-rows',
    );
    await expect(activeRows).toContainText("TASK2_OUTPUT");
    await expect(activeRows).not.toContainText("TASK1_OUTPUT");

    // Switch back to Task 1 -> Task 1 terminal tab auto-restored
    await sidebar
      .locator("button[title='SF-101: Fix authentication redirect']")
      .click();
    await expect(activeRows).toContainText("TASK1_OUTPUT");
    await expect(activeRows).not.toContainText("TASK2_OUTPUT");
    expect(errors).toEqual([]);
  });

  test("T2.4 UTF-8 multi-byte split chunks and ANSI color escape sequences", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(page, createPopulatedSeed());
    await page.goto("/");

    await page
      .getByRole("button", { name: "Open Terminal in Worktree" })
      .click();
    await expect
      .poll(async () => (await getCalls(page, "spawn_terminal")).length)
      .toBe(1);
    const termId = (await getCalls(page, "spawn_terminal"))[0].args.id;

    // Rocket emoji "🚀" is [0xF0, 0x9F, 0x9A, 0x80] — split across two events
    await emitTauriEvent(page, `terminal-output-${termId}`, [0xf0, 0x9f]);
    await emitTauriEvent(page, `terminal-output-${termId}`, [
      0x9a,
      0x80,
      ...createTerminalBacklog(" \x1b[32mPASS\x1b[0m \x1b[31mFAIL\x1b[0m\r\n"),
    ]);

    const activeRows = page.locator(
      '[role="tabpanel"]:not(.hidden) .xterm-rows',
    );
    await expect(activeRows).toContainText("🚀 PASS FAIL");
    expect(errors).toEqual([]);
  });

  test("T2.5 Unmount while spawn_terminal is pending, duplicate task-agent-terminal idempotency, and archived ignore", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    const activeTask = createTask({ id: 1 });
    const archivedTask = createTask({
      id: 2,
      issue_key: "SF-202",
      issue_summary: "Archived task",
      archived_at: "2026-11-28T09:00:00Z",
      worktree_name: "",
      worktree_path: "",
      pr_url: null,
      updated_at: "2026-11-28T09:00:00Z",
    });
    await installTauriMock(
      page,
      createPopulatedSeed({
        tasks: [activeTask, archivedTask],
        stepsByTask: { 1: createTaskSteps(1), 2: createTaskSteps(2) },
        terminals: {
          "agent-dup-1": {
            id: "agent-dup-1",
            backlog: createTerminalBacklog("Deduped PTY\r\n"),
            writes: [],
            closed: false,
          },
        },
      }),
    );
    await overrideCommand(page, "spawn_terminal", (args) => {
      return new globalThis.Promise((resolve) => {
        globalThis.__pendingSpawn = { id: args.id, resolve };
      });
    });
    await page.goto("/");

    // Start spawning then close tab before spawn resolves
    await page
      .getByRole("button", { name: "Open Terminal in Worktree" })
      .click();
    await expect
      .poll(async () => page.evaluate(() => Boolean(globalThis.__pendingSpawn)))
      .toBe(true);

    await page.getByRole("button", { name: "Close zsh tab" }).click();
    await page.evaluate(() => {
      globalThis.__pendingSpawn.resolve(null);
    });

    await expect
      .poll(async () => (await getCalls(page, "close_terminal")).length)
      .toBe(1);

    // Duplicate task-agent-terminal creates only 1 tab
    await emitTauriEvent(page, "task-agent-terminal", {
      task_id: 1,
      step_key: "workflow_step_1",
      terminal_id: "agent-dup-1",
      title: "Agent Run",
    });
    await emitTauriEvent(page, "task-agent-terminal", {
      task_id: 1,
      step_key: "workflow_step_1",
      terminal_id: "agent-dup-1",
      title: "Agent Run",
    });

    const tablist = page.getByRole("tablist", { name: "Task tabs" });
    await expect(tablist.getByRole("tab", { name: /Agent Run/ })).toHaveCount(
      1,
    );

    // Archived task task-agent-terminal is ignored
    await emitTauriEvent(page, "task-agent-terminal", {
      task_id: 2,
      step_key: "workflow_step_1",
      terminal_id: "agent-archived-1",
      title: "Archived PTY",
    });
    await expect(
      tablist.getByRole("tab", { name: /Archived PTY/ }),
    ).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("T2.6 Archiving task closes its active terminal tabs and hides terminal triggers", async ({
    page,
  }) => {
    const errors = attachErrorGuards(page);
    await installTauriMock(page, createPopulatedSeed());
    await page.goto("/");

    await page
      .getByRole("button", { name: "Open Terminal in Worktree" })
      .click();
    await expect
      .poll(async () => (await getCalls(page, "spawn_terminal")).length)
      .toBe(1);
    const termId = (await getCalls(page, "spawn_terminal"))[0].args.id;

    await page
      .getByRole("button", { name: "Archive task and remove worktree" })
      .click();

    await expect
      .poll(async () => (await getCalls(page, "close_terminal")).length)
      .toBe(1);
    expect((await getCalls(page, "close_terminal"))[0].args).toEqual({
      id: termId,
    });

    const tablist = page.getByRole("tablist", { name: "Task tabs" });
    await expect(tablist.getByRole("tab", { name: /zsh/ })).toHaveCount(0);
    await expect(
      tablist.getByRole("tab", { name: "Overview" }),
    ).toHaveAttribute("aria-selected", "true");
    await expect(
      page.getByRole("button", { name: "Open Terminal in Worktree" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "New terminal tab" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Claude Session" }),
    ).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});
