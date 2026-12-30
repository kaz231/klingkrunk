import { describe, expect, it, vi } from "vitest";
import type { JiraIssueSummary } from "$lib/features/connectors";
import {
  ARCHIVED_ITEM_FALLBACK,
  GITHUB_ISSUE_FALLBACK,
  GITHUB_PROJECT_ISSUES_QUERY,
  JIRA_ISSUE_FALLBACK,
  JIRA_PROJECT_ISSUES_DEFAULT_ORDER,
  PROJECT_ARCHIVED_TAB_ID,
  PROJECT_GIT_STATUS,
  PROJECT_ISSUES_TAB_ID,
  PROJECT_NOTES_TAB_ID,
  PROJECT_OVERVIEW_TAB_ID,
  PROJECT_SETTINGS_TAB_ID,
  PROJECT_SPECS_TAB_ID,
  PROJECT_SYNC_STATUS,
  PROJECT_TAB_KIND,
  PULL_SYNC_ERROR_KIND,
  buildJiraSubtasksJql,
  buildLocalBranchMenuItems,
  buildLocalBranchOptions,
  buildProjectActionMenuItems,
  buildProjectExtraTabs,
  buildProjectIssuesRequestKey,
  buildProjectJiraIssuesRequestKey,
  buildProjectNewTabMenuItems,
  buildProjectPageInfo,
  buildProjectSpecItemMenuItems,
  canPullProjectBranch,
  clearIssueTabGenerating,
  composeJiraProjectJql,
  enrichProjectTabs,
  extractGithubLoginFromAccountName,
  filterArchivedTasksForProject,
  filterIssueSpecsForProject,
  findIndexedCreatedIssueKeys,
  findTaskForGithubIssue,
  findTaskForJiraIssue,
  formatArchivedCost,
  formatArchivedElapsed,
  formatArchivedTaskItem,
  formatPrLinkLabel,
  formatProjectGitBranch,
  formatProjectGithubIssueItem,
  formatProjectJiraIssueItem,
  formatProjectSpecAgentLabel,
  formatProjectSpecTitle,
  formatPullWarningTooltip,
  formatSlackAccountOptionLabel,
  groupProjectIssues,
  isIssueAssignedToLogin,
  isOpenGithubIssue,
  mergeCachedGithubSubtasks,
  mergeCachedJiraSubtasks,
  mergeCreatedProjectIssues,
  normalizeFetchedJiraSubtasks,
  normalizeGithubIssueKey,
  normalizeJiraIssueKey,
  prepareArchivedTasks,
  prepareOrchestratorStartPayload,
  prepareProjectGithubIssues,
  prepareProjectJiraIssues,
  resolveActionErrorMessage,
  resolveGithubIssueOwnerRepo,
  resolveIssueCreatedRedirectTabId,
  resolveProjectActiveTabs,
  resolveProjectGithubConnector,
  resolveProjectIssueStatusBadgeVariant,
  resolveProjectSyncButtonState,
  setIssueTabGenerating,
  sortArchivedTasksNewestFirst,
  toCreatedGithubIssueSummary,
  toCreatedJiraIssueSummary,
} from "./projectPageHelpers.js";
import {
  ACTION_MENU_ITEM_TYPE,
  ACTION_MENU_ITEM_VARIANT,
  BADGE_VARIANT,
  BUTTON_VARIANT,
  TOOLTIP_VARIANT,
  type ActionMenuActionItem,
  type ActionMenuSubmenuItem,
} from "$lib/ui";

describe("formatProjectGitBranch", () => {
  it("formats a normal git branch", () => {
    expect(
      formatProjectGitBranch({
        is_repo: true,
        branch: "main",
        is_detached: false,
      }),
    ).toEqual({
      status: PROJECT_GIT_STATUS.BRANCH,
      branch: "main",
      label: "main",
      title: "Git branch: main",
      isRepo: true,
      isDetached: false,
    });
  });

  it("formats detached HEAD with a named ref or commit hash", () => {
    expect(
      formatProjectGitBranch({
        is_repo: true,
        branch: "release/v2",
        is_detached: true,
      }),
    ).toEqual({
      status: PROJECT_GIT_STATUS.DETACHED,
      branch: "release/v2",
      label: "release/v2 (detached)",
      title: "Detached HEAD at release/v2",
      isRepo: true,
      isDetached: true,
    });
  });

  it("falls back to HEAD when detached branch name is null or blank", () => {
    expect(
      formatProjectGitBranch({
        is_repo: true,
        branch: null,
        is_detached: true,
      }),
    ).toEqual({
      status: PROJECT_GIT_STATUS.DETACHED,
      branch: "HEAD",
      label: "HEAD (detached)",
      title: "Detached HEAD at HEAD",
      isRepo: true,
      isDetached: true,
    });

    expect(
      formatProjectGitBranch({
        is_repo: true,
        branch: "   ",
        is_detached: true,
      }),
    ).toEqual({
      status: PROJECT_GIT_STATUS.DETACHED,
      branch: "HEAD",
      label: "HEAD (detached)",
      title: "Detached HEAD at HEAD",
      isRepo: true,
      isDetached: true,
    });
  });

  it("handles non-git directories cleanly", () => {
    expect(
      formatProjectGitBranch({
        is_repo: false,
        branch: null,
        is_detached: false,
      }),
    ).toEqual({
      status: PROJECT_GIT_STATUS.NON_REPO,
      branch: null,
      label: "Not a git repository",
      title: "Directory is not a git repository",
      isRepo: false,
      isDetached: false,
    });
  });

  it("handles null or undefined git info without throwing", () => {
    const expected = {
      status: PROJECT_GIT_STATUS.UNAVAILABLE,
      branch: null,
      label: "Unavailable",
      title: "Git status unavailable",
      isRepo: false,
      isDetached: false,
    };

    expect(formatProjectGitBranch(null)).toEqual(expected);
    expect(formatProjectGitBranch(undefined)).toEqual(expected);
  });

  it("falls back to HEAD when is_repo is true but branch is missing", () => {
    expect(
      formatProjectGitBranch({
        is_repo: true,
        branch: null,
        is_detached: false,
      }),
    ).toEqual({
      status: PROJECT_GIT_STATUS.BRANCH,
      branch: "HEAD",
      label: "HEAD",
      title: "Git branch: HEAD",
      isRepo: true,
      isDetached: false,
    });
  });
});

describe("buildProjectPageInfo", () => {
  it("builds normalized project display info", () => {
    const info = buildProjectPageInfo(
      {
        name: "  klingkrunk  ",
        path: " /Users/dev/Projects/klingkrunk ",
      },
      { is_repo: true, branch: "feat/project-page", is_detached: false },
    );

    expect(info.name).toBe("klingkrunk");
    expect(info.path).toBe("/Users/dev/Projects/klingkrunk");
    expect(info.issueSource).toBe("jira");
    expect(info.jiraJql).toBe("");
    expect(info.git.status).toBe(PROJECT_GIT_STATUS.BRANCH);
    expect(info.git.branch).toBe("feat/project-page");
  });

  it("uses saved github issue_source and jira_jql when present and falls back safely when fields are missing", () => {
    const ghInfo = buildProjectPageInfo(
      {
        name: "gh-proj",
        path: "/tmp/gh",
        issue_source: "github",
        jira_jql: "  project = SF  ",
      },
      null,
    );
    expect(ghInfo.issueSource).toBe("github");
    expect(ghInfo.jiraJql).toBe("project = SF");

    const info = buildProjectPageInfo(null, null);
    expect(info.name).toBe("Untitled project");
    expect(info.path).toBe("");
    expect(info.issueSource).toBe("jira");
    expect(info.jiraJql).toBe("");
    expect(info.git.status).toBe(PROJECT_GIT_STATUS.UNAVAILABLE);
  });
});

describe("archived project task helpers", () => {
  it("filters to archived tasks belonging to the active project", () => {
    const items = [
      { id: 1, project_id: 10, archived_at: "2026-11-28T09:00:00Z" },
      { id: 2, project_id: 10, archived_at: null },
      { id: 3, project_id: 10, archived_at: "   " },
      { id: 4, project_id: 20, archived_at: "2026-11-28T10:00:00Z" },
      null,
    ];

    expect(filterArchivedTasksForProject(items, 10).map((t) => t.id)).toEqual([
      1,
    ]);
    expect(filterArchivedTasksForProject(items, null).map((t) => t.id)).toEqual(
      [1, 4],
    );
    expect(filterArchivedTasksForProject(null, 10)).toEqual([]);
  });

  it("sorts archived tasks newest-to-oldest by archived_at without mutating input", () => {
    const input = [
      { id: 1, archived_at: "2026-11-28T08:00:00Z" },
      { id: 2, archived_at: "2026-11-28T12:00:00Z" },
      { id: 3, archived_at: "2026-11-28T14:00:00+03:00" }, // 11:00:00Z
      { id: 4, archived_at: "2026-11-28T12:00:00Z" },
      { id: 5, archived_at: "invalid-date" },
    ];
    const snapshot = input.map((i) => ({ ...i }));

    const sorted = sortArchivedTasksNewestFirst(input);
    expect(input).toEqual(snapshot);
    expect(sorted.map((t) => t.id)).toEqual([4, 2, 3, 1, 5]);
  });

  it("formats PR link labels, elapsed durations, and USD costs with fallback text", () => {
    expect(formatPrLinkLabel("https://github.com/acme/repo/pull/88")).toBe(
      "PR #88",
    );
    expect(
      formatPrLinkLabel("https://gitlab.com/acme/repo/-/merge_requests/14"),
    ).toBe("PR #14");
    expect(formatPrLinkLabel("https://example.com/custom-pr")).toBe("PR");
    expect(formatPrLinkLabel("javascript:alert(1)")).toBeNull();
    expect(formatPrLinkLabel(null)).toBeNull();

    expect(formatArchivedElapsed(0)).toBe("0s");
    expect(formatArchivedElapsed(135)).toBe("2m 15s");
    expect(formatArchivedElapsed(null)).toBe(ARCHIVED_ITEM_FALLBACK.ELAPSED);
    expect(formatArchivedElapsed(undefined)).toBe(
      ARCHIVED_ITEM_FALLBACK.ELAPSED,
    );

    expect(formatArchivedCost(0)).toBe(ARCHIVED_ITEM_FALLBACK.COST);
    expect(formatArchivedCost(-1)).toBe(ARCHIVED_ITEM_FALLBACK.COST);
    expect(formatArchivedCost(null)).toBe(ARCHIVED_ITEM_FALLBACK.COST);
    expect(formatArchivedCost(0.0045)).toBe("$0.0045");
    expect(formatArchivedCost(1.5)).toBe("$1.50");
  });

  it("formats archived items and handles missing optional fields safely", () => {
    const formatted = formatArchivedTaskItem({
      id: 7,
      project_id: 1,
      issue_provider: "github",
      issue_key: "  #45  ",
      issue_summary: "  Add Archived tab  ",
      issue_url: "https://github.com/acme/repo/issues/45",
      pr_url: "https://github.com/acme/repo/pull/99",
      archived_at: "2026-11-28T12:00:00Z",
      elapsed_seconds: 95,
      total_cost_usd: 0.42,
    });

    expect(formatted).toEqual({
      id: 7,
      projectId: 1,
      issueProvider: "github",
      issueKey: "#45",
      issueSummary: "Add Archived tab",
      issueUrl: "https://github.com/acme/repo/issues/45",
      issueLinkFallback: null,
      prUrl: "https://github.com/acme/repo/pull/99",
      prLabel: "PR #99",
      prLinkFallback: null,
      elapsedLabel: "1m 35s",
      costLabel: "$0.42",
      archivedAt: "2026-11-28T12:00:00Z",
    });

    const missing = formatArchivedTaskItem({
      id: 8,
      project_id: 1,
      issue_provider: "",
      issue_key: "",
      issue_summary: "   ",
      issue_url: "javascript:void(0)",
      pr_url: null,
      archived_at: "",
      elapsed_seconds: null,
      total_cost_usd: 0,
    });

    expect(missing).toEqual({
      id: 8,
      projectId: 1,
      issueProvider: "jira",
      issueKey: ARCHIVED_ITEM_FALLBACK.ISSUE_KEY,
      issueSummary: ARCHIVED_ITEM_FALLBACK.ISSUE_SUMMARY,
      issueUrl: null,
      issueLinkFallback: ARCHIVED_ITEM_FALLBACK.ISSUE_LINK,
      prUrl: null,
      prLabel: null,
      prLinkFallback: ARCHIVED_ITEM_FALLBACK.PR_LINK,
      elapsedLabel: ARCHIVED_ITEM_FALLBACK.ELAPSED,
      costLabel: ARCHIVED_ITEM_FALLBACK.COST,
      archivedAt: null,
    });
  });

  it("prepares filtered, sorted, and formatted archived items for a project", () => {
    const prepared = prepareArchivedTasks(
      [
        {
          id: 1,
          project_id: 1,
          issue_provider: "jira",
          issue_key: "SF-1",
          issue_summary: "Older",
          issue_url: null,
          pr_url: null,
          archived_at: "2026-11-28T08:00:00Z",
          elapsed_seconds: 30,
          total_cost_usd: 0,
        },
        {
          id: 2,
          project_id: 2,
          issue_provider: "jira",
          issue_key: "OTHER-1",
          issue_summary: "Wrong project",
          issue_url: null,
          pr_url: null,
          archived_at: "2026-11-28T15:00:00Z",
          elapsed_seconds: 10,
          total_cost_usd: 1,
        },
        {
          id: 3,
          project_id: 1,
          issue_provider: "jira",
          issue_key: "SF-2",
          issue_summary: "Newer",
          issue_url: "https://acme.atlassian.net/browse/SF-2",
          pr_url: "https://github.com/acme/repo/pull/2",
          archived_at: "2026-11-28T12:00:00Z",
          elapsed_seconds: null,
          total_cost_usd: 0.05,
        },
      ],
      1,
    );

    expect(prepared.map((item) => item.id)).toEqual([3, 1]);
    expect(prepared[0].costLabel).toBe("$0.05");
    expect(prepared[0].elapsedLabel).toBe("—");
    expect(prepared[1].costLabel).toBe("—");
    expect(prepared[1].issueLinkFallback).toBe("No link");
    expect(prepared[1].prLinkFallback).toBe("No PR");
  });
});

