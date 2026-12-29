import { describe, expect, it, vi } from "vitest";
import { createFormState } from "../stepSchema.js";
import { WORKFLOW_NODE_EVENT } from "../types.js";
import {
  ADD_BRANCH_MODE,
  edgeCanvasId,
  loopGroupCanvasId,
  resolveSelectedNode,
} from "../workflowGraph.js";
import { createWorkflowGraphActions } from "./workflowGraphActions.js";

describe("createWorkflowGraphActions", () => {
  it("coordinates node, loop group, and edge mutations with selection updates", () => {
    const form = createFormState(null, 0);
    let selectedNodeId: string | null = null;
    const clearAddDialog = vi.fn();

    const actions = createWorkflowGraphActions({
      getForm: () => form,
      getStepContext: () => ({}),
      getSelectedNode: () => resolveSelectedNode(form, selectedNodeId),
      setSelectedNodeId: (id) => {
        selectedNodeId = id;
      },
      clearAddDialog,
    });

    actions.confirmAddNode({
      sourceNodeKey: "start",
      event: WORKFLOW_NODE_EVENT.COMPLETED,
      option: { kind: "step", stepType: "script" },
      branchMode: ADD_BRANCH_MODE.INSERT,
    });
    expect(clearAddDialog).toHaveBeenCalledTimes(1);
    expect(selectedNodeId).toBe("node:step_1");

    actions.updateStep("step_1", { command: "pnpm test", label: "Test" });
    expect(form.nodes.find((n) => n.nodeKey === "step_1")?.label).toBe("Test");

    actions.createLoopGroupFromCanvas();
    expect(form.loopGroups).toHaveLength(1);
    const groupKey = form.loopGroups[0].groupKey;
    expect(selectedNodeId).toBe(loopGroupCanvasId(groupKey));

    actions.assignLoopGroup("step_1", null);
    expect(form.nodes.find((n) => n.nodeKey === "step_1")?.loopGroupKey).toBe(
      null,
    );
    actions.assignLoopGroup("step_1", groupKey);
    expect(form.nodes.find((n) => n.nodeKey === "step_1")?.loopGroupKey).toBe(
      groupKey,
    );

    actions.addEdge("step_1", WORKFLOW_NODE_EVENT.FAILED, "step_1");
    const addedEdge = form.edges.find(
      (e) =>
        e.sourceNodeKey === "step_1" && e.event === WORKFLOW_NODE_EVENT.FAILED,
    )!;
    selectedNodeId = edgeCanvasId(addedEdge.localKey);
    actions.removeEdge(addedEdge.localKey);
    expect(selectedNodeId).toBeNull();

    actions.removeLoopGroup(groupKey);
    expect(form.loopGroups).toHaveLength(0);
  });

  it("removes edge and unshared downstream nodes while keeping shared nodes and clearing stale selection", () => {
    const form = createFormState(null, 0);
    let selectedNodeId: string | null = null;
    const actions = createWorkflowGraphActions({
      getForm: () => form,
      getStepContext: () => ({}),
      getSelectedNode: () => resolveSelectedNode(form, selectedNodeId),
      setSelectedNodeId: (id) => {
        selectedNodeId = id;
      },
      clearAddDialog: vi.fn(),
    });

    // start -> step_1 (ai_agent) -> end
    actions.confirmAddNode({
      sourceNodeKey: "start",
      event: WORKFLOW_NODE_EVENT.COMPLETED,
      option: { kind: "step", stepType: "ai_agent" },
      branchMode: ADD_BRANCH_MODE.INSERT,
    });
    // step_1 --failed--> step_2 (unshared) -> step_3 (shared target)
    actions.confirmAddNode({
      sourceNodeKey: "step_1",
      event: WORKFLOW_NODE_EVENT.FAILED,
      option: { kind: "step", stepType: "script" },
      branchMode: ADD_BRANCH_MODE.PARALLEL,
    });
    // step_1 --code_modified--> step_3 (shared)
    actions.confirmAddNode({
      sourceNodeKey: "step_1",
      event: WORKFLOW_NODE_EVENT.CODE_MODIFIED,
      option: { kind: "step", stepType: "script" },
      branchMode: ADD_BRANCH_MODE.PARALLEL,
    });
    // step_2 --completed--> step_3
    actions.addEdge("step_2", WORKFLOW_NODE_EVENT.COMPLETED, "step_3");

    // Select the unshared downstream node step_2 before deleting step_1 --failed--> step_2
    selectedNodeId = "node:step_2";
    const failedEdge = form.edges.find(
      (e) =>
        e.sourceNodeKey === "step_1" && e.event === WORKFLOW_NODE_EVENT.FAILED,
    )!;
    actions.removeEdge(failedEdge.localKey);

    expect(form.nodes.map((n) => n.nodeKey)).toEqual([
      "start",
      "end",
      "step_1",
      "step_3",
    ]);
    expect(form.edges.some((e) => e.localKey === failedEdge.localKey)).toBe(
      false,
    );
    expect(form.edges.some((e) => e.sourceNodeKey === "step_2")).toBe(false);
    expect(selectedNodeId).toBeNull();

    // If a shared node was selected and another path still reaches it, keep both node and selection
    selectedNodeId = "node:step_3";
    actions.addEdge("step_1", WORKFLOW_NODE_EVENT.NOT_MODIFIED, "step_3");
    const altEdge = form.edges.find(
      (e) =>
        e.sourceNodeKey === "step_1" &&
        e.event === WORKFLOW_NODE_EVENT.NOT_MODIFIED,
    )!;
    actions.removeEdge(altEdge.localKey);
    expect(form.nodes.some((n) => n.nodeKey === "step_3")).toBe(true);
    expect(selectedNodeId).toBe("node:step_3");
  });
});
