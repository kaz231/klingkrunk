import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/svelte";
import { tick } from "svelte";
import { STEP_STATUS } from "../../stepStatus.js";
import type { TimelineStepLike } from "../../timeline.js";
import StepLogsDrawer, { STEP_TYPE } from "./StepLogsDrawer.svelte";

function makeStep(
  overrides: Omit<Partial<TimelineStepLike>, "logs"> & {
    logs?: string | null;
  } = {},
): TimelineStepLike {
  return {
    step_key: "workflow_step_1",
    step_type: STEP_TYPE.AI_AGENT,
    title: "Implement ticket",
    status: STEP_STATUS.COMPLETED,
    subtitle: "Claude Code · sonnet",
    config_json: null,
    started_at: "2026-11-28T10:01:00Z",
    completed_at: "2026-11-28T10:02:30Z",
    ...overrides,
    logs: (overrides.logs === undefined ? "" : overrides.logs) as string,
  };
}

describe("StepLogsDrawer", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders MarkdownContent for ai_agent steps with non-empty logs", () => {
    const markdown = [
      "## Summary",
      "",
      "Updated **auth.js** and `sessionStore.js`.",
      "",
      "- Fixed redirect handling",
      "- Verified [PR docs](https://example.com/docs)",
      "",
      "```js",
      "const ok = true;",
      "```",
    ].join("\n");

    render(StepLogsDrawer, {
      props: {
        open: true,
        step: makeStep({ step_type: STEP_TYPE.AI_AGENT, logs: markdown }),
      },
    });

    const container = screen.getByTestId("step-logs-output");
    const markdownBody = container.querySelector(":scope > .markdown-body");
    expect(markdownBody).not.toBeNull();
    expect(container.querySelector(":scope > pre")).toBeNull();

    expect(markdownBody!.querySelector("h2")?.textContent).toBe("Summary");
    expect(markdownBody!.querySelector("strong")?.textContent).toBe("auth.js");
    expect(markdownBody!.querySelector("code")?.textContent).toBe(
      "sessionStore.js",
    );
    expect(markdownBody!.querySelectorAll("ul > li")).toHaveLength(2);
    expect(markdownBody!.querySelector("pre code")?.textContent).toBe(
      "const ok = true;",
    );

    const link = screen.getByRole("link", { name: "PR docs" });
    expect(link.getAttribute("href")).toBe("https://example.com/docs");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it.each<string | undefined>([
    "script",
    "js_script",
    "js_install",
    "makefile",
    "github_mcp",
    "commit_push",
    "create_pull_request",
    "worktree",
    STEP_TYPE.SLACK_NOTIFICATION,
    undefined,
  ])(
    "renders plain <pre> output for non-ai_agent step_type (%s)",
    (stepType) => {
      const rawLogs = "## Not a heading\n**raw text**\n[link](https://x.test)";

      render(StepLogsDrawer, {
        props: {
          open: true,
          step: makeStep({
            step_type: stepType,
            logs: rawLogs,
          }),
        },
      });

      const container = screen.getByTestId("step-logs-output");
      const pre = container.querySelector(":scope > pre");
      expect(pre).not.toBeNull();
      expect(pre!.textContent).toBe(rawLogs);
      expect(container.querySelector(".markdown-body")).toBeNull();
      expect(container.querySelector("h2")).toBeNull();
      expect(container.querySelector("a")).toBeNull();
    },
  );

  it("preserves empty-state messages when logs are empty or whitespace", async () => {
    const cases: Array<{
      step_type: string;
      status: string;
      logs: string | null | undefined;
    }> = [
      {
        step_type: STEP_TYPE.AI_AGENT,
        status: STEP_STATUS.IN_PROGRESS,
        logs: "",
      },
      {
        step_type: STEP_TYPE.AI_AGENT,
        status: STEP_STATUS.IN_PROGRESS,
        logs: "   \n\t  ",
      },
      { step_type: "script", status: STEP_STATUS.IN_PROGRESS, logs: null },
      {
        step_type: STEP_TYPE.AI_AGENT,
        status: STEP_STATUS.COMPLETED,
        logs: "",
      },
      {
        step_type: STEP_TYPE.AI_AGENT,
        status: STEP_STATUS.FAILED,
        logs: "  \n ",
      },
      { step_type: "script", status: STEP_STATUS.COMPLETED, logs: undefined },
    ];

    const { rerender } = render(StepLogsDrawer, {
      props: {
        open: true,
        step: makeStep(cases[0]),
      },
    });

    for (const testCase of cases) {
      await rerender({
        open: true,
        step: makeStep(testCase),
      });

      const container = screen.getByTestId("step-logs-output");
      const expectedText =
        testCase.status === STEP_STATUS.IN_PROGRESS
          ? "Waiting for output..."
          : "No log output recorded.";
      expect(container.textContent?.trim()).toBe(expectedText);
      expect(container.querySelector(".markdown-body")).toBeNull();
      expect(container.querySelector("pre")).toBeNull();
    }
  });

  it("escapes raw HTML and blocks unsafe link protocols in ai_agent Markdown output", () => {
    const malicious = [
      '<script>alert("xss")</script>',
      "",
      '<img src="x" onerror="alert(1)">',
      "",
      "[js](javascript:alert(1))",
      "[data](data:text/html,<script>alert(1)</script>)",
      "[vb](vbscript:msgbox(1))",
      "[safe](https://example.com/safe)",
    ].join("\n");

    render(StepLogsDrawer, {
      props: {
        open: true,
        step: makeStep({ step_type: STEP_TYPE.AI_AGENT, logs: malicious }),
      },
    });

    const container = screen.getByTestId("step-logs-output");
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain('<script>alert("xss")</script>');
    expect(container.textContent).toContain('<img src="x" onerror="alert(1)">');

    const links = Array.from(container.querySelectorAll("a"));
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute("href")).toBe("https://example.com/safe");
    expect(container.textContent).toContain("[js](javascript:alert(1))");
    expect(container.textContent).toContain("[vb](vbscript:msgbox(1))");
  });

  it("auto-scrolls log container to the bottom when ai_agent logs update while open", async () => {
    const rafCallbacks: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });
    const cancelSpy = vi
      .spyOn(window, "cancelAnimationFrame")
      .mockImplementation(() => {});

    const step1 = makeStep({
      step_type: STEP_TYPE.AI_AGENT,
      status: STEP_STATUS.IN_PROGRESS,
      logs: "## Step 1\n\nStarting...",
    });

    const { rerender, unmount } = render(StepLogsDrawer, {
      props: { open: true, step: step1 },
    });

    const container = screen.getByTestId("step-logs-output");
    let currentScrollHeight = 240;
    Object.defineProperty(container, "scrollHeight", {
      configurable: true,
      get: () => currentScrollHeight,
    });
    container.scrollTop = 0;

    expect(rafCallbacks).toHaveLength(1);
    rafCallbacks.shift()?.(16);
    expect(container.scrollTop).toBe(240);

    // Update logs while drawer remains open
    currentScrollHeight = 680;
    await rerender({
      open: true,
      step: makeStep({
        step_type: STEP_TYPE.AI_AGENT,
        status: STEP_STATUS.IN_PROGRESS,
        logs: "## Step 1\n\nStarting...\n\n- Added more output",
      }),
    });
    await tick();

    expect(rafCallbacks).toHaveLength(1);
    rafCallbacks.shift()?.(16);
    expect(container.scrollTop).toBe(680);

    // Updating logs while closed cancels pending scroll and does not schedule rAF
    currentScrollHeight = 900;
    await rerender({
      open: false,
      step: makeStep({
        step_type: STEP_TYPE.AI_AGENT,
        status: STEP_STATUS.COMPLETED,
        logs: "## Done",
      }),
    });
    await tick();
    expect(rafCallbacks).toHaveLength(0);
    expect(container.scrollTop).toBe(680);

    // Pending rAF is cancelled on unmount
    await rerender({
      open: true,
      step: makeStep({
        step_type: STEP_TYPE.AI_AGENT,
        status: STEP_STATUS.COMPLETED,
        logs: "## Done\n\nFinal line",
      }),
    });
    await tick();
    expect(rafCallbacks).toHaveLength(1);
    unmount();
    expect(cancelSpy).toHaveBeenCalled();
  });

  it("renders issue_update metadata and error details alert when failed", () => {
    render(StepLogsDrawer, {
      props: {
        open: true,
        step: {
          step_key: "workflow_step_1_issue_update",
          step_type: "issue_update",
          title: "Issue → In Progress",
          status: "failed",
          subtitle: "Jira 403 Forbidden",
          logs: "Failed: Jira 403 Forbidden\n",
          config_json: JSON.stringify({
            provider: "jira",
            issue_key: "SF-43",
            status: "In Progress",
            assign_to_me: true,
            skip_if_failed: true,
            status_condition: "completed",
            parent_step_key: "workflow_step_1",
            error: "Jira 403 Forbidden",
          }),
        },
      },
    });

    const meta = screen.getByTestId("issue-update-drawer-meta");
    expect(meta.textContent).toContain("jira");
    expect(meta.textContent).toContain("SF-43");
    expect(meta.textContent).toContain("In Progress");
    expect(meta.textContent).toContain("Skip if failed");
    const errAlert = screen.getByTestId("issue-update-drawer-error");
    expect(errAlert.textContent).toContain("Jira 403 Forbidden");
  });
});
