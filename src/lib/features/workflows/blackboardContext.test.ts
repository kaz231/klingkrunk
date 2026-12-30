import { describe, expect, it } from "vitest";
import {
  allocateStepBlackboardKeys,
  appendBlackboardPlaceholder,
  BLACKBOARD_NAMESPACE,
  buildBlackboardTree,
  buildBlackboardTreeForGraphNode,
  collectLeafPaths,
  findUnresolvedPlaceholders,
  formatBlackboardPlaceholder,
  getBlackboardExamplesForPath,
  normalizeBlackboardExamples,
  sanitizeStepName,
  SUB_WORKFLOW_TRIGGER_KIND,
} from "./blackboardContext.js";
import { WORKFLOW_GRAPH_NODE_TYPE, WORKFLOW_NODE_EVENT } from "./types.js";

describe("blackboardContext", () => {
  it("sanitizes step names matching backend snake_case rules", () => {
    expect(sanitizeStepName("Create workflow")).toBe("create_workflow");
    expect(sanitizeStepName("  Build & Test (v2)!  ")).toBe("build_test_v2");
    expect(sanitizeStepName("___Run---Unit___Tests___")).toBe("run_unit_tests");
    expect(sanitizeStepName("")).toBe("step");
    expect(sanitizeStepName("!!!")).toBe("step");
  });

  it("allocates 1-based colliding keys across workflow steps", () => {
    const allocated = allocateStepBlackboardKeys([
      { stepType: "ai_agent", label: "Implement" },
      { stepType: "script", label: "", command: "pnpm test" },
      { stepType: "ai_agent", label: "Implement" },
      { stepType: "create_pull_request", label: "" },
    ]);

    expect(allocated.map((entry) => entry.key)).toEqual([
      "implement_1",
      "pnpm_test_1",
      "implement_2",
      "create_pull_request_1",
    ]);
  });

  it("builds tree with workflow, task, and only prior steps for main workflow", () => {
    const steps = [
      { stepType: "ai_agent", label: "Implement" },
      { stepType: "script", label: "Run Tests" },
      { stepType: "create_pull_request", label: "Open PR" },
    ];

    const firstStepTree = buildBlackboardTree({ steps, stepIndex: 0 });
    expect(firstStepTree.map((n) => n.id)).toEqual(["workflow", "task"]);
    const taskNode = firstStepTree.find((n) => n.id === "task");
    expect(taskNode?.children?.map((c) => c.path)).toEqual([
      "task.key",
      "task.key.lowercase",
      "task.title",
      "task.description",
      "task.url",
      "task.additional_context",
    ]);

    const thirdStepTree = buildBlackboardTree({ steps, stepIndex: 2 });
    expect(thirdStepTree.map((n) => n.id)).toEqual([
      "workflow",
      "task",
      "steps",
    ]);
    const stepNodes = thirdStepTree[2].children ?? [];
    expect(stepNodes.map((n) => n.id)).toEqual([
      "steps.implement_1",
      "steps.run_tests_1",
    ]);
    expect(stepNodes[0].children?.map((c) => c.path)).toEqual([
      "steps.implement_1.name",
      "steps.implement_1.output",
    ]);
  });

  it("includes current step when includeCurrentStep is true (sidekick)", () => {
    const steps = [
      { stepType: "ai_agent", label: "Implement" },
      { stepType: "script", label: "Run Tests" },
    ];

    const tree = buildBlackboardTree({
      steps,
      stepIndex: 1,
      includeCurrentStep: true,
    });
    const stepNodes = tree.find((n) => n.id === "steps")?.children ?? [];
    expect(stepNodes.map((n) => n.id)).toEqual([
      "steps.implement_1",
      "steps.run_tests_1",
    ]);
  });

  it("limits sub-workflow tree to workflow, task, and parent step namespace only", () => {
    const steps = [
      { stepType: "ai_agent", label: "Implement" },
      { stepType: "script", label: "Run Tests" },
      { stepType: "create_pull_request", label: "Open PR" },
    ];

    const subTree = buildBlackboardTree({
      steps,
      isSubWorkflow: true,
      parentStepIndex: 2,
    });
    expect(subTree.map((n) => n.id)).toEqual(["workflow", "task", "steps"]);
    const stepNodes = subTree[2].children ?? [];
    expect(stepNodes.map((n) => n.id)).toEqual(["steps.open_pr_1"]);

    const withoutParent = buildBlackboardTree({
      steps,
      isSubWorkflow: true,
      parentStepIndex: null,
    });
    expect(withoutParent.map((n) => n.id)).toEqual(["workflow", "task"]);
  });

  it("adds triggering event nodes under steps for all sub-workflow trigger kinds", () => {
    const steps = [
      { stepType: "script", label: "Run Tests" },
      { stepType: "create_pull_request", label: "Open PR" },
    ];

    const cases = [
      {
        triggerKind: SUB_WORKFLOW_TRIGGER_KIND.REVIEW,
        parentStepIndex: 1,
        parentKey: "open_pr_1",
        eventKey: "code_review_event",
        expectedFields: ["steps.code_review_event.output"],
        invalidOther: "{steps.pr_conflict_event.status}",
      },
      {
        triggerKind: SUB_WORKFLOW_TRIGGER_KIND.CONFLICT,
        parentStepIndex: 1,
        parentKey: "open_pr_1",
        eventKey: "pr_conflict_event",
        expectedFields: [
          "steps.pr_conflict_event.target_branch",
          "steps.pr_conflict_event.status",
        ],
        invalidOther: "{steps.code_review_event.output}",
      },
      {
        triggerKind: SUB_WORKFLOW_TRIGGER_KIND.MERGED,
        parentStepIndex: 1,
        parentKey: "open_pr_1",
        eventKey: "pr_merged_event",
        expectedFields: [
          "steps.pr_merged_event.source_branch",
          "steps.pr_merged_event.target_branch",
          "steps.pr_merged_event.pr_title",
        ],
        invalidOther: "{steps.pr_merged_event.output}",
      },
      {
        triggerKind: SUB_WORKFLOW_TRIGGER_KIND.READY_FOR_REVIEW,
        parentStepIndex: 1,
        parentKey: "open_pr_1",
        eventKey: "pr_ready_for_review_event",
        expectedFields: [
          "steps.pr_ready_for_review_event.source_branch",
          "steps.pr_ready_for_review_event.target_branch",
          "steps.pr_ready_for_review_event.pr_title",
        ],
        invalidOther: "{steps.pr_ready_for_review_event.output}",
      },
      {
        triggerKind: SUB_WORKFLOW_TRIGGER_KIND.ACTION_FAILURE,
        parentStepIndex: 1,
        parentKey: "open_pr_1",
        eventKey: "pr_action_failure_event",
        expectedFields: [
          "steps.pr_action_failure_event.workflow",
          "steps.pr_action_failure_event.status",
          "steps.pr_action_failure_event.step",
          "steps.pr_action_failure_event.logs",
        ],
        invalidOther: "{steps.pr_action_failure_event.output}",
      },
      {
        triggerKind: SUB_WORKFLOW_TRIGGER_KIND.MANUAL,
        parentStepIndex: 1,
        parentKey: "open_pr_1",
        eventKey: "manual_event",
        expectedFields: ["steps.manual_event.prompt"],
        invalidOther: "{steps.failure_event.output}",
      },
      {
        triggerKind: SUB_WORKFLOW_TRIGGER_KIND.FAILURE,
        parentStepIndex: 0,
        parentKey: "run_tests_1",
        eventKey: "failure_event",
        expectedFields: ["steps.failure_event.output"],
        invalidOther: "{steps.manual_event.prompt}",
      },
    ];

    for (const c of cases) {
      const tree = buildBlackboardTree({
        steps,
        isSubWorkflow: true,
        parentStepIndex: c.parentStepIndex,
        triggerKind: c.triggerKind,
      });
      const stepNodes = tree.find((n) => n.id === "steps")?.children ?? [];
      expect(stepNodes.map((n) => n.id)).toEqual([
        `steps.${c.parentKey}`,
        `steps.${c.eventKey}`,
      ]);
      const eventNode = stepNodes[1];
      expect(eventNode.children?.map((leaf) => leaf.path)).toEqual(
        c.expectedFields,
      );

      const validText = c.expectedFields.map((p) => `{${p}}`).join(" ");
      expect(findUnresolvedPlaceholders(validText, tree)).toEqual([]);
      expect(findUnresolvedPlaceholders(c.invalidOther, tree)).toEqual([
        c.invalidOther,
      ]);
    }
  });

  it("returns empty tree when no namespaces apply", () => {
    const emptyTree = buildBlackboardTree({ namespaces: [] });
    expect(emptyTree).toEqual([]);
    expect(collectLeafPaths(emptyTree).size).toBe(0);

    const onlyStepsEmpty = buildBlackboardTree({
      steps: [],
      stepIndex: 0,
      namespaces: [BLACKBOARD_NAMESPACE.STEPS],
    });
    expect(onlyStepsEmpty).toEqual([]);
  });

  it("formats and appends placeholders to empty and non-empty values", () => {
    expect(formatBlackboardPlaceholder("steps.build_1.output")).toBe(
      "{steps.build_1.output}",
    );
    expect(formatBlackboardPlaceholder("  ")).toBe("");

    expect(appendBlackboardPlaceholder("", "task.key")).toBe("{task.key}");
    expect(appendBlackboardPlaceholder("Fix", "task.key")).toBe(
      "Fix {task.key}",
    );
    expect(appendBlackboardPlaceholder("Fix ", "task.key")).toBe(
      "Fix {task.key}",
    );
    expect(
      appendBlackboardPlaceholder("Line 1\n", "steps.build_1.output"),
    ).toBe("Line 1\n{steps.build_1.output}");
    expect(appendBlackboardPlaceholder("feat/", "task.key")).toBe(
      "feat/{task.key}",
    );
    expect(appendBlackboardPlaceholder("feat/{task.key}-", "task.title")).toBe(
      "feat/{task.key}-{task.title}",
    );
  });

  it("detects unresolved, legacy, and out-of-scope placeholders", () => {
    const steps = [
      { stepType: "ai_agent", label: "Implement" },
      { stepType: "script", label: "Run Tests" },
    ];
    const mainTree = buildBlackboardTree({ steps, stepIndex: 1 });

    expect(
      findUnresolvedPlaceholders(
        "Fix {task.key} / {task.key.lowercase} on {workflow.branch} using {steps.implement_1.output}",
        mainTree,
      ),
    ).toEqual([]);

    expect(
      findUnresolvedPlaceholders(
        "Invalid {task.key.extra} and {task.title.lowercase}",
        mainTree,
      ),
    ).toEqual(["{task.key.extra}", "{task.title.lowercase}"]);

    expect(
      findUnresolvedPlaceholders(
        "Legacy {key} and {title} and missing {steps.run_tests_1.output} and {steps.unknown_1.output} and repeat {key}",
        mainTree,
      ),
    ).toEqual([
      "{key}",
      "{title}",
      "{steps.run_tests_1.output}",
      "{steps.unknown_1.output}",
    ]);
  });

  it("normalizes blackboard example maps and filters non-empty examples up to limit", () => {
    expect(normalizeBlackboardExamples(null)).toEqual({});
    expect(normalizeBlackboardExamples(["not-a-map"])).toEqual({});
    expect(normalizeBlackboardExamples("invalid")).toEqual({});

    const validMap = {
      "task.key": ["SF-1", "  ", "", 42, "SF-2", "SF-3", "SF-4"],
      "workflow.pr_url": [],
    };
    expect(normalizeBlackboardExamples(validMap)).toBe(validMap);

    expect(getBlackboardExamplesForPath(validMap, "task.key")).toEqual([
      "SF-1",
      "SF-2",
      "SF-3",
    ]);
    expect(getBlackboardExamplesForPath(validMap, "workflow.pr_url")).toEqual(
      [],
    );
    expect(getBlackboardExamplesForPath(validMap, "missing.key")).toEqual([]);
    expect(getBlackboardExamplesForPath(null, "task.key")).toEqual([]);
  });

  it("builds graph blackboard tree with ancestor outputs and incoming event context", () => {
    const tree = buildBlackboardTreeForGraphNode({
      nodes: [
        {
          localKey: 1,
          nodeKey: "start",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.START,
          label: "",
          loopGroupKey: null,
          step: null,
        },
        {
          localKey: 2,
          nodeKey: "implement",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.AI_AGENT,
          label: "Implement",
          loopGroupKey: null,
          step: {
            localKey: 2,
            stepType: "ai_agent",
            label: "Implement",
            command: "",
            agent: "claude",
            model: "",
            effort: "",
            permissionMode: "default",
            sandbox: false,
            interactive: false,
            prompt: "Do it",
            slackNotification: null,
          },
        },
        {
          localKey: 3,
          nodeKey: "pr",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.CREATE_PULL_REQUEST,
          label: "Open PR",
          loopGroupKey: null,
          step: null,
        },
        {
          localKey: 4,
          nodeKey: "review_fix",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.AI_AGENT,
          label: "Fix Review",
          loopGroupKey: null,
          step: null,
        },
      ],
      edges: [
        {
          localKey: 10,
          sourceNodeKey: "start",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "implement",
        },
        {
          localKey: 11,
          sourceNodeKey: "implement",
          event: WORKFLOW_NODE_EVENT.CODE_MODIFIED,
          targetNodeKey: "pr",
        },
        {
          localKey: 12,
          sourceNodeKey: "pr",
          event: WORKFLOW_NODE_EVENT.CODE_REVIEW_ASSIGNED,
          targetNodeKey: "review_fix",
        },
      ],
      targetNodeKey: "review_fix",
    });

    const stepIds =
      tree.find((n) => n.id === "steps")?.children?.map((c) => c.id) ?? [];
    expect(stepIds).toEqual([
      "steps.implement_1",
      "steps.open_pr_1",
      "steps.code_review_event",
    ]);

    const readyTree = buildBlackboardTreeForGraphNode({
      nodes: [
        {
          localKey: 1,
          nodeKey: "start",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.START,
          label: "Start",
          loopGroupKey: null,
          step: null,
        },
        {
          localKey: 2,
          nodeKey: "pr",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.CREATE_PULL_REQUEST,
          label: "Open PR",
          loopGroupKey: null,
          step: null,
        },
        {
          localKey: 3,
          nodeKey: "on_ready",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.SLACK_NOTIFICATION,
          label: "Notify Ready",
          loopGroupKey: null,
          step: null,
        },
      ],
      edges: [
        {
          localKey: 10,
          sourceNodeKey: "start",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "pr",
        },
        {
          localKey: 11,
          sourceNodeKey: "pr",
          event: WORKFLOW_NODE_EVENT.PR_READY_FOR_REVIEW,
          targetNodeKey: "on_ready",
        },
      ],
      targetNodeKey: "on_ready",
    });

    const readyStepIds =
      readyTree.find((n) => n.id === "steps")?.children?.map((c) => c.id) ?? [];
    expect(readyStepIds).toEqual([
      "steps.open_pr_1",
      "steps.pr_ready_for_review_event",
    ]);
    expect(
      findUnresolvedPlaceholders(
        "{steps.pr_ready_for_review_event.source_branch} -> {steps.pr_ready_for_review_event.target_branch}: {steps.pr_ready_for_review_event.pr_title}",
        readyTree,
      ),
    ).toEqual([]);
  });
});
