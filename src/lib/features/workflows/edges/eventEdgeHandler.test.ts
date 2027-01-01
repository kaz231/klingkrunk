import { Position } from "@xyflow/svelte";
import { describe, expect, it, vi } from "vitest";
import { GRAPH_ACTION_VARIANT } from "$lib/shared/graph";
import EdgeConfig from "../components/EdgeConfig.svelte";
import * as workflowEdgeHighlight from "../components/workflowEdgeHighlight.js";
import * as workflowEdgePath from "../components/workflowEdgePath.js";
import WorkflowEventEdge from "../components/WorkflowEventEdge.svelte";
import {
  WORKFLOW_EDGE_TYPE,
  WORKFLOW_HANDLE,
  WORKFLOW_NODE_TYPE,
} from "../nodes/shared.js";
import {
  createFormState,
  makeAiAgentStep,
  makeScriptStep,
} from "../stepSchema.js";
import {
  WORKFLOW_GRAPH_NODE_TYPE,
  WORKFLOW_NODE_EVENT,
  type WorkflowFormState,
  type WorkflowGraphEdgeDraft,
  type WorkflowNodeEvent,
} from "../types.js";
import {
  EventEdgeHandler,
  eventEdgeHandler,
  EventEdgeService,
  eventEdgeService,
  type WorkflowEventEdgeData,
} from "./index.js";

function makeEdgeDraft(
  overrides: Partial<WorkflowGraphEdgeDraft> = {},
): WorkflowGraphEdgeDraft {
  return {
    localKey: 10,
    sourceNodeKey: "start",
    event: WORKFLOW_NODE_EVENT.COMPLETED,
    targetNodeKey: "end",
    ...overrides,
  };
}

function makeEdgeData(
  overrides: Partial<WorkflowEventEdgeData> = {},
): WorkflowEventEdgeData {
  return {
    localKey: 10,
    sourceNodeKey: "start",
    targetNodeKey: "step_1",
    event: WORKFLOW_NODE_EVENT.COMPLETED,
    eventLabel: "Completed",
    isLoopBack: false,
    isExit: false,
    isValid: true,
    parallelIndex: 0,
    parallelCount: 1,
    sourceSlotIndex: 0,
    sourceSlotCount: 1,
    sourceOffset: 0,
    targetSlotIndex: 0,
    targetSlotCount: 1,
    targetOffset: 0,
    stepPosition: 0.5,
    labelOffsetX: 0,
    labelOffsetY: 0,
    loopBackClearance: 0,
    loopBackLaneIndex: 0,
    loopSkipArcHeight: 0,
    ...overrides,
  };
}

