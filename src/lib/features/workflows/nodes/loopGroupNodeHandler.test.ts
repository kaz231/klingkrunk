import { describe, expect, it, vi } from "vitest";
import {
  GRAPH_ACTION_VARIANT,
  GRAPH_LAYOUT_DIRECTION,
} from "$lib/shared/graph";
import LoopGroupConfig from "../components/LoopGroupConfig.svelte";
import WorkflowLoopGroupNode from "../components/WorkflowLoopGroupNode.svelte";
import { makeAiAgentStep, makeScriptStep } from "../stepSchema.js";
import {
  WORKFLOW_GRAPH_NODE_TYPE,
  WORKFLOW_NODE_EVENT,
  WORKFLOW_VALIDATION_ERROR_KIND,
  type WorkflowFormState,
  type WorkflowLoopGroupDraft,
} from "../types.js";
import {
  LoopGroupNodeHandler,
  loopGroupNodeHandler,
} from "./loopGroupNodeHandler.js";
import {
  WORKFLOW_EDGE_TYPE,
  WORKFLOW_GRAPH_LAYOUT,
  WORKFLOW_NODE_TYPE,
} from "./shared.js";

function makeLoopForm(): WorkflowFormState {
  return {
    name: "Loop Workflow",
    isDefault: true,
    branchTemplate: "feat/{key}",
    baseBranch: "main",
    nodes: [
      {
        localKey: 1,
        nodeKey: "start",
        nodeType: WORKFLOW_GRAPH_NODE_TYPE.START,
        label: "Input Task",
        loopGroupKey: null,
        step: null,
      },
      {
        localKey: 2,
        nodeKey: "test",
        nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
        label: "Run Tests",
        loopGroupKey: "loop_1",
        step: makeScriptStep("Run Tests", "pnpm test", { localKey: 2 }),
      },
      {
        localKey: 3,
        nodeKey: "fix",
        nodeType: WORKFLOW_GRAPH_NODE_TYPE.AI_AGENT,
        label: "Fix Tests",
        loopGroupKey: null,
        step: makeAiAgentStep(
          "Fix Tests",
          { agent: "claude", prompt: "Fix failures" },
          { localKey: 3 },
        ),
      },
      {
        localKey: 4,
        nodeKey: "end",
        nodeType: WORKFLOW_GRAPH_NODE_TYPE.END,
        label: "Done",
        loopGroupKey: null,
        step: null,
      },
    ],
    edges: [
      {
        localKey: 10,
        sourceNodeKey: "start",
        event: WORKFLOW_NODE_EVENT.COMPLETED,
        targetNodeKey: "test",
      },
      {
        localKey: 11,
        sourceNodeKey: "test",
        event: WORKFLOW_NODE_EVENT.COMPLETED,
        targetNodeKey: "end",
      },
      {
        localKey: 12,
        sourceNodeKey: "test",
        event: WORKFLOW_NODE_EVENT.FAILED,
        targetNodeKey: "fix",
      },
      {
        localKey: 13,
        sourceNodeKey: "fix",
        event: WORKFLOW_NODE_EVENT.COMPLETED,
        targetNodeKey: "test",
      },
    ],
    loopGroups: [
      {
        localKey: 50,
        groupKey: "loop_1",
        label: "Retry Tests",
        iterationLimit: 3,
        entryNodeKey: "test",
      },
    ],
  };
}

