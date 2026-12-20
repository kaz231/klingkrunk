import { describe, expect, it } from "vitest";
import {
  getRightSidebarAriaLabel,
  getRightSidebarTitle,
  getRightSidebarWidthRem,
  getSidebarTabsConfig,
  isWideRightSidebarMode,
  RIGHT_SIDEBAR_MODE,
  RIGHT_SIDEBAR_NARROW_WIDTH_REM,
  RIGHT_SIDEBAR_TAB_CONTEXT,
  RIGHT_SIDEBAR_WIDE_WIDTH_REM,
} from "./rightSidebarConfig.js";
import { STEP_TYPE_AI_AGENT, STEP_TYPE_CREATE_PR } from "./timeline.js";

describe("rightSidebarConfig", () => {
  it("identifies narrow vs wide modes and resolves default widths", () => {
    expect(isWideRightSidebarMode(RIGHT_SIDEBAR_MODE.JIRA)).toBe(false);
    expect(isWideRightSidebarMode(RIGHT_SIDEBAR_MODE.LOGS)).toBe(false);
    expect(isWideRightSidebarMode(RIGHT_SIDEBAR_MODE.REVIEW)).toBe(true);
    expect(isWideRightSidebarMode(RIGHT_SIDEBAR_MODE.PR)).toBe(true);
    expect(isWideRightSidebarMode(RIGHT_SIDEBAR_MODE.PR_REVIEW)).toBe(true);
    expect(isWideRightSidebarMode(null)).toBe(false);

    expect(getRightSidebarWidthRem(RIGHT_SIDEBAR_MODE.JIRA)).toBe(
      RIGHT_SIDEBAR_NARROW_WIDTH_REM,
    );
    expect(getRightSidebarWidthRem(RIGHT_SIDEBAR_MODE.REVIEW)).toBe(
      RIGHT_SIDEBAR_WIDE_WIDTH_REM,
    );
  });

  it("resolves sidebar aria labels and titles for all modes", () => {
    expect(getRightSidebarAriaLabel(RIGHT_SIDEBAR_MODE.JIRA)).toBe(
      "Jira description",
    );
    expect(getRightSidebarAriaLabel(RIGHT_SIDEBAR_MODE.REVIEW)).toBe(
      "Code changes review",
    );
    expect(getRightSidebarAriaLabel(RIGHT_SIDEBAR_MODE.PR)).toBe(
      "Pull request details",
    );
    expect(getRightSidebarAriaLabel(RIGHT_SIDEBAR_MODE.PR_REVIEW)).toBe(
      "Pull request review details",
    );
    expect(getRightSidebarAriaLabel(RIGHT_SIDEBAR_MODE.LOGS)).toBe(
      "Execution log stream",
    );

    expect(
      getRightSidebarTitle({
        mode: RIGHT_SIDEBAR_MODE.JIRA,
        task: { issue_provider: "github", issue_key: "#29" },
      }),
    ).toBe("GitHub Issue · #29");
    expect(
      getRightSidebarTitle({
        mode: RIGHT_SIDEBAR_MODE.PR,
        prDetails: { number: 42 },
      }),
    ).toBe("Pull Request · #42");
    expect(
      getRightSidebarTitle({
        mode: RIGHT_SIDEBAR_MODE.REVIEW,
        step: { title: "Implement" },
      }),
    ).toBe("Review Changes · Implement");
  });

  it("includes Context tab in SegmentedControl configuration for every workflow node mode", () => {
    const jiraCfg = getSidebarTabsConfig({ mode: RIGHT_SIDEBAR_MODE.JIRA });
    expect(jiraCfg?.options.map((o) => o.label)).toEqual([
      "Issue details",
      "Context",
    ]);
    expect(jiraCfg?.defaultTab).toBe("details");

    const prCfg = getSidebarTabsConfig({
      mode: RIGHT_SIDEBAR_MODE.PR,
      step: { step_type: STEP_TYPE_CREATE_PR },
    });
    expect(prCfg?.options.map((o) => o.label)).toEqual([
      "PR details",
      "Logs",
      "Context",
    ]);
    expect(
      getSidebarTabsConfig({ mode: RIGHT_SIDEBAR_MODE.PR, step: null }),
    ).toBeNull();

    const prReviewCfg = getSidebarTabsConfig({
      mode: RIGHT_SIDEBAR_MODE.PR_REVIEW,
      step: { step_type: "pr_review" },
    });
    expect(prReviewCfg?.options.map((o) => o.label)).toEqual([
      "Review details",
      "Context",
    ]);

    const agentLogsCfg = getSidebarTabsConfig({
      mode: RIGHT_SIDEBAR_MODE.LOGS,
      step: { step_type: STEP_TYPE_AI_AGENT, exit_envelope: { summary: "ok" } },
    });
    expect(agentLogsCfg?.options.map((o) => o.label)).toEqual([
      "Summary",
      "Logs",
      "Context",
    ]);
    expect(agentLogsCfg?.defaultTab).toBe("summary");

    const scriptLogsCfg = getSidebarTabsConfig({
      mode: RIGHT_SIDEBAR_MODE.LOGS,
      step: { step_type: "script" },
    });
    expect(scriptLogsCfg?.options.map((o) => o.label)).toEqual([
      "Logs",
      "Context",
    ]);
    expect(scriptLogsCfg?.defaultTab).toBe("logs");

    const agentReviewCfg = getSidebarTabsConfig({
      mode: RIGHT_SIDEBAR_MODE.REVIEW,
      step: { step_type: STEP_TYPE_AI_AGENT },
    });
    expect(agentReviewCfg?.options.map((o) => o.label)).toEqual([
      "Changes",
      "Logs",
      "Context",
    ]);

    const commitReviewCfg = getSidebarTabsConfig({
      mode: RIGHT_SIDEBAR_MODE.REVIEW,
      step: { step_type: "commit_push" },
    });
    expect(commitReviewCfg?.options.map((o) => o.label)).toEqual([
      "Changes",
      "Context",
    ]);
    expect(
      commitReviewCfg?.options.some(
        (o) => o.value === RIGHT_SIDEBAR_TAB_CONTEXT,
      ),
    ).toBe(true);
  });
});
