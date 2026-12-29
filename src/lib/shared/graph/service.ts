import type { EdgeTypes, NodeTypes } from "@xyflow/svelte";
import {
  GRAPH_ELEMENT_KIND,
  resolveDefaultNodeHighlight,
  type GraphAddTriggerOption,
  type GraphEdgeHandler,
  type GraphEdgeHighlightState,
  type GraphEdgePath,
  type GraphEdgePathInput,
  type GraphNodeHandler,
  type GraphNodeHighlightState,
} from "./contracts.js";
import { computeGraphLayout } from "./layout.js";
import {
  computeEdgeRemovalPlan,
  executeAddEdge,
  executeAddNode,
  executeApplyAddOption,
  executeAssignContainerMember,
  executeCreateContainer,
  executeRemoveContainer,
  executeRemoveEdge,
  executeRemoveNode,
  executeUpdateEdge,
  executeUpdateNode,
} from "./mutations.js";
import type { GraphRegistry } from "./registry.js";
import {
  GRAPH_SERVICE_ERROR_CODE,
  type GraphAddEdgeInput,
  type GraphAddNodeInput,
  type GraphAddOptionsResult,
  type GraphApplyAddOptionParams,
  type GraphApplyAddOptionResult,
  type GraphCreateContainerInput,
  type GraphCreatableNodeOption,
  type GraphDocumentValidationResult,
  type GraphEdge,
  type GraphEdgeRemovalOptions,
  type GraphEdgeRemovalPlan,
  type GraphExistingTargetOption,
  type GraphHighlightMap,
  type GraphHighlightQuery,
  type GraphInput,
  type GraphLayoutOptions,
  type GraphLayoutResult,
  type GraphModel,
  type GraphMutationResult,
  type GraphNode,
  type GraphRemoveContainerOptions,
  type GraphRemoveNodeOptions,
  type GraphResolveAddOptionsParams,
  type GraphResult,
  type GraphSelection,
  type GraphUpdateEdgeInput,
} from "./types.js";
import {
  createServiceError,
  errResult,
  okResult,
  validateGraphElements,
  validateGraphStructure,
} from "./validation.js";

/**
 * Configuration options for constructing a {@link GraphService}.
 */
export interface GraphServiceOptions<
  TNodeHandler extends GraphNodeHandler = GraphNodeHandler,
  TEdgeHandler extends GraphEdgeHandler = GraphEdgeHandler,
  TContext = unknown,
> {
  readonly registry: GraphRegistry<TNodeHandler, TEdgeHandler>;
  readonly editable?: boolean;
  readonly defaultContext?: TContext;
}

/**
 * Shared abstract graph service encapsulating graph construction, layout,
 * hover/highlight resolution, selection, validation, add-option resolution,
 * edge-removal planning, and editable graph mutations via registered handlers.
 */
