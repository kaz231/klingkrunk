import {
  createPopulatedSeed,
  createTask,
  createTaskSteps,
  createTelemetry,
  createTerminalBacklog,
  expect,
  test,
} from "./helpers/fixtures.js";
import { SOFT_BREAK_SEQUENCE } from "../../src/lib/features/terminals/terminalKeys.js";

test.describe("Tier 1 — F7 Embedded PTY Terminal & Tabs Core Flows", () => {
  test("T1.1 Spawn zsh terminal from TaskTabBar, render output, and send interactive input", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed());

    await expect(app.taskHeader.openTerminalButton).toHaveCount(0);
    await app.taskTabs.openNewTerminalTab();

    await expect
      .poll(async () => (await app.getCalls("spawn_terminal")).length)
      .toBe(1);
    const spawnCalls = await app.getCalls("spawn_terminal");
    const termId = spawnCalls[0].args.id;
    expect(spawnCalls[0].args.cwd).toBe(
      "/Users/dev/.sfapp/worktrees/klingkrunk/feat-SF-101-fix-auth-redirect",
    );
    expect(spawnCalls[0].args.cols).toBeGreaterThanOrEqual(40);
    expect(spawnCalls[0].args.rows).toBeGreaterThanOrEqual(10);

    await expect(app.taskTabs.tab(/zsh/)).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(app.terminal.activeXterm).toBeVisible();

    await app.emitEvent(
      `terminal-output-${termId}`,
      createTerminalBacklog("dev@sf % "),
    );
    await expect(app.terminal.activeRows).toContainText("dev@sf %");

    await app.terminal.typeCommand("pwd");

    await expect
      .poll(async () => {
        const writes = await app.getCalls("write_terminal");
        return writes.map((w) => w.args.data).join("");
      })
      .toContain("pwd\r");
  });

  test("T1.2 Open additional terminal tab via + and switch between Overview and terminal tabs", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed());

    await app.taskTabs.openNewTerminalTab();
    await expect
      .poll(async () => (await app.getCalls("spawn_terminal")).length)
      .toBe(1);
    const firstId = (await app.getCalls("spawn_terminal"))[0].args.id;
    await app.emitEvent(
      `terminal-output-${firstId}`,
      createTerminalBacklog("TAB_ONE_READY\r\n"),
    );

    await app.taskTabs.openNewTerminalTab();
    await expect
      .poll(async () => (await app.getCalls("spawn_terminal")).length)
      .toBe(2);

    const zshTabs = app.taskTabs.tab(/zsh/);
    await expect(zshTabs).toHaveCount(2);
    await expect(zshTabs.nth(1)).toHaveAttribute("aria-selected", "true");

    // Switch to Overview tab -> Execution Timeline visible, terminal panels hidden
    await app.taskTabs.selectOverview();
    await expect(app.timeline.heading).toBeVisible();
    await expect(app.terminal.activeXterm).toHaveCount(0);

    // Switch back to first terminal tab -> buffer preserved, no extra spawn_terminal
    await zshTabs.nth(0).click();
    await expect(zshTabs.nth(0)).toHaveAttribute("aria-selected", "true");
    await expect(app.terminal.activeRows).toContainText("TAB_ONE_READY");
    expect(await app.getCalls("spawn_terminal")).toHaveLength(2);
  });

  test("T1.3 Resume Claude Session from completed AI step opens tab and runs claude --resume", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed());

    await app.timeline.resumeClaudeSession();

    await expect(app.taskTabs.tab(/Claude Session/)).toHaveAttribute(
      "aria-selected",
      "true",
    );

    await expect
      .poll(async () => (await app.getCalls("write_terminal")).length)
      .toBe(1);
    const spawnCalls = await app.getCalls("spawn_terminal");
    expect(spawnCalls[0].args.cwd).toBe(
      "/Users/dev/.sfapp/worktrees/klingkrunk/feat-SF-101-fix-auth-redirect",
    );
    const writeCalls = await app.getCalls("write_terminal");
    expect(writeCalls[0].args.data).toBe(
      "claude --resume 'sess-claude-abc123'\n",
    );
  });

  test("T1.3b Resume Antigravity Session from completed AI step shows Antigravity icon and runs agy --conversation", async ({
    app,
  }) => {
    const seed = createPopulatedSeed({
      stepsByTask: {
        1: createTaskSteps(1, {
          workflow_step_1: {
            subtitle: "Antigravity",
            config_json: JSON.stringify({ agent: "antigravity" }),
          },
        }),
      },
      telemetryByTask: {
        1: [createTelemetry({ claude_session_id: "conv-agy-xyz789" })],
      },
    });
    await app.boot(seed);

    await expect(app.timeline.antigravitySessionButton).toBeVisible();
    await expect(app.timeline.antigravitySessionButton).toHaveAttribute(
      "aria-label",
      "Antigravity Session",
    );
    await expect(app.timeline.antigravitySessionButton).toHaveAttribute(
      "title",
      "Resume Antigravity session (conv-agy-xyz789)",
    );
    await expect(
      app.timeline.antigravitySessionButton.locator("svg path"),
    ).toBeVisible();

    await app.timeline.resumeAntigravitySession();

    await expect(app.taskTabs.tab(/Antigravity Session/)).toHaveAttribute(
      "aria-selected",
      "true",
    );

    await expect
      .poll(async () => (await app.getCalls("write_terminal")).length)
      .toBe(1);
    const spawnCalls = await app.getCalls("spawn_terminal");
    expect(spawnCalls[0].args.cwd).toBe(
      "/Users/dev/.sfapp/worktrees/klingkrunk/feat-SF-101-fix-auth-redirect",
    );
    const writeCalls = await app.getCalls("write_terminal");
    expect(writeCalls[0].args.data).toBe(
      "agy --conversation 'conv-agy-xyz789'\n",
    );
  });

  test("T1.3c Resume Codex Session from completed AI step shows Codex icon and runs codex resume", async ({
    app,
  }) => {
    const seed = createPopulatedSeed({
      stepsByTask: {
        1: createTaskSteps(1, {
          workflow_step_1: {
            subtitle: "Codex",
            config_json: JSON.stringify({ agent: "codex" }),
          },
        }),
      },
      telemetryByTask: {
        1: [createTelemetry({ claude_session_id: "thr-codex-xyz789" })],
      },
    });
    await app.boot(seed);

    await expect(app.timeline.codexSessionButton).toBeVisible();
    await expect(app.timeline.codexSessionButton).toHaveAttribute(
      "aria-label",
      "Codex Session",
    );
    await expect(app.timeline.codexSessionButton).toHaveAttribute(
      "title",
      "Resume Codex session (thr-codex-xyz789)",
    );
    await expect(
      app.timeline.codexSessionButton.locator("svg path"),
    ).toBeVisible();

    await app.timeline.resumeCodexSession();

    await expect(app.taskTabs.tab(/Codex Session/)).toHaveAttribute(
      "aria-selected",
      "true",
    );

    await expect
      .poll(async () => (await app.getCalls("write_terminal")).length)
      .toBe(1);
    const spawnCalls = await app.getCalls("spawn_terminal");
    expect(spawnCalls[0].args.cwd).toBe(
      "/Users/dev/.sfapp/worktrees/klingkrunk/feat-SF-101-fix-auth-redirect",
    );
    const writeCalls = await app.getCalls("write_terminal");
    expect(writeCalls[0].args.data).toBe("codex resume 'thr-codex-xyz789'\n");
  });

  test("T1.4 Live task-agent-terminal attach renders pre-seeded backlog and live output", async ({
    app,
  }) => {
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
    await app.boot(seed);

    await app.emitEvent("task-agent-terminal", {
      task_id: 1,
      step_key: "workflow_step_1",
      terminal_id: "agent-pty-1",
      title: "Agent PTY",
    });

    await expect(app.taskTabs.tab(/Agent PTY/)).toHaveAttribute(
      "aria-selected",
      "true",
    );

    await expect
      .poll(async () => (await app.getCalls("attach_terminal")).length)
      .toBe(1);
    expect((await app.getCalls("attach_terminal"))[0].args).toEqual({
      id: "agent-pty-1",
    });
    await expect
      .poll(async () => (await app.getCalls("resize_terminal")).length)
      .toBeGreaterThanOrEqual(1);

    await expect(app.terminal.activeRows).toContainText("Initial backlog line");

    await app.emitEvent(
      "terminal-output-agent-pty-1",
      createTerminalBacklog("Live streamed chunk\r\n"),
    );
    await expect(app.terminal.activeRows).toContainText("Live streamed chunk");
  });

  test("T1.5 terminal-exit-<id> marker and closing exited vs active tabs", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed());

    // Open tab 1 and emit exit
    await app.taskTabs.openNewTerminalTab();
    await expect
      .poll(async () => (await app.getCalls("spawn_terminal")).length)
      .toBe(1);
    const id1 = (await app.getCalls("spawn_terminal"))[0].args.id;

    await app.emitEvent(`terminal-exit-${id1}`, null);
    await expect(app.terminal.activeRows).toContainText("[Process exited]");

    // Closing exited tab must NOT invoke close_terminal
    await app.taskTabs.closeTerminalTab("zsh");
    expect(await app.getCalls("close_terminal")).toHaveLength(0);
    await expect(app.timeline.heading).toBeVisible();

    // Open active tab 2 and close immediately -> MUST invoke close_terminal
    await app.taskTabs.openNewTerminalTab();
    await expect
      .poll(async () => (await app.getCalls("spawn_terminal")).length)
      .toBe(2);
    const id2 = (await app.getCalls("spawn_terminal"))[1].args.id;

    await app.taskTabs.closeTerminalTab("zsh");
    await expect
      .poll(async () => (await app.getCalls("close_terminal")).length)
      .toBe(1);
    expect((await app.getCalls("close_terminal"))[0].args).toEqual({
      id: id2,
    });
    await expect(app.timeline.heading).toBeVisible();
  });

  test("T1.6 Viewport resize triggers ResizeObserver and invokes resize_terminal", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed());

    await app.taskTabs.openNewTerminalTab();
    await expect
      .poll(async () => (await app.getCalls("spawn_terminal")).length)
      .toBe(1);
    const termId = (await app.getCalls("spawn_terminal"))[0].args.id;

    await app.clearCalls();
    await app.page.setViewportSize({ width: 960, height: 600 });

    await expect
      .poll(async () => (await app.getCalls("resize_terminal")).length)
      .toBeGreaterThanOrEqual(1);
    const resizeCalls = await app.getCalls("resize_terminal");
    expect(resizeCalls[0].args.id).toBe(termId);
    expect(resizeCalls[0].args.cols).toBeGreaterThan(0);
    expect(resizeCalls[0].args.rows).toBeGreaterThan(0);
  });

  test("T1.7 Shift+Enter sends soft break sequence while plain Enter and other Enter modifiers remain unchanged", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed());

    await app.taskTabs.openNewTerminalTab();
    await expect
      .poll(async () => (await app.getCalls("spawn_terminal")).length)
      .toBe(1);
    await expect(app.terminal.activeXterm).toBeVisible();

    await app.clearCalls();
    await app.terminal.focus();
    await app.terminal.typeText("line1");
    await app.terminal.pressKey("Shift+Enter");
    await app.terminal.typeText("line2");
    await app.terminal.pressKey("Enter");

    await expect
      .poll(async () => {
        const writes = await app.getCalls("write_terminal");
        return writes.map((w) => w.args.data).join("");
      })
      .toBe(`line1${SOFT_BREAK_SEQUENCE}line2\r`);

    await app.clearCalls();
    await app.terminal.pressKey("Control+Enter");
    await app.terminal.pressKey("Alt+Enter");
    await app.terminal.pressKey("Meta+Enter");

    await expect
      .poll(async () => {
        const writes = await app.getCalls("write_terminal");
        return writes.map((w) => w.args.data);
      })
      .toEqual(["\r", SOFT_BREAK_SEQUENCE, "\r"]);
  });
});

