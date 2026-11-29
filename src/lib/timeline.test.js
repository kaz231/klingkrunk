// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  buildWorktreeStep,
  canResumeSession,
  computeTotalWorkflowCost,
  deriveTimelineModel,
  formatSkillsTooltip,
  groupSlackNotificationsByParent,
  isReviewableStep,
  pickBoundaryTimestamp,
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
      task: { id: 1, worktree_name: "wt", worktree_path: "/tmp/wt" },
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
        id: 2,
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
    ).toBe(true);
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

    expect(formatSkillsTooltip([])).toBe("");
    expect(
      formatSkillsTooltip([
        { name: "svelte", trigger: "invoked", failed: false },
        { name: "rust", trigger: "auto", failed: true },
      ]),
    ).toBe("svelte (invoked)\nrust (auto, failed)");
  });
});