export class GraphService<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  TNodeData = any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  TEdgeData = any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  TContext = any,
> {
  private readonly registry: GraphRegistry<
    GraphNodeHandler<TNodeData, TContext>,
    GraphEdgeHandler<TEdgeData, TContext>
  >;
  private readonly editable: boolean;
  private readonly defaultContext: TContext;

  constructor(
    options: GraphServiceOptions<
      GraphNodeHandler<TNodeData, TContext>,
      GraphEdgeHandler<TEdgeData, TContext>,
      TContext
    >,
  ) {
    if (!options || !options.registry) {
      throw new Error("GraphService requires a valid GraphRegistry instance.");
    }
    this.registry = options.registry;
    this.editable = options.editable ?? true;
    this.defaultContext = (options.defaultContext ?? {}) as TContext;
  }

  get isEditable(): boolean {
    return this.editable;
  }

  getRegistry(): GraphRegistry<
    GraphNodeHandler<TNodeData, TContext>,
    GraphEdgeHandler<TEdgeData, TContext>
  > {
    return this.registry;
  }

  getNodeTypes(): NodeTypes {
    return this.registry.getNodeTypes();
  }

  getEdgeTypes(): EdgeTypes {
    return this.registry.getEdgeTypes();
  }

  private resolveContext(context?: TContext): TContext {
    return context !== undefined ? context : this.defaultContext;
  }

  private guardEditable<T>(): GraphResult<T> | null {
    if (this.editable) return null;
    return errResult(
      createServiceError(
        GRAPH_SERVICE_ERROR_CODE.READ_ONLY_GRAPH,
        "Graph service is configured as read-only; mutations are disabled.",
      ),
    );
  }

  /**
   * Validates structure, sizes, positions, containers, and handlers to construct
   * a laid-out {@link GraphModel}. Container nodes are emitted before their children.
   */
  buildGraph(
    graph: GraphInput<TNodeData, TEdgeData>,
    layoutOptions?: GraphLayoutOptions,
    context?: TContext,
  ): GraphResult<GraphModel<TNodeData, TEdgeData>> {
    const ctx = this.resolveContext(context);
    const structure = validateGraphStructure(this.registry, graph);
    if (structure.fatalError) {
      return errResult(structure.fatalError, structure.structuralIssues);
    }

    const validation = validateGraphElements(structure, graph, ctx);
    const layout = computeGraphLayout({
      graph,
      structure,
      context: ctx,
      options: layoutOptions,
    });

    const explicitRoots = new Set(layoutOptions?.rootNodeIds ?? []);
    const builtNodes: GraphNode<TNodeData>[] = [];
    const containers: (typeof graph.nodes)[number][] = [];
    const nonContainers: (typeof graph.nodes)[number][] = [];

    for (const rawNode of graph.nodes) {
      const handler = structure.nodeHandlers.get(rawNode.id)!;
      if (handler.isContainer) {
        containers.push(rawNode);
      } else {
        nonContainers.push(rawNode);
      }
    }

    for (const rawNode of [...containers, ...nonContainers]) {
      const handler = structure.nodeHandlers.get(rawNode.id)!;
      const size = layout.sizes.get(rawNode.id)!;
      const position = layout.positions.get(rawNode.id)!;
      const title = handler.getTitle
        ? handler.getTitle(rawNode.data, ctx)
        : handler.metadata.label;
      const nodeValidation = validation.nodeValidations.get(rawNode.id)!;
      builtNodes.push({
        id: rawNode.id,
        type: rawNode.type,
        data: rawNode.data,
        parentId: rawNode.parentId ?? null,
        position,
        width: size.width,
        height: size.height,
        ...(rawNode.zIndex !== undefined ? { zIndex: rawNode.zIndex } : {}),
        isRoot: Boolean(
          rawNode.isRoot || handler.isRoot || explicitRoots.has(rawNode.id),
        ),
        isContainer: Boolean(handler.isContainer),
        title,
        metadata: handler.metadata,
        validation: nodeValidation,
      });
    }

    const builtEdges: GraphEdge<TEdgeData>[] = graph.edges.map((rawEdge) => {
      const handler = structure.edgeHandlers.get(rawEdge.id)!;
      const handleMeta = layout.edgeHandles.get(rawEdge.id)!;
      const title = handler.getTitle
        ? handler.getTitle(rawEdge.data, ctx)
        : handler.metadata.label;
      const edgeValidation = validation.edgeValidations.get(rawEdge.id)!;
      return {
        id: rawEdge.id,
        type: rawEdge.type,
        source: rawEdge.source,
        target: rawEdge.target,
        sourceHandle: handleMeta.sourceHandle,
        targetHandle: handleMeta.targetHandle,
        data: rawEdge.data,
        ...(rawEdge.label !== undefined ? { label: rawEdge.label } : {}),
        ...(rawEdge.animated !== undefined
          ? { animated: rawEdge.animated }
          : {}),
        ...(rawEdge.class !== undefined ? { class: rawEdge.class } : {}),
        ...(rawEdge.zIndex !== undefined ? { zIndex: rawEdge.zIndex } : {}),
        title,
        metadata: handler.metadata,
        validation: edgeValidation,
        layoutMeta: handleMeta.layoutMeta,
      };
    });

    return okResult(
      {
        nodes: builtNodes,
        edges: builtEdges,
        bounds: layout.bounds,
        isValid: validation.isValid,
        issues: validation.issues,
      },
      validation.issues,
    );
  }

  /**
   * Computes layout coordinates, dimensions, edge handle slots, and graph bounds.
   */
  calculateLayout(
    graph: GraphInput<TNodeData, TEdgeData>,
    layoutOptions?: GraphLayoutOptions,
    context?: TContext,
  ): GraphResult<GraphLayoutResult> {
    const ctx = this.resolveContext(context);
    const structure = validateGraphStructure(this.registry, graph);
    if (structure.fatalError) {
      return errResult(structure.fatalError, structure.structuralIssues);
    }

    return okResult(
      computeGraphLayout({
        graph,
        structure,
        context: ctx,
        options: layoutOptions,
      }),
      structure.structuralIssues,
    );
  }

  /**
   * Validates the graph structure and runs registered node/edge validators.
   */
  validateGraph(
    graph: GraphInput<TNodeData, TEdgeData>,
    context?: TContext,
  ): GraphResult<GraphDocumentValidationResult> {
    const ctx = this.resolveContext(context);
    const structure = validateGraphStructure(this.registry, graph);
    if (structure.fatalError?.code === GRAPH_SERVICE_ERROR_CODE.INVALID_GRAPH) {
      return errResult(structure.fatalError, structure.structuralIssues);
    }
    const validation = validateGraphElements(structure, graph, ctx);
    return okResult(validation, validation.issues);
  }

  /**
   * Resolves hover and selection highlight state for a single node.
   */
  resolveNodeHighlight(
    graph: GraphInput<TNodeData, TEdgeData>,
    nodeId: string,
    query: GraphHighlightQuery = {},
    context?: TContext,
  ): GraphResult<GraphNodeHighlightState> {
    const ctx = this.resolveContext(context);
    const structure = validateGraphStructure(this.registry, graph);
    if (structure.fatalError) {
      return errResult(structure.fatalError, structure.structuralIssues);
    }

    const node = structure.nodeById.get(nodeId);
    const handler = structure.nodeHandlers.get(nodeId);
    if (!node || !handler) {
      return errResult(
        createServiceError(
          GRAPH_SERVICE_ERROR_CODE.NODE_NOT_FOUND,
          `Node "${nodeId}" does not exist.`,
          { elementKind: GRAPH_ELEMENT_KIND.NODE, targetId: nodeId },
        ),
      );
    }

    return okResult(
      this.computeNodeHighlight(graph, node, handler, query, ctx),
    );
  }

  /**
   * Resolves hover and selection highlight state for a single edge.
   */
  resolveEdgeHighlight(
    graph: GraphInput<TNodeData, TEdgeData>,
    edgeId: string,
    query: GraphHighlightQuery = {},
    context?: TContext,
  ): GraphResult<GraphEdgeHighlightState> {
    const ctx = this.resolveContext(context);
    const structure = validateGraphStructure(this.registry, graph);
    if (structure.fatalError) {
      return errResult(structure.fatalError, structure.structuralIssues);
    }

    const edge = structure.edgeById.get(edgeId);
    const handler = structure.edgeHandlers.get(edgeId);
    if (!edge || !handler) {
      return errResult(
        createServiceError(
          GRAPH_SERVICE_ERROR_CODE.EDGE_NOT_FOUND,
          `Edge "${edgeId}" does not exist.`,
          { elementKind: GRAPH_ELEMENT_KIND.EDGE, targetId: edgeId },
        ),
      );
    }

    return okResult(
      handler.getHighlightState(
        {
          edgeId: edge.id,
          sourceId: edge.source,
          targetId: edge.target,
          selectedId: query.selectedId ?? null,
          hoveredNodeIds: query.hoveredNodeIds ?? null,
          hoveredEdgeIds: query.hoveredEdgeIds ?? null,
          data: edge.data,
        },
        ctx,
      ),
    );
  }

  /**
   * Resolves highlight states for every node and edge in the graph.
   */
  resolveHighlights(
    graph: GraphInput<TNodeData, TEdgeData>,
    query: GraphHighlightQuery = {},
    context?: TContext,
  ): GraphResult<GraphHighlightMap> {
    const ctx = this.resolveContext(context);
    const structure = validateGraphStructure(this.registry, graph);
    if (structure.fatalError) {
      return errResult(structure.fatalError, structure.structuralIssues);
    }

    const nodes = new Map<string, GraphNodeHighlightState>();
    for (const node of graph.nodes) {
      const handler = structure.nodeHandlers.get(node.id)!;
      nodes.set(
        node.id,
        this.computeNodeHighlight(graph, node, handler, query, ctx),
      );
    }

    const edges = new Map<string, GraphEdgeHighlightState>();
    for (const edge of graph.edges) {
      const handler = structure.edgeHandlers.get(edge.id)!;
      edges.set(
        edge.id,
        handler.getHighlightState(
          {
            edgeId: edge.id,
            sourceId: edge.source,
            targetId: edge.target,
            selectedId: query.selectedId ?? null,
            hoveredNodeIds: query.hoveredNodeIds ?? null,
            hoveredEdgeIds: query.hoveredEdgeIds ?? null,
            data: edge.data,
          },
          ctx,
        ),
      );
    }

    return okResult({ nodes, edges });
  }

  /**
   * Routes the SVG path for an edge by delegating to its registered edge handler.
   */
  routeEdgePath(
    graph: GraphInput<TNodeData, TEdgeData>,
    edgeId: string,
    geometry: Omit<GraphEdgePathInput<TEdgeData>, "data">,
    context?: TContext,
  ): GraphResult<GraphEdgePath> {
    const ctx = this.resolveContext(context);
    const structure = validateGraphStructure(this.registry, graph);
    if (structure.fatalError) {
      return errResult(structure.fatalError, structure.structuralIssues);
    }

    const edge = structure.edgeById.get(edgeId);
    const handler = structure.edgeHandlers.get(edgeId);
    if (!edge || !handler) {
      return errResult(
        createServiceError(
          GRAPH_SERVICE_ERROR_CODE.EDGE_NOT_FOUND,
          `Edge "${edgeId}" does not exist.`,
          { elementKind: GRAPH_ELEMENT_KIND.EDGE, targetId: edgeId },
        ),
      );
    }

    return okResult(handler.routePath({ ...geometry, data: edge.data }, ctx));
  }

  /**
   * Selects a specific node by ID and returns its resolved handler metadata,
   * validation state, actions, and optional config component.
   */
  selectNode(
    graph: GraphInput<TNodeData, TEdgeData>,
    nodeId: string,
    context?: TContext,
  ): GraphResult<
    Extract<GraphSelection<TNodeData, TEdgeData, TContext>, { kind: "node" }>
  > {
    const ctx = this.resolveContext(context);
    const structure = validateGraphStructure(this.registry, graph);
    if (structure.fatalError) {
      return errResult(structure.fatalError, structure.structuralIssues);
    }

    const node = structure.nodeById.get(nodeId);
    const handler = structure.nodeHandlers.get(nodeId);
    if (!node || !handler) {
      return errResult(
        createServiceError(
          GRAPH_SERVICE_ERROR_CODE.NODE_NOT_FOUND,
          `Node "${nodeId}" does not exist.`,
          { elementKind: GRAPH_ELEMENT_KIND.NODE, targetId: nodeId },
        ),
      );
    }

    const title = handler.getTitle
      ? handler.getTitle(node.data, ctx)
      : handler.metadata.label;
    const validation = handler.validate(node.data, ctx);
    const actions = handler.getActions(node.data, ctx);

    return okResult({
      kind: GRAPH_ELEMENT_KIND.NODE,
      id: node.id,
      type: node.type,
      element: node,
      handler,
      title,
      metadata: handler.metadata,
      validation,
      actions,
      ...(handler.configComponent
        ? { configComponent: handler.configComponent }
        : {}),
    });
  }

  /**
   * Selects a specific edge by ID and returns its resolved handler metadata,
   * validation state, actions, and optional config component.
   */
  selectEdge(
    graph: GraphInput<TNodeData, TEdgeData>,
    edgeId: string,
    context?: TContext,
  ): GraphResult<
    Extract<GraphSelection<TNodeData, TEdgeData, TContext>, { kind: "edge" }>
  > {
    const ctx = this.resolveContext(context);
    const structure = validateGraphStructure(this.registry, graph);
    if (structure.fatalError) {
      return errResult(structure.fatalError, structure.structuralIssues);
    }

    const edge = structure.edgeById.get(edgeId);
    const handler = structure.edgeHandlers.get(edgeId);
    if (!edge || !handler) {
      return errResult(
        createServiceError(
          GRAPH_SERVICE_ERROR_CODE.EDGE_NOT_FOUND,
          `Edge "${edgeId}" does not exist.`,
          { elementKind: GRAPH_ELEMENT_KIND.EDGE, targetId: edgeId },
        ),
      );
    }

    const title = handler.getTitle
      ? handler.getTitle(edge.data, ctx)
      : handler.metadata.label;
    const validation = handler.validate(edge.data, ctx);
    const actions = handler.getActions(edge.data, ctx);

    return okResult({
      kind: GRAPH_ELEMENT_KIND.EDGE,
      id: edge.id,
      type: edge.type,
      element: edge,
      handler,
      title,
      metadata: handler.metadata,
      validation,
      actions,
      ...(handler.configComponent
        ? { configComponent: handler.configComponent }
        : {}),
    });
  }

  /**
   * Resolves a selected node or edge by element ID. Returns `null` when
   * `elementId` is null/undefined, or an explicit error if non-null and missing.
   */
  resolveSelection(
    graph: GraphInput<TNodeData, TEdgeData>,
    elementId: string | null | undefined,
    context?: TContext,
  ): GraphResult<GraphSelection<TNodeData, TEdgeData, TContext> | null> {
    const ctx = this.resolveContext(context);
    const structure = validateGraphStructure(this.registry, graph);
    if (structure.fatalError) {
      return errResult(structure.fatalError, structure.structuralIssues);
    }

    if (elementId === null || elementId === undefined) {
      return okResult(null);
    }

    if (structure.nodeById.has(elementId)) {
      return this.selectNode(graph, elementId, ctx);
    }
    if (structure.edgeById.has(elementId)) {
      return this.selectEdge(graph, elementId, ctx);
    }

    return errResult(
      createServiceError(
        GRAPH_SERVICE_ERROR_CODE.NODE_NOT_FOUND,
        `Selected graph element "${elementId}" does not exist.`,
        { targetId: elementId },
      ),
    );
  }

  /**
   * Resolves allowed outgoing triggers, creatable node templates, and eligible
   * existing target nodes for adding a branch from `sourceNodeId`.
   */
  resolveAddOptions(
    graph: GraphInput<TNodeData, TEdgeData>,
    sourceNodeId: string,
    params: GraphResolveAddOptionsParams = {},
    context?: TContext,
  ): GraphResult<GraphAddOptionsResult> {
    const ctx = this.resolveContext(context);
    const structure = validateGraphStructure(this.registry, graph);
    if (structure.fatalError) {
      return errResult(structure.fatalError, structure.structuralIssues);
    }

    const sourceNode = structure.nodeById.get(sourceNodeId);
    const sourceHandler = structure.nodeHandlers.get(sourceNodeId);
    if (!sourceNode || !sourceHandler) {
      return errResult(
        createServiceError(
          GRAPH_SERVICE_ERROR_CODE.NODE_NOT_FOUND,
          `Source node "${sourceNodeId}" does not exist.`,
          { elementKind: GRAPH_ELEMENT_KIND.NODE, targetId: sourceNodeId },
        ),
      );
    }

    const sourceTitle = sourceHandler.getTitle
      ? sourceHandler.getTitle(sourceNode.data, ctx)
      : sourceHandler.metadata.label;
    const outgoingEdges = graph.edges.filter((e) => e.source === sourceNodeId);

    const descriptor = sourceHandler.getAddOptions
      ? sourceHandler.getAddOptions(
          {
            nodeId: sourceNode.id,
            data: sourceNode.data,
            outgoingEdges: outgoingEdges.map((e) => ({
              id: e.id,
              type: e.type,
              target: e.target,
              targetType: structure.nodeById.get(e.target)?.type ?? "",
              data: e.data,
            })),
          },
          ctx,
        )
      : {
          canAddOutgoing: this.registry.listEdgeHandlers().length > 0,
          allowedTriggers: this.registry
            .listEdgeHandlers()
            .map((eh): GraphAddTriggerOption => ({
              id: eh.type,
              edgeType: eh.type,
              label: eh.metadata.label,
              description: eh.metadata.description,
              edgeData: eh.createDefaultData
                ? eh.createDefaultData(ctx)
                : undefined,
            })),
        };

    const allowedTriggers = descriptor.allowedTriggers.map((trigger) => {
      const edgeHandler = this.registry.hasEdgeHandler(trigger.edgeType)
        ? this.registry.getEdgeHandler(trigger.edgeType)
        : null;
      const existingEdgeCount = outgoingEdges.filter((e) => {
        if (e.type !== trigger.edgeType) return false;
        if (edgeHandler?.isEquivalent && trigger.edgeData !== undefined) {
          return edgeHandler.isEquivalent(
            e.data,
            trigger.edgeData as TEdgeData,
          );
        }
        return true;
      }).length;
      return {
        ...trigger,
        existingEdgeCount,
      };
    });

    const requestedDefault =
      params.defaultTriggerId ?? descriptor.defaultTriggerId;
    const defaultTriggerId = allowedTriggers.some(
      (t) => t.id === requestedDefault,
    )
      ? requestedDefault
      : allowedTriggers[0]?.id;

    const creatableNodeOptions: GraphCreatableNodeOption[] = [];
    if (descriptor.canAddOutgoing) {
      for (const handler of this.registry.listNodeHandlers()) {
        if (!handler.getCreateOptions) continue;
        for (const opt of handler.getCreateOptions(ctx)) {
          creatableNodeOptions.push({
            id: opt.id,
            nodeType: handler.type,
            label: opt.label,
            description: opt.description,
            category: opt.category,
            defaultData: opt.defaultData,
          });
        }
      }
    }

    const allowExistingTargets =
      descriptor.canAddOutgoing && descriptor.allowExistingTargets !== false;
    const existingTargetOptions: GraphExistingTargetOption[] = [];

    if (allowExistingTargets) {
      for (const candidate of graph.nodes) {
        const candidateHandler = structure.nodeHandlers.get(candidate.id)!;
        if (candidateHandler.isContainer) continue;

        const acceptedTriggers = allowedTriggers.filter((trigger) => {
          const edgeHandler = this.registry.hasEdgeHandler(trigger.edgeType)
            ? this.registry.getEdgeHandler(trigger.edgeType)
            : null;
          if (!edgeHandler) return false;

          const edgeData = (trigger.edgeData ?? {}) as TEdgeData;
          if (
            edgeHandler.canConnect &&
            !edgeHandler.canConnect(
              {
                sourceId: sourceNode.id,
                sourceType: sourceNode.type,
                sourceData: sourceNode.data,
                targetId: candidate.id,
                targetType: candidate.type,
                targetData: candidate.data,
                edgeData,
              },
              ctx,
            ).allowed
          ) {
            return false;
          }
          if (
            candidateHandler.canAcceptIncoming &&
            !candidateHandler.canAcceptIncoming(
              {
                targetId: candidate.id,
                targetData: candidate.data,
                sourceId: sourceNode.id,
                sourceType: sourceNode.type,
                sourceData: sourceNode.data,
                edgeType: trigger.edgeType,
                edgeData,
              },
              ctx,
            ).allowed
          ) {
            return false;
          }
          return true;
        });

        if (acceptedTriggers.length === 0) continue;

        const connectedTriggerIds = acceptedTriggers
          .filter((trigger) => {
            const edgeHandler = this.registry.getEdgeHandler(trigger.edgeType);
            return outgoingEdges.some((e) => {
              if (e.target !== candidate.id || e.type !== trigger.edgeType) {
                return false;
              }
              if (edgeHandler.isEquivalent && trigger.edgeData !== undefined) {
                return edgeHandler.isEquivalent(
                  e.data,
                  trigger.edgeData as TEdgeData,
                );
              }
              return true;
            });
          })
          .map((t) => t.id);

        const candidateTitle = candidateHandler.getTitle
          ? candidateHandler.getTitle(candidate.data, ctx)
          : candidateHandler.metadata.label;

        existingTargetOptions.push({
          nodeId: candidate.id,
          nodeType: candidate.type,
          title: candidateTitle,
          parentId: candidate.parentId ?? null,
          connectedTriggerIds,
        });
      }
    }

    return okResult({
      sourceNodeId: sourceNode.id,
      sourceNodeType: sourceNode.type,
      sourceTitle,
      sourceParentId: sourceNode.parentId ?? null,
      canAddOutgoing: descriptor.canAddOutgoing,
      ...(descriptor.reason !== undefined ? { reason: descriptor.reason } : {}),
      allowedTriggers,
      ...(defaultTriggerId !== undefined ? { defaultTriggerId } : {}),
      allowInsert: descriptor.allowInsert ?? true,
      allowParallel: descriptor.allowParallel ?? true,
      allowExistingTargets,
      creatableNodeOptions,
      existingTargetOptions,
    });
  }

  /**
   * Plans edge removal, calculating downstream unreachable nodes and emptied
   * containers without mutating the input graph.
   */
  planEdgeRemoval(
    graph: GraphInput<TNodeData, TEdgeData>,
    edgeId: string,
    options?: GraphEdgeRemovalOptions,
    context?: TContext,
  ): GraphResult<GraphEdgeRemovalPlan<TNodeData, TEdgeData>> {
    const ctx = this.resolveContext(context);
    const structure = validateGraphStructure(this.registry, graph);
    if (structure.fatalError) {
      return errResult(structure.fatalError, structure.structuralIssues);
    }
    return computeEdgeRemovalPlan(structure, graph, edgeId, options, ctx);
  }

  /**
   * Adds a new node to an editable graph.
   */
  addNode(
    graph: GraphInput<TNodeData, TEdgeData>,
    input: GraphAddNodeInput<TNodeData>,
    context?: TContext,
  ): GraphResult<GraphMutationResult<TNodeData, TEdgeData>> {
    const readOnlyErr =
      this.guardEditable<GraphMutationResult<TNodeData, TEdgeData>>();
    if (readOnlyErr) return readOnlyErr;
    return executeAddNode(
      this.registry,
      graph,
      input,
      this.resolveContext(context),
    );
  }

  /**
   * Updates an existing node's data in an editable graph.
   */
  updateNode(
    graph: GraphInput<TNodeData, TEdgeData>,
    nodeId: string,
    patchOrUpdater:
      Partial<TNodeData> | ((current: TNodeData) => TNodeData) | unknown,
    context?: TContext,
  ): GraphResult<GraphMutationResult<TNodeData, TEdgeData>> {
    const readOnlyErr =
      this.guardEditable<GraphMutationResult<TNodeData, TEdgeData>>();
    if (readOnlyErr) return readOnlyErr;
    return executeUpdateNode(
      this.registry,
      graph,
      nodeId,
      patchOrUpdater,
      this.resolveContext(context),
      false,
    );
  }

  /**
   * Removes a node from an editable graph, optionally bridging incoming edges
   * to its outgoing target and reconciling affected containers.
   */
  removeNode(
    graph: GraphInput<TNodeData, TEdgeData>,
    nodeId: string,
    options?: GraphRemoveNodeOptions,
    context?: TContext,
  ): GraphResult<GraphMutationResult<TNodeData, TEdgeData>> {
    const readOnlyErr =
      this.guardEditable<GraphMutationResult<TNodeData, TEdgeData>>();
    if (readOnlyErr) return readOnlyErr;
    return executeRemoveNode(
      this.registry,
      graph,
      nodeId,
      options,
      this.resolveContext(context),
    );
  }

  /**
   * Applies an add-node or connect-existing-node option in an editable graph,
   * supporting both parallel and insert branch modes.
   */
  applyAddOption(
    graph: GraphInput<TNodeData, TEdgeData>,
    params: GraphApplyAddOptionParams<TNodeData, TEdgeData>,
    context?: TContext,
  ): GraphResult<GraphApplyAddOptionResult<TNodeData, TEdgeData>> {
    const readOnlyErr =
      this.guardEditable<GraphApplyAddOptionResult<TNodeData, TEdgeData>>();
    if (readOnlyErr) return readOnlyErr;
    return executeApplyAddOption(
      this.registry,
      graph,
      params,
      this.resolveContext(context),
    );
  }

  /**
   * Adds an edge connecting two existing nodes in an editable graph.
   */
  addEdge(
    graph: GraphInput<TNodeData, TEdgeData>,
    input: GraphAddEdgeInput<TEdgeData>,
    context?: TContext,
  ): GraphResult<GraphMutationResult<TNodeData, TEdgeData>> {
    const readOnlyErr =
      this.guardEditable<GraphMutationResult<TNodeData, TEdgeData>>();
    if (readOnlyErr) return readOnlyErr;
    return executeAddEdge(
      this.registry,
      graph,
      input,
      this.resolveContext(context),
    );
  }

  /**
   * Updates an existing edge's endpoints, metadata, or data in an editable graph.
   */
  updateEdge(
    graph: GraphInput<TNodeData, TEdgeData>,
    edgeId: string,
    patch: GraphUpdateEdgeInput<TEdgeData>,
    context?: TContext,
  ): GraphResult<GraphMutationResult<TNodeData, TEdgeData>> {
    const readOnlyErr =
      this.guardEditable<GraphMutationResult<TNodeData, TEdgeData>>();
    if (readOnlyErr) return readOnlyErr;
    return executeUpdateEdge(
      this.registry,
      graph,
      edgeId,
      patch,
      this.resolveContext(context),
    );
  }

  /**
   * Removes an edge from an editable graph (pruning unreachable downstream nodes
   * unless `options.pruneUnreachable === false`).
   */
  removeEdge(
    graph: GraphInput<TNodeData, TEdgeData>,
    edgeId: string,
    options?: GraphEdgeRemovalOptions,
    context?: TContext,
  ): GraphResult<GraphMutationResult<TNodeData, TEdgeData>> {
    const readOnlyErr =
      this.guardEditable<GraphMutationResult<TNodeData, TEdgeData>>();
    if (readOnlyErr) return readOnlyErr;
    return executeRemoveEdge(
      this.registry,
      graph,
      edgeId,
      options,
      this.resolveContext(context),
    );
  }

  /**
   * Creates a container node in an editable graph and optionally assigns initial members.
   */
  createContainer(
    graph: GraphInput<TNodeData, TEdgeData>,
    input: GraphCreateContainerInput<TNodeData>,
    context?: TContext,
  ): GraphResult<GraphMutationResult<TNodeData, TEdgeData>> {
    const readOnlyErr =
      this.guardEditable<GraphMutationResult<TNodeData, TEdgeData>>();
    if (readOnlyErr) return readOnlyErr;
    return executeCreateContainer(
      this.registry,
      graph,
      input,
      this.resolveContext(context),
    );
  }

  /**
   * Updates an existing container node's data in an editable graph.
   */
  updateContainer(
    graph: GraphInput<TNodeData, TEdgeData>,
    containerId: string,
    patchOrUpdater:
      Partial<TNodeData> | ((current: TNodeData) => TNodeData) | unknown,
    context?: TContext,
  ): GraphResult<GraphMutationResult<TNodeData, TEdgeData>> {
    const readOnlyErr =
      this.guardEditable<GraphMutationResult<TNodeData, TEdgeData>>();
    if (readOnlyErr) return readOnlyErr;
    return executeUpdateNode(
      this.registry,
      graph,
      containerId,
      patchOrUpdater,
      this.resolveContext(context),
      true,
    );
  }

  /**
   * Assigns or unassigns a node's membership in a container in an editable graph.
   */
  assignContainerMember(
    graph: GraphInput<TNodeData, TEdgeData>,
    containerId: string,
    nodeId: string,
    included: boolean,
    context?: TContext,
  ): GraphResult<GraphMutationResult<TNodeData, TEdgeData>> {
    const readOnlyErr =
      this.guardEditable<GraphMutationResult<TNodeData, TEdgeData>>();
    if (readOnlyErr) return readOnlyErr;
    return executeAssignContainerMember(
      this.registry,
      graph,
      containerId,
      nodeId,
      included,
      this.resolveContext(context),
    );
  }

  /**
   * Removes a container node from an editable graph, unassigning its members by default.
   */
  removeContainer(
    graph: GraphInput<TNodeData, TEdgeData>,
    containerId: string,
    options?: GraphRemoveContainerOptions,
    context?: TContext,
  ): GraphResult<GraphMutationResult<TNodeData, TEdgeData>> {
    const readOnlyErr =
      this.guardEditable<GraphMutationResult<TNodeData, TEdgeData>>();
    if (readOnlyErr) return readOnlyErr;
    return executeRemoveContainer(
      this.registry,
      graph,
      containerId,
      options,
      this.resolveContext(context),
    );
  }

  private computeNodeHighlight(
    graph: GraphInput<TNodeData, TEdgeData>,
    node: GraphInput<TNodeData, TEdgeData>["nodes"][number],
    handler: GraphNodeHandler<TNodeData, TContext>,
    query: GraphHighlightQuery,
    ctx: TContext,
  ): GraphNodeHighlightState {
    const selectedId = query.selectedId ?? null;
    const hoveredNodeIds = query.hoveredNodeIds ?? null;
    const hoveredEdgeIds = query.hoveredEdgeIds ?? null;

    const connectedEdgeIds: string[] = [];
    let connectedToSelected = false;
    let connectedToHovered = false;

    for (const edge of graph.edges) {
      if (edge.source !== node.id && edge.target !== node.id) continue;
      connectedEdgeIds.push(edge.id);
      const otherNodeId = edge.source === node.id ? edge.target : edge.source;
      if (
        selectedId !== null &&
        (selectedId === edge.id || selectedId === otherNodeId)
      ) {
        connectedToSelected = true;
      }
      if (hoveredEdgeIds?.has(edge.id) || hoveredNodeIds?.has(otherNodeId)) {
        connectedToHovered = true;
      }
    }

    const input = {
      nodeId: node.id,
      selectedId,
      hoveredNodeIds,
      hoveredEdgeIds,
      connectedEdgeIds,
      connectedToSelected,
      connectedToHovered,
      data: node.data,
    };

    return handler.getHighlightState
      ? handler.getHighlightState(input, ctx)
      : resolveDefaultNodeHighlight(input);
  }
}

/**
 * Creates a {@link GraphService} backed by the given {@link GraphRegistry}.
 */
export function createGraphService<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  TNodeData = any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  TEdgeData = any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  TContext = any,
>(
  options: GraphServiceOptions<
    GraphNodeHandler<TNodeData, TContext>,
    GraphEdgeHandler<TEdgeData, TContext>,
    TContext
  >,
): GraphService<TNodeData, TEdgeData, TContext> {
  return new GraphService<TNodeData, TEdgeData, TContext>(options);
}
