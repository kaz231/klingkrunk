import { Position } from "@xyflow/svelte";
import { describe, expect, it, vi } from "vitest";
import {
  createGraphRegistry,
  createGraphValidationResult,
  GRAPH_ACTION_VARIANT,
  GRAPH_ELEMENT_KIND,
  GRAPH_REGISTRY_ERROR_CODE,
  GraphHandlerType,
  GraphRegistry,
  GraphRegistryError,
  resolveDefaultEdgeHighlight,
  type GraphCanvasComponent,
  type GraphEdgeHandler,
  type GraphNodeHandler,
} from "./index.js";

function makeMockComponent(name: string): GraphCanvasComponent {
  const component = (() => ({ name })) as unknown as GraphCanvasComponent;
  return component;
}

interface MockNodeData {
  label: string;
  compact?: boolean;
}

interface MockEdgeData {
  event: string;
}

interface MockContext {
  scale: number;
}

function makeNodeHandler(
  type: string,
  overrides: Partial<GraphNodeHandler<MockNodeData, MockContext>> = {},
): GraphNodeHandler<MockNodeData, MockContext> {
  return {
    type,
    metadata: { label: `${type} label`, description: `${type} description` },
    getLayoutSize: (data, ctx) => ({
      width: 300 * ctx.scale,
      height: (data.compact ? 64 : 100) * ctx.scale,
    }),
    validate: (data) =>
      data.label.trim().length > 0
        ? createGraphValidationResult()
        : createGraphValidationResult([{ message: "Label is required" }]),
    getActions: () => [],
    canvasComponent: makeMockComponent(`node:${type}`),
    ...overrides,
  };
}

function makeEdgeHandler(
  type: string,
  overrides: Partial<GraphEdgeHandler<MockEdgeData, MockContext>> = {},
): GraphEdgeHandler<MockEdgeData, MockContext> {
  return {
    type,
    metadata: { label: `${type} edge` },
    routePath: ({ sourceX, sourceY, targetX, targetY }) => ({
      path: `M ${sourceX} ${sourceY} L ${targetX} ${targetY}`,
      labelX: (sourceX + targetX) / 2,
      labelY: (sourceY + targetY) / 2,
    }),
    getHighlightState: (input) => resolveDefaultEdgeHighlight(input),
    validate: (data) =>
      data.event.trim().length > 0
        ? createGraphValidationResult()
        : createGraphValidationResult([{ message: "Event is required" }]),
    getActions: () => [],
    canvasComponent: makeMockComponent(`edge:${type}`),
    ...overrides,
  };
}

