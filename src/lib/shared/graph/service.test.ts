import { Position } from "@xyflow/svelte";
import { describe, expect, it, vi } from "vitest";
import {
  allowGraphCapability,
  createGraphRegistry,
  createGraphService,
  createGraphValidationResult,
  denyGraphCapability,
  GRAPH_ACTION_VARIANT,
  GRAPH_ADD_BRANCH_MODE,
  GRAPH_ADD_OPTION_KIND,
  GRAPH_ELEMENT_KIND,
  GRAPH_HANDLE_POSITION,
  GRAPH_LAYOUT_DIRECTION,
  GRAPH_SERVICE_ERROR_CODE,
  GRAPH_VALIDATION_SEVERITY,
  GraphElementId,
  GraphService,
  resolveDefaultEdgeHighlight,
  type GraphCanvasComponent,
  type GraphEdgeHandler,
  type GraphInput,
  type GraphNodeHandler,
} from "./index.js";

function mockComponent(name: string): GraphCanvasComponent {
  return (() => ({ name })) as unknown as GraphCanvasComponent;
}

interface MockNodeData {
  label: string;
  compact?: boolean;
  entryId?: string;
}

interface MockEdgeData {
  trigger: string;
}

interface MockContext {
  scale: number;
  readOnlyActions?: boolean;
}

