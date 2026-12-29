import type { EdgeTypes, NodeTypes } from "@xyflow/svelte";
import { parseNonEmptyString } from "../guards.js";
import {
  GRAPH_ELEMENT_KIND,
  type GraphCanvasComponent,
  type GraphEdgeHandler,
  type GraphElementKind,
  type GraphNodeHandler,
} from "./contracts.js";

/**
 * Validated non-empty graph handler type key without leading or trailing whitespace.
 */
export type GraphHandlerType = string & {
  readonly __brand: "GraphHandlerType";
};

function parseGraphHandlerType(raw: unknown): GraphHandlerType | null {
  const parsed = parseNonEmptyString(raw);
  if (parsed === null || parsed !== raw) {
    return null;
  }
  return parsed as GraphHandlerType;
}

export const GraphHandlerType = Object.freeze({
  parse: parseGraphHandlerType,
});

/**
 * Error codes thrown by {@link GraphRegistry} operations.
 */
export const GRAPH_REGISTRY_ERROR_CODE = Object.freeze({
  INVALID_HANDLER_TYPE: "INVALID_HANDLER_TYPE",
  DUPLICATE_HANDLER_TYPE: "DUPLICATE_HANDLER_TYPE",
  UNKNOWN_HANDLER_TYPE: "UNKNOWN_HANDLER_TYPE",
} as const);

export type GraphRegistryErrorCode =
  (typeof GRAPH_REGISTRY_ERROR_CODE)[keyof typeof GRAPH_REGISTRY_ERROR_CODE];

/**
 * Descriptive error raised when registering or resolving graph node/edge handlers.
 */
export class GraphRegistryError extends Error {
  readonly code: GraphRegistryErrorCode;
  readonly kind: GraphElementKind;
  readonly handlerType: string;

  constructor({
    code,
    kind,
    handlerType,
    message,
  }: {
    code: GraphRegistryErrorCode;
    kind: GraphElementKind;
    handlerType: string;
    message: string;
  }) {
    super(message);
    this.name = "GraphRegistryError";
    this.code = code;
    this.kind = kind;
    this.handlerType = handlerType;
  }
}

interface ElementHandlerStore<
  THandler extends {
    readonly type: string;
    readonly canvasComponent: GraphCanvasComponent;
  },
> {
  register: (handler: THandler) => void;
  get: (type: string) => THandler;
  has: (type: string) => boolean;
  list: () => readonly THandler[];
  buildComponentMap: () => Record<string, GraphCanvasComponent>;
}

function validateHandlerType(
  rawType: unknown,
  kind: GraphElementKind,
): GraphHandlerType {
  const parsed = GraphHandlerType.parse(rawType);
  if (parsed === null) {
    throw new GraphRegistryError({
      code: GRAPH_REGISTRY_ERROR_CODE.INVALID_HANDLER_TYPE,
      kind,
      handlerType:
        typeof rawType === "string" ? rawType : String(rawType ?? ""),
      message: `Invalid ${kind} handler type ${JSON.stringify(rawType)}: expected a non-empty string without leading or trailing whitespace.`,
    });
  }
  return parsed;
}

function createElementHandlerStore<
  THandler extends {
    readonly type: string;
    readonly canvasComponent: GraphCanvasComponent;
  },
>(kind: GraphElementKind): ElementHandlerStore<THandler> {
  const handlers = new Map<GraphHandlerType, THandler>();

  return {
    register(handler: THandler): void {
      const type = validateHandlerType(handler?.type, kind);
      if (handlers.has(type)) {
        throw new GraphRegistryError({
          code: GRAPH_REGISTRY_ERROR_CODE.DUPLICATE_HANDLER_TYPE,
          kind,
          handlerType: type,
          message: `Duplicate ${kind} handler type "${type}": a ${kind} handler for "${type}" is already registered.`,
        });
      }
      handlers.set(type, handler);
    },

    get(rawType: string): THandler {
      const type = GraphHandlerType.parse(rawType);
      const handler = type !== null ? handlers.get(type) : undefined;
      if (!handler) {
        const registered = [...handlers.keys()];
        const availableSuffix =
          registered.length > 0
            ? ` Registered ${kind} types: ${registered.join(", ")}.`
            : ` No ${kind} handlers are registered.`;
        throw new GraphRegistryError({
          code: GRAPH_REGISTRY_ERROR_CODE.UNKNOWN_HANDLER_TYPE,
          kind,
          handlerType:
            typeof rawType === "string" ? rawType : String(rawType ?? ""),
          message: `Unknown ${kind} handler type "${String(rawType)}": no ${kind} handler is registered for "${String(rawType)}".${availableSuffix}`,
        });
      }
      return handler;
    },

    has(rawType: string): boolean {
      const type = GraphHandlerType.parse(rawType);
      return type !== null && handlers.has(type);
    },

    list(): readonly THandler[] {
      return Object.freeze([...handlers.values()]);
    },

    buildComponentMap(): Record<string, GraphCanvasComponent> {
      const map: Record<string, GraphCanvasComponent> = {};
      for (const [type, handler] of handlers) {
        map[type] = handler.canvasComponent;
      }
      return map;
    },
  };
}