describe("EventEdgeHandler", () => {
  it("binds canvas/config components, metadata, capabilities, and layout hints", () => {
    expect(eventEdgeHandler).toBeInstanceOf(EventEdgeHandler);
    expect(eventEdgeHandler).toBeInstanceOf(EventEdgeService);
    expect(eventEdgeService).toBeInstanceOf(EventEdgeService);
    expect(eventEdgeHandler.type).toBe(WORKFLOW_EDGE_TYPE.EVENT);
    expect(eventEdgeHandler.allowParallel).toBe(true);
    expect(eventEdgeHandler.metadata).toMatchObject({
      label: "Event Transition",
      category: "flow",
      badge: "Event",
    });
    expect(eventEdgeHandler.canvasComponent).toBe(WorkflowEventEdge);
    expect(eventEdgeHandler.configComponent).toBe(EdgeConfig);

    expect(
      eventEdgeHandler.canConnect({
        sourceId: "node:end",
        sourceType: WORKFLOW_NODE_TYPE.END,
        sourceData: { nodeType: WORKFLOW_GRAPH_NODE_TYPE.END },
        targetId: "node:step_1",
        targetType: WORKFLOW_NODE_TYPE.STEP,
        targetData: { nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT },
        edgeData: makeEdgeDraft(),
      }).allowed,
    ).toBe(false);

    expect(
      eventEdgeHandler.canConnect({
        sourceId: "node:step_1",
        sourceType: WORKFLOW_NODE_TYPE.STEP,
        sourceData: { nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT },
        targetId: "node:start",
        targetType: WORKFLOW_NODE_TYPE.START,
        targetData: { nodeType: WORKFLOW_GRAPH_NODE_TYPE.START },
        edgeData: makeEdgeDraft(),
      }).allowed,
    ).toBe(false);

    expect(
      eventEdgeHandler.canConnect({
        sourceId: "node:start",
        sourceType: WORKFLOW_NODE_TYPE.START,
        sourceData: { nodeType: WORKFLOW_GRAPH_NODE_TYPE.START },
        targetId: "node:step_1",
        targetType: WORKFLOW_NODE_TYPE.STEP,
        targetData: { nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT },
        edgeData: makeEdgeDraft({ event: WORKFLOW_NODE_EVENT.FAILED }),
      }).allowed,
    ).toBe(false);

    expect(
      eventEdgeHandler.canConnect({
        sourceId: "node:ai",
        sourceType: WORKFLOW_NODE_TYPE.STEP,
        sourceData: { nodeType: WORKFLOW_GRAPH_NODE_TYPE.AI_AGENT },
        targetId: "node:script",
        targetType: WORKFLOW_NODE_TYPE.STEP,
        targetData: { nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT },
        edgeData: makeEdgeDraft({ event: WORKFLOW_NODE_EVENT.CODE_MODIFIED }),
      }).allowed,
    ).toBe(true);

    expect(
      eventEdgeHandler.isEquivalent(
        makeEdgeDraft({ localKey: 1, sourceNodeKey: "a", targetNodeKey: "b" }),
        makeEdgeDraft({ localKey: 99, sourceNodeKey: "a", targetNodeKey: "b" }),
      ),
    ).toBe(true);
    expect(
      eventEdgeHandler.isEquivalent(
        makeEdgeDraft({ event: WORKFLOW_NODE_EVENT.COMPLETED }),
        makeEdgeDraft({ event: WORKFLOW_NODE_EVENT.FAILED }),
      ),
    ).toBe(false);

    expect(
      eventEdgeHandler.getLayoutHints({
        edgeId: "edge:1",
        sourceId: "node:start",
        targetId: "node:step_1",
        sourceParentId: null,
        targetParentId: null,
        isBackEdge: false,
        data: makeEdgeDraft(),
      }),
    ).toEqual({
      sourceHandle: WORKFLOW_HANDLE.BOTTOM,
      targetHandle: WORKFLOW_HANDLE.TOP,
      participateInLayout: true,
      isBackEdge: false,
      isInternalContainerEdge: false,
      isContainerExitEdge: false,
    });

    expect(
      eventEdgeHandler.getLayoutHints({
        edgeId: "edge:2",
        sourceId: "node:step_1",
        targetId: "node:step_2",
        sourceParentId: "loop_group:loop_1",
        targetParentId: "loop_group:loop_1",
        isBackEdge: false,
        data: makeEdgeDraft(),
      }),
    ).toEqual({
      sourceHandle: WORKFLOW_HANDLE.RIGHT,
      targetHandle: WORKFLOW_HANDLE.LEFT,
      participateInLayout: true,
      isBackEdge: false,
      isInternalContainerEdge: true,
      isContainerExitEdge: false,
    });

    expect(
      eventEdgeHandler.getLayoutHints({
        edgeId: "edge:3",
        sourceId: "node:step_2",
        targetId: "node:step_1",
        sourceParentId: "loop_group:loop_1",
        targetParentId: "loop_group:loop_1",
        isBackEdge: true,
        data: makeEdgeDraft(),
      }),
    ).toEqual({
      sourceHandle: WORKFLOW_HANDLE.RIGHT,
      targetHandle: WORKFLOW_HANDLE.LEFT,
      participateInLayout: false,
      isBackEdge: true,
      isInternalContainerEdge: false,
      isContainerExitEdge: false,
    });

    expect(
      eventEdgeHandler.getLayoutHints({
        edgeId: "edge:4",
        sourceId: "node:step_1",
        targetId: "node:end",
        sourceParentId: "loop_group:loop_1",
        targetParentId: null,
        isBackEdge: false,
        data: makeEdgeDraft(),
      }),
    ).toEqual({
      sourceHandle: WORKFLOW_HANDLE.BOTTOM,
      targetHandle: WORKFLOW_HANDLE.TOP,
      participateInLayout: true,
      isBackEdge: false,
      isInternalContainerEdge: false,
      isContainerExitEdge: true,
    });
  });

  it("delegates path routing to computeWorkflowEdgePath", () => {
    const spy = vi.spyOn(workflowEdgePath, "computeWorkflowEdgePath");
    const loopData = makeEdgeData({
      isLoopBack: true,
      loopBackClearance: 80,
      loopBackLaneIndex: 0,
    });

    const routed = eventEdgeHandler.routePath({
      sourceX: 832,
      sourceY: 120,
      targetX: 44,
      targetY: 120,
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      data: loopData,
    });

    expect(spy).toHaveBeenCalledWith({
      sourceX: 832,
      sourceY: 120,
      targetX: 44,
      targetY: 120,
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      data: loopData,
    });
    expect(routed.path).toMatch(/^M ?832[, ]120/);
    expect(Number.isFinite(routed.labelX)).toBe(true);
    expect(Number.isFinite(routed.labelY)).toBe(true);
    spy.mockRestore();
  });

  it("resolves highlight state via resolveWorkflowEdgeHighlight", () => {
    const spy = vi.spyOn(workflowEdgeHighlight, "resolveWorkflowEdgeHighlight");

    expect(
      eventEdgeHandler.getHighlightState({
        edgeId: "edge:1",
        sourceId: "node:start",
        targetId: "node:step_1",
        selectedId: "edge:1",
      }),
    ).toEqual({
      isSelected: true,
      isIncoming: false,
      isHovered: false,
      isHighlighted: true,
    });

    expect(spy).toHaveBeenCalledWith({
      edgeId: "edge:1",
      sourceId: "node:start",
      targetId: "node:step_1",
      selectedNodeId: "edge:1",
      hoveredNodeIds: undefined,
      hoveredEdgeIds: undefined,
    });

    expect(
      eventEdgeHandler.getHighlightState({
        edgeId: "edge:1",
        sourceId: "node:start",
        targetId: "node:step_1",
        selectedId: "node:step_1",
      }),
    ).toEqual({
      isSelected: false,
      isIncoming: true,
      isHovered: false,
      isHighlighted: true,
    });

    expect(
      eventEdgeHandler.getHighlightState({
        edgeId: "edge:1",
        sourceId: "node:start",
        targetId: "node:step_1",
        selectedId: null,
        hoveredNodeIds: new Set(["node:start"]),
        hoveredEdgeIds: new Set(),
      }),
    ).toEqual({
      isSelected: false,
      isIncoming: false,
      isHovered: true,
      isHighlighted: true,
    });

    expect(
      eventEdgeHandler.getHighlightState({
        edgeId: "edge:1",
        sourceId: "node:start",
        targetId: "node:step_1",
        selectedId: null,
        hoveredNodeIds: new Set(),
        hoveredEdgeIds: new Set(["edge:other"]),
      }),
    ).toEqual({
      isSelected: false,
      isIncoming: false,
      isHovered: false,
      isHighlighted: false,
    });

    spy.mockRestore();
  });

  it("formats event labels, loop-back/exit markers, and drawer titles", () => {
    expect(eventEdgeHandler.getEventLabel(WORKFLOW_NODE_EVENT.MERGED)).toBe(
      "PR Merged",
    );
    expect(
      eventEdgeHandler.getEventLabel(
        makeEdgeData({ event: WORKFLOW_NODE_EVENT.FAILED, eventLabel: "" }),
      ),
    ).toBe("Failed");
    expect(
      eventEdgeHandler.getEventLabel(
        makeEdgeData({ eventLabel: "Custom Label" }),
      ),
    ).toBe("Custom Label");
    expect(eventEdgeHandler.getEventLabel(null)).toBe("");

    const normal = makeEdgeData({ event: WORKFLOW_NODE_EVENT.CODE_MODIFIED });
    expect(eventEdgeHandler.formatLabel({ ...normal, eventLabel: "" })).toBe(
      "Code Modified",
    );
    expect(eventEdgeHandler.getTitle({ ...normal, eventLabel: "" })).toBe(
      "Code Modified",
    );

    const loopBack = makeEdgeData({
      event: WORKFLOW_NODE_EVENT.FAILED,
      eventLabel: "Failed",
      isLoopBack: true,
    });
    expect(eventEdgeHandler.formatLabel(loopBack)).toBe("↺ Failed");
    expect(eventEdgeHandler.getTitle(loopBack)).toBe("↺ Failed");

    const exit = makeEdgeData({
      event: WORKFLOW_NODE_EVENT.COMPLETED,
      eventLabel: "Completed",
      isExit: true,
    });
    expect(eventEdgeHandler.formatLabel(exit)).toBe("↪ Completed");
    expect(eventEdgeHandler.formatLabel(null)).toBe("");

    expect(eventEdgeHandler.getDrawerTitle(exit)).toBe("Edge · Completed");
    expect(
      eventEdgeHandler.getDrawerTitle(
        makeEdgeDraft({ event: WORKFLOW_NODE_EVENT.PR_CONFLICT }),
      ),
    ).toBe("Edge · PR Conflict");
    expect(
      eventEdgeHandler.getDrawerTitle({
        ...makeEdgeDraft({ event: "" as WorkflowNodeEvent }),
      }),
    ).toBe("Edge");
  });

  it("validates standalone and form-scoped edges", () => {
    expect(eventEdgeHandler.validate(makeEdgeDraft())).toEqual({
      isValid: true,
      issues: [],
    });

    const missingEndpoints = eventEdgeHandler.validate(
      makeEdgeDraft({
        sourceNodeKey: " ",
        targetNodeKey: "",
        event: "unknown_event" as WorkflowNodeEvent,
      }),
    );
    expect(missingEndpoints.isValid).toBe(false);
    expect(missingEndpoints.issues.map((i) => i.field)).toEqual([
      "sourceNodeKey",
      "targetNodeKey",
      "event",
    ]);

    const form = createFormState(null, 0);
    form.nodes.push({
      localKey: 20,
      nodeKey: "step_1",
      nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
      label: "Run Tests",
      loopGroupKey: null,
      step: makeScriptStep("Run Tests", "pnpm test", { localKey: 20 }),
    });
    const validFormEdge = form.edges[0];
    expect(eventEdgeHandler.validate(validFormEdge, { form })).toEqual({
      isValid: true,
      issues: [],
    });

    const unknownNodes = eventEdgeHandler.validate(
      makeEdgeDraft({
        localKey: 99,
        sourceNodeKey: "missing_src",
        targetNodeKey: "missing_tgt",
      }),
      { form },
    );
    expect(unknownNodes.isValid).toBe(false);
    expect(unknownNodes.issues.map((i) => i.field)).toEqual([
      "sourceNodeKey",
      "targetNodeKey",
    ]);

    const fromEnd = eventEdgeHandler.validate(
      makeEdgeDraft({
        localKey: 99,
        sourceNodeKey: "end",
        targetNodeKey: "step_1",
      }),
      { form },
    );
    expect(fromEnd.isValid).toBe(false);
    expect(fromEnd.issues[0]).toMatchObject({
      field: "sourceNodeKey",
      message: "End node 'end' cannot have outgoing edges.",
    });

    const toStart = eventEdgeHandler.validate(
      makeEdgeDraft({
        localKey: 99,
        sourceNodeKey: "step_1",
        targetNodeKey: "start",
      }),
      { form },
    );
    expect(toStart.isValid).toBe(false);
    expect(toStart.issues[0]).toMatchObject({
      field: "targetNodeKey",
      message: "Start node 'start' cannot accept incoming edges.",
    });

    const unsupportedEvent = eventEdgeHandler.validate(
      makeEdgeDraft({
        localKey: 99,
        sourceNodeKey: "start",
        event: WORKFLOW_NODE_EVENT.FAILED,
        targetNodeKey: "end",
      }),
      { form },
    );
    expect(unsupportedEvent.isValid).toBe(false);
    expect(unsupportedEvent.issues[0]).toMatchObject({
      field: "event",
    });

    const duplicate = eventEdgeHandler.validate(
      makeEdgeDraft({
        localKey: 999,
        sourceNodeKey: validFormEdge.sourceNodeKey,
        event: validFormEdge.event,
        targetNodeKey: validFormEdge.targetNodeKey,
      }),
      { form },
    );
    expect(duplicate.isValid).toBe(false);
    expect(duplicate.issues[0]).toMatchObject({
      field: "targetNodeKey",
    });
  });

  it("supports edge creation, updates, actions, config props, and removal planning", () => {
    const created = eventEdgeHandler.createDefaultData(
      {},
      {
        localKey: 42,
        sourceNodeKey: "start",
        event: WORKFLOW_NODE_EVENT.COMPLETED,
        targetNodeKey: "step_1",
      },
    );
    expect(created).toEqual({
      localKey: 42,
      sourceNodeKey: "start",
      event: WORKFLOW_NODE_EVENT.COMPLETED,
      targetNodeKey: "step_1",
    });

    const updated = eventEdgeHandler.updateData(
      makeEdgeData({ localKey: 42, event: WORKFLOW_NODE_EVENT.COMPLETED }),
      {
        event: WORKFLOW_NODE_EVENT.FAILED,
        targetNodeKey: "end_fail",
      },
    );
    expect(updated).toMatchObject({
      localKey: 42,
      event: WORKFLOW_NODE_EVENT.FAILED,
      eventLabel: "Failed",
      targetNodeKey: "end_fail",
    });
    expect(eventEdgeHandler.updateData(updated, null)).toBe(updated);

    const form: WorkflowFormState = {
      name: "Edge Mutations",
      isDefault: false,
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
          nodeKey: "step_1",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.AI_AGENT,
          label: "Implement",
          loopGroupKey: null,
          step: makeAiAgentStep(
            "Implement",
            { agent: "claude", prompt: "Implement" },
            { localKey: 2 },
          ),
        },
        {
          localKey: 3,
          nodeKey: "step_2",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
          label: "Only Branch",
          loopGroupKey: "loop_1",
          step: makeScriptStep("Only Branch", "pnpm test", { localKey: 3 }),
        },
        {
          localKey: 4,
          nodeKey: "shared_end",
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
          targetNodeKey: "step_1",
        },
        {
          localKey: 11,
          sourceNodeKey: "step_1",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "shared_end",
        },
      ],
      loopGroups: [
        {
          localKey: 50,
          groupKey: "loop_1",
          label: "Retry",
          iterationLimit: 3,
          entryNodeKey: "step_2",
        },
      ],
    };

    form.edges = eventEdgeHandler.addToForm(
      form,
      "step_1",
      WORKFLOW_NODE_EVENT.FAILED,
      "step_2",
    );
    expect(form.edges).toHaveLength(3);
    const branchEdge = form.edges[2];

    // Duplicate triple is ignored
    expect(
      eventEdgeHandler.addToForm(
        form,
        "step_1",
        WORKFLOW_NODE_EVENT.FAILED,
        "step_2",
      ),
    ).toBe(form.edges);

    form.edges = eventEdgeHandler.updateInForm(form, branchEdge.localKey, {
      event: WORKFLOW_NODE_EVENT.CODE_MODIFIED,
    });
    const updatedBranchEdge = form.edges.find(
      (e) => e.localKey === branchEdge.localKey,
    );
    expect(updatedBranchEdge).toEqual({
      localKey: branchEdge.localKey,
      sourceNodeKey: "step_1",
      event: WORKFLOW_NODE_EVENT.CODE_MODIFIED,
      targetNodeKey: "step_2",
    });
    expect("eventLabel" in (updatedBranchEdge ?? {})).toBe(false);

    // Connect step_2 -> shared_end as well; removing branchEdge must prune step_2 + emptied loop_1 but keep shared_end
    form.edges = eventEdgeHandler.addToForm(
      form,
      "step_2",
      WORKFLOW_NODE_EVENT.COMPLETED,
      "shared_end",
    );
    const missingPlan = eventEdgeHandler.planRemovalFromForm(form, 99999);
    expect(missingPlan.edge).toBeNull();

    const plan = eventEdgeHandler.planRemovalFromForm(
      form,
      branchEdge.localKey,
    );
    expect(plan.edge?.localKey).toBe(branchEdge.localKey);
    expect(plan.removedNodes.map((n) => n.nodeKey)).toEqual(["step_2"]);

    const removed = eventEdgeHandler.removeFromForm(form, branchEdge.localKey);
    expect(removed.nodes.map((n) => n.nodeKey)).toEqual([
      "start",
      "step_1",
      "shared_end",
    ]);
    expect(removed.loopGroups).toEqual([]);
    expect(removed.edges).toHaveLength(2);

    // Actions and config props wiring
    const onUpdateEdge = vi.fn();
    const onRemoveEdge = vi.fn();
    const actions = eventEdgeHandler.getActions(branchEdge, {
      actions: { onRemoveEdge },
    });
    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({
      id: "delete-edge",
      label: "Delete",
      variant: GRAPH_ACTION_VARIANT.DANGER,
      testId: "workflow-edge-delete-action",
    });
    actions[0].execute(branchEdge, { actions: { onRemoveEdge } });
    expect(onRemoveEdge).toHaveBeenCalledWith(branchEdge.localKey);

    const configProps = eventEdgeHandler.getConfigProps({
      data: branchEdge,
      form,
      actions: { onUpdateEdge, onRemoveEdge },
    }) as {
      edge: WorkflowGraphEdgeDraft;
      nodes: unknown[];
      onUpdateEdge: (patch: { event?: WorkflowNodeEvent }) => void;
      onRemoveEdge: () => void;
    };
    expect(configProps.edge).toBe(branchEdge);
    expect(configProps.nodes).toBe(form.nodes);
    configProps.onUpdateEdge({ event: WORKFLOW_NODE_EVENT.COMPLETED });
    expect(onUpdateEdge).toHaveBeenCalledWith(branchEdge.localKey, {
      event: WORKFLOW_NODE_EVENT.COMPLETED,
    });
    configProps.onRemoveEdge();
    expect(onRemoveEdge).toHaveBeenCalledTimes(2);

    expect(
      eventEdgeHandler.getCanvasClass({
        event: WORKFLOW_NODE_EVENT.FAILED,
        isLoopBack: true,
        isExit: false,
        isValid: false,
      }),
    ).toBe(
      "workflow-edge workflow-edge--failed workflow-edge--loop-back workflow-edge--invalid",
    );
  });
});