describe("buildLocalBranchOptions", () => {
  it("returns empty options when project is not a git repository", () => {
    expect(
      buildLocalBranchOptions(
        ["main", "develop"],
        formatProjectGitBranch({
          is_repo: false,
          branch: null,
          is_detached: false,
        }),
      ),
    ).toEqual({ options: [], selectedBranch: "" });
  });

  it("deduplicates branches and preserves current branch if not yet listed", () => {
    expect(
      buildLocalBranchOptions(
        ["develop", "develop", "  ", "feature/ui"],
        formatProjectGitBranch({
          is_repo: true,
          branch: "main",
          is_detached: false,
        }),
      ),
    ).toEqual({
      options: ["main", "develop", "feature/ui"],
      selectedBranch: "main",
    });
  });

  it("uses empty selection when HEAD is detached", () => {
    expect(
      buildLocalBranchOptions(
        ["main", "develop"],
        formatProjectGitBranch({
          is_repo: true,
          branch: "abc1234",
          is_detached: true,
        }),
      ),
    ).toEqual({
      options: ["main", "develop"],
      selectedBranch: "",
    });
  });
});

describe("buildLocalBranchMenuItems", () => {
  it("maps local branches to radio menu items with active state and selection callback", () => {
    const onSelectBranch = vi.fn();
    const result = buildLocalBranchMenuItems({
      localBranches: ["main", "feature/ui"],
      formattedGit: formatProjectGitBranch({
        is_repo: true,
        branch: "main",
        is_detached: false,
      }),
      onSelectBranch,
    });

    expect(result.selectedBranch).toBe("main");
    expect(result.options).toEqual(["main", "feature/ui"]);
    expect(result.items).toHaveLength(2);
    expect(result.items[0]).toMatchObject({
      id: "main",
      label: "main",
      type: ACTION_MENU_ITEM_TYPE.RADIO,
      active: true,
      testId: "project-page-branch-option",
    });
    expect(result.items[1]).toMatchObject({
      id: "feature/ui",
      label: "feature/ui",
      type: ACTION_MENU_ITEM_TYPE.RADIO,
      active: false,
      testId: "project-page-branch-option",
    });

    (result.items[1] as ActionMenuActionItem).onSelect?.();
    expect(onSelectBranch).toHaveBeenCalledWith("feature/ui");
  });

  it("leaves all items inactive for detached HEAD and returns empty items for non-repo", () => {
    const detached = buildLocalBranchMenuItems({
      localBranches: ["main", "develop"],
      formattedGit: formatProjectGitBranch({
        is_repo: true,
        branch: "abc1234",
        is_detached: true,
      }),
    });
    expect(detached.selectedBranch).toBe("");
    expect(
      detached.items.map((item) => (item as ActionMenuActionItem).active),
    ).toEqual([false, false]);

    const nonRepo = buildLocalBranchMenuItems({
      localBranches: ["main"],
      formattedGit: formatProjectGitBranch({
        is_repo: false,
        branch: null,
        is_detached: false,
      }),
    });
    expect(nonRepo).toEqual({ options: [], selectedBranch: "", items: [] });
  });
});

describe("formatPullWarningTooltip", () => {
  it("returns empty string when pull is not blocked", () => {
    expect(formatPullWarningTooltip(null)).toBe("");
    expect(
      formatPullWarningTooltip({
        has_uncommitted_changes: false,
        uncommitted_files: [],
      }),
    ).toBe("");
  });

  it("formats warning message with or without file list summary", () => {
    expect(
      formatPullWarningTooltip({
        has_uncommitted_changes: true,
        uncommitted_files: [],
      }),
    ).toBe(
      "Uncommitted changes can interrupt git pull. Commit or stash your changes first.",
    );

    expect(
      formatPullWarningTooltip({
        has_uncommitted_changes: true,
        uncommitted_files: ["a.js", "b.js", "c.js", "d.js"],
      }),
    ).toBe(
      "Uncommitted changes can interrupt git pull (a.js, b.js, c.js +1 more). Commit or stash your changes first.",
    );
  });
});

describe("canPullProjectBranch and resolveProjectSyncButtonState", () => {
  it("disables sync when up to date (0 behind)", () => {
    const pullStatus = {
      has_uncommitted_changes: false,
      uncommitted_files: [],
      behind_count: 0,
      sync_error_kind: null,
      sync_error: null,
    };
    expect(canPullProjectBranch(pullStatus)).toBe(false);
    expect(
      resolveProjectSyncButtonState({
        projectId: 1,
        pullStatus,
      }),
    ).toEqual({
      status: PROJECT_SYNC_STATUS.UP_TO_DATE,
      behindCount: 0,
      disabled: true,
      spinning: false,
      buttonVariant: BUTTON_VARIANT.SECONDARY,
      tooltipVariant: TOOLTIP_VARIANT.DEFAULT,
      tooltipText: "Local branch is up to date with origin.",
      ariaLabel: "Sync branch with origin",
    });
  });

  it("enables sync and shows commit count tooltip when behind origin", () => {
    const oneBehind = {
      has_uncommitted_changes: false,
      uncommitted_files: [],
      behind_count: 1,
      sync_error_kind: null,
      sync_error: null,
    };
    expect(canPullProjectBranch(oneBehind)).toBe(true);
    expect(
      resolveProjectSyncButtonState({
        projectId: 1,
        pullStatus: oneBehind,
      }),
    ).toEqual({
      status: PROJECT_SYNC_STATUS.BEHIND,
      behindCount: 1,
      disabled: false,
      spinning: false,
      buttonVariant: BUTTON_VARIANT.SUBTLE,
      tooltipVariant: TOOLTIP_VARIANT.DEFAULT,
      tooltipText: "1 commit behind origin. Click to sync.",
      ariaLabel: "Sync branch with origin (1 commit behind)",
    });

    const multiBehind = {
      ...oneBehind,
      behind_count: 4,
    };
    expect(canPullProjectBranch(multiBehind)).toBe(true);
    expect(
      resolveProjectSyncButtonState({
        projectId: 1,
        pullStatus: multiBehind,
      }).tooltipText,
    ).toBe("4 commits behind origin. Click to sync.");
  });

  it("keeps sync disabled with warning tooltip when uncommitted changes exist", () => {
    const dirtyBehind = {
      has_uncommitted_changes: true,
      uncommitted_files: ["src/App.svelte"],
      behind_count: 3,
      sync_error_kind: null,
      sync_error: null,
    };
    expect(canPullProjectBranch(dirtyBehind)).toBe(false);
    expect(
      resolveProjectSyncButtonState({
        projectId: 1,
        pullStatus: dirtyBehind,
      }),
    ).toEqual({
      status: PROJECT_SYNC_STATUS.UNCOMMITTED_CHANGES,
      behindCount: 3,
      disabled: true,
      spinning: false,
      buttonVariant: BUTTON_VARIANT.SECONDARY,
      tooltipVariant: TOOLTIP_VARIANT.WARNING,
      tooltipText:
        "Uncommitted changes can interrupt git pull (src/App.svelte). Commit or stash your changes first.",
      ariaLabel: "Sync branch with origin",
    });
  });

  it("uses red danger styling and specific tooltips on detached HEAD, missing upstream, and fetch errors", () => {
    const detached = {
      has_uncommitted_changes: false,
      uncommitted_files: [],
      behind_count: 0,
      sync_error_kind: PULL_SYNC_ERROR_KIND.DETACHED_HEAD,
      sync_error:
        "HEAD is detached. Switch to a local branch to sync with origin.",
    };
    expect(canPullProjectBranch(detached)).toBe(false);
    expect(
      resolveProjectSyncButtonState({ projectId: 1, pullStatus: detached }),
    ).toEqual({
      status: PROJECT_SYNC_STATUS.ERROR,
      behindCount: 0,
      disabled: true,
      spinning: false,
      buttonVariant: BUTTON_VARIANT.DANGER,
      tooltipVariant: TOOLTIP_VARIANT.DANGER,
      tooltipText:
        "HEAD is detached. Switch to a local branch to sync with origin.",
      ariaLabel: "Sync branch with origin",
    });

    const missingUpstream = {
      has_uncommitted_changes: false,
      uncommitted_files: [],
      behind_count: 0,
      sync_error_kind: PULL_SYNC_ERROR_KIND.MISSING_UPSTREAM,
      sync_error: "",
    };
    expect(
      resolveProjectSyncButtonState({
        projectId: 1,
        pullStatus: missingUpstream,
      }).tooltipText,
    ).toBe("Current branch has no upstream tracking branch.");

    const fetchError = {
      has_uncommitted_changes: false,
      uncommitted_files: [],
      behind_count: 0,
      sync_error_kind: PULL_SYNC_ERROR_KIND.FETCH_ERROR,
      sync_error: "Failed to fetch from 'origin': Connection refused",
    };
    const fetchState = resolveProjectSyncButtonState({
      projectId: 1,
      pullStatus: fetchError,
    });
    expect(fetchState.disabled).toBe(true);
    expect(fetchState.buttonVariant).toBe(BUTTON_VARIANT.DANGER);
    expect(fetchState.tooltipVariant).toBe(TOOLTIP_VARIANT.DANGER);
    expect(fetchState.tooltipText).toBe(
      "Failed to fetch from 'origin': Connection refused",
    );
  });

  it("handles checking, pulling, switching, and missing pullStatus states", () => {
    expect(canPullProjectBranch(null)).toBe(false);
    expect(
      canPullProjectBranch(
        {
          has_uncommitted_changes: false,
          uncommitted_files: [],
          behind_count: 2,
        },
        { checkingSync: true },
      ),
    ).toBe(false);

    const checkingState = resolveProjectSyncButtonState({
      projectId: 1,
      pullStatus: null,
      checkingSync: true,
    });
    expect(checkingState.status).toBe(PROJECT_SYNC_STATUS.CHECKING);
    expect(checkingState.disabled).toBe(true);
    expect(checkingState.spinning).toBe(true);

    const pullingState = resolveProjectSyncButtonState({
      projectId: 1,
      pullStatus: {
        has_uncommitted_changes: false,
        uncommitted_files: [],
        behind_count: 2,
      },
      pullingBranch: true,
    });
    expect(pullingState.status).toBe(PROJECT_SYNC_STATUS.PULLING);
    expect(pullingState.disabled).toBe(true);
    expect(pullingState.spinning).toBe(true);

    const switchingState = resolveProjectSyncButtonState({
      projectId: 1,
      pullStatus: null,
      switchingBranch: true,
    });
    expect(switchingState.status).toBe(PROJECT_SYNC_STATUS.SWITCHING);
    expect(switchingState.disabled).toBe(true);
  });
});