describe("LoopGroupNodeHandler", () => {
  it("binds canvas/config components and container flags", () => {
    expect(loopGroupNodeHandler).toBeInstanceOf(LoopGroupNodeHandler);
    expect(loopGroupNodeHandler.type).toBe(WORKFLOW_NODE_TYPE.LOOP_GROUP);
    expect(loopGroupNodeHandler.isContainer).toBe(true);
    expect(loopGroupNodeHandler.canvasComponent).toBe(WorkflowLoopGroupNode);
    expect(loopGroupNodeHandler.configComponent).toBe(LoopGroupConfig);
    expect(loopGroupNodeHandler.canRemove().allowed).toBe(true);
  });

  it("computes empty layout size and container layout configuration", () => {
    const group: WorkflowLoopGroupDraft = {
      localKey: 50,
      groupKey: "loop_1",
      label: "Retry",
      iterationLimit: 3,
      entryNodeKey: "test",
    };

    expect(loopGroupNodeHandler.getLayoutSize(group, {})).toEqual({
      width:
        WORKFLOW_GRAPH_LAYOUT.stepWidth +
        WORKFLOW_GRAPH_LAYOUT.loopPaddingX * 2,
      height:
        WORKFLOW_GRAPH_LAYOUT.loopHeaderHeight +
        WORKFLOW_GRAPH_LAYOUT.loopPaddingTop +
        WORKFLOW_GRAPH_LAYOUT.endHeight +
        WORKFLOW_GRAPH_LAYOUT.loopPaddingBottom,
    });

    expect(loopGroupNodeHandler.getContainerLayoutConfig(group, {})).toEqual({
      direction: GRAPH_LAYOUT_DIRECTION.HORIZONTAL,
      headerHeight: WORKFLOW_GRAPH_LAYOUT.loopHeaderHeight,
      paddingTop: WORKFLOW_GRAPH_LAYOUT.loopPaddingTop,
      paddingX: WORKFLOW_GRAPH_LAYOUT.loopPaddingX,
      paddingBottom: WORKFLOW_GRAPH_LAYOUT.loopPaddingBottom,
      innerHorizontalGap: WORKFLOW_GRAPH_LAYOUT.loopInnerHorizontalGap,
      innerVerticalGap: WORKFLOW_GRAPH_LAYOUT.loopInnerVerticalGap,
      backEdgeMarginBottom: WORKFLOW_GRAPH_LAYOUT.loopBackMarginBottom,
    });
  });

  it("resolves display title with fallbacks to groupKey and Loop Group", () => {
    expect(
      loopGroupNodeHandler.getTitle({
        localKey: 1,
        groupKey: "loop_1",
        label: "  Retry Loop  ",
        iterationLimit: 3,
        entryNodeKey: "test",
      }),
    ).toBe("Retry Loop");

    expect(
      loopGroupNodeHandler.getTitle({
        localKey: 1,
        groupKey: "loop_1",
        label: "   ",
        iterationLimit: 3,
        entryNodeKey: "test",
      }),
    ).toBe("loop_1");

    expect(
      loopGroupNodeHandler.getTitle({
        localKey: 1,
        groupKey: "",
        label: "",
        iterationLimit: 3,
        entryNodeKey: "",
      }),
    ).toBe("Loop Group");
  });

  it("validates loop group limits, entry nodes, loop-back edges, and exits", () => {
    const form = makeLoopForm();
    // Include fix in loop_1 so loop-back edge is inside loop_1
    form.nodes = form.nodes.map((n) =>
      n.nodeKey === "fix" ? { ...n, loopGroupKey: "loop_1" } : n,
    );
    expect(loopGroupNodeHandler.validate(form.loopGroups[0], { form })).toEqual(
      { isValid: true, issues: [] },
    );

    const emptyKey = loopGroupNodeHandler.validate({
      ...form.loopGroups[0],
      groupKey: "",
    });
    expect(emptyKey.isValid).toBe(false);
    expect(emptyKey.issues[0].field).toBe("groupKey");

    const negativeLimit = loopGroupNodeHandler.validate(
      { ...form.loopGroups[0], iterationLimit: -1 },
      { form },
    );
    expect(negativeLimit.isValid).toBe(false);
    expect(negativeLimit.issues[0].message).toContain(
      "Iteration limit cannot be negative",
    );

    const noLoopBack = loopGroupNodeHandler.validate(form.loopGroups[0], {
      form: {
        ...form,
        edges: form.edges.filter((e) => e.localKey !== 13),
      },
    });
    expect(noLoopBack.isValid).toBe(false);
    expect(
      noLoopBack.issues.some((i) => i.message.includes("loop-back edge")),
    ).toBe(true);

    const noExit = loopGroupNodeHandler.validate(form.loopGroups[0], {
      form: {
        ...form,
        edges: form.edges.filter((e) => e.localKey !== 11),
      },
    });
    expect(noExit.isValid).toBe(false);
    expect(noExit.issues.some((i) => i.message.includes("exit edge"))).toBe(
      true,
    );
  });

  it("checks member eligibility, updates membership, and reconciles entryNodeKey", () => {
    const form = makeLoopForm();
    expect(loopGroupNodeHandler.isNodeEligible(form, "loop_1", "fix")).toBe(
      true,
    );
    expect(loopGroupNodeHandler.isNodeEligible(form, "loop_1", "start")).toBe(
      false,
    );
    expect(loopGroupNodeHandler.isNodeEligible(form, "loop_1", "end")).toBe(
      false,
    );

    const startEligibility = loopGroupNodeHandler.checkMemberEligibility({
      containerId: "loop_group:loop_1",
      containerData: form.loopGroups[0],
      candidateNode: {
        id: "node:start",
        type: WORKFLOW_NODE_TYPE.START,
        data: form.nodes[0],
      },
      nodes: [],
      edges: [],
      memberNodeIds: new Set(["node:test"]),
    });
    expect(startEligibility.allowed).toBe(false);

    const endEligibility = loopGroupNodeHandler.checkMemberEligibility({
      containerId: "loop_group:loop_1",
      containerData: form.loopGroups[0],
      candidateNode: {
        id: "node:end",
        type: WORKFLOW_NODE_TYPE.END,
        data: form.nodes[3],
      },
      nodes: [],
      edges: [],
      memberNodeIds: new Set(["node:test"]),
    });
    expect(endEligibility.allowed).toBe(false);

    const otherGroupEligibility = loopGroupNodeHandler.checkMemberEligibility({
      containerId: "loop_group:loop_1",
      containerData: form.loopGroups[0],
      candidateNode: {
        id: "node:fix",
        type: WORKFLOW_NODE_TYPE.STEP,
        parentId: "loop_group:loop_2",
        data: form.nodes[2],
      },
      nodes: [],
      edges: [],
      memberNodeIds: new Set(["node:test"]),
    });
    expect(otherGroupEligibility.allowed).toBe(false);

    const emptyGroupEligibility = loopGroupNodeHandler.checkMemberEligibility({
      containerId: "loop_group:loop_1",
      containerData: form.loopGroups[0],
      candidateNode: {
        id: "node:fix",
        type: WORKFLOW_NODE_TYPE.STEP,
        data: form.nodes[2],
      },
      nodes: [],
      edges: [],
      memberNodeIds: new Set(),
    });
    expect(emptyGroupEligibility.allowed).toBe(true);

    const graphNodes = [
      { id: "node:start", type: WORKFLOW_NODE_TYPE.START, data: form.nodes[0] },
      {
        id: "node:test",
        type: WORKFLOW_NODE_TYPE.STEP,
        parentId: "loop_group:loop_1",
        data: form.nodes[1],
      },
      { id: "node:fix", type: WORKFLOW_NODE_TYPE.STEP, data: form.nodes[2] },
      { id: "node:end", type: WORKFLOW_NODE_TYPE.END, data: form.nodes[3] },
    ];
    const graphEdges = [
      {
        id: "edge:10",
        type: WORKFLOW_EDGE_TYPE.EVENT,
        source: "node:start",
        target: "node:test",
        data: {},
      },
      {
        id: "edge:11",
        type: WORKFLOW_EDGE_TYPE.EVENT,
        source: "node:test",
        target: "node:end",
        data: {},
      },
      {
        id: "edge:12",
        type: WORKFLOW_EDGE_TYPE.EVENT,
        source: "node:test",
        target: "node:fix",
        data: {},
      },
      {
        id: "edge:13",
        type: WORKFLOW_EDGE_TYPE.EVENT,
        source: "node:fix",
        target: "node:test",
        data: {},
      },
    ];

    const adjacentEligible = loopGroupNodeHandler.checkMemberEligibility({
      containerId: "loop_group:loop_1",
      containerData: form.loopGroups[0],
      candidateNode: graphNodes[2],
      nodes: graphNodes,
      edges: graphEdges,
      memberNodeIds: new Set(["node:test"]),
    });
    expect(adjacentEligible.allowed).toBe(true);

    const nonAdjacent = loopGroupNodeHandler.checkMemberEligibility({
      containerId: "loop_group:loop_1",
      containerData: form.loopGroups[0],
      candidateNode: graphNodes[2],
      nodes: graphNodes,
      edges: graphEdges.filter((e) => e.id !== "edge:12" && e.id !== "edge:13"),
      memberNodeIds: new Set(["node:test"]),
    });
    expect(nonAdjacent.allowed).toBe(false);

    const reachesEndOutside = loopGroupNodeHandler.checkMemberEligibility({
      containerId: "loop_group:loop_1",
      containerData: form.loopGroups[0],
      candidateNode: graphNodes[2],
      nodes: graphNodes,
      edges: [
        ...graphEdges,
        {
          id: "edge:14",
          type: WORKFLOW_EDGE_TYPE.EVENT,
          source: "node:fix",
          target: "node:end",
          data: {},
        },
      ],
      memberNodeIds: new Set(["node:test"]),
    });
    expect(reachesEndOutside.allowed).toBe(false);

    const joined = loopGroupNodeHandler.setMembershipInForm(
      form,
      "loop_1",
      "fix",
      true,
    );
    expect(joined.nodes.find((n) => n.nodeKey === "fix")?.loopGroupKey).toBe(
      "loop_1",
    );

    const removedEntry = loopGroupNodeHandler.setMembershipInForm(
      { ...form, ...joined },
      "loop_1",
      "test",
      false,
    );
    expect(removedEntry.loopGroups[0].entryNodeKey).toBe("fix");

    const reconciled = loopGroupNodeHandler.reconcileContainer({
      containerId: "loop_group:loop_1",
      containerData: form.loopGroups[0],
      addedMemberIds: [],
      removedMemberIds: ["test"],
      remainingMemberIds: ["fix"],
    });
    expect(reconciled.entryNodeKey).toBe("fix");
  });

  it("exposes remove action and executes onRemoveLoopGroup", () => {
    const form = makeLoopForm();
    const group = form.loopGroups[0];
    const onRemoveLoopGroup = vi.fn();

    const actions = loopGroupNodeHandler.getActions(group, {
      actions: { onRemoveLoopGroup },
    });
    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({
      id: "remove",
      label: "Remove Loop Group",
      variant: GRAPH_ACTION_VARIANT.DANGER,
      testId: "loop-group-remove-button",
    });

    actions[0].execute(group, { actions: { onRemoveLoopGroup } });
    expect(onRemoveLoopGroup).toHaveBeenCalledWith("loop_1");

    const removed = loopGroupNodeHandler.removeFromForm(form, "loop_1");
    expect(removed.loopGroups).toEqual([]);
    expect(removed.nodes.every((n) => n.loopGroupKey === null)).toBe(true);
  });

  it("builds LoopGroupNodeData and LoopGroupConfig props", () => {
    const form = makeLoopForm();
    const group = form.loopGroups[0];
    const canvasData = loopGroupNodeHandler.buildCanvasData(group, {
      memberCount: 2,
      validationError: "Missing exit edge",
    });
    expect(canvasData).toEqual({
      groupKey: "loop_1",
      label: "Retry Tests",
      iterationLimit: 3,
      entryNodeKey: "test",
      memberCount: 2,
      isValid: false,
      validationError: "Missing exit edge",
    });

    const props = loopGroupNodeHandler.getConfigProps({
      data: group,
      form,
      graphIssues: [
        {
          kind: WORKFLOW_VALIDATION_ERROR_KIND.LOOP_GROUP,
          groupKey: "loop_1",
          message: "Loop error",
        },
      ],
      actions: {},
    });
    expect(props).toMatchObject({
      group,
      nodes: form.nodes,
      edges: form.edges,
      validationError: "Loop error",
    });
  });
});
