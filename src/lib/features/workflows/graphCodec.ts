import {
  WORKFLOW_GRAPH_NODE_TYPE,
  WORKFLOW_NODE_EVENT,
  type Workflow,
  type WorkflowEdge,
  type WorkflowEdgeInput,
  type WorkflowGraphEdgeDraft,
  type WorkflowGraphInput,
  type WorkflowGraphNodeDraft,
  type WorkflowGraphNodeType,
  type WorkflowLoopGroup,
  type WorkflowLoopGroupDraft,
  type WorkflowLoopGroupInput,
  type WorkflowNode,
  type WorkflowNodeEvent,
  type WorkflowNodeInput,
  type WorkflowStepAny,
  type WorkflowStepDraft,
} from "./types.js";

export const START_NODE_KEY = "start";
export const END_NODE_KEY = "end";
export const DEFAULT_LOOP_ITERATION_LIMIT = 3;

function cloneJson<T>(value: T | null | undefined): T | null {
  if (value === null || value === undefined) return null;
  return JSON.parse(JSON.stringify(value)) as T;
}

function trimOrNull(val: unknown): string | null {
  const trimmed = String(val ?? "").trim();
  return trimmed || null;
}

function normalizeLoopIterationLimit(raw: unknown): number {
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 0) {
    return raw;
  }
  if (typeof raw === "string" && /^\d+$/.test(raw.trim())) {
    return Number(raw.trim());
  }
  return DEFAULT_LOOP_ITERATION_LIMIT;
}

function findStartNode(nodes: readonly WorkflowNode[]): WorkflowNode | null {
  return (
    nodes.find((n) => n.node_type === WORKFLOW_GRAPH_NODE_TYPE.START) ?? null
  );
}

function sortEdgesByOrder(edges: readonly WorkflowEdge[]): WorkflowEdge[] {
  return [...edges].sort((a, b) => {
    const orderDiff = (a.edge_order ?? 0) - (b.edge_order ?? 0);
    return orderDiff !== 0 ? orderDiff : (a.id ?? 0) - (b.id ?? 0);
  });
}

function findOutgoingEdge(
  edges: readonly WorkflowEdge[],
  sourceNodeKey: string,
  event: WorkflowNodeEvent,
): WorkflowEdge | undefined {
  return edges.find(
    (edge) => edge.source_node_key === sourceNodeKey && edge.event === event,
  );
}

function collectMainChainNodes(
  nodes: readonly WorkflowNode[],
  edges: readonly WorkflowEdge[],
): WorkflowNode[] {
  if (nodes.length === 0) return [];
  const byKey = new Map(nodes.map((node) => [node.node_key, node]));
  const ordered: WorkflowNode[] = [];
  const visited = new Set<string>();

  const startNode = findStartNode(nodes);
  if (!startNode) return [];
  visited.add(startNode.node_key);
  let cursor = findOutgoingEdge(
    edges,
    startNode.node_key,
    WORKFLOW_NODE_EVENT.COMPLETED,
  )?.target_node_key;
  while (cursor && !visited.has(cursor)) {
    visited.add(cursor);
    const node = byKey.get(cursor);
    if (!node || node.node_type === WORKFLOW_GRAPH_NODE_TYPE.END) break;
    ordered.push(node);
    cursor = findOutgoingEdge(
      edges,
      cursor,
      WORKFLOW_NODE_EVENT.COMPLETED,
    )?.target_node_key;
  }
  return ordered;
}

/**
 * Returns non-start, non-end workflow nodes ordered along the main `completed`
 * path from the `start` node, followed by any remaining executable nodes.
 */
export function orderWorkflowPreviewNodes(
  workflow: Pick<Workflow, "nodes" | "edges"> | null | undefined,
): WorkflowNode[] {
  const nodes = Array.isArray(workflow?.nodes) ? workflow.nodes : [];
  if (nodes.length === 0) return [];
  const edges = sortEdgesByOrder(
    Array.isArray(workflow?.edges) ? workflow.edges : [],
  );
  const ordered = collectMainChainNodes(nodes, edges);
  const seen = new Set(ordered.map((node) => node.node_key));

  for (const node of nodes) {
    if (
      !seen.has(node.node_key) &&
      node.node_type !== WORKFLOW_GRAPH_NODE_TYPE.START &&
      node.node_type !== WORKFLOW_GRAPH_NODE_TYPE.END
    ) {
      ordered.push(node);
    }
  }

  return ordered;
}