describe("shared/graph/registry", () => {
  it("registers and resolves node and edge handlers with optional config components", () => {
    const startConfig = makeMockComponent("StartConfig");
    const onDelete = vi.fn();

    const startHandler = makeNodeHandler("start", {
      configComponent: startConfig,
      getActions: () => [
        {
          id: "delete",
          label: "Delete",
          variant: GRAPH_ACTION_VARIANT.DANGER,
          execute: onDelete,
        },
      ],
    });
    const endHandler = makeNodeHandler("end");
    const eventEdgeHandler = makeEdgeHandler("event");

    const registry = createGraphRegistry({
      nodes: [startHandler],
      edges: [eventEdgeHandler],
    }).registerNode(endHandler);

    expect(registry).toBeInstanceOf(GraphRegistry);
    expect(registry.hasNodeHandler("start")).toBe(true);
    expect(registry.hasNodeHandler("end")).toBe(true);
    expect(registry.hasNodeHandler("missing")).toBe(false);
    expect(registry.hasEdgeHandler("event")).toBe(true);
    expect(registry.hasEdgeHandler("missing")).toBe(false);

    const resolvedStart = registry.getNodeHandler("start");
    expect(resolvedStart).toBe(startHandler);
    expect(resolvedStart.configComponent).toBe(startConfig);
    expect(registry.getNodeHandler("end").configComponent).toBeUndefined();

    expect(
      resolvedStart.getLayoutSize({ label: "Go", compact: true }, { scale: 2 }),
    ).toEqual({ width: 600, height: 128 });
    expect(resolvedStart.validate({ label: "" }, { scale: 1 }).isValid).toBe(
      false,
    );

    const actions = resolvedStart.getActions({ label: "Go" }, { scale: 1 });
    expect(actions).toHaveLength(1);
    actions[0].execute({ label: "Go" }, { scale: 1 });
    expect(onDelete).toHaveBeenCalledTimes(1);

    const resolvedEdge = registry.getEdgeHandler("event");
    expect(resolvedEdge).toBe(eventEdgeHandler);
    expect(
      resolvedEdge.routePath(
        {
          sourceX: 0,
          sourceY: 0,
          targetX: 100,
          targetY: 200,
          sourcePosition: Position.Bottom,
          targetPosition: Position.Top,
          data: { event: "completed" },
        },
        { scale: 1 },
      ),
    ).toEqual({
      path: "M 0 0 L 100 200",
      labelX: 50,
      labelY: 100,
    });

    expect(registry.listNodeHandlers()).toEqual([startHandler, endHandler]);
    expect(registry.listEdgeHandlers()).toEqual([eventEdgeHandler]);
  });

  it("generates SvelteFlow nodeTypes and edgeTypes maps", () => {
    const startComponent = makeMockComponent("StartNode");
    const stepComponent = makeMockComponent("StepNode");
    const seqComponent = makeMockComponent("SequenceEdge");
    const eventComponent = makeMockComponent("EventEdge");

    const registry = createGraphRegistry()
      .registerNodes([
        makeNodeHandler("start", { canvasComponent: startComponent }),
        makeNodeHandler("step", { canvasComponent: stepComponent }),
      ])
      .registerEdges([
        makeEdgeHandler("sequence", { canvasComponent: seqComponent }),
        makeEdgeHandler("event", { canvasComponent: eventComponent }),
      ]);

    const nodeTypes = registry.getNodeTypes();
    const edgeTypes = registry.getEdgeTypes();

    expect(nodeTypes).toEqual({
      start: startComponent,
      step: stepComponent,
    });
    expect(edgeTypes).toEqual({
      sequence: seqComponent,
      event: eventComponent,
    });

    // Mutating returned maps does not alter registry state.
    delete nodeTypes.start;
    expect(registry.getNodeTypes()).toEqual({
      start: startComponent,
      step: stepComponent,
    });
  });

  it("allows the same type name across separate node and edge namespaces", () => {
    const nodeComp = makeMockComponent("LoopNode");
    const edgeComp = makeMockComponent("LoopEdge");

    const registry = createGraphRegistry()
      .registerNode(makeNodeHandler("loop", { canvasComponent: nodeComp }))
      .registerEdge(makeEdgeHandler("loop", { canvasComponent: edgeComp }));

    expect(registry.getNodeHandler("loop").canvasComponent).toBe(nodeComp);
    expect(registry.getEdgeHandler("loop").canvasComponent).toBe(edgeComp);
  });

  it("throws a descriptive error when registering a duplicate node or edge type", () => {
    const registry = createGraphRegistry()
      .registerNode(makeNodeHandler("step"))
      .registerEdge(makeEdgeHandler("event"));

    try {
      registry.registerNode(makeNodeHandler("step"));
      expect.unreachable("Expected duplicate node registration to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(GraphRegistryError);
      const err = error as GraphRegistryError;
      expect(err.code).toBe(GRAPH_REGISTRY_ERROR_CODE.DUPLICATE_HANDLER_TYPE);
      expect(err.kind).toBe(GRAPH_ELEMENT_KIND.NODE);
      expect(err.handlerType).toBe("step");
      expect(err.message).toContain("Duplicate node handler type");
      expect(err.message).toContain('"step"');
    }

    try {
      registry.registerEdge(makeEdgeHandler("event"));
      expect.unreachable("Expected duplicate edge registration to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(GraphRegistryError);
      const err = error as GraphRegistryError;
      expect(err.code).toBe(GRAPH_REGISTRY_ERROR_CODE.DUPLICATE_HANDLER_TYPE);
      expect(err.kind).toBe(GRAPH_ELEMENT_KIND.EDGE);
      expect(err.handlerType).toBe("event");
      expect(err.message).toContain("Duplicate edge handler type");
      expect(err.message).toContain('"event"');
    }
  });

  it("throws a descriptive error when requesting an unregistered node or edge type", () => {
    const emptyRegistry = createGraphRegistry();
    expect(() => emptyRegistry.getNodeHandler("missing")).toThrowError(
      /Unknown node handler type "missing".*No node handlers are registered/,
    );

    const populated = createGraphRegistry()
      .registerNode(makeNodeHandler("start"))
      .registerEdge(makeEdgeHandler("sequence"));

    try {
      populated.getNodeHandler("unknown_node");
      expect.unreachable("Expected unknown node lookup to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(GraphRegistryError);
      const err = error as GraphRegistryError;
      expect(err.code).toBe(GRAPH_REGISTRY_ERROR_CODE.UNKNOWN_HANDLER_TYPE);
      expect(err.kind).toBe(GRAPH_ELEMENT_KIND.NODE);
      expect(err.handlerType).toBe("unknown_node");
      expect(err.message).toContain("Unknown node handler type");
      expect(err.message).toContain('"unknown_node"');
      expect(err.message).toContain("Registered node types: start");
    }

    try {
      populated.getEdgeHandler("unknown_edge");
      expect.unreachable("Expected unknown edge lookup to throw");
    } catch (error) {
      expect(error).toBeInstanceOf(GraphRegistryError);
      const err = error as GraphRegistryError;
      expect(err.code).toBe(GRAPH_REGISTRY_ERROR_CODE.UNKNOWN_HANDLER_TYPE);
      expect(err.kind).toBe(GRAPH_ELEMENT_KIND.EDGE);
      expect(err.handlerType).toBe("unknown_edge");
      expect(err.message).toContain("Unknown edge handler type");
      expect(err.message).toContain('"unknown_edge"');
      expect(err.message).toContain("Registered edge types: sequence");
    }
  });

  it("throws a descriptive error when registering invalid handler types", () => {
    const registry = createGraphRegistry();

    for (const invalidType of ["", "   ", " padded "]) {
      try {
        registry.registerNode(makeNodeHandler(invalidType));
        expect.unreachable(`Expected "${invalidType}" to throw`);
      } catch (error) {
        expect(error).toBeInstanceOf(GraphRegistryError);
        const err = error as GraphRegistryError;
        expect(err.code).toBe(GRAPH_REGISTRY_ERROR_CODE.INVALID_HANDLER_TYPE);
        expect(err.kind).toBe(GRAPH_ELEMENT_KIND.NODE);
        expect(err.message).toContain("Invalid node handler type");
      }
    }

    expect(registry.hasNodeHandler("")).toBe(false);
    expect(() => registry.getEdgeHandler("")).toThrow(GraphRegistryError);
  });

  it("parses valid handler types and rejects whitespace-padded lookups", () => {
    expect(GraphHandlerType.parse("workflow_step")).toBe("workflow_step");
    expect(GraphHandlerType.parse("")).toBeNull();
    expect(GraphHandlerType.parse("   ")).toBeNull();
    expect(GraphHandlerType.parse(" start")).toBeNull();
    expect(GraphHandlerType.parse("start ")).toBeNull();
    expect(GraphHandlerType.parse(null)).toBeNull();

    const registry = createGraphRegistry()
      .registerNode(makeNodeHandler("start"))
      .registerEdge(makeEdgeHandler("sequence"));

    expect(registry.hasNodeHandler(" start ")).toBe(false);
    expect(registry.hasEdgeHandler(" sequence ")).toBe(false);
    expect(() => registry.getNodeHandler(" start ")).toThrow(
      GraphRegistryError,
    );
    expect(() => registry.getEdgeHandler(" sequence ")).toThrow(
      GraphRegistryError,
    );
  });

  it("throws when seed lists contain duplicate types", () => {
    expect(() =>
      createGraphRegistry({
        nodes: [makeNodeHandler("step"), makeNodeHandler("step")],
      }),
    ).toThrowError(/Duplicate node handler type "step"/);

    expect(() =>
      createGraphRegistry({
        edges: [makeEdgeHandler("event"), makeEdgeHandler("event")],
      }),
    ).toThrowError(/Duplicate edge handler type "event"/);
  });
});
