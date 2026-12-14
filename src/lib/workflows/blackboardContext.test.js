import { describe, expect, it } from "vitest";
import {
  allocateStepBlackboardKeys,
  appendBlackboardPlaceholder,
  BLACKBOARD_NAMESPACE,
  buildBlackboardTree,
  collectLeafPaths,
  findUnresolvedPlaceholders,
  formatBlackboardPlaceholder,
  getBlackboardExamplesForPath,
  normalizeBlackboardExamples,
  sanitizeStepName,
} from "./blackboardContext.js";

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
        "Fix {task.key} on {workflow.branch} using {steps.implement_1.output}",
        mainTree,
      ),
    ).toEqual([]);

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

    // Ignores non-placeholder JSON objects and respects extraValidTokens
    expect(
      findUnresolvedPlaceholders(
        '{"method": "get_diff"} {task.key}: {ai_summary}',
        mainTree,
        ["ai_summary"],
      ),
    ).toEqual([]);

    // Sub-workflow flags non-parent step references as unresolved
    const subTree = buildBlackboardTree({
      steps,
      isSubWorkflow: true,
      parentStepIndex: 1,
    });
    expect(
      findUnresolvedPlaceholders(
        "Parent {steps.run_tests_1.output} vs other {steps.implement_1.output}",
        subTree,
      ),
    ).toEqual(["{steps.implement_1.output}"]);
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
});
