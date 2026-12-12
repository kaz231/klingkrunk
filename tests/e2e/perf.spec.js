import {
  createCommitPushStep,
  createPopulatedSeed,
  createTaskSteps,
  createTelemetry,
  createUnifiedDiff,
  expect,
  test,
} from "./helpers/fixtures.js";

test.describe("Layer 3 UI performance guardrails", () => {
  test("500 streamed task-step-log events + 2,000-line diff stay within DOM, get_git_info, and <50ms long-task budgets", async ({
    app,
  }) => {
    const worktreePath =
      "/Users/dev/.sfapp/worktrees/klingkrunk/feat-SF-101-fix-auth-redirect";
    const largeDiff = createUnifiedDiff({ extraLines: 2000 });

    await app.boot(
      createPopulatedSeed({
        stepsByTask: {
          1: [
            ...createTaskSteps(1, {
              workflow_step_1: {
                status: "in_progress",
                logs: "",
              },
            }),
            createCommitPushStep(),
          ],
        },
        telemetryByTask: {
          1: [
            createTelemetry({ task_id: 1, diff_snapshot: largeDiff }),
            createTelemetry({
              id: 22,
              task_id: 1,
              step_key: "workflow_step_3",
              diff_snapshot: largeDiff,
            }),
          ],
        },
      }),
    );

    await expect(app.timeline.main.getByText("Worktree created")).toBeVisible();

    await expect
      .poll(async () => {
        const calls = await app.getCalls("get_git_info");
        return calls.filter((c) => c.args?.path === worktreePath).length;
      })
      .toBe(1);
    await app.clearCalls();

    // Install long-task observer and frame-time tracker after boot warm-up.
    await app.page.evaluate(() => {
      const state = {
        longTaskSupported: false,
        longTasks: [],
        maxFrameMs: 0,
        frameCount: 0,
        rafActive: true,
        observer: null,
      };

      const Po = globalThis.PerformanceObserver;
      if (
        typeof Po === "function" &&
        Array.isArray(Po.supportedEntryTypes) &&
        Po.supportedEntryTypes.includes("longtask")
      ) {
        state.longTaskSupported = true;
        state.observer = new Po((list) => {
          for (const entry of list.getEntries()) {
            state.longTasks.push({
              name: entry.name,
              duration: entry.duration,
              startTime: entry.startTime,
            });
          }
        });
        state.observer.observe({ type: "longtask", buffered: false });
      }

      let lastTs = globalThis.performance.now();
      const tick = (now) => {
        const delta = now - lastTs;
        if (state.frameCount > 0 && delta > state.maxFrameMs) {
          state.maxFrameMs = delta;
        }
        state.frameCount += 1;
        lastTs = now;
        if (state.rafActive) {
          globalThis.requestAnimationFrame(tick);
        }
      };
      globalThis.requestAnimationFrame(tick);

      globalThis.__SF_PERF__ = state;
    });

    // Stream 500 task-step-log events inside a real browser macrotask so
    // Blink PerformanceObserver("longtask") instruments the full emit + store turn.
    await app.page.evaluate(
      () =>
        new Promise((resolve) => {
          globalThis.setTimeout(() => {
            for (let i = 1; i <= 500; i += 1) {
              globalThis.__SF_E2E__.emit("task-step-log", {
                task_id: 1,
                step_key: "workflow_step_1",
                chunk: `Perf log line ${i}\n`,
              });
            }
            resolve();
          }, 0);
        }),
    );

    await app.timeline.openStepLogs("Implement ticket");
    await expect(app.drawer.logs.root).toBeVisible();
    await expect(app.drawer.logs.output).toContainText("Perf log line 500");

    // Transition ai_agent step to completed (no Review button rendered on ai_agent).
    await app.page.evaluate(
      () =>
        new Promise((resolve) => {
          globalThis.setTimeout(() => {
            globalThis.__SF_E2E__.emit("task-step-updated", {
              task_id: 1,
              step: {
                id: 11,
                task_id: 1,
                step_key: "workflow_step_1",
                step_type: "ai_agent",
                title: "Implement ticket",
                status: "completed",
                subtitle: "Claude Code · sonnet (high)",
                logs: "",
                config_json: null,
                started_at: "2026-11-28T10:01:05Z",
                completed_at: "2026-11-28T10:02:30Z",
                created_at: "2026-11-28T10:00:05Z",
              },
            });
            resolve();
          }, 0);
        }),
    );

    // Open Review drawer from commit_push step with 2,000-line diff (windowed rendering).
    await app.timeline.openStepReview("Commit changes");
    await expect(app.drawer.diff.root).toBeVisible();
    await expect(app.drawer.diff.root).toContainText("Showing 100 of");
    await expect(app.drawer.diff.root).toContainText("diff lines");

    // Flush 2 animation frames and collect DOM + timing metrics.
    const metrics = await app.page.evaluate(
      () =>
        new Promise((resolve) => {
          globalThis.requestAnimationFrame(() => {
            globalThis.requestAnimationFrame(() => {
              const state = globalThis.__SF_PERF__;
              if (state) {
                state.rafActive = false;
                const trailing = state.observer?.takeRecords?.() ?? [];
                for (const entry of trailing) {
                  state.longTasks.push({
                    name: entry.name,
                    duration: entry.duration,
                    startTime: entry.startTime,
                  });
                }
                state.observer?.disconnect();
              }

              const drawerEl = globalThis.document.querySelector(
                "aside[aria-label='Code changes review']",
              );
              let diffDrawerNodes = 0;
              if (drawerEl) {
                const walker = globalThis.document.createTreeWalker(
                  drawerEl,
                  globalThis.NodeFilter.SHOW_ALL,
                );
                while (walker.nextNode()) {
                  diffDrawerNodes += 1;
                }
              }

              const longTasks = state?.longTasks ?? [];
              const maxLongTaskMs = longTasks.reduce(
                (max, entry) => Math.max(max, entry.duration),
                0,
              );

              resolve({
                longTaskSupported: Boolean(state?.longTaskSupported),
                longTasks,
                maxLongTaskMs: Number(maxLongTaskMs.toFixed(2)),
                maxFrameMs: Number((state?.maxFrameMs ?? 0).toFixed(2)),
                frameCount: state?.frameCount ?? 0,
                diffDrawerElements: drawerEl
                  ? drawerEl.querySelectorAll("*").length
                  : -1,
                diffDrawerNodes,
                documentElements:
                  globalThis.document.querySelectorAll("*").length,
              });
            });
          });
        }),
    );

    const postBootGitInfo = (await app.getCalls("get_git_info")).filter(
      (c) => c.args?.path === worktreePath,
    );

    globalThis.console.log(
      `[perf.spec.js] diffDrawerElements=${metrics.diffDrawerElements} diffDrawerNodes=${metrics.diffDrawerNodes} documentElements=${metrics.documentElements} postBootGitInfo=${postBootGitInfo.length} longTasks=${metrics.longTasks.length} maxLongTaskMs=${metrics.maxLongTaskMs} maxFrameMs=${metrics.maxFrameMs}`,
    );

    expect(metrics.longTaskSupported).toBe(true);
    expect(metrics.longTasks.filter((t) => t.duration >= 50)).toEqual([]);
    expect(metrics.maxFrameMs).toBeGreaterThan(0);
    expect(metrics.maxFrameMs).toBeLessThan(100);
    expect(metrics.diffDrawerElements).toBeGreaterThan(0);
    expect(metrics.diffDrawerElements).toBeLessThan(2000);
    expect(metrics.diffDrawerNodes).toBeLessThan(2000);
    expect(metrics.documentElements).toBeLessThan(3000);
    expect(postBootGitInfo.length).toBeLessThanOrEqual(1);
  });
});
