import { describe, expect, it } from "vitest";
import {
  getRightSidebarAriaLabel,
  getRightSidebarTitle,
  getRightSidebarWidthRem,
  isWideRightSidebarMode,
  RIGHT_SIDEBAR_MODE,
  RIGHT_SIDEBAR_NARROW_WIDTH_REM,
  RIGHT_SIDEBAR_WIDE_WIDTH_REM,
} from "./rightSidebarConfig.js";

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
});
