import { describe, expect, it, vi } from "vitest";
import { GRAPH_ACTION_VARIANT } from "$lib/shared/graph";
import WorkflowStepConfig from "../components/WorkflowStepConfig.svelte";
import WorkflowStepNode from "../components/WorkflowStepNode.svelte";
import {
  createFormState,
  makeAiAgentStep,
  makeScriptStep,
} from "../stepSchema.js";
import {
  WORKFLOW_GRAPH_NODE_TYPE,
  WORKFLOW_NODE_EVENT,
  type WorkflowFormState,
  type WorkflowGraphNodeDraft,
} from "../types.js";
import { WORKFLOW_GRAPH_LAYOUT, WORKFLOW_NODE_TYPE } from "./shared.js";
import { StepNodeHandler, stepNodeHandler } from "./stepNodeHandler.js";

function makeStepDraft(
  overrides: Partial<WorkflowGraphNodeDraft> = {},
): WorkflowGraphNodeDraft {
  const step = makeScriptStep("Run Tests", "pnpm test", { localKey: 10 });
  return {
    localKey: 10,
    nodeKey: "step_1",
    nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
    label: "Run Tests",
    loopGroupKey: null,
    step,
    ...overrides,
  };
}

describe("StepNodeHandler", () => {
  it("binds canvas/config components and removal capabilities", () => {
    expect(stepNodeHandler).toBeInstanceOf(StepNodeHandler);
    expect(stepNodeHandler.type).toBe(WORKFLOW_NODE_TYPE.STEP);
    expect(stepNodeHandler.canBridgeOnRemove).toBe(true);
    expect(stepNodeHandler.canvasComponent).toBe(WorkflowStepNode);
    expect(stepNodeHandler.configComponent).toBe(WorkflowStepConfig);
    expect(stepNodeHandler.canRemove().allowed).toBe(true);
  });

  it("computes layout size from default and custom layout configurations", () => {
    const draft = makeStepDraft();
    expect(stepNodeHandler.getLayoutSize(draft, {})).toEqual({
      width: WORKFLOW_GRAPH_LAYOUT.stepWidth,
      height: WORKFLOW_GRAPH_LAYOUT.stepHeight,
    });
    expect(
      stepNodeHandler.getLayoutSize(draft, {
        layout: {
          ...WORKFLOW_GRAPH_LAYOUT,
          stepWidth: 400,
          stepHeight: 120,
        },
      }),
    ).toEqual({
      width: 400,
      height: 120,
    });
  });

  it("resolves display title and step summary from step metadata", () => {
    const labeled = makeStepDraft({ label: "Verify Suite" });
    expect(stepNodeHandler.getTitle(labeled, {})).toBe("Verify Suite");

    const unlabeled = makeStepDraft({
      label: "",
      step: makeScriptStep("", "pnpm lint", { localKey: 11 }),
    });
    expect(stepNodeHandler.getTitle(unlabeled, {})).toBe("Script Step");

    const aiDraft = makeStepDraft({
      nodeKey: "step_ai",
      nodeType: WORKFLOW_GRAPH_NODE_TYPE.AI_AGENT,
      label: "",
      step: makeAiAgentStep(
        "",
        { agent: "claude", prompt: "Fix failing tests" },
        { localKey: 12 },
      ),
    });
    const summary = stepNodeHandler.summarize(aiDraft, {
      stepContext: { detectedAgents: [{ id: "claude", name: "Claude Code" }] },
    });
    expect(summary).toMatchObject({
      typeLabel: "AI Agent",
      title: "AI Agent",
      isValid: true,
      warning: "",
    });

    const missingStep = makeStepDraft({ label: "", step: null });
    expect(stepNodeHandler.getTitle(missingStep, {})).toBe("step_1");
  });

  it("reports validation errors for missing config, invalid retry limit, incomplete step, and sidekicks", () => {
    expect(stepNodeHandler.validate(makeStepDraft(), {})).toEqual({
      isValid: true,
      issues: [],
    });

    const emptyKey = stepNodeHandler.validate(makeStepDraft({ nodeKey: "" }));
    expect(emptyKey.isValid).toBe(false);
    expect(emptyKey.issues[0].field).toBe("nodeKey");

    const missingStep = stepNodeHandler.validate(
      makeStepDraft({ step: null, label: "Broken" }),
    );
    expect(missingStep.isValid).toBe(false);
    expect(missingStep.issues[0]).toMatchObject({
      field: "step",
      message: "Node 'Broken' configuration is missing.",
    });

    const badRetry = stepNodeHandler.validate(
      makeStepDraft({
        step: {
          ...makeScriptStep("Run", "pnpm test"),
          retryLimit: -2,
        },
      }),
    );
    expect(badRetry.isValid).toBe(false);
    expect(badRetry.issues.some((i) => i.field === "retryLimit")).toBe(true);

    const incompleteCmd = stepNodeHandler.validate(
      makeStepDraft({
        label: "Empty Script",
        step: makeScriptStep("Empty Script", "   "),
      }),
    );
    expect(incompleteCmd.isValid).toBe(false);
    expect(incompleteCmd.issues[0]).toMatchObject({
      field: "step",
      message: "Node 'Empty Script' has incomplete or invalid configuration.",
    });

    const invalidSlackSidekick = stepNodeHandler.validate(
      makeStepDraft({
        step: {
          ...makeScriptStep("Run", "pnpm test"),
          slackNotification: { channelId: "", messageTemplate: "Done" },
        },
      }),
    );
    expect(invalidSlackSidekick.isValid).toBe(false);
    expect(invalidSlackSidekick.issues[0].field).toBe("slackNotification");

    const invalidIssueSidekick = stepNodeHandler.validate(
      makeStepDraft({
        step: {
          ...makeScriptStep("Run", "pnpm test"),
          issueUpdate: {
            status: "",
            assignToMe: false,
            skipIfFailed: false,
            statusCondition: "",
          },
        },
      }),
    );
    expect(invalidIssueSidekick.isValid).toBe(false);
    expect(invalidIssueSidekick.issues[0].field).toBe("issueUpdate");
  });

  it("provides branch, loop-group, and remove actions with callbacks", () => {
    const onOpenAddBranch = vi.fn();
    const onCreateLoopGroupFromNode = vi.fn();
    const onSelectLoopGroup = vi.fn();
    const onRemoveNode = vi.fn();

    const ungrouped = makeStepDraft({ loopGroupKey: null });
    const ungroupedActions = stepNodeHandler.getActions(ungrouped, {});
    expect(ungroupedActions.map((a) => a.id)).toEqual([
      "add-branch",
      "create-loop-group",
      "remove",
    ]);
    expect(ungroupedActions[2].variant).toBe(GRAPH_ACTION_VARIANT.DANGER);

    ungroupedActions[0].execute(ungrouped, {
      actions: { onOpenAddBranch },
    });
    ungroupedActions[1].execute(ungrouped, {
      actions: { onCreateLoopGroupFromNode },
    });
    ungroupedActions[2].execute(ungrouped, {
      actions: { onRemoveNode },
    });
    expect(onOpenAddBranch).toHaveBeenCalledWith("step_1");
    expect(onCreateLoopGroupFromNode).toHaveBeenCalledWith("step_1");
    expect(onRemoveNode).toHaveBeenCalledWith("step_1");

    const grouped = makeStepDraft({ loopGroupKey: "loop_1" });
    const groupedActions = stepNodeHandler.getActions(grouped, {});
    expect(groupedActions[1].id).toBe("configure-loop-group");
    groupedActions[1].execute(grouped, {
      actions: { onSelectLoopGroup },
    });
    expect(onSelectLoopGroup).toHaveBeenCalledWith("loop_1");
  });

  it("updates step data in place and bridges edges when removing a step node", () => {
    const form: WorkflowFormState = {
      ...createFormState(null, 0),
      nodes: [
        {
          localKey: 1,
          nodeKey: "start",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.START,
          label: "Input Task",
          loopGroupKey: null,
          step: null,
        },
        makeStepDraft({ nodeKey: "step_1", loopGroupKey: "loop_1" }),
        {
          localKey: 2,
          nodeKey: "end",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.END,
          label: "End",
          loopGroupKey: null,
          step: null,
        },
      ],
      edges: [
        {
          localKey: 10,
          sourceNodeKey: "start",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "step_1",
        },
        {
          localKey: 11,
          sourceNodeKey: "step_1",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "end",
        },
      ],
      loopGroups: [
        {
          localKey: 50,
          groupKey: "loop_1",
          label: "Retry",
          iterationLimit: 2,
          entryNodeKey: "step_1",
        },
      ],
    };

    form.nodes = stepNodeHandler.updateInForm(form, "step_1", {
      label: "Updated Step",
      command: "pnpm lint",
    });
    const updatedStepNode = form.nodes.find((n) => n.nodeKey === "step_1")!;
    expect(updatedStepNode.label).toBe("Updated Step");
    expect(updatedStepNode.step?.command).toBe("pnpm lint");

    const removed = stepNodeHandler.removeFromForm(form, "step_1");
    expect(removed.nodes.map((n) => n.nodeKey)).toEqual(["start", "end"]);
    expect(removed.edges).toHaveLength(1);
    expect(removed.edges[0]).toMatchObject({
      sourceNodeKey: "start",
      event: WORKFLOW_NODE_EVENT.COMPLETED,
      targetNodeKey: "end",
    });
    expect(removed.loopGroups[0].entryNodeKey).toBe("");
  });

  it("advertises allowed outgoing events per step nodeType and builds config props", () => {
    const aiDraft = makeStepDraft({
      nodeType: WORKFLOW_GRAPH_NODE_TYPE.AI_AGENT,
      step: makeAiAgentStep("AI", { agent: "claude", prompt: "Go" }),
    });
    const opts = stepNodeHandler.getAddOptions({
      nodeId: "node:step_1",
      data: aiDraft,
      outgoingEdges: [],
    });
    expect(opts.canAddOutgoing).toBe(true);
    expect(opts.allowedTriggers.map((t) => t.id)).toEqual([
      WORKFLOW_NODE_EVENT.COMPLETED,
      WORKFLOW_NODE_EVENT.FAILED,
      WORKFLOW_NODE_EVENT.CODE_MODIFIED,
      WORKFLOW_NODE_EVENT.NOT_MODIFIED,
    ]);

    const form = createFormState(null, 0);
    const props = stepNodeHandler.getConfigProps({
      data: aiDraft,
      form,
      project: { id: 3 },
      context: {},
      actions: {},
    });
    expect(props).toMatchObject({
      node: aiDraft,
      step: aiDraft.step,
      nodes: form.nodes,
      edges: form.edges,
      project: { id: 3 },
    });
  });
});
