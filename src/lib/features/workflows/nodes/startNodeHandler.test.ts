import { describe, expect, it, vi } from "vitest";
import { GRAPH_ACTION_VARIANT } from "$lib/shared/graph";
import StartNodeConfig from "../components/StartNodeConfig.svelte";
import WorkflowStartNode from "../components/WorkflowStartNode.svelte";
import { createFormState } from "../stepSchema.js";
import {
  WORKFLOW_GRAPH_NODE_TYPE,
  WORKFLOW_NODE_EVENT,
  type WorkflowGraphNodeDraft,
} from "../types.js";
import {
  WORKFLOW_EDGE_TYPE,
  WORKFLOW_GRAPH_LAYOUT,
  WORKFLOW_NODE_TYPE,
} from "./shared.js";
import { StartNodeHandler, startNodeHandler } from "./startNodeHandler.js";

function makeStartDraft(
  overrides: Partial<WorkflowGraphNodeDraft> = {},
): WorkflowGraphNodeDraft {
  return {
    localKey: 1,
    nodeKey: "start",
    nodeType: WORKFLOW_GRAPH_NODE_TYPE.START,
    label: "",
    loopGroupKey: null,
    step: null,
    ...overrides,
  };
}

describe("StartNodeHandler", () => {
  it("binds canvas/config components, root flags, and capability guards", () => {
    expect(startNodeHandler).toBeInstanceOf(StartNodeHandler);
    expect(startNodeHandler.type).toBe(WORKFLOW_NODE_TYPE.START);
    expect(startNodeHandler.isRoot).toBe(true);
    expect(startNodeHandler.canBeOrphaned).toBe(false);
    expect(startNodeHandler.canvasComponent).toBe(WorkflowStartNode);
    expect(startNodeHandler.configComponent).toBe(StartNodeConfig);
    expect(startNodeHandler.canRemove().allowed).toBe(false);
    expect(
      startNodeHandler.canAcceptIncoming({
        targetId: "node:start",
        targetData: makeStartDraft(),
        sourceId: "node:step_1",
        sourceType: WORKFLOW_NODE_TYPE.STEP,
        sourceData: {},
        edgeType: WORKFLOW_EDGE_TYPE.EVENT,
        edgeData: {},
      }).allowed,
    ).toBe(false);
    expect(
      startNodeHandler.canJoinContainer({
        nodeId: "node:start",
        data: makeStartDraft(),
        containerId: "loop_group:loop_1",
        containerType: WORKFLOW_NODE_TYPE.LOOP_GROUP,
        containerData: {},
      }).allowed,
    ).toBe(false);
  });

  it("computes layout size from default and custom layout configurations", () => {
    const draft = makeStartDraft();
    expect(startNodeHandler.getLayoutSize(draft, {})).toEqual({
      width: WORKFLOW_GRAPH_LAYOUT.stepWidth,
      height: WORKFLOW_GRAPH_LAYOUT.startHeight,
    });
    expect(
      startNodeHandler.getLayoutSize(draft, {
        layout: {
          ...WORKFLOW_GRAPH_LAYOUT,
          stepWidth: 420,
          startHeight: 130,
        },
      }),
    ).toEqual({
      width: 420,
      height: 130,
    });
  });

  it("resolves display title with fallback to Input Task", () => {
    expect(startNodeHandler.getTitle(makeStartDraft({ label: "" }))).toBe(
      "Input Task",
    );
    expect(startNodeHandler.getTitle(makeStartDraft({ label: "   " }))).toBe(
      "Input Task",
    );
    expect(
      startNodeHandler.getTitle(makeStartDraft({ label: "  Task Entry  " })),
    ).toBe("Task Entry");
  });

  it("validates nodeKey, loopGroupKey exclusion, and branchTemplate", () => {
    expect(
      startNodeHandler.validate(makeStartDraft(), {
        form: { branchTemplate: "feat/{key}" },
      }),
    ).toEqual({ isValid: true, issues: [] });

    const missingKey = startNodeHandler.validate(
      makeStartDraft({ nodeKey: "  " }),
    );
    expect(missingKey.isValid).toBe(false);
    expect(missingKey.issues[0]).toMatchObject({
      field: "nodeKey",
      message: "Start node key cannot be empty.",
    });

    const inLoop = startNodeHandler.validate(
      makeStartDraft({ loopGroupKey: "loop_1" }),
    );
    expect(inLoop.isValid).toBe(false);
    expect(inLoop.issues[0]).toMatchObject({
      field: "loopGroupKey",
      message: "Start node 'start' cannot belong to a loop group.",
    });

    const emptyBranch = startNodeHandler.validate(makeStartDraft(), {
      form: { branchTemplate: "   " },
    });
    expect(emptyBranch.isValid).toBe(false);
    expect(emptyBranch.issues[0]).toMatchObject({
      field: "branchTemplate",
      message: "Branch naming template is required.",
    });
  });

  it("exposes add-branch action and executes callback", () => {
    const draft = makeStartDraft();
    const onOpenAddBranch = vi.fn();
    const actions = startNodeHandler.getActions(draft, {
      actions: { onOpenAddBranch },
    });

    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({
      id: "add-branch",
      label: "Add Branch",
      variant: GRAPH_ACTION_VARIANT.DEFAULT,
      testId: "workflow-add-node-start",
    });

    actions[0].execute(draft, { actions: { onOpenAddBranch } });
    expect(onOpenAddBranch).toHaveBeenCalledWith("start");
  });

  it("updates start node and form configuration cleanly", () => {
    const form = createFormState(null, 0);
    startNodeHandler.applyFormUpdate(
      form,
      { branchTemplate: "fix/{key}", baseBranch: "develop", label: "Trigger" },
      "start",
    );

    expect(form.branchTemplate).toBe("fix/{key}");
    expect(form.baseBranch).toBe("develop");
    expect(form.nodes.find((n) => n.nodeKey === "start")?.label).toBe(
      "Trigger",
    );

    startNodeHandler.applyFormUpdate(form, { label: "Default Start" });
    expect(form.nodes.find((n) => n.nodeKey === "start")?.label).toBe(
      "Default Start",
    );

    const updated = startNodeHandler.updateData(makeStartDraft(), {
      label: "Custom Start",
    });
    expect(updated.label).toBe("Custom Start");

    const canvasData = startNodeHandler.buildCanvasData(updated, {
      branchTemplate: "",
      baseBranch: "main",
      outgoingCount: 2,
      validationError: null,
    });
    expect(canvasData).toMatchObject({
      nodeKey: "start",
      label: "Custom Start",
      branchTemplate: "",
      baseBranch: "main",
      outgoingCount: 2,
      isValid: false,
      validationError: null,
    });
  });

  it("builds StartNodeConfig props and add-branch options", () => {
    const form = createFormState(null, 0);
    const startDraft = form.nodes[0];
    const onUpdateStart = vi.fn();
    const onOpenAddBranch = vi.fn();
    const onRemoveEdge = vi.fn();

    const props = startNodeHandler.getConfigProps({
      data: startDraft,
      form,
      project: { id: 7 },
      context: { remoteBranches: ["main"] },
      actions: { onUpdateStart, onOpenAddBranch, onRemoveEdge },
    });

    expect(props).toMatchObject({
      node: startDraft,
      branchTemplate: form.branchTemplate,
      baseBranch: form.baseBranch,
      remoteBranches: ["main"],
      projectId: 7,
      onUpdate: onUpdateStart,
    });

    const addOpts = startNodeHandler.getAddOptions({
      nodeId: "node:start",
      data: startDraft,
      outgoingEdges: [],
    });
    expect(addOpts.canAddOutgoing).toBe(true);
    expect(addOpts.allowedTriggers.map((t) => t.id)).toEqual([
      WORKFLOW_NODE_EVENT.COMPLETED,
    ]);
  });
});