function createMockHandlers(onAction = vi.fn()) {
  const anchorCanvas = mockComponent("AnchorNode");
  const anchorConfig = mockComponent("AnchorConfig");
  const taskCanvas = mockComponent("TaskNode");
  const taskConfig = mockComponent("TaskConfig");
  const terminalCanvas = mockComponent("TerminalNode");
  const groupCanvas = mockComponent("GroupNode");
  const transitionCanvas = mockComponent("TransitionEdge");
  const transitionConfig = mockComponent("TransitionConfig");
  const auxiliaryCanvas = mockComponent("AuxiliaryEdge");

  const anchorHandler: GraphNodeHandler<MockNodeData, MockContext> = {
    type: "anchor",
    isRoot: true,
    canBeOrphaned: false,
    metadata: { label: "Anchor", category: "flow" },
    getTitle: (data) => data.label.trim() || "Anchor Root",
    getLayoutSize: (_data, ctx) => ({
      width: 240 * ctx.scale,
      height: 80 * ctx.scale,
    }),
    validate: (data) =>
      data.label.trim()
        ? createGraphValidationResult()
        : createGraphValidationResult([
            { message: "Anchor label required", field: "label" },
          ]),
    getActions: () => [],
    canRemove: () => denyGraphCapability("Root anchor cannot be removed."),
    canAcceptIncoming: () =>
      denyGraphCapability("Root anchor cannot accept incoming edges."),
    canJoinContainer: () =>
      denyGraphCapability("Root anchor cannot join a container."),
    getAddOptions: () => ({
      canAddOutgoing: true,
      defaultTriggerId: "success",
      allowedTriggers: [
        {
          id: "success",
          edgeType: "transition",
          label: "Success",
          edgeData: { trigger: "success" },
        },
      ],
    }),
    canvasComponent: anchorCanvas,
    configComponent: anchorConfig,
  };

  const taskHandler: GraphNodeHandler<MockNodeData, MockContext> = {
    type: "task",
    metadata: { label: "Task", category: "work" },
    getTitle: (data) => data.label.trim() || "Untitled Task",
    getLayoutSize: (data, ctx) => ({
      width: 300 * ctx.scale,
      height: (data.compact ? 60 : 100) * ctx.scale,
    }),
    validate: (data) => {
      if (!data.label.trim()) {
        return createGraphValidationResult([
          { message: "Task label is required", field: "label" },
        ]);
      }
      if (data.compact) {
        return createGraphValidationResult([
          {
            message: "Compact mode hides details",
            severity: GRAPH_VALIDATION_SEVERITY.WARNING,
          },
        ]);
      }
      return createGraphValidationResult();
    },
    getActions: (data, ctx) => [
      {
        id: "rename",
        label: `Rename ${data.label}`,
        variant: GRAPH_ACTION_VARIANT.DEFAULT,
        disabled: ctx.readOnlyActions,
        execute: onAction,
      },
    ],
    createDefaultData: () => ({ label: "New Task" }),
    getCreateOptions: () => [
      {
        id: "task-default",
        label: "Task Node",
        description: "Creates a task node",
        category: "work",
        defaultData: { label: "Created Task" },
      },
    ],
    getAddOptions: () => ({
      canAddOutgoing: true,
      defaultTriggerId: "success",
      allowedTriggers: [
        {
          id: "success",
          edgeType: "transition",
          label: "Success",
          edgeData: { trigger: "success" },
        },
        {
          id: "failure",
          edgeType: "transition",
          label: "Failure",
          edgeData: { trigger: "failure" },
        },
      ],
    }),
    canvasComponent: taskCanvas,
    configComponent: taskConfig,
  };

  const terminalHandler: GraphNodeHandler<MockNodeData, MockContext> = {
    type: "terminal",
    canBridgeOnRemove: false,
    metadata: { label: "Terminal", category: "flow" },
    getTitle: (data) => data.label.trim() || "Terminal",
    getLayoutSize: (_data, ctx) => ({
      width: 200 * ctx.scale,
      height: 70 * ctx.scale,
    }),
    validate: () => createGraphValidationResult(),
    getActions: () => [],
    canJoinContainer: () =>
      denyGraphCapability("Terminal nodes cannot join containers."),
    getAddOptions: () => ({
      canAddOutgoing: false,
      reason: "Terminal nodes cannot have outgoing edges.",
      allowedTriggers: [],
      allowExistingTargets: false,
    }),
    getCreateOptions: () => [
      {
        id: "terminal-default",
        label: "Terminal Node",
        defaultData: { label: "Done" },
      },
    ],
    canvasComponent: terminalCanvas,
  };

  const groupHandler: GraphNodeHandler<MockNodeData, MockContext> = {
    type: "group",
    isContainer: true,
    metadata: { label: "Group Container", category: "container" },
    getTitle: (data) => data.label.trim() || "Group",
    getLayoutSize: (_data, ctx) => ({
      width: 320 * ctx.scale,
      height: 140 * ctx.scale,
    }),
    validate: (data) =>
      data.label.trim()
        ? createGraphValidationResult()
        : createGraphValidationResult([{ message: "Group label required" }]),
    getActions: () => [],
    createDefaultData: (_ctx, params) => {
      const memberIds = Array.isArray(params?.memberNodeIds)
        ? (params.memberNodeIds as string[])
        : [];
      return { label: "Group", entryId: memberIds[0] ?? "" };
    },
    checkMemberEligibility: ({ candidateNode, edges, memberNodeIds }) => {
      if (memberNodeIds.size === 0) return allowGraphCapability();
      const isAdjacent = edges.some(
        (e) =>
          (e.source === candidateNode.id && memberNodeIds.has(e.target)) ||
          (e.target === candidateNode.id && memberNodeIds.has(e.source)),
      );
      return isAdjacent
        ? allowGraphCapability()
        : denyGraphCapability(
            "Candidate must be adjacent to an existing member.",
          );
    },
    reconcileContainer: ({ containerData, remainingMemberIds }) => ({
      ...containerData,
      entryId: remainingMemberIds.includes(containerData.entryId ?? "")
        ? containerData.entryId
        : (remainingMemberIds[0] ?? ""),
    }),
    getContainerLayoutConfig: () => ({
      direction: GRAPH_LAYOUT_DIRECTION.HORIZONTAL,
      headerHeight: 48,
      paddingTop: 16,
      paddingX: 32,
      paddingBottom: 24,
      innerHorizontalGap: 60,
      innerVerticalGap: 32,
      backEdgeMarginBottom: 40,
    }),
    canvasComponent: groupCanvas,
  };

  const transitionHandler: GraphEdgeHandler<MockEdgeData, MockContext> = {
    type: "transition",
    allowParallel: true,
    metadata: { label: "Transition" },
    getTitle: (data) => `Transition (${data.trigger})`,
    createDefaultData: () => ({ trigger: "success" }),
    isEquivalent: (a, b) => a.trigger === b.trigger,
    canConnect: ({ sourceId, targetId, edgeData }) => {
      if (sourceId === targetId && edgeData.trigger === "forbidden_self") {
        return denyGraphCapability("Forbidden self transition.");
      }
      return allowGraphCapability();
    },
    routePath: ({ sourceX, sourceY, targetX, targetY, data }) => ({
      path: `M ${sourceX} ${sourceY} L ${targetX} ${targetY}`,
      labelX: (sourceX + targetX) / 2,
      labelY: (sourceY + targetY) / 2 + (data?.trigger === "failure" ? 10 : 0),
    }),
    getHighlightState: (input) => resolveDefaultEdgeHighlight(input),
    validate: (data) =>
      data.trigger.trim()
        ? createGraphValidationResult()
        : createGraphValidationResult([{ message: "Trigger is required" }]),
    getActions: (data) => [
      {
        id: "inspect",
        label: `Inspect ${data.trigger}`,
        execute: onAction,
      },
    ],
    canvasComponent: transitionCanvas,
    configComponent: transitionConfig,
  };

  const auxiliaryHandler: GraphEdgeHandler<MockEdgeData, MockContext> = {
    type: "auxiliary",
    metadata: { label: "Auxiliary" },
    getLayoutHints: () => ({
      participateInLayout: false,
      sourceHandle: GRAPH_HANDLE_POSITION.RIGHT,
      targetHandle: GRAPH_HANDLE_POSITION.LEFT,
    }),
    routePath: ({ sourceX, sourceY, targetX, targetY }) => ({
      path: `M ${sourceX} ${sourceY} H ${targetX} V ${targetY}`,
      labelX: targetX,
      labelY: sourceY,
    }),
    getHighlightState: (input) => resolveDefaultEdgeHighlight(input),
    validate: () => createGraphValidationResult(),
    getActions: () => [],
    canvasComponent: auxiliaryCanvas,
  };

  const registry = createGraphRegistry<
    GraphNodeHandler<MockNodeData, MockContext>,
    GraphEdgeHandler<MockEdgeData, MockContext>
  >({
    nodes: [anchorHandler, taskHandler, terminalHandler, groupHandler],
    edges: [transitionHandler, auxiliaryHandler],
  });

  return {
    registry,
    onAction,
    canvases: {
      anchorCanvas,
      taskCanvas,
      terminalCanvas,
      groupCanvas,
      transitionCanvas,
      auxiliaryCanvas,
    },
  };
}