/**
 * Strips persistence identifiers from a saved `WorkflowNode` to build a `WorkflowNodeInput`.
 */
export function cloneWorkflowNodeForInput(
  node: WorkflowNode | WorkflowNodeInput,
): WorkflowNodeInput {
  return {
    node_key: node.node_key,
    node_type: node.node_type,
    label: node.label ?? null,
    command: node.command ?? "",
    loop_group_key: node.loop_group_key ?? null,
    start_config: cloneJson(node.start_config),
    end_config: cloneJson(node.end_config),
    config: cloneJson(node.config),
    github_config: cloneJson(node.github_config),
    commit_push_config: cloneJson(node.commit_push_config),
    create_pr_config: cloneJson(node.create_pr_config),
    update_pr_description_config: cloneJson(node.update_pr_description_config),
    js_script_config: cloneJson(node.js_script_config),
    js_install_config: cloneJson(node.js_install_config),
    makefile_config: cloneJson(node.makefile_config),
    slack_notification: cloneJson(node.slack_notification),
    issue_update: cloneJson(node.issue_update),
    retry_limit: node.retry_limit ?? null,
  };
}

/**
 * Converts a saved `Workflow` into a deep-cloned `WorkflowGraphInput` suitable for
 * `createProjectWorkflow` or `updateProjectWorkflow`.
 */
export function cloneWorkflowForGraphInput(
  workflow:
    | Partial<Pick<Workflow, "nodes" | "edges" | "loop_groups">>
    | null
    | undefined,
): WorkflowGraphInput {
  const nodes = Array.isArray(workflow?.nodes)
    ? workflow.nodes.map(cloneWorkflowNodeForInput)
    : [];
  const edges = sortEdgesByOrder(
    Array.isArray(workflow?.edges) ? workflow.edges : [],
  ).map((edge): WorkflowEdgeInput => ({
    source_node_key: edge.source_node_key,
    event: edge.event,
    target_node_key: edge.target_node_key,
  }));
  const loop_groups = Array.isArray(workflow?.loop_groups)
    ? workflow.loop_groups.map((group): WorkflowLoopGroupInput => ({
        group_key: group.group_key,
        label: group.label ?? null,
        iteration_limit: group.iteration_limit,
        entry_node_key: group.entry_node_key,
      }))
    : [];
  return { nodes, edges, loop_groups };
}

export type SingleStepSerializer = (
  step: WorkflowStepAny,
  nodeKey: string,
  loopGroupKey?: string | null,
) => WorkflowNodeInput;

export type SingleNodeDeserializer = (node: WorkflowNode) => WorkflowStepDraft;

export interface WorkflowGraphDraftState {
  nodes: WorkflowGraphNodeDraft[];
  edges: WorkflowGraphEdgeDraft[];
  loopGroups: WorkflowLoopGroupDraft[];
}

function emptyWorkflowNodeInput(
  nodeKey: string,
  nodeType: WorkflowGraphNodeType,
  label: string | null,
): WorkflowNodeInput {
  return {
    node_key: nodeKey,
    node_type: nodeType,
    label,
    command: "",
    loop_group_key: null,
    start_config: nodeType === WORKFLOW_GRAPH_NODE_TYPE.START ? {} : null,
    end_config: nodeType === WORKFLOW_GRAPH_NODE_TYPE.END ? {} : null,
    config: null,
    github_config: null,
    commit_push_config: null,
    create_pr_config: null,
    update_pr_description_config: null,
    js_script_config: null,
    js_install_config: null,
    makefile_config: null,
    slack_notification: null,
    issue_update: null,
    retry_limit: null,
  };
}

/**
 * Builds the minimal valid graph draft (`start --completed--> end`).
 */
export function createMinimalGraphDraft(
  allocKey: () => number,
): WorkflowGraphDraftState {
  return {
    nodes: [
      {
        localKey: allocKey(),
        nodeKey: START_NODE_KEY,
        nodeType: WORKFLOW_GRAPH_NODE_TYPE.START,
        label: "",
        loopGroupKey: null,
        step: null,
      },
      {
        localKey: allocKey(),
        nodeKey: END_NODE_KEY,
        nodeType: WORKFLOW_GRAPH_NODE_TYPE.END,
        label: "",
        loopGroupKey: null,
        step: null,
      },
    ],
    edges: [
      {
        localKey: allocKey(),
        sourceNodeKey: START_NODE_KEY,
        event: WORKFLOW_NODE_EVENT.COMPLETED,
        targetNodeKey: END_NODE_KEY,
      },
    ],
    loopGroups: [],
  };
}

