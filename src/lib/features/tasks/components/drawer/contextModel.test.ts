import { describe, expect, it } from "vitest";
import { RIGHT_SIDEBAR_MODE } from "../../rightSidebarConfig.js";
import {
  CONTEXT_EMPTY_REASON,
  CONTEXT_VIEW_KIND,
  parseTaskBlackboard,
  resolveNodeBlackboardContext,
} from "./contextModel.js";

describe("contextModel", () => {
  const sampleBlackboard = {
    workflow: {
      project: "KlingKrunk",
      repository: "acme/web",
      branch: "feat/gh-222",
      pr_url: "https://github.com/acme/web/pull/222",
    },
    task: {
      key: "GH-222",
      title: "Add Context tab",
      description: "Inspect blackboard",
      url: "https://github.com/acme/web/issues/222",
      additional_context: "",
    },
    steps: {
      implement_1: { name: "Implement", output: "done" },
    },
    step_contexts: {
      workflow_step_1: {
        blackboard_key: "implement_1",
        fields: { output: "done", name: "Implement" },
      },
      review_10_step_0: {
        blackboard_key: "code_review_event_1",
        fields: { output: "Review summary" },
      },
      review_10_step_1: {
        blackboard_key: "implement_2",
        fields: { name: "Fix Review", output: "Fixed comments" },
      },
    },
  };

  it("parseTaskBlackboard returns null for null, undefined, arrays, empty strings, and malformed JSON", () => {
    expect(parseTaskBlackboard(null)).toBeNull();
    expect(parseTaskBlackboard(undefined)).toBeNull();
    expect(parseTaskBlackboard("")).toBeNull();
    expect(parseTaskBlackboard("   ")).toBeNull();
    expect(parseTaskBlackboard("{not valid json")).toBeNull();
    expect(parseTaskBlackboard("[]")).toBeNull();
    expect(parseTaskBlackboard([])).toBeNull();
    expect(parseTaskBlackboard({})).toBeNull();
    expect(parseTaskBlackboard("42")).toBeNull();
  });

  it("parses valid blackboard JSON strings cleanly", () => {
    const parsed = parseTaskBlackboard(JSON.stringify(sampleBlackboard));
    expect(parsed?.workflow?.project).toBe("KlingKrunk");
    expect(parsed?.task?.key).toBe("GH-222");
  });

  it("resolves workflow and task context fields in canonical order for input task node", () => {
    const res = resolveNodeBlackboardContext({
      mode: RIGHT_SIDEBAR_MODE.JIRA,
      step: null,
      blackboard: sampleBlackboard,
    });
    expect(res.kind).toBe(CONTEXT_VIEW_KIND.INPUT_TASK);
    if (res.kind === CONTEXT_VIEW_KIND.INPUT_TASK) {
      expect(res.workflowFields.map((f) => f.key)).toEqual([
        "project",
        "repository",
        "branch",
        "pr_url",
      ]);
      expect(res.taskFields.map((f) => f.key)).toEqual([
        "key",
        "title",
        "description",
        "url",
        "additional_context",
      ]);
      expect(
        res.taskFields.find((f) => f.key === "additional_context")?.isEmpty,
      ).toBe(true);
    }
  });

  it("resolves generated fields for completed parent step, sub-workflow event, and sub-workflow step", () => {
    const parent = resolveNodeBlackboardContext({
      mode: RIGHT_SIDEBAR_MODE.LOGS,
      step: {
        step_key: "workflow_step_1",
        step_type: "ai_agent",
        status: "completed",
      },
      blackboard: sampleBlackboard,
    });
    expect(parent.kind).toBe(CONTEXT_VIEW_KIND.STEP);
    if (parent.kind === CONTEXT_VIEW_KIND.STEP) {
      expect(parent.blackboardKey).toBe("implement_1");
      expect(parent.fields.map((f) => f.key)).toEqual(["name", "output"]);
      expect(parent.fields.map((f) => f.path)).toEqual([
        "steps.implement_1.name",
        "steps.implement_1.output",
      ]);
    }

    const event = resolveNodeBlackboardContext({
      mode: RIGHT_SIDEBAR_MODE.PR_REVIEW,
      step: {
        step_key: "review_10_step_0",
        step_type: "pr_review",
        status: "completed",
      },
      blackboard: sampleBlackboard,
    });
    expect(event.kind).toBe(CONTEXT_VIEW_KIND.STEP);
    if (event.kind === CONTEXT_VIEW_KIND.STEP) {
      expect(event.blackboardKey).toBe("code_review_event_1");
      expect(event.fields[0].value).toBe("Review summary");
    }

    const subStep = resolveNodeBlackboardContext({
      mode: RIGHT_SIDEBAR_MODE.LOGS,
      step: {
        step_key: "review_10_step_1",
        step_type: "ai_agent",
        status: "completed",
      },
      blackboard: sampleBlackboard,
    });
    expect(subStep.kind).toBe(CONTEXT_VIEW_KIND.STEP);
    if (subStep.kind === CONTEXT_VIEW_KIND.STEP) {
      expect(subStep.blackboardKey).toBe("implement_2");
    }
  });

  it("returns empty states for incomplete steps, steps with no context, and malformed blackboard JSON", () => {
    expect(
      resolveNodeBlackboardContext({
        mode: RIGHT_SIDEBAR_MODE.LOGS,
        step: {
          step_key: "workflow_step_1",
          step_type: "script",
          status: "in_progress",
        },
        blackboard: sampleBlackboard,
      }),
    ).toEqual({
      kind: CONTEXT_VIEW_KIND.EMPTY,
      reason: CONTEXT_EMPTY_REASON.NOT_COMPLETED,
    });

    expect(
      resolveNodeBlackboardContext({
        mode: RIGHT_SIDEBAR_MODE.LOGS,
        step: {
          step_key: "project_setup",
          step_type: "script",
          status: "completed",
        },
        blackboard: sampleBlackboard,
      }),
    ).toEqual({
      kind: CONTEXT_VIEW_KIND.EMPTY,
      reason: CONTEXT_EMPTY_REASON.NO_CONTEXT,
    });

    expect(
      resolveNodeBlackboardContext({
        mode: RIGHT_SIDEBAR_MODE.JIRA,
        step: null,
        blackboard: "{malformed",
      }),
    ).toEqual({
      kind: CONTEXT_VIEW_KIND.EMPTY,
      reason: CONTEXT_EMPTY_REASON.MISSING_BLACKBOARD,
    });
  });
});