function makeSampleGraph(): GraphInput<MockNodeData, MockEdgeData> {
  return {
    nodes: [
      { id: "n_root", type: "anchor", data: { label: "Start" } },
      {
        id: "n_step1",
        type: "task",
        data: { label: "Build" },
        parentId: "g_loop",
      },
      {
        id: "n_step2",
        type: "task",
        data: { label: "Test" },
        parentId: "g_loop",
      },
      {
        id: "g_loop",
        type: "group",
        data: { label: "Build Loop", entryId: "n_step1" },
      },
      { id: "n_end", type: "terminal", data: { label: "Done" } },
    ],
    edges: [
      {
        id: "e_1",
        type: "transition",
        source: "n_root",
        target: "n_step1",
        data: { trigger: "success" },
      },
      {
        id: "e_2",
        type: "transition",
        source: "n_step1",
        target: "n_step2",
        data: { trigger: "success" },
      },
      {
        id: "e_back",
        type: "transition",
        source: "n_step2",
        target: "n_step1",
        data: { trigger: "failure" },
      },
      {
        id: "e_3",
        type: "transition",
        source: "n_step2",
        target: "n_end",
        data: { trigger: "success" },
      },
    ],
  };
}

describe("shared/graph/service", () => {
  it("exposes registry, component maps, and editable status", () => {
    const { registry, canvases } = createMockHandlers();
    const service = createGraphService({
      registry,
      editable: false,
      defaultContext: { scale: 1 },
    });

    expect(service).toBeInstanceOf(GraphService);
    expect(service.isEditable).toBe(false);
    expect(service.getRegistry()).toBe(registry);
    expect(service.getNodeTypes()).toEqual({
      anchor: canvases.anchorCanvas,
      task: canvases.taskCanvas,
      terminal: canvases.terminalCanvas,
      group: canvases.groupCanvas,
    });
    expect(service.getEdgeTypes()).toEqual({
      transition: canvases.transitionCanvas,
      auxiliary: canvases.auxiliaryCanvas,
    });

    expect(() =>
      createGraphService({
        registry: undefined as unknown as typeof registry,
      }),
    ).toThrow(/GraphRegistry/);
  });

  it("builds a graph with containers emitted before children, computed layout, and validation", () => {
    const { registry } = createMockHandlers();
    const service = createGraphService({
      registry,
      defaultContext: { scale: 1 },
    });

    const result = service.buildGraph(makeSampleGraph());
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const model = result.value;
    expect(model.isValid).toBe(true);
    expect(model.issues).toEqual([]);
    expect(model.bounds.width).toBeGreaterThan(0);
    expect(model.bounds.height).toBeGreaterThan(0);

    // Container node must appear before its child nodes.
    const groupIdx = model.nodes.findIndex((n) => n.id === "g_loop");
    const step1Idx = model.nodes.findIndex((n) => n.id === "n_step1");
    const step2Idx = model.nodes.findIndex((n) => n.id === "n_step2");
    expect(groupIdx).toBeGreaterThanOrEqual(0);
    expect(groupIdx).toBeLessThan(step1Idx);
    expect(groupIdx).toBeLessThan(step2Idx);

    const groupNode = model.nodes[groupIdx];
    const step1Node = model.nodes[step1Idx];
    const step2Node = model.nodes[step2Idx];
    expect(groupNode.isContainer).toBe(true);
    expect(groupNode.width).toBeGreaterThan(step1Node.width + step2Node.width);
    expect(step2Node.position.x).toBeGreaterThan(step1Node.position.x);

    const rootNode = model.nodes.find((n) => n.id === "n_root")!;
    const endNode = model.nodes.find((n) => n.id === "n_end")!;
    expect(rootNode.isRoot).toBe(true);
    expect(groupNode.position.y).toBeGreaterThan(rootNode.position.y);
    expect(endNode.position.y).toBeGreaterThan(groupNode.position.y);

    const backEdge = model.edges.find((e) => e.id === "e_back")!;
    expect(backEdge.layoutMeta.isBackEdge).toBe(true);
    expect(backEdge.layoutMeta.isInternalContainerEdge).toBe(true);
    expect(backEdge.sourceHandle).toBe(GRAPH_HANDLE_POSITION.RIGHT);
    expect(backEdge.targetHandle).toBe(GRAPH_HANDLE_POSITION.LEFT);

    const exitEdge = model.edges.find((e) => e.id === "e_3")!;
    expect(exitEdge.layoutMeta.isContainerExitEdge).toBe(true);
    expect(exitEdge.sourceHandle).toBe(GRAPH_HANDLE_POSITION.BOTTOM);
    expect(exitEdge.targetHandle).toBe(GRAPH_HANDLE_POSITION.TOP);
  });

  it("calculates horizontal layout, multi-edge handle offsets, and preserved positions", () => {
    const { registry } = createMockHandlers();
    const service = createGraphService({
      registry,
      defaultContext: { scale: 1 },
    });

    const graph: GraphInput<MockNodeData, MockEdgeData> = {
      nodes: [
        {
          id: "a",
          type: "anchor",
          data: { label: "Start" },
          position: { x: 11, y: 22 },
        },
        { id: "b", type: "task", data: { label: "B" } },
        { id: "c", type: "task", data: { label: "C" } },
        { id: "d", type: "task", data: { label: "Sidekick" } },
      ],
      edges: [
        {
          id: "e1",
          type: "transition",
          source: "a",
          target: "b",
          data: { trigger: "success" },
        },
        {
          id: "e2",
          type: "transition",
          source: "a",
          target: "c",
          data: { trigger: "failure" },
        },
        {
          id: "e_aux",
          type: "auxiliary",
          source: "b",
          target: "d",
          data: { trigger: "aux" },
        },
      ],
    };

    const horiz = service.calculateLayout(
      graph,
      {
        config: {
          direction: GRAPH_LAYOUT_DIRECTION.HORIZONTAL,
          horizontalGap: 50,
        },
        preservePositions: true,
      },
      { scale: 2 },
    );
    expect(horiz.ok).toBe(true);
    if (!horiz.ok) return;

    expect(horiz.value.positions.get("a")).toEqual({ x: 11, y: 22 });
    expect(horiz.value.sizes.get("b")).toEqual({ width: 600, height: 200 });
    expect(horiz.value.edgeHandles.get("e1")?.sourceHandle).toBe(
      GRAPH_HANDLE_POSITION.RIGHT,
    );
    expect(horiz.value.edgeHandles.get("e1")?.layoutMeta.sourceSlotCount).toBe(
      2,
    );
    expect(horiz.value.edgeHandles.get("e1")?.layoutMeta.sourceOffset).not.toBe(
      horiz.value.edgeHandles.get("e2")?.layoutMeta.sourceOffset,
    );
  });

  it("validates graphs and collects scoped error and warning diagnostics", () => {
    const { registry } = createMockHandlers();
    const service = createGraphService({
      registry,
      defaultContext: { scale: 1 },
    });

    const graphWithIssues: GraphInput<MockNodeData, MockEdgeData> = {
      nodes: [
        { id: "n_root", type: "anchor", data: { label: "Start" } },
        { id: "n_warn", type: "task", data: { label: "Warn", compact: true } },
        { id: "n_bad", type: "task", data: { label: "" } },
      ],
      edges: [
        {
          id: "e_bad_target",
          type: "transition",
          source: "n_warn",
          target: "n_root",
          data: { trigger: "" },
        },
      ],
    };

    const validation = service.validateGraph(graphWithIssues);
    expect(validation.ok).toBe(true);
    if (!validation.ok) return;

    expect(validation.value.isValid).toBe(false);
    expect(validation.value.nodeValidations.get("n_warn")?.isValid).toBe(true);
    expect(validation.value.nodeValidations.get("n_bad")?.isValid).toBe(false);
    expect(validation.value.edgeValidations.get("e_bad_target")?.isValid).toBe(
      false,
    );
    expect(validation.issues.some((i) => i.elementId === "n_bad")).toBe(true);
    expect(
      validation.issues.some(
        (i) =>
          i.elementId === "e_bad_target" &&
          i.elementKind === GRAPH_ELEMENT_KIND.EDGE,
      ),
    ).toBe(true);
  });

  it("resolves node and edge highlights and routes edge paths via handlers", () => {
    const { registry } = createMockHandlers();
    const service = createGraphService({
      registry,
      defaultContext: { scale: 1 },
    });
    const graph = makeSampleGraph();

    const edgeHighlight = service.resolveEdgeHighlight(graph, "e_1", {
      selectedId: "n_step1",
    });
    expect(edgeHighlight.ok).toBe(true);
    if (edgeHighlight.ok) {
      expect(edgeHighlight.value).toEqual({
        isSelected: false,
        isIncoming: true,
        isHovered: false,
        isHighlighted: true,
      });
    }

    const nodeHighlight = service.resolveNodeHighlight(graph, "n_root", {
      hoveredNodeIds: new Set(["n_step1"]),
    });
    expect(nodeHighlight.ok).toBe(true);
    if (nodeHighlight.ok) {
      expect(nodeHighlight.value).toEqual({
        isSelected: false,
        isHovered: false,
        isConnected: true,
        isHighlighted: true,
      });
    }

    const allHighlights = service.resolveHighlights(graph, {
      selectedId: "e_back",
    });
    expect(allHighlights.ok).toBe(true);
    if (allHighlights.ok) {
      expect(allHighlights.value.edges.get("e_back")?.isSelected).toBe(true);
      expect(allHighlights.value.nodes.get("n_step2")?.isConnected).toBe(true);
      expect(allHighlights.value.nodes.get("n_end")?.isHighlighted).toBe(false);
    }

    const routed = service.routeEdgePath(graph, "e_back", {
      sourceX: 0,
      sourceY: 0,
      targetX: 100,
      targetY: 100,
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
    });
    expect(routed.ok).toBe(true);
    if (routed.ok) {
      expect(routed.value).toEqual({
        path: "M 0 0 L 100 100",
        labelX: 50,
        labelY: 60,
      });
    }
  });

  it("selects nodes and edges and returns explicit errors for missing targets", () => {
    const { registry, onAction } = createMockHandlers();
    const service = createGraphService({
      registry,
      defaultContext: { scale: 1 },
    });
    const graph = makeSampleGraph();

    const noneSelected = service.resolveSelection(graph, null);
    expect(noneSelected.ok).toBe(true);
    if (noneSelected.ok) expect(noneSelected.value).toBeNull();

    const nodeSel = service.resolveSelection(graph, "n_step1");
    expect(nodeSel.ok).toBe(true);
    if (nodeSel.ok && nodeSel.value?.kind === GRAPH_ELEMENT_KIND.NODE) {
      expect(nodeSel.value.title).toBe("Build");
      expect(nodeSel.value.actions).toHaveLength(1);
      nodeSel.value.actions[0].execute(nodeSel.value.element.data, {
        scale: 1,
      });
      expect(onAction).toHaveBeenCalledTimes(1);
    }

    const edgeSel = service.selectEdge(graph, "e_back");
    expect(edgeSel.ok).toBe(true);
    if (edgeSel.ok) {
      expect(edgeSel.value.title).toBe("Transition (failure)");
      expect(edgeSel.value.configComponent).toBeDefined();
    }

    const missingNode = service.selectNode(graph, "missing_node");
    expect(missingNode.ok).toBe(false);
    if (!missingNode.ok) {
      expect(missingNode.error.code).toBe(
        GRAPH_SERVICE_ERROR_CODE.NODE_NOT_FOUND,
      );
    }

    const missingEdge = service.selectEdge(graph, "missing_edge");
    expect(missingEdge.ok).toBe(false);
    if (!missingEdge.ok) {
      expect(missingEdge.error.code).toBe(
        GRAPH_SERVICE_ERROR_CODE.EDGE_NOT_FOUND,
      );
    }

    const missingAny = service.resolveSelection(graph, "unknown_element");
    expect(missingAny.ok).toBe(false);
  });

  it("resolves add options including triggers, creatable node templates, and eligible targets", () => {
    const { registry } = createMockHandlers();
    const service = createGraphService({
      registry,
      defaultContext: { scale: 1 },
    });
    const graph = makeSampleGraph();

    const stepAddOpts = service.resolveAddOptions(graph, "n_step1");
    expect(stepAddOpts.ok).toBe(true);
    if (stepAddOpts.ok) {
      expect(stepAddOpts.value.canAddOutgoing).toBe(true);
      expect(stepAddOpts.value.defaultTriggerId).toBe("success");
      expect(
        stepAddOpts.value.allowedTriggers.find((t) => t.id === "success")
          ?.existingEdgeCount,
      ).toBe(1);
      expect(
        stepAddOpts.value.creatableNodeOptions.map((o) => o.nodeType),
      ).toEqual(["task", "terminal"]);
      // Root anchor refuses incoming edges, and containers are skipped.
      expect(
        stepAddOpts.value.existingTargetOptions.some(
          (t) => t.nodeId === "n_root",
        ),
      ).toBe(false);
      const step2Target = stepAddOpts.value.existingTargetOptions.find(
        (t) => t.nodeId === "n_step2",
      );
      expect(step2Target?.connectedTriggerIds).toEqual(["success"]);
    }

    const terminalAddOpts = service.resolveAddOptions(graph, "n_end");
    expect(terminalAddOpts.ok).toBe(true);
    if (terminalAddOpts.ok) {
      expect(terminalAddOpts.value.canAddOutgoing).toBe(false);
      expect(terminalAddOpts.value.creatableNodeOptions).toEqual([]);
      expect(terminalAddOpts.value.existingTargetOptions).toEqual([]);
    }

    const missingOpts = service.resolveAddOptions(graph, "missing");
    expect(missingOpts.ok).toBe(false);
    if (!missingOpts.ok) {
      expect(missingOpts.error.code).toBe(
        GRAPH_SERVICE_ERROR_CODE.NODE_NOT_FOUND,
      );
    }
  });

  it("plans edge removal with unreachable pruning, shared-node retention, and emptied container cleanup", () => {
    const { registry } = createMockHandlers();
    const service = createGraphService({
      registry,
      defaultContext: { scale: 1 },
    });

    const graph: GraphInput<MockNodeData, MockEdgeData> = {
      nodes: [
        { id: "n_root", type: "anchor", data: { label: "Start" } },
        { id: "n_a", type: "task", data: { label: "A" } },
        {
          id: "g_box",
          type: "group",
          data: { label: "Box", entryId: "n_b" },
        },
        {
          id: "n_b",
          type: "task",
          data: { label: "B (unshared)" },
          parentId: "g_box",
        },
        { id: "n_shared", type: "task", data: { label: "Shared" } },
      ],
      edges: [
        {
          id: "e_root_a",
          type: "transition",
          source: "n_root",
          target: "n_a",
          data: { trigger: "success" },
        },
        {
          id: "e_a_b",
          type: "transition",
          source: "n_a",
          target: "n_b",
          data: { trigger: "failure" },
        },
        {
          id: "e_b_shared",
          type: "transition",
          source: "n_b",
          target: "n_shared",
          data: { trigger: "success" },
        },
        {
          id: "e_a_shared",
          type: "transition",
          source: "n_a",
          target: "n_shared",
          data: { trigger: "success" },
        },
      ],
    };

    const plan = service.planEdgeRemoval(graph, "e_a_b");
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;

    expect(plan.value.removedNodes.map((n) => n.id)).toEqual(["n_b"]);
    expect(plan.value.removedContainerIds).toEqual(["g_box"]);
    expect(plan.value.nodes.map((n) => n.id)).toEqual([
      "n_root",
      "n_a",
      "n_shared",
    ]);
    expect(plan.value.edges.map((e) => e.id)).toEqual([
      "e_root_a",
      "e_a_shared",
    ]);

    const missingPlan = service.planEdgeRemoval(graph, "e_missing");
    expect(missingPlan.ok).toBe(false);
    if (!missingPlan.ok) {
      expect(missingPlan.error.code).toBe(
        GRAPH_SERVICE_ERROR_CODE.EDGE_NOT_FOUND,
      );
    }
  });

  it("supports node, edge, applyAddOption, and container mutations for editable graphs", () => {
    const { registry } = createMockHandlers();
    const service = createGraphService({
      registry,
      defaultContext: { scale: 1 },
    });

    let graph: GraphInput<MockNodeData, MockEdgeData> = {
      nodes: [
        { id: "n_root", type: "anchor", data: { label: "Start" } },
        { id: "n_end", type: "terminal", data: { label: "Done" } },
      ],
      edges: [
        {
          id: "e_init",
          type: "transition",
          source: "n_root",
          target: "n_end",
          data: { trigger: "success" },
        },
      ],
    };

    // Insert new node along e_init
    const inserted = service.applyAddOption(graph, {
      kind: GRAPH_ADD_OPTION_KIND.NEW_NODE,
      sourceNodeId: "n_root",
      edgeType: "transition",
      edgeData: { trigger: "success" },
      nodeId: "n_step1",
      nodeType: "task",
      nodeData: { label: "Step 1" },
      branchMode: GRAPH_ADD_BRANCH_MODE.INSERT,
    });
    expect(inserted.ok).toBe(true);
    if (!inserted.ok) return;
    graph = inserted.value.graph;
    expect(inserted.value.selectedElementId).toBe("n_step1");
    expect(
      graph.edges.some((e) => e.source === "n_root" && e.target === "n_step1"),
    ).toBe(true);
    expect(
      graph.edges.some((e) => e.source === "n_step1" && e.target === "n_end"),
    ).toBe(true);

    // Add standalone node and connect via addEdge
    const addedNode = service.addNode(graph, {
      id: "n_step2",
      type: "task",
      data: { label: "Step 2" },
    });
    expect(addedNode.ok).toBe(true);
    if (!addedNode.ok) return;
    graph = addedNode.value.graph;

    const addedEdge = service.addEdge(graph, {
      id: "e_step1_step2",
      type: "transition",
      source: "n_step1",
      target: "n_step2",
      data: { trigger: "failure" },
    });
    expect(addedEdge.ok).toBe(true);
    if (!addedEdge.ok) return;
    graph = addedEdge.value.graph;

    // Update node and edge
    const updatedNode = service.updateNode(graph, "n_step2", {
      label: "Step Two",
    });
    expect(updatedNode.ok).toBe(true);
    if (!updatedNode.ok) return;
    graph = updatedNode.value.graph;
    expect(graph.nodes.find((n) => n.id === "n_step2")?.data.label).toBe(
      "Step Two",
    );

    const updatedEdge = service.updateEdge(graph, "e_step1_step2", {
      data: { trigger: "retry" },
    });
    expect(updatedEdge.ok).toBe(true);
    if (!updatedEdge.ok) return;
    graph = updatedEdge.value.graph;
    expect(
      graph.edges.find((e) => e.id === "e_step1_step2")?.data.trigger,
    ).toBe("retry");

    // Create container, assign/unassign member, update container, remove container
    const createdContainer = service.createContainer(graph, {
      id: "g_1",
      type: "group",
      memberNodeIds: ["n_step1"],
    });
    expect(createdContainer.ok).toBe(true);
    if (!createdContainer.ok) return;
    graph = createdContainer.value.graph;
    expect(graph.nodes.find((n) => n.id === "n_step1")?.parentId).toBe("g_1");
    expect(graph.nodes.find((n) => n.id === "g_1")?.data.entryId).toBe(
      "n_step1",
    );

    const assigned = service.assignContainerMember(
      graph,
      "g_1",
      "n_step2",
      true,
    );
    expect(assigned.ok).toBe(true);
    if (!assigned.ok) return;
    graph = assigned.value.graph;
    expect(graph.nodes.find((n) => n.id === "n_step2")?.parentId).toBe("g_1");

    const updatedContainer = service.updateContainer(graph, "g_1", {
      label: "Retry Group",
    });
    expect(updatedContainer.ok).toBe(true);
    if (!updatedContainer.ok) return;
    graph = updatedContainer.value.graph;
    expect(graph.nodes.find((n) => n.id === "g_1")?.data.label).toBe(
      "Retry Group",
    );

    // Unassigning entry node reconciles entryId to remaining member n_step2
    const unassigned = service.assignContainerMember(
      graph,
      "g_1",
      "n_step1",
      false,
    );
    expect(unassigned.ok).toBe(true);
    if (!unassigned.ok) return;
    graph = unassigned.value.graph;
    expect(graph.nodes.find((n) => n.id === "g_1")?.data.entryId).toBe(
      "n_step2",
    );

    // Remove container (preserving members)
    const removedContainer = service.removeContainer(graph, "g_1");
    expect(removedContainer.ok).toBe(true);
    if (!removedContainer.ok) return;
    graph = removedContainer.value.graph;
    expect(graph.nodes.some((n) => n.id === "g_1")).toBe(false);
    expect(graph.nodes.find((n) => n.id === "n_step2")?.parentId).toBeNull();

    // Remove edge without pruning, then remove node with bridging
    const removedEdgeOnly = service.removeEdge(graph, "e_step1_step2", {
      pruneUnreachable: false,
    });
    expect(removedEdgeOnly.ok).toBe(true);
    if (!removedEdgeOnly.ok) return;
    graph = removedEdgeOnly.value.graph;
    expect(graph.nodes.some((n) => n.id === "n_step2")).toBe(true);

    const removedStep1 = service.removeNode(graph, "n_step1");
    expect(removedStep1.ok).toBe(true);
    if (!removedStep1.ok) return;
    graph = removedStep1.value.graph;
    expect(graph.nodes.some((n) => n.id === "n_step1")).toBe(false);
    expect(
      graph.edges.some((e) => e.source === "n_root" && e.target === "n_end"),
    ).toBe(true);
  });

  it("returns explicit errors for invalid targets, disallowed operations, and read-only graphs", () => {
    const { registry } = createMockHandlers();
    const service = createGraphService({
      registry,
      defaultContext: { scale: 1 },
    });
    const readOnlyService = createGraphService({
      registry,
      editable: false,
      defaultContext: { scale: 1 },
    });
    const graph = makeSampleGraph();

    // Read-only guard
    const roAdd = readOnlyService.addNode(graph, {
      id: "n_x",
      type: "task",
      data: { label: "X" },
    });
    expect(roAdd.ok).toBe(false);
    if (!roAdd.ok) {
      expect(roAdd.error.code).toBe(GRAPH_SERVICE_ERROR_CODE.READ_ONLY_GRAPH);
    }

    // Cannot remove root anchor
    const removeRoot = service.removeNode(graph, "n_root");
    expect(removeRoot.ok).toBe(false);
    if (!removeRoot.ok) {
      expect(removeRoot.error.code).toBe(
        GRAPH_SERVICE_ERROR_CODE.OPERATION_NOT_ALLOWED,
      );
    }

    // Unknown node type / duplicate edge / missing node / non-container target
    const badNodeType = service.addNode(graph, {
      id: "n_bogus",
      type: "unknown_type",
      data: { label: "Bogus" },
    });
    expect(badNodeType.ok).toBe(false);
    if (!badNodeType.ok) {
      expect(badNodeType.error.code).toBe(
        GRAPH_SERVICE_ERROR_CODE.UNKNOWN_NODE_TYPE,
      );
    }

    const dupEdge = service.addEdge(graph, {
      type: "transition",
      source: "n_root",
      target: "n_step1",
      data: { trigger: "success" },
    });
    expect(dupEdge.ok).toBe(false);
    if (!dupEdge.ok) {
      expect(dupEdge.error.code).toBe(GRAPH_SERVICE_ERROR_CODE.DUPLICATE_EDGE);
    }

    const updateMissing = service.updateNode(graph, "n_missing", {
      label: "Z",
    });
    expect(updateMissing.ok).toBe(false);
    if (!updateMissing.ok) {
      expect(updateMissing.error.code).toBe(
        GRAPH_SERVICE_ERROR_CODE.NODE_NOT_FOUND,
      );
    }

    const notAContainer = service.updateContainer(graph, "n_step1", {
      label: "Oops",
    });
    expect(notAContainer.ok).toBe(false);
    if (!notAContainer.ok) {
      expect(notAContainer.error.code).toBe(
        GRAPH_SERVICE_ERROR_CODE.INVALID_CONTAINER,
      );
    }

    // Disallowed container join (root anchor) & ineligible disconnected node
    const anchorJoin = service.assignContainerMember(
      graph,
      "g_loop",
      "n_root",
      true,
    );
    expect(anchorJoin.ok).toBe(false);
    if (!anchorJoin.ok) {
      expect(anchorJoin.error.code).toBe(
        GRAPH_SERVICE_ERROR_CODE.OPERATION_NOT_ALLOWED,
      );
    }

    const withIsolated = service.addNode(graph, {
      id: "n_isolated",
      type: "task",
      data: { label: "Isolated" },
    });
    expect(withIsolated.ok).toBe(true);
    if (withIsolated.ok) {
      const ineligible = service.assignContainerMember(
        withIsolated.value.graph,
        "g_loop",
        "n_isolated",
        true,
      );
      expect(ineligible.ok).toBe(false);
      if (!ineligible.ok) {
        expect(ineligible.error.code).toBe(
          GRAPH_SERVICE_ERROR_CODE.OPERATION_NOT_ALLOWED,
        );
      }
    }

    // Structural errors during buildGraph
    const brokenGraph: GraphInput<MockNodeData, MockEdgeData> = {
      nodes: [{ id: "a", type: "task", data: { label: "A" } }],
      edges: [
        {
          id: "e_broken",
          type: "transition",
          source: "a",
          target: "missing_target",
          data: { trigger: "success" },
        },
      ],
    };
    const builtBroken = service.buildGraph(brokenGraph);
    expect(builtBroken.ok).toBe(false);
    if (!builtBroken.ok) {
      expect(builtBroken.error.code).toBe(
        GRAPH_SERVICE_ERROR_CODE.NODE_NOT_FOUND,
      );
    }
  });

  it("handles empty graphs, rootless edge-removal cascades, existing-node connections, and member removal", () => {
    const { registry } = createMockHandlers();
    const service = createGraphService({
      registry,
      defaultContext: { scale: 1 },
    });

    const emptyBuilt = service.buildGraph({ nodes: [], edges: [] });
    expect(emptyBuilt.ok).toBe(true);
    if (emptyBuilt.ok) {
      expect(emptyBuilt.value.nodes).toEqual([]);
      expect(emptyBuilt.value.edges).toEqual([]);
      expect(emptyBuilt.value.bounds).toEqual({ width: 0, height: 0 });
    }

    // Rootless graph edge removal cascade + removeContainer(removeMembers: true)
    const rootless: GraphInput<MockNodeData, MockEdgeData> = {
      nodes: [
        { id: "a", type: "task", data: { label: "A" } },
        { id: "b", type: "task", data: { label: "B" }, parentId: "g1" },
        { id: "c", type: "task", data: { label: "C" } },
        { id: "g1", type: "group", data: { label: "G1", entryId: "b" } },
      ],
      edges: [
        {
          id: "e_ab",
          type: "transition",
          source: "a",
          target: "b",
          data: { trigger: "success" },
        },
        {
          id: "e_bc",
          type: "transition",
          source: "b",
          target: "c",
          data: { trigger: "success" },
        },
      ],
    };

    const cascadeRemoved = service.removeEdge(rootless, "e_ab");
    expect(cascadeRemoved.ok).toBe(true);
    if (cascadeRemoved.ok) {
      expect(cascadeRemoved.value.graph.nodes.map((n) => n.id)).toEqual(["a"]);
      expect(cascadeRemoved.value.graph.edges).toEqual([]);
    }

    const connectExisting = service.applyAddOption(rootless, {
      kind: GRAPH_ADD_OPTION_KIND.EXISTING_NODE,
      sourceNodeId: "a",
      edgeType: "transition",
      edgeData: { trigger: "failure" },
      targetNodeId: "c",
    });
    expect(connectExisting.ok).toBe(true);
    if (connectExisting.ok) {
      expect(connectExisting.value.selectedElementId).toBe("c");
      expect(connectExisting.value.createdNodeId).toBeNull();
      expect(connectExisting.value.graph.edges).toHaveLength(3);
    }

    const removedWithMembers = service.removeContainer(rootless, "g1", {
      removeMembers: true,
    });
    expect(removedWithMembers.ok).toBe(true);
    if (removedWithMembers.ok) {
      expect(removedWithMembers.value.graph.nodes.map((n) => n.id)).toEqual([
        "a",
        "c",
      ]);
      expect(removedWithMembers.value.graph.edges).toEqual([]);
    }

    expect(service.resolveNodeHighlight(rootless, "missing").ok).toBe(false);
    expect(service.resolveEdgeHighlight(rootless, "missing").ok).toBe(false);
    expect(
      service.routeEdgePath(rootless, "missing", {
        sourceX: 0,
        sourceY: 0,
        targetX: 10,
        targetY: 10,
        sourcePosition: Position.Bottom,
        targetPosition: Position.Top,
      }).ok,
    ).toBe(false);
  });

  it("validates GraphElementId, container eligibility in createContainer/applyAddOption, add-mode constraints, and bridgeEdgeType", () => {
    expect(GraphElementId.parse("node_1")).toBe("node_1");
    expect(GraphElementId.parse("")).toBeNull();
    expect(GraphElementId.parse(" padded ")).toBeNull();
    expect(GraphElementId.parse(123)).toBeNull();

    const { registry } = createMockHandlers();
    const service = createGraphService({
      registry,
      defaultContext: { scale: 1 },
    });

    // Multi-member createContainer enforces member eligibility against previously accepted members
    const disconnectedGraph: GraphInput<MockNodeData, MockEdgeData> = {
      nodes: [
        { id: "n_a", type: "task", data: { label: "A" } },
        { id: "n_b", type: "task", data: { label: "B" } },
      ],
      edges: [],
    };
    const badContainer = service.createContainer(disconnectedGraph, {
      id: "g_bad",
      type: "group",
      memberNodeIds: ["n_a", "n_b"],
    });
    expect(badContainer.ok).toBe(false);
    if (!badContainer.ok) {
      expect(badContainer.error.code).toBe(
        GRAPH_SERVICE_ERROR_CODE.OPERATION_NOT_ALLOWED,
      );
    }

    // applyAddOption rejects non-container parentId and reconciles valid container joins
    const sample = makeSampleGraph();
    const badParentAdd = service.applyAddOption(sample, {
      kind: GRAPH_ADD_OPTION_KIND.NEW_NODE,
      sourceNodeId: "n_step1",
      edgeType: "transition",
      edgeData: { trigger: "failure" },
      nodeId: "n_child",
      nodeType: "task",
      nodeData: { label: "Child" },
      parentId: "n_step2",
    });
    expect(badParentAdd.ok).toBe(false);
    if (!badParentAdd.ok) {
      expect(badParentAdd.error.code).toBe(
        GRAPH_SERVICE_ERROR_CODE.INVALID_CONTAINER,
      );
    }

    const inContainerAdd = service.applyAddOption(sample, {
      kind: GRAPH_ADD_OPTION_KIND.NEW_NODE,
      sourceNodeId: "n_step1",
      edgeType: "transition",
      edgeData: { trigger: "failure" },
      nodeId: "n_step3",
      nodeType: "task",
      nodeData: { label: "Step 3" },
      parentId: "g_loop",
    });
    expect(inContainerAdd.ok).toBe(true);
    if (inContainerAdd.ok) {
      expect(
        inContainerAdd.value.graph.nodes.find((n) => n.id === "n_step3")
          ?.parentId,
      ).toBe("g_loop");
    }

    // removeNode rejects an unknown bridgeEdgeType explicitly
    const badBridge = service.removeNode(sample, "n_step1", {
      bridgeEdgeType: "nonexistent_edge_type",
    });
    expect(badBridge.ok).toBe(false);
    if (!badBridge.ok) {
      expect(badBridge.error.code).toBe(
        GRAPH_SERVICE_ERROR_CODE.UNKNOWN_EDGE_TYPE,
      );
    }

    // Structural errors: invalid graph input & container cycle
    const invalidInput = service.validateGraph(
      null as unknown as GraphInput<MockNodeData, MockEdgeData>,
    );
    expect(invalidInput.ok).toBe(false);
    if (!invalidInput.ok) {
      expect(invalidInput.error.code).toBe(
        GRAPH_SERVICE_ERROR_CODE.INVALID_GRAPH,
      );
    }

    const cyclicContainers: GraphInput<MockNodeData, MockEdgeData> = {
      nodes: [
        { id: "g1", type: "group", data: { label: "G1" }, parentId: "g2" },
        { id: "g2", type: "group", data: { label: "G2" }, parentId: "g1" },
      ],
      edges: [],
    };
    const cyclicResult = service.buildGraph(cyclicContainers);
    expect(cyclicResult.ok).toBe(false);
    if (!cyclicResult.ok) {
      expect(cyclicResult.error.code).toBe(
        GRAPH_SERVICE_ERROR_CODE.INVALID_CONTAINER,
      );
    }
  });
});
