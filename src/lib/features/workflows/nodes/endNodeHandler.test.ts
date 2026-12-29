import { describe, expect, it, vi } from "vitest";
import { GRAPH_ACTION_VARIANT } from "$lib/shared/graph";
import EndNodeConfig from "../components/EndNodeConfig.svelte";
import WorkflowEndNode from "../components/WorkflowEndNode.svelte";
import { createFormState } from "../stepSchema.js";
import {
  WORKFLOW_GRAPH_NODE_TYPE,
  WORKFLOW_NODE_EVENT,
  type WorkflowFormState,
  type WorkflowGraphNodeDraft,
} from "../types.js";
import { EndNodeHandler, endNodeHandler } from "./endNodeHandler.js";
import { WORKFLOW_GRAPH_LAYOUT, WORKFLOW_NODE_TYPE } from "./shared.js";

function makeEndDraft(
  overrides: Partial<WorkflowGraphNodeDraft> = {},
): WorkflowGraphNodeDraft {
  return {
    localKey: 2,
    nodeKey: "end",
    nodeType: WORKFLOW_GRAPH_NODE_TYPE.END,
    label: "",
    loopGroupKey: null,
    step: null,
    ...overrides,
  };
}

describe("EndNodeHandler", () => {
  it("binds canvas/config components and terminal capability restrictions", () => {
    expect(endNodeHandler).toBeInstanceOf(EndNodeHandler);
    expect(endNodeHandler.type).toBe(WORKFLOW_NODE_TYPE.END);
    expect(endNodeHandler.canBridgeOnRemove).toBe(false);
    expect(endNodeHandler.canvasComponent).toBe(WorkflowEndNode);
    expect(endNodeHandler.configComponent).toBe(EndNodeConfig);
    expect(endNodeHandler.canRemove().allowed).toBe(true);
    expect(
      endNodeHandler.canJoinContainer({
        nodeId: "node:end",
        data: makeEndDraft(),
        containerId: "loop_group:loop_1",
        containerType: WORKFLOW_NODE_TYPE.LOOP_GROUP,
        containerData: {},
      }).allowed,
    ).toBe(false);

    const addOpts = endNodeHandler.getAddOptions({
      nodeId: "node:end",
      data: makeEndDraft(),
      outgoingEdges: [],
    });
    expect(addOpts.canAddOutgoing).toBe(false);
    expect(addOpts.allowedTriggers).toEqual([]);
  });

  it("computes layout size from default and custom layout configurations", () => {
    const draft = makeEndDraft();
    expect(endNodeHandler.getLayoutSize(draft, {})).toEqual({
      width: WORKFLOW_GRAPH_LAYOUT.endWidth,
      height: WORKFLOW_GRAPH_LAYOUT.endHeight,
    });
    expect(
      endNodeHandler.getLayoutSize(draft, {
        layout: {
          ...WORKFLOW_GRAPH_LAYOUT,
          endWidth: 300,
          endHeight: 96,
        },
      }),
    ).toEqual({
      width: 300,
      height: 96,
    });
  });

  it("resolves canvas and drawer display titles with fallbacks", () => {
    expect(endNodeHandler.getTitle(makeEndDraft({ label: "" }))).toBe("End");
    expect(endNodeHandler.getDrawerTitle(makeEndDraft({ label: "" }))).toBe(
      "End Node",
    );
    expect(
      endNodeHandler.getTitle(makeEndDraft({ label: "  No Changes  " })),
    ).toBe("No Changes");
    expect(
      endNodeHandler.getDrawerTitle(makeEndDraft({ label: "  No Changes  " })),
    ).toBe("No Changes");
  });

  it("validates nodeKey and loopGroupKey exclusion", () => {
    expect(endNodeHandler.validate(makeEndDraft())).toEqual({
      isValid: true,
      issues: [],
    });

    const missingKey = endNodeHandler.validate(makeEndDraft({ nodeKey: "" }));
    expect(missingKey.isValid).toBe(false);
    expect(missingKey.issues[0]).toMatchObject({
      field: "nodeKey",
      message: "End node key cannot be empty.",
    });

    const inLoop = endNodeHandler.validate(
      makeEndDraft({ label: "Finish", loopGroupKey: "loop_1" }),
    );
    expect(inLoop.isValid).toBe(false);
    expect(inLoop.issues[0]).toMatchObject({
      field: "loopGroupKey",
      message: "End node 'Finish' cannot belong to a loop group.",
    });
  });

  it("exposes remove danger action and executes removal callback", () => {
    const draft = makeEndDraft({ nodeKey: "end_2" });
    const onRemoveNode = vi.fn();
    const actions = endNodeHandler.getActions(draft, {
      actions: { onRemoveNode },
    });

    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({
      id: "remove",
      label: "Remove End Node",
      variant: GRAPH_ACTION_VARIANT.DANGER,
      testId: "remove-end-node-button",
    });

    actions[0].execute(draft, { actions: { onRemoveNode } });
    expect(onRemoveNode).toHaveBeenCalledWith("end_2");
  });

  it("updates label and removes end node without bridging edges", () => {
    const form: WorkflowFormState = createFormState(null, 0);
    form.nodes = endNodeHandler.updateLabelInForm(form, "end", "Done");
    expect(form.nodes.find((n) => n.nodeKey === "end")?.label).toBe("Done");

    expect(endNodeHandler.updateData(makeEndDraft(), "Shipped").label).toBe(
      "Shipped",
    );
    expect(
      endNodeHandler.updateData(makeEndDraft(), { label: "Merged" }).label,
    ).toBe("Merged");

    const removed = endNodeHandler.removeFromForm(form, "end");
    expect(removed.nodes.map((n) => n.nodeKey)).toEqual(["start"]);
    expect(removed.edges).toEqual([]);

    const canvasData = endNodeHandler.buildCanvasData(
      makeEndDraft({ label: "Done" }),
      {
        incomingCount: 2,
        validationError: null,
      },
    );
    expect(canvasData).toEqual({
      nodeKey: "end",
      label: "Done",
      incomingCount: 2,
      isValid: true,
      validationError: null,
    });

    const props = endNodeHandler.getConfigProps({
      data: makeEndDraft(),
      form: {
        ...form,
        edges: [
          {
            localKey: 5,
            sourceNodeKey: "start",
            event: WORKFLOW_NODE_EVENT.COMPLETED,
            targetNodeKey: "end",
          },
        ],
      },
      actions: {},
    });
    expect(props).toMatchObject({
      nodes: form.nodes,
    });
  });
});
