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
});