/**
 * Serializes editor graph drafts (`nodes`, `edges`, `loopGroups`) into the IPC `WorkflowGraphInput`.
 */
export function serializeFormGraphToInput(
  graph: {
    nodes?: readonly WorkflowGraphNodeDraft[];
    edges?: readonly WorkflowGraphEdgeDraft[];
    loopGroups?: readonly WorkflowLoopGroupDraft[];
  },
  serializeStep: SingleStepSerializer,
): WorkflowGraphInput {
  const rawNodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
  const rawEdges = Array.isArray(graph?.edges) ? graph.edges : [];
  const rawGroups = Array.isArray(graph?.loopGroups) ? graph.loopGroups : [];

  const nodes: WorkflowNodeInput[] = rawNodes.map((node) => {
    const nodeKey = String(node.nodeKey ?? "").trim();
    const label = trimOrNull(node.label);
    if (
      node.nodeType === WORKFLOW_GRAPH_NODE_TYPE.START ||
      node.nodeType === WORKFLOW_GRAPH_NODE_TYPE.END
    ) {
      return emptyWorkflowNodeInput(nodeKey, node.nodeType, label);
    }
    const stepInput: WorkflowStepAny = node.step
      ? {
          ...node.step,
          label: label ?? trimOrNull(node.step.label) ?? "",
        }
      : {
          stepType: node.nodeType,
          label: label ?? "",
          command: "",
        };
    const serialized = serializeStep(
      stepInput,
      nodeKey,
      trimOrNull(node.loopGroupKey),
    );
    return {
      ...serialized,
      label: label ?? serialized.label ?? null,
      loop_group_key: trimOrNull(node.loopGroupKey),
    };
  });

  const edges: WorkflowEdgeInput[] = rawEdges.map((edge) => ({
    source_node_key: String(edge.sourceNodeKey ?? "").trim(),
    event: edge.event,
    target_node_key: String(edge.targetNodeKey ?? "").trim(),
  }));

  const loop_groups: WorkflowLoopGroupInput[] = rawGroups.map((group) => ({
    group_key: String(group.groupKey ?? "").trim(),
    label: trimOrNull(group.label),
    iteration_limit: normalizeLoopIterationLimit(group.iterationLimit),
    entry_node_key: String(group.entryNodeKey ?? "").trim(),
  }));

  return { nodes, edges, loop_groups };
}

/**
 * Deserializes a saved `Workflow` (`nodes`, `edges`, `loop_groups`) into unified
 * graph editor drafts (`nodes`, `edges`, `loopGroups`).
 */
export function deserializeWorkflowToFormGraph(
  workflow:
    Pick<Workflow, "nodes" | "edges" | "loop_groups"> | null | undefined,
  deserializeNode: SingleNodeDeserializer,
  allocKey: () => number,
): WorkflowGraphDraftState {
  const rawNodes = Array.isArray(workflow?.nodes) ? workflow.nodes : [];
  if (rawNodes.length === 0) {
    return createMinimalGraphDraft(allocKey);
  }

  const rawEdges = sortEdgesByOrder(
    Array.isArray(workflow?.edges) ? workflow.edges : [],
  );
  const rawGroups: readonly WorkflowLoopGroup[] = Array.isArray(
    workflow?.loop_groups,
  )
    ? workflow.loop_groups
    : [];

  const nodes: WorkflowGraphNodeDraft[] = rawNodes.map((node) => {
    const isTerminal =
      node.node_type === WORKFLOW_GRAPH_NODE_TYPE.START ||
      node.node_type === WORKFLOW_GRAPH_NODE_TYPE.END;
    const step = isTerminal ? null : deserializeNode(node);
    return {
      localKey: step?.localKey ?? allocKey(),
      nodeKey: node.node_key,
      nodeType: node.node_type,
      label: node.label ?? "",
      loopGroupKey: node.loop_group_key ?? null,
      step,
    };
  });

  const edges: WorkflowGraphEdgeDraft[] = rawEdges.map((edge) => ({
    localKey: allocKey(),
    sourceNodeKey: edge.source_node_key,
    event: edge.event,
    targetNodeKey: edge.target_node_key,
  }));

  const loopGroups: WorkflowLoopGroupDraft[] = rawGroups.map((group) => ({
    localKey: allocKey(),
    groupKey: group.group_key,
    label: group.label ?? "",
    iterationLimit: group.iteration_limit,
    entryNodeKey: group.entry_node_key,
  }));

  return { nodes, edges, loopGroups };
}