describe("filterIssueSpecsForProject", () => {
  it("returns only issue specs matching the active project id", () => {
    const specs = [
      { id: 1, project_id: 10, title: "Alpha Bug" },
      { id: 2, project_id: 20, title: "Beta Feature" },
      { id: 3, project_id: 10, title: "Alpha Story" },
      null,
    ];

    expect(filterIssueSpecsForProject(specs, 10)).toEqual([
      { id: 1, project_id: 10, title: "Alpha Bug" },
      { id: 3, project_id: 10, title: "Alpha Story" },
    ]);
    expect(filterIssueSpecsForProject(specs, 99)).toEqual([]);
    expect(filterIssueSpecsForProject(specs, null)).toEqual([]);
    expect(filterIssueSpecsForProject(null, 10)).toEqual([]);
  });
});

describe("buildProjectNewTabMenuItems", () => {
  it("builds Terminal and Issue submenu filtered to the active project with New spec", () => {
    const onNewTerminal = vi.fn();
    const onSelectSpec = vi.fn();
    const onNewSpec = vi.fn();

    const items = buildProjectNewTabMenuItems({
      projectId: 10,
      canOpenTerminal: true,
      specs: [
        { id: 1, project_id: 10, title: "Alpha Bug" },
        { id: 2, project_id: 20, title: "Beta Story" },
      ],
      onNewTerminal,
      onSelectSpec,
      onNewSpec,
    });

    expect(items).toHaveLength(2);
    const terminalItem = items[0] as ActionMenuActionItem;
    expect(terminalItem).toMatchObject({
      id: "terminal",
      label: "Terminal",
      disabled: false,
    });
    terminalItem.onSelect?.();
    expect(onNewTerminal).toHaveBeenCalledTimes(1);

    const issueSubmenu = items[1] as ActionMenuSubmenuItem;
    expect(issueSubmenu).toMatchObject({
      id: "issue",
      label: "Issue",
    });
    expect(issueSubmenu.items).toHaveLength(3);
    expect(issueSubmenu.items[0]).toMatchObject({
      id: "issue-spec-1",
      label: "Alpha Bug",
    });
    expect(issueSubmenu.items[1]).toMatchObject({
      type: ACTION_MENU_ITEM_TYPE.SEPARATOR,
    });
    expect(issueSubmenu.items[2]).toMatchObject({
      id: "new-issue-spec",
      label: "New spec",
    });

    (issueSubmenu.items[0] as ActionMenuActionItem).onSelect?.();
    expect(onSelectSpec).toHaveBeenCalledWith({
      id: 1,
      project_id: 10,
      title: "Alpha Bug",
    });

    (issueSubmenu.items[2] as ActionMenuActionItem).onSelect?.();
    expect(onNewSpec).toHaveBeenCalledTimes(1);
  });

  it("includes New spec without separator when project has no issue specs and disables Terminal when path is missing", () => {
    const items = buildProjectNewTabMenuItems({
      projectId: 10,
      canOpenTerminal: false,
      specs: [{ id: 2, project_id: 20, title: "Other Project Spec" }],
    });

    expect((items[0] as ActionMenuActionItem).disabled).toBe(true);
    const issueSubmenu = items[1] as ActionMenuSubmenuItem;
    expect(issueSubmenu.items).toHaveLength(1);
    expect(issueSubmenu.items[0]).toMatchObject({
      id: "new-issue-spec",
      label: "New spec",
    });
  });
});