/**
 * Optional initial handler lists passed when constructing a {@link GraphRegistry}.
 */
export interface GraphRegistrySeed<
  TNodeHandler extends GraphNodeHandler = GraphNodeHandler,
  TEdgeHandler extends GraphEdgeHandler = GraphEdgeHandler,
> {
  readonly nodes?: readonly TNodeHandler[];
  readonly edges?: readonly TEdgeHandler[];
}

/**
 * Registry mapping node and edge types to their abstract handlers and generating
 * `@xyflow/svelte` component type maps.
 */
export class GraphRegistry<
  TNodeHandler extends GraphNodeHandler = GraphNodeHandler,
  TEdgeHandler extends GraphEdgeHandler = GraphEdgeHandler,
> {
  private readonly nodeStore = createElementHandlerStore<TNodeHandler>(
    GRAPH_ELEMENT_KIND.NODE,
  );
  private readonly edgeStore = createElementHandlerStore<TEdgeHandler>(
    GRAPH_ELEMENT_KIND.EDGE,
  );

  constructor(seed: GraphRegistrySeed<TNodeHandler, TEdgeHandler> = {}) {
    if (seed.nodes) {
      this.registerNodes(seed.nodes);
    }
    if (seed.edges) {
      this.registerEdges(seed.edges);
    }
  }

  /**
   * Registers a single node handler. Throws {@link GraphRegistryError} on duplicate or invalid type.
   */
  registerNode<THandler extends TNodeHandler>(handler: THandler): this {
    this.nodeStore.register(handler);
    return this;
  }

  /**
   * Registers multiple node handlers in order.
   */
  registerNodes(handlers: readonly TNodeHandler[]): this {
    for (const handler of handlers) {
      this.nodeStore.register(handler);
    }
    return this;
  }

  /**
   * Registers a single edge handler. Throws {@link GraphRegistryError} on duplicate or invalid type.
   */
  registerEdge<THandler extends TEdgeHandler>(handler: THandler): this {
    this.edgeStore.register(handler);
    return this;
  }

  /**
   * Registers multiple edge handlers in order.
   */
  registerEdges(handlers: readonly TEdgeHandler[]): this {
    for (const handler of handlers) {
      this.edgeStore.register(handler);
    }
    return this;
  }

  /**
   * Resolves a registered node handler by type. Throws {@link GraphRegistryError} when unregistered.
   */
  getNodeHandler(type: string): TNodeHandler {
    return this.nodeStore.get(type);
  }

  /**
   * Resolves a registered edge handler by type. Throws {@link GraphRegistryError} when unregistered.
   */
  getEdgeHandler(type: string): TEdgeHandler {
    return this.edgeStore.get(type);
  }

  /**
   * Returns `true` when a node handler is registered for `type`.
   */
  hasNodeHandler(type: string): boolean {
    return this.nodeStore.has(type);
  }

  /**
   * Returns `true` when an edge handler is registered for `type`.
   */
  hasEdgeHandler(type: string): boolean {
    return this.edgeStore.has(type);
  }

  /**
   * Lists all registered node handlers in registration order.
   */
  listNodeHandlers(): readonly TNodeHandler[] {
    return this.nodeStore.list();
  }

  /**
   * Lists all registered edge handlers in registration order.
   */
  listEdgeHandlers(): readonly TEdgeHandler[] {
    return this.edgeStore.list();
  }

  /**
   * Builds a `@xyflow/svelte` `NodeTypes` map from registered node handlers.
   */
  getNodeTypes(): NodeTypes {
    return this.nodeStore.buildComponentMap() as NodeTypes;
  }

  /**
   * Builds a `@xyflow/svelte` `EdgeTypes` map from registered edge handlers.
   */
  getEdgeTypes(): EdgeTypes {
    return this.edgeStore.buildComponentMap() as EdgeTypes;
  }
}

/**
 * Creates a {@link GraphRegistry} instance optionally pre-populated with node and edge handlers.
 */
export function createGraphRegistry<
  TNodeHandler extends GraphNodeHandler = GraphNodeHandler,
  TEdgeHandler extends GraphEdgeHandler = GraphEdgeHandler,
>(
  seed?: GraphRegistrySeed<TNodeHandler, TEdgeHandler>,
): GraphRegistry<TNodeHandler, TEdgeHandler> {
  return new GraphRegistry<TNodeHandler, TEdgeHandler>(seed);
}
