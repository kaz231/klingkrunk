// @vitest-environment node
import { describe, expect, it } from "vitest";
import { CODING_AGENT } from "$lib/shared/utils/codingAgents.js";
import {
  buildResumeSessionLaunch,
  buildWorktreeStep,
  canResumeSession,
  computeTotalWorkflowCost,
  deriveTimelineModel,
  deriveUnifiedWorkflowModel,
  formatReviewCommentCount,
  formatReviewTypeLabel,
  formatSkillsTooltip,
  formatWorkflowNodeEventLabel,
  getResumeSessionMeta,
  groupActionFailureSubWorkflows,
  groupFailureSubWorkflows,
  groupSlackNotificationsByParent,
  isRetryableWorkflowStepKey,
  isReviewableStep,
  LOOP_EXIT_STATUS,
  parseActionFailureStepConfig,
  parseConflictStepConfig,
  parseFailureStepConfig,
  parsePersistedWorkflowGraph,
  pickBoundaryTimestamp,
  resolveStepAgent,
  REVIEW_TYPE,
  STEP_KEY_WORKFLOW_GRAPH,
  STEP_TYPE_LOOP_GROUP,
  STEP_TYPE_WORKFLOW_GRAPH,
} from "./timeline.js";

describe("timeline", () => {
  it("pickBoundaryTimestamp handles min, max, invalid dates, and empty arrays", () => {
    expect(pickBoundaryTimestamp([], "started_at", "min")).toBeNull();
    expect(pickBoundaryTimestamp(null, "started_at", "max")).toBeNull();

    const steps = [
      { started_at: "not-a-date" },
      { started_at: "2026-11-28T10:05:00Z" },
      { started_at: "2026-11-28T10:00:00Z" },
      { started_at: null },
    ];
    expect(pickBoundaryTimestamp(steps, "started_at", "min")).toBe(
      "2026-11-28T10:00:00Z",
    );
    expect(pickBoundaryTimestamp(steps, "started_at", "max")).toBe(
      "2026-11-28T10:05:00Z",
    );
  });

  it("computeTotalWorkflowCost ignores missing, negative, NaN, and Infinity values", () => {
    expect(computeTotalWorkflowCost(null)).toBe(0);
    expect(
      computeTotalWorkflowCost({
        a: { cost_usd: 0.12 },
        b: { cost_usd: Number.NaN },
        c: { cost_usd: Infinity },
        d: { cost_usd: -1 },
        e: null,
        f: { cost_usd: 0.08 },
      }),
    ).toBeCloseTo(0.2);
  });

  it("buildWorktreeStep returns persisted step or synthetic fallback", () => {
    const existing = { step_key: "worktree_created", title: "Custom" };
    expect(buildWorktreeStep({ worktree_name: "wt" }, [existing])).toBe(
      existing,
    );

    expect(
      buildWorktreeStep(
        {
          worktree_name: "feat-1",
          worktree_path: "/tmp/wt",
          created_at: "2026-11-28T10:00:00Z",
        },
        [],
      ),
    ).toEqual({
      step_key: "worktree_created",
      title: "Worktree created",
      status: "completed",
      subtitle: "feat-1",
      logs: "Created git worktree 'feat-1' at /tmp/wt\n",
      started_at: "2026-11-28T10:00:00Z",
      completed_at: "2026-11-28T10:00:00Z",
      created_at: "2026-11-28T10:00:00Z",
    });

    expect(buildWorktreeStep(null, []).logs).toBe("");
  });

  it("groupSlackNotificationsByParent maps _notify steps to parent keys", () => {
    expect(
      groupSlackNotificationsByParent([
        { step_key: "workflow_step_1", step_type: "script" },
        { step_key: "workflow_step_1_notify", step_type: "slack_notification" },
      ]),
    ).toEqual({
      workflow_step_1: {
        step_key: "workflow_step_1_notify",
        step_type: "slack_notification",
      },
    });
  });

  it("deriveTimelineModel computes workflow steps, legacy setup, completion boundaries, and archive visibility", () => {
    const model = deriveTimelineModel({
      task: { worktree_name: "wt", worktree_path: "/tmp/wt" },
      steps: [
        {
          step_key: "workflow_step_1",
          step_type: "ai_agent",
          status: "completed",
          started_at: "2026-11-28T10:00:00Z",
          completed_at: "2026-11-28T10:01:05Z",
        },
        {
          step_key: "workflow_step_2",
          step_type: "script",
          status: "skipped",
          started_at: "2026-11-28T10:01:05Z",
          completed_at: "2026-11-28T10:01:05Z",
        },
        {
          step_key: "workflow_step_1_notify",
          step_type: "slack_notification",
          status: "completed",
        },
      ],
      telemetryByStep: { workflow_step_1: { cost_usd: 0.5 } },
      prDetails: { state: "merged" },
    });

    expect(model.timelineSteps.map((s) => s.step_key)).toEqual([
      "worktree_created",
      "workflow_step_1",
      "workflow_step_2",
    ]);
    expect(model.isWorkflowInProgress).toBe(false);
    expect(model.isWorkflowFinished).toBe(true);
    expect(model.workflowDuration).toBe("1m 5s");
    expect(model.showFinalArchiveStep).toBe(true);
    expect(model.totalWorkflowCost).toBe(0.5);

    const legacy = deriveTimelineModel({
      task: {
        worktree_name: "wt2",
        archived_at: "2026-11-28T11:00:00Z",
      },
      steps: [
        {
          step_key: "project_setup",
          status: "in_progress",
          started_at: "2026-11-28T10:00:00Z",
        },
      ],
    });
    expect(legacy.timelineSteps.map((s) => s.step_key)).toEqual([
      "worktree_created",
      "project_setup",
    ]);
    expect(legacy.isWorkflowInProgress).toBe(true);
    expect(legacy.isWorkflowFinished).toBe(false);
    expect(legacy.workflowCompletedAt).toBeNull();
    expect(legacy.showFinalArchiveStep).toBe(true);
  });

  it("evaluates isReviewableStep, canResumeSession, and formatSkillsTooltip", () => {
    expect(
      isReviewableStep({
        step_key: "workflow_step_1",
        step_type: "ai_agent",
        status: "completed",
      }),
    ).toBe(false);
    expect(
      isReviewableStep({
        step_key: "review_501_step_1",
        step_type: "ai_agent",
        status: "completed",
      }),
    ).toBe(false);
    expect(
      isReviewableStep({
        step_key: "workflow_step_2",
        step_type: "commit_push",
        status: "completed",
      }),
    ).toBe(true);
    expect(
      isReviewableStep({
        step_key: "review_501_step_2",
        step_type: "commit_push",
        status: "completed",
      }),
    ).toBe(true);
    expect(
      isReviewableStep({
        step_key: "workflow_step_2",
        step_type: "commit_push",
        status: "failed",
      }),
    ).toBe(false);
    expect(
      isReviewableStep({
        step_key: "workflow_step_2",
        step_type: "create_pull_request",
        status: "completed",
      }),
    ).toBe(false);
    expect(
      isReviewableStep({
        step_key: "workflow_step_1",
        step_type: "script",
        status: "completed",
      }),
    ).toBe(false);
    expect(
      isReviewableStep({
        step_key: "workflow_step_1",
        step_type: "ai_agent",
        status: "failed",
      }),
    ).toBe(false);

    expect(
      canResumeSession(
        { status: "stopped" },
        { claude_session_id: "sess-1" },
        { isArchived: false, worktreePath: "/wt", hasResumeHandler: true },
      ),
    ).toBe(true);
    expect(
      canResumeSession(
        { status: "completed" },
        { claude_session_id: "   " },
        { isArchived: false, worktreePath: "/wt", hasResumeHandler: true },
      ),
    ).toBe(false);
    expect(
      canResumeSession(
        { status: "completed" },
        { claude_session_id: "sess-1" },
        { isArchived: true, worktreePath: "/wt", hasResumeHandler: true },
      ),
    ).toBe(false);

    expect(isRetryableWorkflowStepKey("workflow_step_1")).toBe(true);
    expect(isRetryableWorkflowStepKey("review_12_step_1")).toBe(true);
    expect(isRetryableWorkflowStepKey("conflict_3_step_2")).toBe(true);
    expect(isRetryableWorkflowStepKey("merged_4_step_1")).toBe(true);
    expect(isRetryableWorkflowStepKey("action_failure_5_step_1")).toBe(true);
    expect(isRetryableWorkflowStepKey("worktree_created")).toBe(false);
    expect(isRetryableWorkflowStepKey("loop_group_fix_loop")).toBe(true);
    expect(isRetryableWorkflowStepKey("loop_group_fix_loop_2")).toBe(true);
    expect(isRetryableWorkflowStepKey("loop_group_")).toBe(false);
    expect(isRetryableWorkflowStepKey(null)).toBe(false);

    expect(formatSkillsTooltip([])).toBe("");
    expect(
      formatSkillsTooltip([
        { name: "svelte", trigger: "invoked", failed: false },
        { name: "rust", trigger: "auto", failed: true },
      ]),
    ).toBe("svelte (invoked)\nrust (auto, failed)");
  });

  it("groups review sub-workflow branches by parent PR step with duration, cost, and error isolation", () => {
    const steps = [
      {
        step_key: "workflow_step_1",
        step_type: "create_pull_request",
        title: "Create PR",
        status: "completed",
        started_at: "2026-12-01T10:00:00Z",
        completed_at: "2026-12-01T10:01:00Z",
      },
      {
        step_key: "review_501_step_0",
        step_type: "pr_review",
        title: "PR Review · @alice",
        status: "completed",
        config_json: JSON.stringify({
          parent_step_key: "workflow_step_1",
          github_review_id: 501,
          review_type: "request_changes",
          reviewer_login: "alice",
          review_body: "Fix edge case",
          comments: [
            {
              id: 1,
              author: "alice",
              body: "Null check",
              path: "a.js",
              line: 10,
            },
          ],
          comment_count: 2,
          submitted_at: "2026-12-01T10:05:00Z",
        }),
      },
      {
        step_key: "review_501_step_1",
        step_type: "ai_agent",
        title: "Address review",
        status: "completed",
        started_at: "2026-12-01T10:05:05Z",
        completed_at: "2026-12-01T10:06:05Z",
      },
      {
        step_key: "review_502_step_0",
        step_type: "pr_review",
        title: "PR Review · @bob",
        status: "completed",
        config_json: JSON.stringify({
          parent_step_key: "workflow_step_1",
          github_review_id: 502,
          review_type: "comments",
          reviewer_login: "bob",
          review_body: "Nit",
          comments: [],
          comment_count: 1,
          submitted_at: "2026-12-01T10:07:00Z",
        }),
      },
      {
        step_key: "review_502_step_1",
        step_type: "script",
        title: "Run lint",
        status: "failed",
        started_at: "2026-12-01T10:07:02Z",
        completed_at: "2026-12-01T10:07:12Z",
      },
    ];
    const telemetryByStep = {
      workflow_step_1: { cost_usd: 0.1 },
      review_501_step_1: { cost_usd: 0.25 },
      review_502_step_1: { cost_usd: 0.05 },
    };

    const model = deriveTimelineModel({ steps, telemetryByStep });
    expect(model.hasReviewBranches).toBe(true);
    expect(model.totalWorkflowCost).toBeCloseTo(0.4, 5);
    const branches = model.reviewBranchesByParent.workflow_step_1;
    expect(branches).toHaveLength(2);
    expect(branches[0].reviewId).toBe(501);
    expect(branches[0].hasFailed).toBe(false);
    expect(branches[0].duration).toBe("1m");
    expect(branches[0].totalCost).toBeCloseTo(0.25, 5);
    expect(branches[1].reviewId).toBe(502);
    expect(branches[1].hasFailed).toBe(true);
    expect(branches[1].duration).toBe("10s");
    expect(branches[1].totalCost).toBeCloseTo(0.05, 5);
  });

  it("formats review type labels and comment counts consistently", () => {
    expect(formatReviewTypeLabel(REVIEW_TYPE.REQUEST_CHANGES)).toBe(
      "request changes",
    );
    expect(formatReviewTypeLabel(REVIEW_TYPE.COMMENTS)).toBe("comments");
    expect(formatReviewTypeLabel(null)).toBe("comments");

    expect(formatReviewCommentCount(0)).toBe("0 comments");
    expect(formatReviewCommentCount(1)).toBe("1 comment");
    expect(formatReviewCommentCount(3)).toBe("3 comments");
    expect(formatReviewCommentCount(null)).toBe("0 comments");
  });

  it("resolves step agent from config_json and builds resume session metadata/commands", () => {
    expect(resolveStepAgent(null)).toBe(CODING_AGENT.CLAUDE);
    expect(resolveStepAgent(undefined)).toBe(CODING_AGENT.CLAUDE);
    expect(resolveStepAgent({})).toBe(CODING_AGENT.CLAUDE);
    expect(resolveStepAgent({ config_json: null })).toBe(CODING_AGENT.CLAUDE);
    expect(resolveStepAgent({ config_json: "" })).toBe(CODING_AGENT.CLAUDE);
    expect(resolveStepAgent({ config_json: "{invalid json" })).toBe(
      CODING_AGENT.CLAUDE,
    );
    expect(resolveStepAgent({ config_json: "[]" })).toBe(CODING_AGENT.CLAUDE);
    expect(resolveStepAgent({ config_json: JSON.stringify({}) })).toBe(
      CODING_AGENT.CLAUDE,
    );
    expect(
      resolveStepAgent({ config_json: JSON.stringify({ agent: "unknown" }) }),
    ).toBe(CODING_AGENT.CLAUDE);
    expect(
      resolveStepAgent({ config_json: JSON.stringify({ agent: 123 }) }),
    ).toBe(CODING_AGENT.CLAUDE);
    expect(
      resolveStepAgent({ config_json: JSON.stringify({ agent: "claude" }) }),
    ).toBe(CODING_AGENT.CLAUDE);
    expect(
      resolveStepAgent({
        config_json: JSON.stringify({ agent: "antigravity" }),
      }),
    ).toBe(CODING_AGENT.ANTIGRAVITY);
    expect(
      resolveStepAgent({
        config_json: JSON.stringify({ agent: " antigravity " }),
      }),
    ).toBe(CODING_AGENT.ANTIGRAVITY);
    expect(
      resolveStepAgent({
        config_json: JSON.stringify({ agent: "codex" }),
      }),
    ).toBe(CODING_AGENT.CODEX);
    expect(
      resolveStepAgent({
        config_json: JSON.stringify({ agent: " codex " }),
      }),
    ).toBe(CODING_AGENT.CODEX);

    expect(getResumeSessionMeta(null, "sess-1")).toEqual({
      agent: CODING_AGENT.CLAUDE,
      label: "Claude Session",
      tooltip: "Resume Claude Code session (sess-1)",
    });
    expect(
      getResumeSessionMeta(
        { config_json: JSON.stringify({ agent: "antigravity" }) },
        "conv-9",
      ),
    ).toEqual({
      agent: CODING_AGENT.ANTIGRAVITY,
      label: "Antigravity Session",
      tooltip: "Resume Antigravity session (conv-9)",
    });
    expect(
      getResumeSessionMeta(
        { config_json: JSON.stringify({ agent: "codex" }) },
        "thr-7",
      ),
    ).toEqual({
      agent: CODING_AGENT.CODEX,
      label: "Codex Session",
      tooltip: "Resume Codex session (thr-7)",
    });

    expect(buildResumeSessionLaunch(null, null)).toBeNull();
    expect(
      buildResumeSessionLaunch(
        { config_json: JSON.stringify({ agent: "antigravity" }) },
        { claude_session_id: "   " },
      ),
    ).toBeNull();
    expect(
      buildResumeSessionLaunch(
        { config_json: JSON.stringify({ agent: "codex" }) },
        { claude_session_id: "   " },
      ),
    ).toBeNull();
    expect(
      buildResumeSessionLaunch(
        { config_json: JSON.stringify({ agent: "antigravity" }) },
        { claude_session_id: "conv'123" },
      ),
    ).toEqual({
      title: "Antigravity Session",
      initialCommand: "agy --conversation 'conv'\\''123'",
    });
    expect(
      buildResumeSessionLaunch(
        { config_json: JSON.stringify({ agent: "codex" }) },
        { claude_session_id: "thr'789" },
      ),
    ).toEqual({
      title: "Codex Session",
      initialCommand: "codex resume 'thr'\\''789'",
    });
    expect(
      buildResumeSessionLaunch(null, { claude_session_id: "sess'456" }),
    ).toEqual({
      title: "Claude Session",
      initialCommand: "claude --resume 'sess'\\''456'",
    });
  });

  it("treats interrupted workflow and review branches as finished failure states and allows session resume", () => {
    const steps = [
      {
        step_key: "workflow_step_1",
        step_type: "ai_agent",
        title: "Implement feature",
        status: "interrupted",
        started_at: "2026-12-01T10:00:00Z",
        completed_at: "2026-12-01T10:02:00Z",
      },
      {
        step_key: "workflow_step_2",
        step_type: "script",
        title: "Test",
        status: "pending",
      },
      {
        step_key: "review_601_step_0",
        step_type: "pr_review",
        title: "PR Review · @carol",
        status: "completed",
        config_json: JSON.stringify({
          parent_step_key: "workflow_step_1",
          github_review_id: 601,
          review_type: "comments",
          reviewer_login: "carol",
          review_body: "Check edge case",
          comments: [],
          comment_count: 1,
        }),
      },
      {
        step_key: "review_601_step_1",
        step_type: "script",
        title: "Run checks",
        status: "interrupted",
        started_at: "2026-12-01T10:03:00Z",
        completed_at: "2026-12-01T10:03:30Z",
      },
    ];

    const model = deriveTimelineModel({ steps });
    expect(model.hasWorkflowFailed).toBe(true);
    expect(model.isWorkflowFinished).toBe(true);
    expect(model.workflowDuration).toBe("2m");

    const [branch] = model.reviewBranchesByParent.workflow_step_1;
    expect(branch.hasFailed).toBe(true);
    expect(branch.isFinished).toBe(true);
    expect(branch.duration).toBe("30s");

    expect(
      canResumeSession(
        steps[0],
        { claude_session_id: "sess-interrupted-1" },
        {
          isArchived: false,
          worktreePath: "/tmp/wt",
          hasResumeHandler: true,
        },
      ),
    ).toBe(true);
  });

  it("groups failure sub-workflow steps by parent step key and computes try count and cost", () => {
    const steps = [
      {
        step_key: "workflow_step_1",
        step_type: "script",
        title: "Run tests",
        status: "completed",
      },
      {
        step_key: "failure_workflow_step_1_step_0",
        step_type: "failure_sub_workflow",
        title: "Failure Sub-Workflow",
        status: "completed",
        started_at: "2026-12-01T10:01:00Z",
        completed_at: "2026-12-01T10:01:01Z",
        config_json: JSON.stringify({
          parent_step_key: "workflow_step_1",
          try_count: 2,
          retry_limit: 3,
          script_output: "Error: assertion failed",
        }),
      },
      {
        step_key: "failure_workflow_step_1_step_1",
        step_type: "ai_agent",
        title: "Fix tests",
        status: "completed",
        started_at: "2026-12-01T10:01:02Z",
        completed_at: "2026-12-01T10:01:32Z",
      },
      {
        step_key: "failure_workflow_step_1_step_2",
        step_type: "commit_push",
        title: "Commit fix",
        status: "completed",
        started_at: "2026-12-01T10:01:33Z",
        completed_at: "2026-12-01T10:01:35Z",
      },
    ];

    expect(parseFailureStepConfig(steps[1])).toEqual({
      parent_step_key: "workflow_step_1",
      try_count: 2,
      retry_limit: 3,
      script_output: "Error: assertion failed",
    });

    const byParent = groupFailureSubWorkflows(steps, {
      failure_workflow_step_1_step_1: { cost_usd: 0.045 },
    });
    const branch = byParent.workflow_step_1;
    expect(branch).toBeTruthy();
    expect(branch.tryCount).toBe(2);
    expect(branch.retryLimit).toBe(3);
    expect(branch.totalCost).toBeCloseTo(0.045);
    expect(branch.duration).toBe("33s");
    expect(branch.steps.map((s) => s.step_key)).toEqual([
      "failure_workflow_step_1_step_1",
      "failure_workflow_step_1_step_2",
    ]);

    const model = deriveTimelineModel({
      steps,
      telemetryByStep: { failure_workflow_step_1_step_1: { cost_usd: 0.045 } },
    });
    expect(model.failureBranchesByParent.workflow_step_1).toBeTruthy();
    expect(model.workflowScriptSteps).toHaveLength(1);
    expect(isReviewableStep(steps[3])).toBe(true);
  });

  it("derives in_progress, failed, and pending-empty states accurately in groupFailureSubWorkflows", () => {
    const pendingEmpty = groupFailureSubWorkflows([
      {
        step_key: "failure_workflow_step_1_step_0",
        step_type: "failure_sub_workflow",
        title: "Failure Sub-Workflow",
        status: "pending",
        config_json: JSON.stringify({
          parent_step_key: "workflow_step_1",
          try_count: 1,
          retry_limit: 3,
          script_output: "",
        }),
      },
    ]);
    expect(pendingEmpty.workflow_step_1.isFinished).toBe(false);
    expect(pendingEmpty.workflow_step_1.isInProgress).toBe(false);
    expect(pendingEmpty.workflow_step_1.hasFailed).toBe(false);

    const running = groupFailureSubWorkflows([
      {
        step_key: "failure_workflow_step_1_step_0",
        step_type: "failure_sub_workflow",
        title: "Failure Sub-Workflow",
        status: "in_progress",
        config_json: JSON.stringify({
          parent_step_key: "workflow_step_1",
          try_count: 1,
          retry_limit: 3,
          script_output: "err",
        }),
      },
      {
        step_key: "failure_workflow_step_1_step_1",
        step_type: "ai_agent",
        title: "Fix",
        status: "in_progress",
      },
    ]);
    expect(running.workflow_step_1.isInProgress).toBe(true);
    expect(running.workflow_step_1.isFinished).toBe(false);

    const failed = groupFailureSubWorkflows([
      {
        step_key: "failure_workflow_step_1_step_0",
        step_type: "failure_sub_workflow",
        title: "Failure Sub-Workflow",
        status: "failed",
        config_json: JSON.stringify({
          parent_step_key: "workflow_step_1",
          try_count: 2,
          retry_limit: 3,
          script_output: "err",
        }),
      },
      {
        step_key: "failure_workflow_step_1_step_1",
        step_type: "ai_agent",
        title: "Fix",
        status: "failed",
      },
    ]);
    expect(failed.workflow_step_1.hasFailed).toBe(true);
    expect(failed.workflow_step_1.isFinished).toBe(true);
  });

  it("keeps standalone issue_update steps in main workflowScriptSteps while grouping sidekick issue_update attachments", () => {
    const steps = [
      {
        step_key: "workflow_step_1",
        step_type: "script",
        title: "Build",
        status: "completed",
      },
      {
        step_key: "workflow_step_1_issue_update",
        step_type: "issue_update",
        title: "Issue → In Progress",
        status: "completed",
        config_json: JSON.stringify({
          status: "In Progress",
          parent_step_key: "workflow_step_1",
        }),
      },
      {
        step_key: "workflow_step_2",
        step_type: "issue_update",
        title: "Move to Done",
        status: "failed",
        subtitle: "Jira 503",
        config_json: JSON.stringify({
          status: "Done",
          parent_step_key: "",
        }),
      },
    ];

    const model = deriveTimelineModel({ steps });
    expect(model.workflowScriptSteps.map((s) => s.step_key)).toEqual([
      "workflow_step_1",
      "workflow_step_2",
    ]);
    expect(Object.keys(model.issueUpdateByParent)).toEqual(["workflow_step_1"]);
    expect(model.issueUpdateByParent.workflow_step_1.step_key).toBe(
      "workflow_step_1_issue_update",
    );
    expect(model.hasWorkflowFailed).toBe(true);
  });

  it("groups conflict sub-workflow runs under parent PR steps, parses conflict config, and exposes mergeability check state", () => {
    const steps = [
      {
        step_key: "workflow_step_1",
        step_type: "create_pull_request",
        title: "Create PR",
        status: "completed",
      },
      {
        step_key: "conflict_1_step_0",
        step_type: "pr_conflict",
        title: "Merge Conflict · abc1234",
        status: "completed",
        config_json: JSON.stringify({
          parent_step_key: "workflow_step_1",
          conflict_run_id: 1,
          head_sha: "abc1234def5678",
          base_branch: "main",
          head_branch: "feat/conflict",
          pr_url: "https://github.com/acme/app/pull/15",
          pr_number: 15,
          pr_title: "Add feature",
          pr_body: "Body",
          detected_at: "2026-12-01T10:05:00Z",
        }),
      },
      {
        step_key: "conflict_1_step_1",
        step_type: "ai_agent",
        title: "Resolve Conflicts",
        status: "completed",
        started_at: "2026-12-01T10:05:05Z",
        completed_at: "2026-12-01T10:06:05Z",
      },
      {
        step_key: "conflict_1_step_2",
        step_type: "mergeability_check",
        title: "Check Mergeability",
        status: "failed",
        started_at: "2026-12-01T10:06:06Z",
        completed_at: "2026-12-01T10:06:10Z",
      },
    ];

    expect(parseConflictStepConfig(steps[1])).toMatchObject({
      parent_step_key: "workflow_step_1",
      conflict_run_id: 1,
      head_sha: "abc1234def5678",
      base_branch: "main",
      pr_number: 15,
    });
    expect(isReviewableStep(steps[2])).toBe(false);
    expect(isReviewableStep(steps[3])).toBe(false);
    expect(
      isReviewableStep({
        step_key: "conflict_1_step_3",
        step_type: "commit_push",
        status: "completed",
      }),
    ).toBe(true);

    const model = deriveTimelineModel({
      steps,
      telemetryByStep: {
        conflict_1_step_1: { cost_usd: 0.25 },
      },
    });
    expect(model.executionSteps).toHaveLength(1);
    const [branch] = model.conflictBranchesByParent.workflow_step_1;
    expect(branch).toBeTruthy();
    expect(branch.conflictRunId).toBe(1);
    expect(branch.steps.map((s) => s.step_key)).toEqual([
      "conflict_1_step_1",
      "conflict_1_step_2",
    ]);
    expect(branch.hasFailed).toBe(true);
    expect(branch.isFinished).toBe(true);
    expect(branch.totalCost).toBeCloseTo(0.25);
    expect(branch.duration).toBe("1m 5s");
  });

  it("groups action failure sub-workflow steps by parent step key and parses failure metadata", () => {
    const steps = [
      {
        step_key: "workflow_step_1",
        step_type: "create_pull_request",
        title: "Create PR",
        status: "completed",
      },
      {
        step_key: "action_failure_1_step_0",
        step_type: "pr_action_failure",
        title: "CI Failed",
        status: "completed",
        config_json: JSON.stringify({
          parent_step_key: "workflow_step_1",
          action_failure_run_id: 1,
          github_run_id: 9012,
          workflow: "CI",
          workflow_path: ".github/workflows/ci.yml",
          status: "failed",
          step: "Run tests",
          logs: "FAIL src/app.test.js",
          completed_at: "2026-12-15T10:00:00Z",
        }),
      },
      {
        step_key: "action_failure_1_step_1",
        step_type: "ai_agent",
        title: "Fix CI",
        status: "completed",
        started_at: "2026-12-15T10:00:05Z",
        completed_at: "2026-12-15T10:00:35Z",
      },
      {
        step_key: "action_failure_1_step_2",
        step_type: "commit_push",
        title: "Push Fix",
        status: "in_progress",
        started_at: "2026-12-15T10:00:36Z",
      },
    ];

    expect(parseActionFailureStepConfig(steps[1])).toMatchObject({
      parent_step_key: "workflow_step_1",
      github_run_id: 9012,
      workflow: "CI",
      status: "failed",
      step: "Run tests",
    });
    expect(isReviewableStep(steps[2])).toBe(false);
    expect(isReviewableStep(steps[3])).toBe(false);
    expect(
      isReviewableStep({
        ...steps[3],
        status: "completed",
      }),
    ).toBe(true);

    const byParent = groupActionFailureSubWorkflows(steps, {
      action_failure_1_step_1: { cost_usd: 0.12 },
    });
    const [branch] = byParent.workflow_step_1;
    expect(branch.actionFailureRunId).toBe(1);
    expect(branch.isInProgress).toBe(true);
    expect(branch.totalCost).toBeCloseTo(0.12);
    expect(branch.steps.map((s) => s.step_key)).toEqual([
      "action_failure_1_step_1",
      "action_failure_1_step_2",
    ]);

    const model = deriveTimelineModel({
      steps,
      telemetryByStep: { action_failure_1_step_1: { cost_usd: 0.12 } },
    });
    expect(model.actionFailureBranchesByParent.workflow_step_1).toHaveLength(1);
  });

  it("parses persisted workflow_graph, formats node events, and derives multi-branch fan-out and reached end nodes", () => {
    expect(formatWorkflowNodeEventLabel("completed")).toBe("Completed");
    expect(formatWorkflowNodeEventLabel("code_modified")).toBe("Code modified");
    expect(formatWorkflowNodeEventLabel("not_modified")).toBe("Not modified");
    expect(formatWorkflowNodeEventLabel("code_review_assigned")).toBe(
      "Code review",
    );
    expect(formatWorkflowNodeEventLabel("pr_action_failed")).toBe(
      "Action failed",
    );
    expect(parsePersistedWorkflowGraph([])).toBeNull();
    expect(
      parsePersistedWorkflowGraph([
        {
          step_key: STEP_KEY_WORKFLOW_GRAPH,
          step_type: STEP_TYPE_WORKFLOW_GRAPH,
          config_json: "{invalid",
        },
      ]),
    ).toBeNull();

    const graphStep = {
      step_key: STEP_KEY_WORKFLOW_GRAPH,
      step_type: STEP_TYPE_WORKFLOW_GRAPH,
      status: "completed",
      config_json: JSON.stringify({
        graph: {
          nodes: [
            { node_key: "start", node_type: "start" },
            { node_key: "prep", node_type: "script", label: "Prepare" },
            {
              node_key: "branch_a",
              node_type: "script",
              label: "Branch A",
            },
            {
              node_key: "branch_b",
              node_type: "ai_agent",
              label: "Branch B",
            },
            { node_key: "end_a", node_type: "end", label: "End A" },
            { node_key: "end_b", node_type: "end", label: "End B" },
            { node_key: "end_unused", node_type: "end", label: "Unused" },
          ],
          edges: [
            {
              source_node_key: "start",
              event: "completed",
              target_node_key: "prep",
            },
            {
              source_node_key: "prep",
              event: "completed",
              target_node_key: "branch_a",
            },
            {
              source_node_key: "prep",
              event: "completed",
              target_node_key: "branch_b",
            },
            {
              source_node_key: "branch_a",
              event: "completed",
              target_node_key: "end_a",
            },
            {
              source_node_key: "branch_b",
              event: "completed",
              target_node_key: "end_b",
            },
            {
              source_node_key: "branch_b",
              event: "failed",
              target_node_key: "end_unused",
            },
          ],
          loop_groups: [],
        },
        node_step_keys: {
          prep: "workflow_step_1",
          branch_a: "workflow_step_2",
          branch_b: "workflow_step_3",
        },
        step_node_keys: {
          workflow_step_1: "prep",
          workflow_step_2: "branch_a",
          workflow_step_3: "branch_b",
        },
      }),
    };

    const steps = [
      graphStep,
      {
        step_key: "workflow_step_1",
        step_type: "script",
        title: "Prepare",
        status: "completed",
        started_at: "2026-12-20T10:00:00Z",
        completed_at: "2026-12-20T10:00:10Z",
      },
      {
        step_key: "workflow_step_2",
        step_type: "script",
        title: "Branch A",
        status: "completed",
        started_at: "2026-12-20T10:00:10Z",
        completed_at: "2026-12-20T10:00:25Z",
      },
      {
        step_key: "workflow_step_3",
        step_type: "ai_agent",
        title: "Branch B",
        status: "in_progress",
        started_at: "2026-12-20T10:00:25Z",
      },
    ];

    const model = deriveTimelineModel({
      steps,
      telemetryByStep: { workflow_step_3: { cost_usd: 0.2 } },
    });

    expect(model.workflowScriptSteps.map((s) => s.step_key)).toEqual([
      "workflow_step_1",
      "workflow_step_2",
      "workflow_step_3",
    ]);
    expect(model.isWorkflowInProgress).toBe(true);
    expect(model.hasWorkflowFailed).toBe(false);

    const unified = model.unifiedWorkflow!;
    expect(unified).toBeTruthy();
    expect(unified.nodeRuns).toHaveLength(3);
    expect(unified.reachedEndNodes.map((e) => e.nodeKey)).toEqual(["end_a"]);
    expect(
      unified.transitions.map((t) => [t.sourceId, t.eventLabel, t.targetId]),
    ).toEqual([
      ["worktree_created", "Completed", "workflow_step_1"],
      ["workflow_step_1", "Completed", "workflow_step_2"],
      ["workflow_step_1", "Completed", "workflow_step_3"],
      ["workflow_step_2", "Completed", "end:end_a"],
    ]);
    expect(
      unified.transitions.find((t) => t.targetId === "workflow_step_3")
        ?.animated,
    ).toBe(true);
  });

  it("derives loop group iterations, per-attempt node runs, exit status, and handled recovery without marking workflow failed", () => {
    const graphStep = {
      step_key: STEP_KEY_WORKFLOW_GRAPH,
      step_type: STEP_TYPE_WORKFLOW_GRAPH,
      status: "completed",
      config_json: JSON.stringify({
        graph: {
          nodes: [
            { node_key: "start", node_type: "start" },
            {
              node_key: "test",
              node_type: "script",
              label: "Run tests",
              loop_group_key: "fix_loop",
            },
            {
              node_key: "fix",
              node_type: "ai_agent",
              label: "Fix failure",
              loop_group_key: "fix_loop",
            },
            {
              node_key: "after_loop",
              node_type: "commit_push",
              label: "Commit & Push",
            },
            { node_key: "end_ok", node_type: "end", label: "Done" },
          ],
          edges: [
            {
              source_node_key: "start",
              event: "completed",
              target_node_key: "test",
            },
            {
              source_node_key: "test",
              event: "failed",
              target_node_key: "fix",
            },
            {
              source_node_key: "fix",
              event: "completed",
              target_node_key: "test",
            },
            {
              source_node_key: "test",
              event: "completed",
              target_node_key: "after_loop",
            },
            {
              source_node_key: "after_loop",
              event: "completed",
              target_node_key: "end_ok",
            },
          ],
          loop_groups: [
            {
              group_key: "fix_loop",
              label: "Fix Loop",
              iteration_limit: 3,
              entry_node_key: "test",
            },
          ],
        },
        node_step_keys: {
          test: "workflow_step_3",
          fix: "workflow_step_2",
          after_loop: "workflow_step_4",
        },
        step_node_keys: {
          workflow_step_1: "test",
          workflow_step_2: "fix",
          workflow_step_3: "test",
          workflow_step_4: "after_loop",
        },
      }),
    };

    const steps = [
      graphStep,
      {
        step_key: "loop_group_fix_loop",
        step_type: STEP_TYPE_LOOP_GROUP,
        title: "Fix Loop",
        status: "completed",
        subtitle: "Exited at iteration 2 of 3",
        logs: "[Iteration 1/3] Entering 'test'\n[Iteration 2/3] Entering 'test'\n",
        started_at: "2026-12-20T10:00:00Z",
        completed_at: "2026-12-20T10:01:30Z",
      },
      {
        step_key: "workflow_step_1",
        step_type: "script",
        title: "Run tests",
        status: "failed",
        started_at: "2026-12-20T10:00:05Z",
        completed_at: "2026-12-20T10:00:20Z",
      },
      {
        step_key: "workflow_step_2",
        step_type: "ai_agent",
        title: "Fix failure",
        status: "completed",
        started_at: "2026-12-20T10:00:21Z",
        completed_at: "2026-12-20T10:01:10Z",
      },
      {
        step_key: "workflow_step_3",
        step_type: "script",
        title: "Run tests",
        status: "completed",
        started_at: "2026-12-20T10:01:11Z",
        completed_at: "2026-12-20T10:01:30Z",
      },
      {
        step_key: "workflow_step_4",
        step_type: "commit_push",
        title: "Commit & Push",
        status: "completed",
        started_at: "2026-12-20T10:01:31Z",
        completed_at: "2026-12-20T10:01:40Z",
      },
    ];

    const model = deriveTimelineModel({
      steps,
      telemetryByStep: { workflow_step_2: { cost_usd: 0.45 } },
    });

    expect(model.hasWorkflowFailed).toBe(false);
    expect(model.isWorkflowFinished).toBe(true);
    expect(model.workflowDuration).toBe("1m 40s");

    const unified = model.unifiedWorkflow!;
    expect(unified.loopGroups).toHaveLength(1);
    const loop = unified.loopGroups[0];
    expect(loop.id).toBe("loop_group_fix_loop");
    expect(loop.iterationCount).toBe(2);
    expect(loop.iterationLimit).toBe(3);
    expect(loop.exitStatus).toBe(LOOP_EXIT_STATUS.EXITED);
    expect(loop.exitLabel).toBe("Exited at iteration 2 of 3");
    expect(loop.totalCost).toBeCloseTo(0.45);
    expect(loop.duration).toBe("1m 25s");
    expect(loop.iterations).toHaveLength(2);
    expect(loop.iterations[0].runs.map((r) => r.stepKey)).toEqual([
      "workflow_step_1",
      "workflow_step_2",
    ]);
    expect(loop.iterations[1].runs.map((r) => r.stepKey)).toEqual([
      "workflow_step_3",
    ]);
    expect(unified.reachedEndNodes.map((e) => e.nodeKey)).toEqual(["end_ok"]);
    expect(
      unified.transitions.map((t) => [t.sourceId, t.eventLabel, t.targetId]),
    ).toEqual([
      ["worktree_created", "Completed", "workflow_step_1"],
      ["workflow_step_1", "Failed", "workflow_step_2"],
      ["workflow_step_2", "Completed", "workflow_step_3"],
      ["workflow_step_3", "Completed", "workflow_step_4"],
      ["workflow_step_4", "Completed", "end:end_ok"],
    ]);

    // Loop group that expires at iteration limit marks workflow failed
    const expired = deriveTimelineModel({
      steps: [
        graphStep,
        {
          step_key: "loop_group_fix_loop",
          step_type: STEP_TYPE_LOOP_GROUP,
          title: "Fix Loop",
          status: "failed",
          subtitle: "Iteration limit (2) expired",
          started_at: "2026-12-20T10:00:00Z",
          completed_at: "2026-12-20T10:01:00Z",
        },
        steps[2],
        steps[3],
      ],
    });
    expect(expired.hasWorkflowFailed).toBe(true);
    expect(expired.unifiedWorkflow?.loopGroups[0].exitStatus).toBe(
      LOOP_EXIT_STATUS.LIMIT_EXPIRED,
    );
    expect(expired.unifiedWorkflow?.reachedEndNodes).toEqual([]);

    // Retried loop group (loop_group_fix_loop_2) uses latest status (pending/running -> exited)
    const retriedInProgress = deriveTimelineModel({
      steps: [
        graphStep,
        {
          step_key: "loop_group_fix_loop",
          step_type: STEP_TYPE_LOOP_GROUP,
          title: "Fix Loop",
          status: "failed",
          subtitle: "Iteration limit (2) expired",
          started_at: "2026-12-20T10:00:00Z",
          completed_at: "2026-12-20T10:01:00Z",
        },
        steps[2],
        {
          ...steps[3],
          status: "failed",
        },
        {
          step_key: "loop_group_fix_loop_2",
          step_type: STEP_TYPE_LOOP_GROUP,
          title: "Fix Loop",
          status: "pending",
          subtitle: "Iteration 1 of 3",
        },
      ],
    });
    expect(retriedInProgress.isWorkflowInProgress).toBe(true);
    expect(retriedInProgress.hasWorkflowFailed).toBe(false);
    expect(
      retriedInProgress.unifiedWorkflow?.loopGroups[0].loopStep?.step_key,
    ).toBe("loop_group_fix_loop_2");
    expect(retriedInProgress.unifiedWorkflow?.loopGroups[0].exitStatus).toBe(
      LOOP_EXIT_STATUS.RUNNING,
    );

    // Out-of-order array still picks the latest attempt suffix and clears failure once exited
    const retriedCompleted = deriveTimelineModel({
      steps: [
        graphStep,
        {
          step_key: "loop_group_fix_loop_2",
          step_type: STEP_TYPE_LOOP_GROUP,
          title: "Fix Loop",
          status: "completed",
          subtitle: "Exited at iteration 1 of 3",
          started_at: "2026-12-20T10:02:00Z",
          completed_at: "2026-12-20T10:02:30Z",
        },
        {
          step_key: "loop_group_fix_loop",
          step_type: STEP_TYPE_LOOP_GROUP,
          title: "Fix Loop",
          status: "interrupted",
          subtitle: "Interrupted",
          started_at: "2026-12-20T10:00:00Z",
          completed_at: "2026-12-20T10:01:00Z",
        },
        {
          ...steps[2],
          status: "interrupted",
        },
        steps[4],
        steps[5],
      ],
    });
    expect(retriedCompleted.isWorkflowInProgress).toBe(false);
    expect(retriedCompleted.hasWorkflowFailed).toBe(false);
    expect(
      retriedCompleted.unifiedWorkflow?.loopGroups[0].loopStep?.step_key,
    ).toBe("loop_group_fix_loop_2");
    expect(retriedCompleted.unifiedWorkflow?.loopGroups[0].exitStatus).toBe(
      LOOP_EXIT_STATUS.EXITED,
    );
    expect(
      retriedCompleted.unifiedWorkflow?.reachedEndNodes.map((e) => e.nodeKey),
    ).toEqual(["end_ok"]);
  });

  it("derives unified PR lifecycle event transitions and multi-branch PR event runs", () => {
    const unified = deriveUnifiedWorkflowModel({
      steps: [
        {
          step_key: STEP_KEY_WORKFLOW_GRAPH,
          step_type: STEP_TYPE_WORKFLOW_GRAPH,
          status: "completed",
          config_json: JSON.stringify({
            graph: {
              nodes: [
                { node_key: "start", node_type: "start" },
                {
                  node_key: "open_pr",
                  node_type: "create_pull_request",
                  label: "Open PR",
                },
                {
                  node_key: "handle_merged_a",
                  node_type: "issue_update",
                  label: "Close Issue",
                },
                {
                  node_key: "handle_merged_b",
                  node_type: "slack_notification",
                  label: "Notify Release",
                },
                { node_key: "end_main", node_type: "end", label: "PR Opened" },
                {
                  node_key: "end_merged",
                  node_type: "end",
                  label: "Merged Done",
                },
              ],
              edges: [
                {
                  source_node_key: "start",
                  event: "completed",
                  target_node_key: "open_pr",
                },
                {
                  source_node_key: "open_pr",
                  event: "completed",
                  target_node_key: "end_main",
                },
                {
                  source_node_key: "open_pr",
                  event: "merged",
                  target_node_key: "handle_merged_a",
                },
                {
                  source_node_key: "open_pr",
                  event: "merged",
                  target_node_key: "handle_merged_b",
                },
                {
                  source_node_key: "handle_merged_a",
                  event: "completed",
                  target_node_key: "end_merged",
                },
                {
                  source_node_key: "handle_merged_b",
                  event: "completed",
                  target_node_key: "end_merged",
                },
              ],
              loop_groups: [],
            },
            node_step_keys: { open_pr: "workflow_step_1" },
            step_node_keys: { workflow_step_1: "open_pr" },
          }),
        },
        {
          step_key: "workflow_step_1",
          step_type: "create_pull_request",
          title: "Open PR",
          status: "completed",
        },
        {
          step_key: "merged_1_step_0",
          step_type: "pr_merged",
          title: "PR Merged · #100",
          status: "completed",
          config_json: JSON.stringify({
            parent_step_key: "workflow_step_1",
            merged_run_id: 1,
          }),
        },
        {
          step_key: "merged_1_step_1",
          step_type: "issue_update",
          title: "Close Issue",
          status: "completed",
        },
        {
          step_key: "merged_1_step_2",
          step_type: "slack_notification",
          title: "Notify Release",
          status: "completed",
        },
      ],
    })!;

    expect(unified).toBeTruthy();
    expect(unified.reachedEndNodes.map((e) => e.nodeKey)).toEqual([
      "end_main",
      "end_merged",
    ]);
    expect(
      unified.transitions.map((t) => [t.sourceId, t.eventLabel, t.targetId]),
    ).toEqual([
      ["worktree_created", "Completed", "workflow_step_1"],
      ["workflow_step_1", "Completed", "end:end_main"],
      ["workflow_step_1", "Merged", "merged_1_step_1"],
      ["workflow_step_1", "Merged", "merged_1_step_2"],
      ["merged_1_step_1", "Completed", "end:end_merged"],
      ["merged_1_step_2", "Completed", "end:end_merged"],
    ]);
  });

  it("derives unified graph runs and edge labels for repeated pr_ready_for_review sub-workflows", () => {
    const model = deriveTimelineModel({
      steps: [
        {
          step_key: "workflow_graph",
          step_type: "workflow_graph",
          title: "Workflow Graph",
          status: "completed",
          config_json: JSON.stringify({
            graph: {
              nodes: [
                { node_key: "start", node_type: "start" },
                {
                  node_key: "open_pr",
                  node_type: "create_pull_request",
                  label: "Open PR",
                },
                {
                  node_key: "notify_ready",
                  node_type: "slack_notification",
                  label: "Notify Ready",
                },
                {
                  node_key: "end_main",
                  node_type: "end",
                  label: "Main End",
                },
                {
                  node_key: "end_ready",
                  node_type: "end",
                  label: "Ready End",
                },
              ],
              edges: [
                {
                  source_node_key: "start",
                  event: "completed",
                  target_node_key: "open_pr",
                },
                {
                  source_node_key: "open_pr",
                  event: "completed",
                  target_node_key: "end_main",
                },
                {
                  source_node_key: "open_pr",
                  event: "pr_ready_for_review",
                  target_node_key: "notify_ready",
                },
                {
                  source_node_key: "notify_ready",
                  event: "completed",
                  target_node_key: "end_ready",
                },
              ],
              loop_groups: [],
            },
            node_step_keys: { open_pr: "workflow_step_1" },
            step_node_keys: { workflow_step_1: "open_pr" },
          }),
        },
        {
          step_key: "workflow_step_1",
          step_type: "create_pull_request",
          title: "Open PR",
          status: "completed",
        },
        {
          step_key: "ready_for_review_1_step_0",
          step_type: "pr_ready_for_review",
          title: "PR Ready for Review · #365",
          status: "completed",
          config_json: JSON.stringify({
            parent_step_key: "workflow_step_1",
            ready_for_review_run_id: 1,
            pr_number: 365,
            pr_title: "Add ready event",
            base_branch: "main",
            head_branch: "feat/gh-365",
          }),
        },
        {
          step_key: "ready_for_review_1_step_1",
          step_type: "slack_notification",
          title: "Notify Ready",
          status: "completed",
        },
        {
          step_key: "ready_for_review_2_step_0",
          step_type: "pr_ready_for_review",
          title: "PR Ready for Review · #365",
          status: "completed",
          config_json: JSON.stringify({
            parent_step_key: "workflow_step_1",
            ready_for_review_run_id: 2,
            pr_number: 365,
            pr_title: "Add ready event (v2)",
            base_branch: "main",
            head_branch: "feat/gh-365",
          }),
        },
        {
          step_key: "ready_for_review_2_step_1",
          step_type: "slack_notification",
          title: "Notify Ready",
          status: "completed",
        },
      ],
    });

    expect(model.readyForReviewBranchesByParent.workflow_step_1).toHaveLength(
      2,
    );
    expect(
      model.readyForReviewBranchesByParent.workflow_step_1[0]
        .readyForReviewConfig?.pr_title,
    ).toBe("Add ready event");
    expect(
      model.readyForReviewBranchesByParent.workflow_step_1[1]
        .readyForReviewConfig?.pr_title,
    ).toBe("Add ready event (v2)");

    expect(model.unifiedWorkflow).toBeTruthy();
    expect(
      model.unifiedWorkflow!.transitions.map((t) => [
        t.sourceId,
        t.eventLabel,
        t.targetId,
      ]),
    ).toEqual([
      ["worktree_created", "Completed", "workflow_step_1"],
      ["workflow_step_1", "Completed", "end:end_main"],
      ["workflow_step_1", "Ready for review", "ready_for_review_1_step_1"],
      ["workflow_step_1", "Ready for review", "ready_for_review_2_step_1"],
      ["ready_for_review_1_step_1", "Completed", "end:end_ready"],
      ["ready_for_review_2_step_1", "Completed", "end:end_ready"],
    ]);
    expect(isRetryableWorkflowStepKey("ready_for_review_1_step_1")).toBe(true);
    expect(formatWorkflowNodeEventLabel("pr_ready_for_review")).toBe(
      "Ready for review",
    );
  });
});