describe("buildProjectActionMenuItems", () => {
  it("builds a danger Delete menu item and invokes onDelete", () => {
    const onDelete = vi.fn();
    const items = buildProjectActionMenuItems({ onDelete });

    expect(PROJECT_SETTINGS_TAB_ID).toBe("settings");
    expect(items).toHaveLength(1);
    const deleteItem = items[0] as ActionMenuActionItem;
    expect(deleteItem).toMatchObject({
      id: "delete",
      label: "Delete",
      variant: ACTION_MENU_ITEM_VARIANT.DANGER,
      disabled: false,
      testId: "project-action-delete",
    });

    deleteItem.onSelect?.();
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it("shows Deleting... and disables Delete while deletion is in flight", () => {
    const items = buildProjectActionMenuItems({ deletingProject: true });
    expect(items[0]).toMatchObject({
      id: "delete",
      label: "Deleting...",
      variant: ACTION_MENU_ITEM_VARIANT.DANGER,
      disabled: true,
    });
  });
});

describe("formatSlackAccountOptionLabel", () => {
  it("formats workspace name with optional @account_name and falls back to id", () => {
    expect(
      formatSlackAccountOptionLabel({
        id: "sl-1",
        workspace_name: "Acme Eng",
        account_name: "ada",
      }),
    ).toBe("Acme Eng (@ada)");
    expect(
      formatSlackAccountOptionLabel({
        id: "sl-2",
        workspace_name: "Platform",
        account_name: null,
      }),
    ).toBe("Platform");
    expect(
      formatSlackAccountOptionLabel({
        id: "sl-3",
        workspace_name: null,
        account_name: null,
      }),
    ).toBe("sl-3");
    expect(formatSlackAccountOptionLabel(null)).toBe("");
  });
});

describe("resolveActionErrorMessage", () => {
  it("extracts messages from Error instances, store result objects, and strings", () => {
    expect(resolveActionErrorMessage(new Error("Boom"))).toBe("Boom");
    expect(resolveActionErrorMessage({ ok: false, error: "Store error" })).toBe(
      "Store error",
    );
    expect(resolveActionErrorMessage("Raw string error")).toBe(
      "Raw string error",
    );
    expect(resolveActionErrorMessage(false, "Fallback message")).toBe(
      "Fallback message",
    );
    expect(
      resolveActionErrorMessage({ ok: false, error: "" }, "Fallback message"),
    ).toBe("Fallback message");
  });
});

describe("buildProjectExtraTabs", () => {
  it("includes Issues tab before Specs, Notes, Archived, and Settings for both Jira and GitHub projects", () => {
    expect(PROJECT_SPECS_TAB_ID).toBe("specs");
    expect(PROJECT_NOTES_TAB_ID).toBe("notes");
    const expectedTabs = [
      { id: PROJECT_ISSUES_TAB_ID, label: "Issues" },
      { id: PROJECT_SPECS_TAB_ID, label: "Specs" },
      { id: PROJECT_NOTES_TAB_ID, label: "Notes" },
      { id: PROJECT_ARCHIVED_TAB_ID, label: "Archived" },
      { id: PROJECT_SETTINGS_TAB_ID, label: "Settings" },
    ];
    expect(buildProjectExtraTabs("github")).toEqual(expectedTabs);
    expect(buildProjectExtraTabs("jira")).toEqual(expectedTabs);
    expect(buildProjectExtraTabs(null)).toEqual(expectedTabs);
  });
});

describe("resolveIssueCreatedRedirectTabId", () => {
  it("redirects to Issues tab for Jira and GitHub projects and Overview when project is missing", () => {
    expect(resolveIssueCreatedRedirectTabId({ issue_source: "github" })).toBe(
      PROJECT_ISSUES_TAB_ID,
    );
    expect(resolveIssueCreatedRedirectTabId({ issue_source: "jira" })).toBe(
      PROJECT_ISSUES_TAB_ID,
    );
    expect(resolveIssueCreatedRedirectTabId({ issue_source: "unknown" })).toBe(
      PROJECT_ISSUES_TAB_ID,
    );
    expect(resolveIssueCreatedRedirectTabId({ issue_source: null })).toBe(
      PROJECT_ISSUES_TAB_ID,
    );
    expect(resolveIssueCreatedRedirectTabId(null)).toBe(
      PROJECT_OVERVIEW_TAB_ID,
    );
  });
});

describe("GitHub project connector & login helpers", () => {
  it("resolves assigned or fallback connected GitHub accounts", () => {
    const acc1 = { id: "gh-1", status: "connected", account_name: "octocat" };
    const acc2 = {
      id: "gh-2",
      status: "disconnected",
      account_name: "work-bot",
    };

    expect(
      resolveProjectGithubConnector({ github_connector_id: null }, []),
    ).toBeNull();
    expect(
      resolveProjectGithubConnector({ github_connector_id: null }, [acc2]),
    ).toBeNull();
    expect(
      resolveProjectGithubConnector({ github_connector_id: null }, [
        acc2,
        acc1,
      ]),
    ).toEqual(acc1);
    expect(
      resolveProjectGithubConnector({ github_connector_id: "gh-1" }, [
        acc1,
        acc2,
      ]),
    ).toEqual(acc1);
    expect(
      resolveProjectGithubConnector({ github_connector_id: "gh-2" }, [
        acc1,
        acc2,
      ]),
    ).toBeNull();
    expect(
      resolveProjectGithubConnector({ github_connector_id: "missing" }, [acc1]),
    ).toBeNull();
  });

  it("extracts bare GitHub logins from account_name formats", () => {
    expect(
      extractGithubLoginFromAccountName("Ada (Admin) (@ada-lovelace)"),
    ).toBe("ada-lovelace");
    expect(extractGithubLoginFromAccountName("@Octocat")).toBe("octocat");
    expect(extractGithubLoginFromAccountName("  octocat  ")).toBe("octocat");
    expect(extractGithubLoginFromAccountName("The Octocat")).toBeNull();
    expect(extractGithubLoginFromAccountName("Name (@)")).toBeNull();
    expect(extractGithubLoginFromAccountName(null)).toBeNull();
  });
});

describe("GitHub issues filtering, task matching, and formatting", () => {
  it("normalizes GitHub issue keys and identifies open issues", () => {
    expect(GITHUB_PROJECT_ISSUES_QUERY).toEqual({
      OPEN: "is:open",
      ASSIGNED_TO_ME: "is:open assignee:@me",
    });
    expect(normalizeGithubIssueKey("#42")).toBe("#42");
    expect(normalizeGithubIssueKey("42")).toBe("#42");
    expect(normalizeGithubIssueKey(42)).toBe("#42");
    expect(normalizeGithubIssueKey("GH-42")).toBe("#42");
    expect(normalizeGithubIssueKey("acme/web#42")).toBe("#42");
    expect(
      normalizeGithubIssueKey("https://github.com/acme/web/issues/42"),
    ).toBe("#42");
    expect(normalizeGithubIssueKey("")).toBe("");

    expect(isOpenGithubIssue({ status: "open" })).toBe(true);
    expect(isOpenGithubIssue({ status: "OPEN" })).toBe(true);
    expect(isOpenGithubIssue({ status: "Backlog" })).toBe(true);
    expect(isOpenGithubIssue({ status: "Todo" })).toBe(true);
    expect(isOpenGithubIssue({ status: "In progress" })).toBe(true);
    expect(isOpenGithubIssue({ status: "In review" })).toBe(true);
    expect(isOpenGithubIssue({ status: "Done" })).toBe(true);
    expect(isOpenGithubIssue({ status: "unknown" })).toBe(true);
    expect(isOpenGithubIssue({ status: "UNKNOWN" })).toBe(true);
    expect(isOpenGithubIssue({ status: null })).toBe(true);
    expect(isOpenGithubIssue({ status: "closed" })).toBe(false);
    expect(isOpenGithubIssue({ status: "completed" })).toBe(false);
    expect(
      isOpenGithubIssue({
        status: "In progress",
        pull_request: { url: "..." },
      }),
    ).toBe(false);
    expect(
      isOpenGithubIssue({ status: "open", pull_request: { url: "..." } }),
    ).toBe(false);
    expect(isOpenGithubIssue(null)).toBe(false);

    expect(GITHUB_ISSUE_FALLBACK.STATUS).toBe("unknown");
    expect(
      resolveProjectIssueStatusBadgeVariant("Done", { isJira: false }),
    ).toBe(BADGE_VARIANT.SUCCESS);
    expect(
      resolveProjectIssueStatusBadgeVariant("In review", { isJira: false }),
    ).toBe(BADGE_VARIANT.HIGHLIGHT);
    expect(
      resolveProjectIssueStatusBadgeVariant("In progress", { isJira: false }),
    ).toBe(BADGE_VARIANT.ACCENT);
    expect(
      resolveProjectIssueStatusBadgeVariant("Todo", { isJira: false }),
    ).toBe(BADGE_VARIANT.INFO);
    expect(
      resolveProjectIssueStatusBadgeVariant("Backlog", { isJira: false }),
    ).toBe(BADGE_VARIANT.NEUTRAL);
    expect(
      resolveProjectIssueStatusBadgeVariant("unknown", { isJira: false }),
    ).toBe(BADGE_VARIANT.NEUTRAL);
    expect(
      resolveProjectIssueStatusBadgeVariant("To Do", { isJira: true }),
    ).toBe(BADGE_VARIANT.SUCCESS);
  });

  it("matches single and multi-assignee GitHub issues case-insensitively", () => {
    expect(isIssueAssignedToLogin({ assignee: "octocat" }, "Octocat")).toBe(
      true,
    );
    expect(
      isIssueAssignedToLogin({ assignee: "alice, octocat" }, "octocat"),
    ).toBe(true);
    expect(isIssueAssignedToLogin({ assignee: "alice" }, "octocat")).toBe(
      false,
    );
    expect(isIssueAssignedToLogin({ assignee: null }, "octocat")).toBe(false);
    expect(isIssueAssignedToLogin({ assignee: "octocat" }, null)).toBe(false);
  });

  it("matches workflow tasks for an issue, preferring active over archived and newest first", () => {
    const tasks = [
      {
        id: 1,
        project_id: 10,
        issue_provider: "github",
        issue_repo: "acme/web",
        issue_key: "#42",
        archived_at: "2026-11-28T10:00:00Z",
        updated_at: "2026-11-28T12:00:00Z",
      },
      {
        id: 2,
        project_id: 10,
        issue_provider: "github",
        issue_repo: null,
        issue_key: "#42",
        archived_at: null,
        updated_at: "2026-11-28T09:00:00Z",
      },
      {
        id: 3,
        project_id: 10,
        issue_provider: "jira",
        issue_key: "#42",
        archived_at: null,
        updated_at: "2026-11-28T13:00:00Z",
      },
      {
        id: 4,
        project_id: 10,
        issue_provider: "github",
        issue_repo: "other/repo",
        issue_key: "#42",
        archived_at: null,
        updated_at: "2026-11-28T14:00:00Z",
      },
      {
        id: 5,
        project_id: 20,
        issue_provider: "github",
        issue_repo: "acme/web",
        issue_key: "#42",
        archived_at: null,
        updated_at: "2026-11-28T15:00:00Z",
      },
    ];

    expect(
      findTaskForGithubIssue(tasks, 10, {
        key: "#42",
        number: 42,
        repo: "acme/web",
      })?.id,
    ).toBe(2);
    expect(
      findTaskForGithubIssue([tasks[0]], 10, {
        key: "#42",
        number: 42,
        repo: "acme/web",
      })?.id,
    ).toBe(1);
    expect(
      findTaskForGithubIssue(tasks, 10, {
        key: "#99",
        number: 99,
        repo: "acme/web",
      }),
    ).toBeNull();
  });

  it("matches GitHub tasks across provider casing, key formats, repo URL formats, empty key fallback, and prefers running workflows", () => {
    expect(
      findTaskForGithubIssue(
        [
          {
            id: 101,
            project_id: 10,
            issue_provider: " GitHub ",
            issue_repo: "https://github.com/acme/web.git",
            issue_key: "GH-42",
            archived_at: "   ",
            has_in_progress_step: false,
            updated_at: "2026-11-29T12:00:00Z",
          },
          {
            id: 102,
            project_id: 10,
            issue_provider: "github",
            issue_repo: null,
            issue_key: "acme/web#42",
            archived_at: null,
            has_in_progress_step: true,
            updated_at: "2026-11-28T12:00:00Z",
          },
          {
            id: 103,
            project_id: 10,
            issue_provider: "github",
            issue_repo: null,
            issue_key: "other/repo#42",
            archived_at: null,
            has_in_progress_step: true,
            updated_at: "2026-11-30T12:00:00Z",
          },
        ],
        10,
        {
          key: "",
          number: 42,
          repo: "acme/web",
        },
      )?.id,
    ).toBe(102);

    expect(
      findTaskForGithubIssue(
        [
          {
            id: 104,
            project_id: 10,
            issue_provider: "GITHUB",
            issue_repo: "acme/web/",
            issue_key: "https://github.com/acme/web/issues/55",
            archived_at: null,
            has_in_progress_step: true,
          },
        ],
        10,
        {
          key: "—",
          number: 55,
          url: "https://github.com/acme/web/issues/55",
        },
      )?.id,
    ).toBe(104);

    expect(
      findTaskForGithubIssue(
        [
          {
            id: 105,
            project_id: 10,
            issue_provider: "github",
            issue_repo: null,
            issue_key: "other/repo#42",
            archived_at: null,
          },
        ],
        10,
        {
          key: "#42",
          number: 42,
          repo: "acme/web",
        },
      ),
    ).toBeNull();

    const formattedGithub = formatProjectGithubIssueItem(
      {
        key: "#42",
        number: 42,
        repo: "acme/web",
        summary: "Active task with whitespace archived_at",
        status: "open",
      },
      {
        projectId: 10,
        tasks: [
          {
            id: 106,
            project_id: 10,
            issue_provider: "github",
            issue_repo: "acme/web",
            issue_key: "#42",
            archived_at: "   ",
            has_in_progress_step: true,
          },
        ],
      },
    );
    expect(formattedGithub.taskId).toBe(106);
    expect(formattedGithub.taskArchived).toBe(false);
  });

  it("prepares open GitHub issues, filters Assigned to me, sanitizes unsafe URLs, and attaches task links", () => {
    const issues = [
      {
        key: "#42",
        number: 42,
        repo: "acme/web",
        summary: "Add OAuth retry",
        status: "open",
        assignee: "octocat",
        labels: ["enhancement"],
        url: "https://github.com/acme/web/issues/42",
      },
      {
        key: "#43",
        number: 43,
        repo: "acme/web",
        summary: "Unsafe link issue",
        status: "open",
        assignee: "alice",
        labels: [],
        url: "javascript:alert(1)",
      },
      {
        key: "#44",
        number: 44,
        repo: "acme/web",
        summary: "Closed issue",
        status: "closed",
        assignee: "octocat",
        labels: [],
        url: "https://github.com/acme/web/issues/44",
      },
    ];
    const tasks = [
      {
        id: 7,
        project_id: 1,
        issue_provider: "github",
        issue_repo: "acme/web",
        issue_key: "#42",
        archived_at: null,
        updated_at: "2026-11-28T10:00:00Z",
      },
    ];

    const allOpen = prepareProjectGithubIssues(issues, {
      projectId: 1,
      repoPair: ["acme", "web"],
      tasks,
      assignedToMe: false,
      currentLogin: "octocat",
    });
    expect(allOpen).toHaveLength(2);
    expect(allOpen[0]).toMatchObject({
      key: "#42",
      summary: "Add OAuth retry",
      status: "open",
      url: "https://github.com/acme/web/issues/42",
      issueLinkFallback: null,
      taskId: 7,
      taskArchived: false,
    });
    expect(allOpen[1]).toMatchObject({
      key: "#43",
      summary: "Unsafe link issue",
      status: "open",
      url: null,
      issueLinkFallback: GITHUB_ISSUE_FALLBACK.LINK,
      taskId: null,
    });

    const assigned = prepareProjectGithubIssues(issues, {
      projectId: 1,
      repoPair: ["acme", "web"],
      tasks,
      assignedToMe: true,
      currentLogin: "octocat",
    });
    expect(assigned.map((item) => item.key)).toEqual(["#42"]);

    const assignedWithoutLogin = prepareProjectGithubIssues(issues, {
      projectId: 1,
      repoPair: ["acme", "web"],
      tasks,
      assignedToMe: true,
      currentLogin: null,
    });
    expect(assignedWithoutLogin).toEqual([]);

    expect(
      formatProjectGithubIssueItem(
        { number: 9, summary: "  ", status: null, url: null },
        { repoPair: ["acme", "web"] },
      ),
    ).toMatchObject({
      key: "#9",
      repo: "acme/web",
      summary: GITHUB_ISSUE_FALLBACK.SUMMARY,
      status: GITHUB_ISSUE_FALLBACK.STATUS,
      url: null,
      issueLinkFallback: GITHUB_ISSUE_FALLBACK.LINK,
      issue: {
        key: "#9",
        number: 9,
        repo: "acme/web",
        summary: GITHUB_ISSUE_FALLBACK.SUMMARY,
        status: GITHUB_ISSUE_FALLBACK.STATUS,
        url: null,
        labels: [],
      },
    });
  });

  it("builds stable request keys for ProjectIssuesTab", () => {
    expect(
      buildProjectIssuesRequestKey({
        projectId: 1,
        projectPath: " /Users/dev/app ",
        connectorId: "gh-1",
        assignedToMe: false,
      }),
    ).toBe("1:/Users/dev/app:gh-1:all");
    expect(
      buildProjectIssuesRequestKey({
        projectId: 1,
        projectPath: "/Users/dev/app",
        connectorId: "gh-2",
        assignedToMe: true,
      }),
    ).toBe("1:/Users/dev/app:gh-2:me");
    expect(buildProjectIssuesRequestKey({ projectId: null })).toBeNull();
  });
});

describe("Jira project JQL composition and issue formatting helpers", () => {
  it("composes JQL without breaking empty queries, OR precedence, or ORDER BY clauses", () => {
    expect(composeJiraProjectJql("", { assignedToMe: false })).toBe(
      JIRA_PROJECT_ISSUES_DEFAULT_ORDER,
    );
    expect(composeJiraProjectJql("   ", { assignedToMe: false })).toBe(
      JIRA_PROJECT_ISSUES_DEFAULT_ORDER,
    );
    expect(composeJiraProjectJql(null, { assignedToMe: true })).toBe(
      `assignee = currentUser() ${JIRA_PROJECT_ISSUES_DEFAULT_ORDER}`,
    );

    expect(
      composeJiraProjectJql("  ORDER BY priority DESC  ", {
        assignedToMe: false,
      }),
    ).toBe("ORDER BY priority DESC");
    expect(
      composeJiraProjectJql("ORDER BY priority DESC, updated DESC", {
        assignedToMe: true,
      }),
    ).toBe("assignee = currentUser() ORDER BY priority DESC, updated DESC");

    expect(
      composeJiraProjectJql("project = SF AND status != Done", {
        assignedToMe: false,
      }),
    ).toBe("project = SF AND status != Done");
    expect(
      composeJiraProjectJql("project = SF AND status != Done", {
        assignedToMe: true,
      }),
    ).toBe("(project = SF AND status != Done) AND assignee = currentUser()");

    expect(
      composeJiraProjectJql(
        "project = SF OR project = CORE ORDER BY created DESC",
        { assignedToMe: true },
      ),
    ).toBe(
      "(project = SF OR project = CORE) AND assignee = currentUser() ORDER BY created DESC",
    );

    expect(
      composeJiraProjectJql("(project = SF OR project = CORE)", {
        assignedToMe: true,
      }),
    ).toBe("(project = SF OR project = CORE) AND assignee = currentUser()");

    expect(
      composeJiraProjectJql("(a = 1) OR (b = 2) order by key asc", {
        assignedToMe: true,
      }),
    ).toBe(
      "((a = 1) OR (b = 2)) AND assignee = currentUser() order by key asc",
    );

    // Quoted "order by" text is not treated as a JQL ORDER BY clause
    expect(
      composeJiraProjectJql('summary ~ "sort order by date"', {
        assignedToMe: true,
      }),
    ).toBe('(summary ~ "sort order by date") AND assignee = currentUser()');
  });

  it("builds stable Jira request keys including tenant, assignedToMe, and JQL", () => {
    expect(
      buildProjectJiraIssuesRequestKey({
        projectId: 1,
        jiraJql: " project = SF ",
        assignedToMe: false,
        tenantId: " cloud-1 ",
      }),
    ).toBe("jira:1:cloud-1:all:project = SF");
    expect(
      buildProjectJiraIssuesRequestKey({
        projectId: 1,
        jiraJql: "",
        assignedToMe: true,
        tenantId: "cloud-1",
      }),
    ).toBe("jira:1:cloud-1:me:");
    expect(buildProjectJiraIssuesRequestKey({ projectId: null })).toBeNull();
  });

  it("normalizes Jira issue keys, matches active/archived tasks, and formats Jira issues with safe fallbacks", () => {
    expect(normalizeJiraIssueKey(" sf-42 ")).toBe("SF-42");
    expect(
      normalizeJiraIssueKey("https://acme.atlassian.net/browse/sf-42"),
    ).toBe("SF-42");
    expect(normalizeJiraIssueKey(null)).toBe("");

    const tasks = [
      {
        id: 10,
        project_id: 1,
        issue_provider: "jira",
        issue_key: "SF-1",
        archived_at: "2026-11-01T10:00:00Z",
        updated_at: "2026-11-29T10:00:00Z",
      },
      {
        id: 11,
        project_id: 1,
        issue_provider: "jira",
        issue_key: "sf-1",
        archived_at: null,
        updated_at: "2026-11-28T10:00:00Z",
      },
      {
        id: 12,
        project_id: 1,
        issue_provider: "github",
        issue_key: "SF-1",
        archived_at: null,
        updated_at: "2026-11-30T10:00:00Z",
      },
      {
        id: 14,
        project_id: 1,
        issue_provider: "GitHub",
        issue_key: "SF-77",
        archived_at: null,
        updated_at: "2026-11-30T10:00:00Z",
      },
      {
        id: 13,
        project_id: 2,
        issue_provider: "jira",
        issue_key: "SF-1",
        archived_at: null,
        updated_at: "2026-11-30T10:00:00Z",
      },
    ];

    expect(findTaskForJiraIssue(tasks, 1, { key: "SF-1" })?.id).toBe(11);
    expect(findTaskForJiraIssue(tasks, 1, { key: "SF-77" })).toBeNull();
    expect(findTaskForJiraIssue(tasks, 1, { key: "SF-99" })).toBeNull();

    expect(
      findTaskForJiraIssue(
        [
          {
            id: 21,
            project_id: 1,
            issue_provider: " JIRA ",
            issue_key: "sf-88",
            archived_at: null,
            has_in_progress_step: false,
            updated_at: "2026-11-30T12:00:00Z",
          },
          {
            id: 22,
            project_id: 1,
            issue_provider: "jira",
            issue_key: "https://acme.atlassian.net/browse/sf-88",
            archived_at: "  ",
            has_in_progress_step: true,
            updated_at: "2026-11-28T12:00:00Z",
          },
        ],
        1,
        { key: "SF-88" },
      )?.id,
    ).toBe(22);

    const formattedWhitespaceArchivedJira = prepareProjectJiraIssues(
      [{ key: "SF-88", summary: "Active Jira task", status: "In Progress" }],
      {
        projectId: 1,
        tasks: [
          {
            id: 22,
            project_id: 1,
            issue_provider: "jira",
            issue_key: "SF-88",
            archived_at: "  ",
            has_in_progress_step: true,
          },
        ],
      },
    );
    expect(formattedWhitespaceArchivedJira[0]?.taskId).toBe(22);
    expect(formattedWhitespaceArchivedJira[0]?.taskArchived).toBe(false);

    const formatted = prepareProjectJiraIssues(
      [
        {
          key: " SF-1 ",
          summary: " Implement Jira Issues tab ",
          status: " In Progress ",
          assignee: " Ada Lovelace ",
          url: "https://acme.atlassian.net/browse/SF-1",
        },
        {
          key: "SF-2",
          summary: "   ",
          status: null,
          assignee: " ",
          url: "javascript:alert(1)",
        },
        null,
      ],
      { projectId: 1, tasks },
    );

    expect(formatted).toEqual([
      {
        key: "SF-1",
        summary: "Implement Jira Issues tab",
        status: "In Progress",
        url: "https://acme.atlassian.net/browse/SF-1",
        issueLinkFallback: null,
        assignee: "Ada Lovelace",
        parentKey: null,
        isSubtask: false,
        taskId: 11,
        taskArchived: false,
        issue: {
          key: "SF-1",
          summary: "Implement Jira Issues tab",
          status: "In Progress",
          priority: null,
          issue_type: null,
          assignee: "Ada Lovelace",
          updated: null,
          url: "https://acme.atlassian.net/browse/SF-1",
        },
      },
      {
        key: "SF-2",
        summary: JIRA_ISSUE_FALLBACK.SUMMARY,
        status: JIRA_ISSUE_FALLBACK.STATUS,
        url: null,
        issueLinkFallback: JIRA_ISSUE_FALLBACK.LINK,
        assignee: null,
        parentKey: null,
        isSubtask: false,
        taskId: null,
        taskArchived: false,
        issue: {
          key: "SF-2",
          summary: JIRA_ISSUE_FALLBACK.SUMMARY,
          status: null,
          priority: null,
          issue_type: null,
          assignee: null,
          updated: null,
          url: null,
        },
      },
    ]);

    expect(formatProjectJiraIssueItem(null)).toMatchObject({
      key: JIRA_ISSUE_FALLBACK.KEY,
      summary: JIRA_ISSUE_FALLBACK.SUMMARY,
      status: JIRA_ISSUE_FALLBACK.STATUS,
      url: null,
      issueLinkFallback: JIRA_ISSUE_FALLBACK.LINK,
      assignee: null,
      parentKey: null,
      isSubtask: false,
      taskId: null,
    });
  });

  it("groups Jira and GitHub sub-tasks under matching parents and keeps orphans, stories, and cycles top-level", () => {
    expect(groupProjectIssues(null)).toEqual([]);
    expect(groupProjectIssues([])).toEqual([]);

    const jiraPrepared = prepareProjectJiraIssues([
      {
        key: "SF-10",
        summary: "Subtask before parent",
        parent_key: "sf-1",
        is_subtask: true,
      },
      { key: "SF-0", summary: "Epic", parent_key: null, is_subtask: false },
      {
        key: "SF-1",
        summary: "Story under epic",
        parent_key: "SF-0",
        is_subtask: false,
      },
      {
        key: "SF-11",
        summary: "Second subtask",
        parent_key: "SF-1",
        is_subtask: true,
      },
      {
        key: "SF-12",
        summary: "Orphan subtask",
        parent_key: "SF-999",
        is_subtask: true,
      },
    ]);
    const jiraGrouped = groupProjectIssues(jiraPrepared, { isJira: true });
    expect(jiraGrouped.map((g) => g.key)).toEqual(["SF-0", "SF-1", "SF-12"]);
    expect(jiraGrouped[0].subtasks).toEqual([]);
    expect(jiraGrouped[1].subtasks.map((s) => s.key)).toEqual([
      "SF-10",
      "SF-11",
    ]);
    expect(jiraGrouped[2].subtasks).toEqual([]);

    const ghPrepared = prepareProjectGithubIssues([
      { key: "#42", number: 42, summary: "Parent", status: "open" },
      {
        key: "#43",
        number: 43,
        summary: "Child via parent_number",
        status: "open",
        parent_number: 42,
      },
      {
        key: "#44",
        number: 44,
        summary: "Child via parent_key",
        status: "open",
        parent_key: "#42",
      },
      {
        key: "#45",
        number: 45,
        summary: "Orphan sub-issue",
        status: "open",
        parent_number: 99,
      },
      {
        key: "#46",
        number: 46,
        summary: "Self-parent cycle",
        status: "open",
        parent_number: 46,
      },
    ]);
    const ghGrouped = groupProjectIssues(ghPrepared);
    expect(ghGrouped.map((g) => g.key)).toEqual(["#42", "#45", "#46"]);
    expect(ghGrouped[0].subtasks.map((s) => s.key)).toEqual(["#43", "#44"]);
    expect(ghGrouped[1].subtasks).toEqual([]);
    expect(ghGrouped[2].subtasks).toEqual([]);

    // Mutual cycle does not drop items
    const cyclic = groupProjectIssues([
      { key: "#1", parentKey: "#2", isSubtask: true },
      { key: "#2", parentKey: "#1", isSubtask: true },
    ]);
    expect(cyclic.map((g) => g.key)).toEqual(["#1", "#2"]);

    // GitHub sub-task #188 groups under parent #187 even when bare numeric keys appear
    const bareKeyGrouped = groupProjectIssues(
      prepareProjectGithubIssues([
        { key: "187", number: 187, summary: "Parent 187", status: "OPEN" },
        {
          key: "#188",
          number: 188,
          summary: "Sub-task 188",
          status: "OPEN",
          parent_number: 187,
          parent_key: "#187",
        },
      ]),
    );
    expect(bareKeyGrouped.map((g) => g.key)).toEqual(["187"]);
    expect(bareKeyGrouped[0].subtasks.map((s) => s.key)).toEqual(["#188"]);
  });

  it("extracts subIssuesCount from sub_issues_summary.total in formatProjectGithubIssueItem", () => {
    expect(
      formatProjectGithubIssueItem({
        key: "#220",
        number: 220,
        summary: "Parent",
        sub_issues_summary: { total: 4, completed: 1, percent_completed: 25 },
      }).subIssuesCount,
    ).toBe(4);

    expect(
      formatProjectGithubIssueItem({
        key: "#221",
        number: 221,
        summary: "Zero",
        sub_issues_summary: { total: 0, completed: 0, percent_completed: 0 },
      }).subIssuesCount,
    ).toBe(0);

    expect(
      formatProjectGithubIssueItem({
        key: "#222",
        number: 222,
        summary: "Missing summary",
      }).subIssuesCount,
    ).toBe(0);
  });

  it("merges cached GitHub sub-tasks into grouped parent items without mutating uncached parents", () => {
    const grouped = groupProjectIssues(
      [
        formatProjectGithubIssueItem({
          key: "#220",
          number: 220,
          repo: "acme/app",
          summary: "Parent 1",
          sub_issues_summary: { total: 2, completed: 0, percent_completed: 0 },
        }),
        formatProjectGithubIssueItem({
          key: "#230",
          number: 230,
          repo: "acme/app",
          summary: "Parent 2",
          sub_issues_summary: { total: 1, completed: 0, percent_completed: 0 },
        }),
      ],
      { isJira: false },
    );

    const merged = mergeCachedGithubSubtasks(
      grouped,
      {
        "#220": [
          {
            key: "#221",
            number: 221,
            repo: "acme/app",
            summary: "Child 1",
            status: "open",
            parent_key: "#220",
            parent_number: 220,
          },
        ],
      },
      { projectId: 1, repoPair: ["acme", "app"], tasks: [] },
    );

    expect(merged[0].subtasks.map((s) => s.key)).toEqual(["#221"]);
    expect(merged[1].subtasks).toEqual([]);
    expect(merged[1]).toBe(grouped[1]);
  });

  it("resolves GitHub owner/repo and prepares orchestrator payload independently of list expand state", async () => {
    const detectGithubRepo = vi.fn(
      async (): Promise<[string, string] | null> => [
        "detected-org",
        "detected-repo",
      ],
    );
    await expect(
      resolveGithubIssueOwnerRepo(
        { repo: "acme/web" },
        { path: "/tmp/app" },
        detectGithubRepo,
      ),
    ).resolves.toEqual({ owner: "acme", repo: "web" });
    expect(detectGithubRepo).not.toHaveBeenCalled();

    await expect(
      resolveGithubIssueOwnerRepo(
        { url: "https://github.com/octo/repo/issues/12" },
        { path: "/tmp/app" },
        detectGithubRepo,
      ),
    ).resolves.toEqual({ owner: "octo", repo: "repo" });

    await expect(
      resolveGithubIssueOwnerRepo({}, { path: "/tmp/app" }, detectGithubRepo),
    ).resolves.toEqual({ owner: "detected-org", repo: "detected-repo" });
    expect(detectGithubRepo).toHaveBeenCalledWith("/tmp/app");

    // Jira passes through grouped subtasks without calling fetchGithubSubtasks
    const fetchGithubSubtasks = vi.fn();
    const jiraPayload = await prepareOrchestratorStartPayload(
      { id: 1, issue_source: "jira", path: "/tmp/app" },
      {
        key: "SF-10",
        summary: "Jira Parent",
        subtasks: [{ key: "SF-11", summary: "Jira Child" }],
      },
      { fetchGithubSubtasks, detectGithubRepo },
    );
    expect(fetchGithubSubtasks).not.toHaveBeenCalled();
    expect(jiraPayload.subtasks).toHaveLength(1);
    expect(jiraPayload.subtasks[0].key).toBe("SF-11");

    // GitHub fetches subtasks independently even when groupedItem.subtasks is empty
    fetchGithubSubtasks.mockResolvedValueOnce([
      {
        key: "#221",
        number: 221,
        repo: "acme/app",
        summary: "Fetched sub-task 1",
        status: "open",
        url: "https://github.com/acme/app/issues/221",
      },
      {
        key: "#222",
        number: 222,
        repo: "acme/app",
        summary: "Fetched sub-task 2",
        status: "open",
        url: "https://github.com/acme/app/issues/222",
      },
    ]);

    const ghPayload = await prepareOrchestratorStartPayload(
      {
        id: 2,
        issue_source: "github",
        github_connector_id: "gh-1",
        path: "/tmp/app",
      },
      {
        key: "#220",
        number: 220,
        repo: "acme/app",
        summary: "Parent issue",
        status: "open",
        url: "https://github.com/acme/app/issues/220",
        subtasks: [],
      },
      { fetchGithubSubtasks, detectGithubRepo },
    );
    expect(fetchGithubSubtasks).toHaveBeenCalledWith({
      owner: "acme",
      repo: "app",
      issueNumber: 220,
      connectorId: "gh-1",
      projectId: 2,
    });
    expect(ghPayload).toMatchObject({
      project_id: 2,
      issue_provider: "github",
      issue_repo: "acme/app",
      key: "#220",
      summary: "Parent issue",
    });
    expect(ghPayload.subtasks.map((s) => s.key)).toEqual(["#221", "#222"]);

    // Propagates fetch errors and empty subtask errors
    fetchGithubSubtasks.mockRejectedValueOnce(new Error("GitHub API 502"));
    await expect(
      prepareOrchestratorStartPayload(
        { id: 2, issue_source: "github", path: "/tmp/app" },
        { key: "#220", number: 220, repo: "acme/app" },
        { fetchGithubSubtasks, detectGithubRepo },
      ),
    ).rejects.toThrow("GitHub API 502");

    fetchGithubSubtasks.mockResolvedValueOnce([]);
    await expect(
      prepareOrchestratorStartPayload(
        { id: 2, issue_source: "github", path: "/tmp/app" },
        { key: "#220", number: 220, repo: "acme/app" },
        { fetchGithubSubtasks, detectGithubRepo },
      ),
    ).rejects.toThrow("Cannot start orchestrator: issue has no subtasks.");
  });

  it("populates subIssuesCount and inline subtasks in formatProjectJiraIssueItem and merges JQL/inline subtasks in groupProjectIssues", () => {
    const formatted = formatProjectJiraIssueItem({
      key: "SF-300",
      summary: "Story with inline subtasks",
      status: "In Progress",
      issue_type: "Story",
      subtask_count: 2,
      subtasks: [
        {
          key: "SF-301",
          summary: "Inline child 1",
          status: "To Do",
          priority: "High",
          issue_type: "Sub-task",
          assignee: null,
          updated: null,
          url: "https://acme.atlassian.net/browse/SF-301",
        },
        {
          key: "SF-302",
          summary: "Inline child 2",
          status: "Done",
          priority: null,
          issue_type: "Sub-task",
          assignee: null,
          updated: null,
          url: "https://acme.atlassian.net/browse/SF-302",
        },
      ],
    });

    expect(formatted.subIssuesCount).toBe(2);
    expect(formatted.subtasks).toHaveLength(2);
    expect(formatted.subtasks?.[0]).toMatchObject({
      key: "SF-301",
      parentKey: "SF-300",
      isSubtask: true,
    });

    // Merges full top-level search subtask with inline subtasks (outside JQL filter/limit) without duplication
    const prepared = prepareProjectJiraIssues([
      {
        key: "SF-300",
        summary: "Story with partial JQL match",
        status: "In Progress",
        subtask_count: 2,
        subtasks: [
          {
            key: "SF-301",
            summary: "Inline child 1",
            status: "To Do",
            priority: null,
            issue_type: "Sub-task",
            assignee: null,
            updated: null,
            url: null,
          },
          {
            key: "SF-302",
            summary: "Done child outside active JQL",
            status: "Done",
            priority: null,
            issue_type: "Sub-task",
            assignee: null,
            updated: null,
            url: "https://acme.atlassian.net/browse/SF-302",
          },
        ],
      },
      {
        key: "SF-301",
        summary: "Full JQL child 1",
        status: "To Do",
        assignee: "Ada Lovelace",
        parent_key: "SF-300",
        is_subtask: true,
      },
    ]);

    const grouped = groupProjectIssues(prepared, { isJira: true });
    expect(grouped).toHaveLength(1);
    expect(grouped[0].subIssuesCount).toBe(2);
    expect(grouped[0].subtasks.map((s) => s.key)).toEqual(["SF-301", "SF-302"]);
    // Full top-level JQL item wins for SF-301 while inline SF-302 is preserved
    expect(grouped[0].subtasks[0].assignee).toBe("Ada Lovelace");
    expect(grouped[0].subtasks[1].status).toBe("Done");
  });

  it("merges cached Jira sub-tasks and fetches missing Jira sub-tasks on demand in prepareOrchestratorStartPayload", async () => {
    expect(buildJiraSubtasksJql(" sf-356 ")).toBe(
      'parent = "SF-356" ORDER BY created ASC',
    );
    expect(
      normalizeFetchedJiraSubtasks(
        [
          { key: "SF-356", summary: "Parent self-reference" },
          { key: "  ", summary: "Blank key" },
          { key: " SF-357 ", summary: "Child 1" },
        ],
        "sf-356",
      ),
    ).toEqual([
      {
        key: "SF-357",
        summary: "Child 1",
        parent_key: "SF-356",
        is_subtask: true,
      },
    ]);

    const grouped = groupProjectIssues(
      prepareProjectJiraIssues([
        {
          key: "SF-356",
          summary: "Story missing inline subtasks",
          status: "In Progress",
          subtask_count: 2,
          subtasks: [],
        },
        {
          key: "SF-360",
          summary: "Standalone story",
          status: "To Do",
        },
      ]),
      { isJira: true },
    );

    const merged = mergeCachedJiraSubtasks(
      grouped,
      {
        "SF-356": [
          {
            key: "SF-357",
            summary: "Fetched sub-task 1",
            status: "To Do",
            url: "https://acme.atlassian.net/browse/SF-357",
          },
          {
            key: "SF-358",
            summary: "Fetched sub-task 2",
            status: "Done",
            url: "https://acme.atlassian.net/browse/SF-358",
          },
        ],
      },
      { projectId: 1, tasks: [] },
    );
    expect(merged[0].subtasks.map((s) => s.key)).toEqual(["SF-357", "SF-358"]);
    expect(merged[1]).toBe(grouped[1]);

    // Fetches missing Jira sub-tasks when grouped subtasks are empty or fewer than subIssuesCount
    const fetchJiraSubtasks = vi.fn(async (): Promise<JiraIssueSummary[]> => [
      {
        key: "SF-357",
        summary: "Fetched sub-task 1",
        status: "To Do",
        priority: "High",
        issue_type: "Sub-task",
        assignee: "Ada",
        updated: null,
        url: "https://acme.atlassian.net/browse/SF-357",
        parent_key: "SF-356",
        is_subtask: true,
      },
      {
        key: "SF-358",
        summary: "Fetched sub-task 2",
        status: "Done",
        priority: "Medium",
        issue_type: "Sub-task",
        assignee: null,
        updated: null,
        url: "https://acme.atlassian.net/browse/SF-358",
        parent_key: "SF-356",
        is_subtask: true,
      },
    ]);

    const payloadFromMissing = await prepareOrchestratorStartPayload(
      { id: 3, issue_source: "jira", path: "/tmp/app" },
      {
        key: "SF-356",
        summary: "Story with unexpanded subtasks",
        status: "In Progress",
        subIssuesCount: 2,
        subtasks: [{ key: "SF-357", summary: "Partial inline sub-task 1" }],
      },
      { fetchJiraSubtasks },
    );
    expect(fetchJiraSubtasks).toHaveBeenCalledTimes(1);
    expect(fetchJiraSubtasks).toHaveBeenCalledWith("SF-356");
    expect(payloadFromMissing).toMatchObject({
      project_id: 3,
      issue_provider: "jira",
      key: "SF-356",
      summary: "Story with unexpanded subtasks",
    });
    expect(payloadFromMissing.subtasks.map((s) => s.key)).toEqual([
      "SF-357",
      "SF-358",
    ]);
    expect(payloadFromMissing.subtasks[0].priority).toBe("High");

    // Uses inline subtasks directly without re-fetching when all expected subtasks are already present
    fetchJiraSubtasks.mockClear();
    const payloadFromInline = await prepareOrchestratorStartPayload(
      { id: 3, issue_source: "jira", path: "/tmp/app" },
      {
        key: "SF-356",
        summary: "Story with all inline subtasks",
        subIssuesCount: 2,
        subtasks: [
          { key: "SF-357", summary: "Inline 1" },
          { key: "SF-358", summary: "Inline 2" },
        ],
      },
      { fetchJiraSubtasks },
    );
    expect(fetchJiraSubtasks).not.toHaveBeenCalled();
    expect(payloadFromInline.subtasks.map((s) => s.key)).toEqual([
      "SF-357",
      "SF-358",
    ]);

    // Propagates fetch errors and throws when no subtasks exist
    fetchJiraSubtasks.mockRejectedValueOnce(new Error("Jira MCP unavailable"));
    await expect(
      prepareOrchestratorStartPayload(
        { id: 3, issue_source: "jira", path: "/tmp/app" },
        { key: "SF-356", summary: "Story", subIssuesCount: 1, subtasks: [] },
        { fetchJiraSubtasks },
      ),
    ).rejects.toThrow("Jira MCP unavailable");

    fetchJiraSubtasks.mockResolvedValueOnce([]);
    await expect(
      prepareOrchestratorStartPayload(
        { id: 3, issue_source: "jira", path: "/tmp/app" },
        { key: "SF-356", summary: "Story", subIssuesCount: 1, subtasks: [] },
        { fetchJiraSubtasks },
      ),
    ).rejects.toThrow("Cannot start orchestrator: issue has no subtasks.");
  });

  it("keeps parent Jira issues visible when sub-task fields are missing or unexpected and includes all issue types in JQL", () => {
    // composeJiraProjectJql never injects an issuetype exclusion filter
    expect(composeJiraProjectJql("")).toBe("ORDER BY updated DESC");
    expect(composeJiraProjectJql("", { assignedToMe: true })).toBe(
      "assignee = currentUser() ORDER BY updated DESC",
    );
    expect(composeJiraProjectJql("project = SF")).toBe("project = SF");
    expect(
      composeJiraProjectJql("project = SF ORDER BY updated DESC", {
        assignedToMe: true,
      }),
    ).toBe("(project = SF) AND assignee = currentUser() ORDER BY updated DESC");

    // Unexpected/malformed sub-task fields never hide parent issues or duplicate/self-reference children
    const unexpectedFormatted = formatProjectJiraIssueItem({
      key: "SF-500",
      summary: "Story under Epic with malformed subtasks",
      parent_key: "EPIC-1",
      is_subtask: true,
      subtask_count: "3" as unknown as number,
      subtasks: [
        null as unknown as JiraIssueSummary,
        { key: "  " } as unknown as JiraIssueSummary,
        { key: "sf-500", summary: "Self ref" } as JiraIssueSummary,
        { key: "SF-501", summary: "Child 1" } as JiraIssueSummary,
        { key: "sf-501", summary: "Duplicate child" } as JiraIssueSummary,
      ],
    });

    expect(unexpectedFormatted.key).toBe("SF-500");
    expect(unexpectedFormatted.isSubtask).toBe(false);
    expect(unexpectedFormatted.subIssuesCount).toBe(1);
    expect(unexpectedFormatted.subtasks?.map((s) => s.key)).toEqual(["SF-501"]);

    const missingSubtasksFormatted = formatProjectJiraIssueItem({
      key: "SF-502",
      summary: "Story with null subtasks",
      parent_key: "EPIC-1",
      is_subtask: false,
      subtasks: null as unknown as JiraIssueSummary[],
    });
    expect(missingSubtasksFormatted.key).toBe("SF-502");
    expect(missingSubtasksFormatted.subtasks).toBeUndefined();
    expect(missingSubtasksFormatted.subIssuesCount).toBeUndefined();

    // Parent Jira issues with sub-tasks remain top-level even if an Epic is also in the list
    const prepared = prepareProjectJiraIssues([
      { key: "EPIC-1", summary: "Parent Epic", is_subtask: false },
      {
        key: "SF-500",
        summary: "Story with sub-task",
        parent_key: "EPIC-1",
        is_subtask: false,
        subtask_count: 1,
        subtasks: [{ key: "SF-501", summary: "Child 1" } as JiraIssueSummary],
      },
      {
        key: "SF-503",
        summary: "Story unexpectedly flagged is_subtask with sub-task",
        parent_key: "EPIC-1",
        is_subtask: true,
        subtask_count: 1,
        subtasks: [{ key: "SF-504", summary: "Child 2" } as JiraIssueSummary],
      },
    ]);

    const grouped = groupProjectIssues(prepared, { isJira: true });
    expect(grouped.map((g) => g.key)).toEqual(["EPIC-1", "SF-500", "SF-503"]);
    expect(grouped[1].subtasks.map((s) => s.key)).toEqual(["SF-501"]);
    expect(grouped[2].subtasks.map((s) => s.key)).toEqual(["SF-504"]);

    const merged = mergeCachedJiraSubtasks(
      grouped,
      {
        "sf-500": [
          { key: "SF-501", summary: "Child 1" },
          { key: "SF-505", summary: "Cached child 2" },
        ],
      },
      { projectId: 1, tasks: [] },
    );
    expect(merged.map((g) => g.key)).toEqual(["EPIC-1", "SF-500", "SF-503"]);
    expect(merged[1].subtasks.map((s) => s.key)).toEqual(["SF-501", "SF-505"]);
    expect(merged[1].subIssuesCount).toBe(2);
  });
});

describe("Project Specs tab helpers", () => {
  it("formats spec titles and configured agent labels with safe fallbacks", () => {
    expect(formatProjectSpecTitle({ title: "  Backend Story  " })).toBe(
      "Backend Story",
    );
    expect(formatProjectSpecTitle({ title: "   " })).toBe("Untitled Spec");
    expect(formatProjectSpecTitle(null)).toBe("Untitled Spec");

    expect(
      formatProjectSpecAgentLabel({
        agent_id: "claude",
        agent_model: "sonnet",
      }),
    ).toBe("Claude Code (sonnet)");
    expect(
      formatProjectSpecAgentLabel({
        agent_id: "antigravity",
        agent_model: "gemini-4",
      }),
    ).toBe("Antigravity (gemini-4)");
    expect(
      formatProjectSpecAgentLabel({ agent_id: "claude", agent_model: "" }),
    ).toBe("Claude Code");
    expect(formatProjectSpecAgentLabel({ agent_id: "custom-agent" })).toBe(
      "custom-agent",
    );
    expect(formatProjectSpecAgentLabel({ agent_id: "" })).toBe("—");
    expect(formatProjectSpecAgentLabel(null)).toBe("—");
  });

  it("builds spec item options menu with New task, Edit, and Delete actions", () => {
    const spec = { id: 101, title: "Backend Story" };
    const onNewTask = vi.fn();
    const onEdit = vi.fn();
    const onDelete = vi.fn();

    const items = buildProjectSpecItemMenuItems({
      spec,
      onNewTask,
      onEdit,
      onDelete,
    });

    expect(items).toHaveLength(4);
    expect(items[0]).toMatchObject({
      id: "new-task",
      label: "New task",
      disabled: false,
      testId: "project-spec-action-new-task",
    });
    expect(items[1]).toMatchObject({
      id: "edit",
      label: "Edit",
      disabled: false,
      testId: "project-spec-action-edit",
    });
    expect(items[2]).toMatchObject({
      type: ACTION_MENU_ITEM_TYPE.SEPARATOR,
    });
    expect(items[3]).toMatchObject({
      id: "delete",
      label: "Delete",
      variant: ACTION_MENU_ITEM_VARIANT.DANGER,
      disabled: false,
      testId: "project-spec-action-delete",
    });

    (items[0] as ActionMenuActionItem).onSelect?.();
    (items[1] as ActionMenuActionItem).onSelect?.();
    (items[3] as ActionMenuActionItem).onSelect?.();
    expect(onNewTask).toHaveBeenCalledWith(spec);
    expect(onEdit).toHaveBeenCalledWith(spec);
    expect(onDelete).toHaveBeenCalledWith(spec);

    const disabledItems = buildProjectSpecItemMenuItems({
      spec,
      disabled: true,
    });
    expect((disabledItems[0] as ActionMenuActionItem).disabled).toBe(true);
    expect((disabledItems[1] as ActionMenuActionItem).disabled).toBe(true);
    expect((disabledItems[3] as ActionMenuActionItem).disabled).toBe(true);
  });
});

describe("Issue Spec tab generation state helpers", () => {
  it("tracks, isolates, and clears per-tab generation state across transitions", () => {
    let state: Record<string, boolean> = {};

    // Guards invalid tab ids and preserves reference on no-op transitions
    expect(setIssueTabGenerating(state, null, true)).toBe(state);
    expect(setIssueTabGenerating(state, "", false)).toBe(state);
    expect(clearIssueTabGenerating(state, "tab-1")).toBe(state);

    // Start generation on tab-1
    state = setIssueTabGenerating(state, "tab-1", true);
    expect(state).toEqual({ "tab-1": true });
    expect(setIssueTabGenerating(state, "tab-1", true)).toBe(state);

    // Start generation on tab-2 independently
    state = setIssueTabGenerating(state, "tab-2", true);
    expect(state).toEqual({ "tab-1": true, "tab-2": true });

    // Finish/fail/cancel generation on tab-1 stops only tab-1
    state = setIssueTabGenerating(state, "tab-1", false);
    expect(state).toEqual({ "tab-2": true });

    // Closing tab-2 clears its tracked generation state
    state = clearIssueTabGenerating(state, "tab-2");
    expect(state).toEqual({});
  });

  it("enriches issue spec tabs with resolved titles and per-tab generating flags", () => {
    expect(enrichProjectTabs()).toEqual([]);

    const tabs = [
      { id: "term-1", title: "zsh", kind: PROJECT_TAB_KIND.TERMINAL },
      {
        id: "spec-tab-1",
        specId: 101,
        title: "Old Title",
        kind: PROJECT_TAB_KIND.ISSUE_SPEC,
      },
      {
        id: "spec-tab-2",
        specId: 101,
        title: "Old Title",
        kind: PROJECT_TAB_KIND.ISSUE_SPEC,
      },
      {
        id: "spec-tab-3",
        specId: 999,
        title: "Missing Spec",
        kind: PROJECT_TAB_KIND.ISSUE_SPEC,
      },
    ];

    const enriched = enrichProjectTabs({
      tabs,
      issueSpecs: [{ id: 101, title: "Updated Spec Title" }],
      generatingByTabId: { "spec-tab-1": true },
      draftsByTabId: {
        "spec-tab-1": { generating: false },
        "spec-tab-2": { generating: false },
        "spec-tab-3": { generating: true },
      },
    });

    expect(enriched).toEqual([
      { id: "term-1", title: "zsh", kind: PROJECT_TAB_KIND.TERMINAL },
      {
        id: "spec-tab-1",
        specId: 101,
        title: "Updated Spec Title",
        kind: PROJECT_TAB_KIND.ISSUE_SPEC,
        generating: true,
      },
      {
        id: "spec-tab-2",
        specId: 101,
        title: "Updated Spec Title",
        kind: PROJECT_TAB_KIND.ISSUE_SPEC,
        generating: false,
      },
      {
        id: "spec-tab-3",
        specId: 999,
        title: "Missing Spec",
        kind: PROJECT_TAB_KIND.ISSUE_SPEC,
        generating: true,
      },
    ]);
  });

  it("resolves activeTabById map and effectiveActiveTabId across static, dynamic, and fallback overview tabs", () => {
    const tabs = [
      { id: "term-1", kind: PROJECT_TAB_KIND.TERMINAL },
      { id: "spec-1", kind: PROJECT_TAB_KIND.ISSUE_SPEC, specId: 101 },
      { id: "spec-missing", kind: PROJECT_TAB_KIND.ISSUE_SPEC, specId: 999 },
      { id: "new-spec-1", kind: PROJECT_TAB_KIND.NEW_ISSUE_SPEC },
    ];
    const issueSpecs = [{ id: 101 }];

    expect(
      resolveProjectActiveTabs({
        activeTabId: PROJECT_SPECS_TAB_ID,
        tabs,
        issueSpecs,
      }),
    ).toEqual({
      effectiveActiveTabId: PROJECT_SPECS_TAB_ID,
      activeTabById: {
        [PROJECT_OVERVIEW_TAB_ID]: false,
        [PROJECT_ISSUES_TAB_ID]: false,
        [PROJECT_SPECS_TAB_ID]: true,
        [PROJECT_NOTES_TAB_ID]: false,
        [PROJECT_ARCHIVED_TAB_ID]: false,
        [PROJECT_SETTINGS_TAB_ID]: false,
        "term-1": false,
        "spec-1": false,
        "new-spec-1": false,
      },
    });

    const newSpecActive = resolveProjectActiveTabs({
      activeTabId: "new-spec-1",
      tabs,
      issueSpecs,
    });
    expect(newSpecActive.effectiveActiveTabId).toBe("new-spec-1");
    expect(newSpecActive.activeTabById["new-spec-1"]).toBe(true);
    expect(newSpecActive.activeTabById[PROJECT_OVERVIEW_TAB_ID]).toBe(false);

    const missingSpecFallback = resolveProjectActiveTabs({
      activeTabId: "spec-missing",
      tabs,
      issueSpecs,
    });
    expect(missingSpecFallback.effectiveActiveTabId).toBe(
      PROJECT_OVERVIEW_TAB_ID,
    );
    expect(missingSpecFallback.activeTabById[PROJECT_OVERVIEW_TAB_ID]).toBe(
      true,
    );
    expect(missingSpecFallback.activeTabById["spec-missing"]).toBeUndefined();

    const unknownFallback = resolveProjectActiveTabs({
      activeTabId: "non-existent",
      tabs,
      issueSpecs,
    });
    expect(unknownFallback.effectiveActiveTabId).toBe(PROJECT_OVERVIEW_TAB_ID);
    expect(unknownFallback.activeTabById[PROJECT_OVERVIEW_TAB_ID]).toBe(true);
  });

  it("converts created GitHub and Jira issue payloads into summaries", () => {
    expect(
      toCreatedGithubIssueSummary({
        hosting: "github",
        projectId: 1,
        key: "#88",
        number: 88,
        repo: "acme/klingkrunk",
        title: "New GitHub issue",
        labels: ["bug"],
        url: "https://github.com/acme/klingkrunk/issues/88",
        subtaskCount: 2,
      }),
    ).toEqual({
      key: "#88",
      number: 88,
      repo: "acme/klingkrunk",
      summary: "New GitHub issue",
      status: "open",
      priority: null,
      issue_type: null,
      assignee: null,
      labels: ["bug"],
      updated: null,
      url: "https://github.com/acme/klingkrunk/issues/88",
      sub_issues_summary: {
        total: 2,
        completed: 0,
        percent_completed: 0,
      },
    });

    expect(
      toCreatedGithubIssueSummary({
        hosting: "jira",
        key: "SF-10",
        title: "Wrong hosting",
      }),
    ).toBeNull();

    expect(
      toCreatedJiraIssueSummary({
        hosting: "jira",
        projectId: 1,
        key: "ENG-202",
        title: "New Jira issue",
        url: "https://acme.atlassian.net/browse/ENG-202",
      }),
    ).toEqual({
      key: "ENG-202",
      summary: "New Jira issue",
      status: null,
      priority: null,
      issue_type: null,
      assignee: null,
      updated: null,
      url: "https://acme.atlassian.net/browse/ENG-202",
    });

    expect(
      toCreatedJiraIssueSummary({
        hosting: "github",
        key: "#88",
        title: "Wrong hosting",
      }),
    ).toBeNull();
  });

  it("merges unindexed created issues at the top, deduplicates indexed ones, and filters by project/repo", () => {
    const fetchedGh = [
      {
        key: "#42",
        number: 42,
        repo: "acme/klingkrunk",
        summary: "Existing issue",
        status: "open",
      },
    ];
    const createdGh = [
      {
        hosting: "github",
        projectId: 1,
        key: "#42",
        number: 42,
        repo: "acme/klingkrunk",
        title: "Duplicate of fetched",
      },
      {
        hosting: "github",
        projectId: 2,
        key: "#99",
        number: 99,
        repo: "acme/klingkrunk",
        title: "Other project",
      },
      {
        hosting: "github",
        projectId: 1,
        key: "#100",
        number: 100,
        repo: "other/repo",
        title: "Other repo",
      },
      {
        hosting: "github",
        projectId: 1,
        key: "#88",
        number: 88,
        repo: "acme/klingkrunk",
        title: "Unindexed new issue",
        url: "https://github.com/acme/klingkrunk/issues/88",
      },
    ];

    const mergedGh = mergeCreatedProjectIssues(fetchedGh, createdGh, {
      projectId: 1,
      isJira: false,
      repoPair: ["acme", "klingkrunk"],
    });
    expect(mergedGh.map((i) => i.key)).toEqual(["#88", "#42"]);
    expect(mergedGh[1].summary).toBe("Existing issue");

    const fetchedJira = [
      { key: "SF-1", summary: "Existing Jira", status: "To Do" },
    ];
    const createdJira = [
      { hosting: "jira", projectId: 1, key: "sf-1", title: "Already indexed" },
      {
        hosting: "jira",
        projectId: 1,
        key: "SF-2",
        title: "Unindexed Jira",
        url: "https://acme.atlassian.net/browse/SF-2",
      },
    ];

    const mergedJira = mergeCreatedProjectIssues(fetchedJira, createdJira, {
      projectId: 1,
      isJira: true,
    });
    expect(mergedJira.map((i) => i.key)).toEqual(["SF-2", "SF-1"]);

    expect(
      mergeCreatedProjectIssues(fetchedJira, createdJira, {
        projectId: 1,
        isJira: true,
        skipMerge: true,
      }).map((i) => i.key),
    ).toEqual(["SF-1"]);

    expect(
      findIndexedCreatedIssueKeys(fetchedGh, createdGh, { isJira: false }),
    ).toEqual(["#42"]);
    expect(
      findIndexedCreatedIssueKeys(fetchedJira, createdJira, { isJira: true }),
    ).toEqual(["sf-1"]);
  });
});