test.describe("Tier 2 — F7 Embedded PTY Terminal Boundary & Error Cases", () => {
  test("T2.1 spawn_terminal and attach_terminal failures render inline error without close_terminal", async ({
    app,
    openAppPage,
  }) => {
    await app.boot(createPopulatedSeed(), {
      beforeGoto: () =>
        app.failCommand("spawn_terminal", "PTY allocation failed"),
    });

    await app.taskTabs.openNewTerminalTab();
    await expect(app.terminal.activeRows).toContainText(
      "Failed to start zsh: PTY allocation failed",
    );

    await app.taskTabs.closeTerminalTab("zsh");
    expect(await app.getCalls("close_terminal")).toHaveLength(0);

    // Sub-case B: attach_terminal failure when missing pre-seeded terminal
    const appB = await openAppPage();
    await appB.boot(createPopulatedSeed());

    await appB.emitEvent("task-agent-terminal", {
      task_id: 1,
      step_key: "workflow_step_1",
      terminal_id: "missing-pty",
      title: "Missing PTY",
    });
    await expect(appB.terminal.activeRows).toContainText(
      "Failed to start zsh: Terminal session not found: missing-pty",
    );
    await appB.taskTabs.closeTerminalTab("Missing PTY");
    expect(await appB.getCalls("close_terminal")).toHaveLength(0);
  });

  test("T2.2 write_terminal failure on initialCommand and interactive typing without crashes", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed(), {
      beforeGoto: () => app.failCommand("write_terminal", "Broken pipe"),
    });

    await app.timeline.resumeClaudeSession();
    await expect(app.terminal.activeRows).toContainText(
      "Failed to send initial command: Broken pipe",
    );

    // Interactive typing while write_terminal still fails must not throw pageerror or console.error
    await app.terminal.typeCommand("ls");
    await expect
      .poll(async () => (await app.getCalls("write_terminal")).length)
      .toBeGreaterThanOrEqual(2);
  });

  test("T2.3 Multi-task activeTabByTask and terminal buffer isolation", async ({
    app,
  }) => {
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

    await app.boot(
      createPopulatedSeed({
        tasks: [task1, task2],
        stepsByTask: { 1: createTaskSteps(1), 2: createTaskSteps(2) },
      }),
    );

    await app.taskTabs.openNewTerminalTab();
    await expect
      .poll(async () => (await app.getCalls("spawn_terminal")).length)
      .toBe(1);
    const id1 = (await app.getCalls("spawn_terminal"))[0].args.id;
    await app.emitEvent(
      `terminal-output-${id1}`,
      createTerminalBacklog("TASK1_OUTPUT\r\n"),
    );
    await expect(app.terminal.activeRows).toContainText("TASK1_OUTPUT");

    // Switch to Task 2 -> Overview active, Task 1 terminal hidden
    await app.sidebar.selectTask("SF-202");
    await expect(app.timeline.heading).toBeVisible();

    await app.taskTabs.openNewTerminalTab();
    await expect
      .poll(async () => (await app.getCalls("spawn_terminal")).length)
      .toBe(2);
    const spawnCalls = await app.getCalls("spawn_terminal");
    expect(spawnCalls[1].args.cwd).toBe(
      "/Users/dev/.sfapp/worktrees/klingkrunk/feat-SF-202",
    );
    const id2 = spawnCalls[1].args.id;
    await app.emitEvent(
      `terminal-output-${id2}`,
      createTerminalBacklog("TASK2_OUTPUT\r\n"),
    );

    await expect(app.terminal.activeRows).toContainText("TASK2_OUTPUT");
    await expect(app.terminal.activeRows).not.toContainText("TASK1_OUTPUT");

    // Switch back to Task 1 -> Task 1 terminal tab auto-restored
    await app.sidebar.selectTask("SF-101");
    await expect(app.terminal.activeRows).toContainText("TASK1_OUTPUT");
    await expect(app.terminal.activeRows).not.toContainText("TASK2_OUTPUT");
  });

  test("T2.4 UTF-8 multi-byte split chunks and ANSI color escape sequences", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed());

    await app.taskTabs.openNewTerminalTab();
    await expect
      .poll(async () => (await app.getCalls("spawn_terminal")).length)
      .toBe(1);
    const termId = (await app.getCalls("spawn_terminal"))[0].args.id;

    // Rocket emoji "🚀" is [0xF0, 0x9F, 0x9A, 0x80] — split across two events
    await app.emitEvent(`terminal-output-${termId}`, [0xf0, 0x9f]);
    await app.emitEvent(`terminal-output-${termId}`, [
      0x9a,
      0x80,
      ...createTerminalBacklog(" \x1b[32mPASS\x1b[0m \x1b[31mFAIL\x1b[0m\r\n"),
    ]);

    await expect(app.terminal.activeRows).toContainText("🚀 PASS FAIL");
  });

  test("T2.5 Unmount while spawn_terminal is pending, duplicate task-agent-terminal idempotency, and archived ignore", async ({
    app,
  }) => {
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
    await app.boot(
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
      {
        beforeGoto: () =>
          app.overrideCommand("spawn_terminal", (args) => {
            return new globalThis.Promise((resolve) => {
              globalThis.__pendingSpawn = { id: args.id, resolve };
            });
          }),
      },
    );

    // Start spawning then close tab before spawn resolves
    await app.taskTabs.openNewTerminalTab();
    await expect
      .poll(async () =>
        app.page.evaluate(() => Boolean(globalThis.__pendingSpawn)),
      )
      .toBe(true);

    await app.taskTabs.closeTerminalTab("zsh");
    await app.page.evaluate(() => {
      globalThis.__pendingSpawn.resolve(null);
    });

    await expect
      .poll(async () => (await app.getCalls("close_terminal")).length)
      .toBe(1);

    // Duplicate task-agent-terminal creates only 1 tab
    await app.emitEvent("task-agent-terminal", {
      task_id: 1,
      step_key: "workflow_step_1",
      terminal_id: "agent-dup-1",
      title: "Agent Run",
    });
    await app.emitEvent("task-agent-terminal", {
      task_id: 1,
      step_key: "workflow_step_1",
      terminal_id: "agent-dup-1",
      title: "Agent Run",
    });

    await expect(app.taskTabs.tab(/Agent Run/)).toHaveCount(1);

    // Archived task task-agent-terminal is ignored
    await app.emitEvent("task-agent-terminal", {
      task_id: 2,
      step_key: "workflow_step_1",
      terminal_id: "agent-archived-1",
      title: "Archived PTY",
    });
    await expect(app.taskTabs.tab(/Archived PTY/)).toHaveCount(0);
  });

  test("T2.6 Archiving task closes its active terminal tabs and hides terminal triggers", async ({
    app,
  }) => {
    await app.boot(createPopulatedSeed());

    await app.taskTabs.openNewTerminalTab();
    await expect
      .poll(async () => (await app.getCalls("spawn_terminal")).length)
      .toBe(1);
    const termId = (await app.getCalls("spawn_terminal"))[0].args.id;

    await app.taskHeader.archiveTask();

    await expect
      .poll(async () => (await app.getCalls("close_terminal")).length)
      .toBe(1);
    expect((await app.getCalls("close_terminal"))[0].args).toEqual({
      id: termId,
    });

    await expect(app.taskTabs.tab(/zsh/)).toHaveCount(0);
    await expect(app.taskTabs.overviewTab).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(app.taskHeader.openTerminalButton).toHaveCount(0);
    await expect(app.taskTabs.newTerminalButton).toHaveCount(0);
    await expect(app.timeline.claudeSessionButton).toHaveCount(0);
  });
});
