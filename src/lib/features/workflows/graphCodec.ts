import {
  WORKFLOW_GRAPH_NODE_TYPE,
  WORKFLOW_NODE_EVENT,
  type Workflow,
  type WorkflowEdge,
  type WorkflowEdgeInput,
  type WorkflowGraphInput,
  type WorkflowLoopGroup,
  type WorkflowLoopGroupInput,
  type WorkflowNode,
  type WorkflowNodeEvent,
  type WorkflowNodeInput,
  type WorkflowStepAny,
  type WorkflowStepDraft,
} from "./types.js";

const DEFAULT_SCRIPT_RETRY_LIMIT = 3;
const START_NODE_KEY = "start";
const END_NODE_KEY = "end";

function cloneJson<T>(value: T | null | undefined): T | null {
  if (value === null || value === undefined) return null;
  return JSON.parse(JSON.stringify(value)) as T;
}

function isScriptType(stepType: string | null | undefined): boolean {
  return (
    stepType === WORKFLOW_GRAPH_NODE_TYPE.SCRIPT ||
    stepType === WORKFLOW_GRAPH_NODE_TYPE.JS_SCRIPT ||
    stepType === WORKFLOW_GRAPH_NODE_TYPE.MAKEFILE
  );
}

function normalizeRetryLimitForLoop(raw: unknown): number {
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 0) {
    return raw;
  }
  if (typeof raw === "string" && /^\d+$/.test(raw.trim())) {
    return Number(raw.trim());
  }
  return DEFAULT_SCRIPT_RETRY_LIMIT;
}

function findStartNode(nodes: readonly WorkflowNode[]): WorkflowNode | null {
  return (
    nodes.find((n) => n.node_type === WORKFLOW_GRAPH_NODE_TYPE.START) ?? null
  );
}

function isTerminalNode(node: WorkflowNode | undefined): boolean {
  return !node || node.node_type === WORKFLOW_GRAPH_NODE_TYPE.END;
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

function appendLinearBranch(
  nodes: WorkflowNodeInput[],
  edges: WorkflowEdgeInput[],
  parentKey: string,
  entryEvent: WorkflowNodeEvent,
  keyPrefix: string,
  subSteps: readonly WorkflowStepAny[],
  terminalKey: string,
  serializeNode: SingleStepSerializer,
  loopGroupKey: string | null = null,
): void {
  if (subSteps.length === 0) return;
  let prevKey = parentKey;
  let nextEvent: WorkflowNodeEvent = entryEvent;
  for (let i = 0; i < subSteps.length; i += 1) {
    const subKey = `${keyPrefix}_${i + 1}`;
    nodes.push(serializeNode(subSteps[i], subKey, loopGroupKey));
    edges.push({
      source_node_key: prevKey,
      event: nextEvent,
      target_node_key: subKey,
    });
    prevKey = subKey;
    nextEvent = WORKFLOW_NODE_EVENT.COMPLETED;
  }
  edges.push({
    source_node_key: prevKey,
    event: WORKFLOW_NODE_EVENT.COMPLETED,
    target_node_key: terminalKey,
  });
}

/**
 * Serializes linear draft steps (plus script failure loops and PR lifecycle branches)
 * into a unified `WorkflowGraphInput` (`nodes`, `edges`, `loop_groups`).
 */
export function serializeDraftStepsToGraph(
  steps: readonly WorkflowStepAny[] = [],
  serializeNode: SingleStepSerializer,
): WorkflowGraphInput {
  const nodes: WorkflowNodeInput[] = [
    {
      node_key: START_NODE_KEY,
      node_type: WORKFLOW_GRAPH_NODE_TYPE.START,
      label: null,
      command: "",
      loop_group_key: null,
      start_config: {},
      end_config: null,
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
    },
  ];
  const edges: WorkflowEdgeInput[] = [];
  const loop_groups: WorkflowLoopGroupInput[] = [];

  const mainKeys = steps.map((_, idx) => `step_${idx + 1}`);
  let prevKey = START_NODE_KEY;

  for (let idx = 0; idx < steps.length; idx += 1) {
    const step = steps[idx];
    const nodeKey = mainKeys[idx];
    const failureSteps = Array.isArray(step.failureSubWorkflow)
      ? step.failureSubWorkflow
      : [];
    const hasFailureLoop =
      isScriptType(step.stepType) && failureSteps.length > 0;
    const loopGroupKey = hasFailureLoop ? `loop_${nodeKey}` : null;

    nodes.push(serializeNode(step, nodeKey, loopGroupKey));
    edges.push({
      source_node_key: prevKey,
      event: WORKFLOW_NODE_EVENT.COMPLETED,
      target_node_key: nodeKey,
    });

    if (hasFailureLoop && loopGroupKey) {
      loop_groups.push({
        group_key: loopGroupKey,
        label: step.label?.trim() || null,
        iteration_limit: normalizeRetryLimitForLoop(step.retryLimit),
        entry_node_key: nodeKey,
      });
      appendLinearBranch(
        nodes,
        edges,
        nodeKey,
        WORKFLOW_NODE_EVENT.FAILED,
        `${nodeKey}_failure`,
        failureSteps,
        nodeKey,
        serializeNode,
        loopGroupKey,
      );
    }

    if (step.stepType === WORKFLOW_GRAPH_NODE_TYPE.CREATE_PULL_REQUEST) {
      appendLinearBranch(
        nodes,
        edges,
        nodeKey,
        WORKFLOW_NODE_EVENT.CODE_REVIEW_ASSIGNED,
        `${nodeKey}_review`,
        step.reviewSubWorkflow ?? [],
        END_NODE_KEY,
        serializeNode,
      );
      appendLinearBranch(
        nodes,
        edges,
        nodeKey,
        WORKFLOW_NODE_EVENT.PR_CONFLICT,
        `${nodeKey}_conflict`,
        step.conflictSubWorkflow ?? [],
        END_NODE_KEY,
        serializeNode,
      );
      appendLinearBranch(
        nodes,
        edges,
        nodeKey,
        WORKFLOW_NODE_EVENT.MERGED,
        `${nodeKey}_merged`,
        step.mergedSubWorkflow ?? [],
        END_NODE_KEY,
        serializeNode,
      );
      appendLinearBranch(
        nodes,
        edges,
        nodeKey,
        WORKFLOW_NODE_EVENT.PR_ACTION_FAILED,
        `${nodeKey}_action_failure`,
        step.actionFailureSubWorkflow?.steps ?? [],
        END_NODE_KEY,
        serializeNode,
      );
    }

    prevKey = nodeKey;
  }

  edges.push({
    source_node_key: prevKey,
    event: WORKFLOW_NODE_EVENT.COMPLETED,
    target_node_key: END_NODE_KEY,
  });

  nodes.push({
    node_key: END_NODE_KEY,
    node_type: WORKFLOW_GRAPH_NODE_TYPE.END,
    label: null,
    command: "",
    loop_group_key: null,
    start_config: null,
    end_config: {},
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
  });

  return { nodes, edges, loop_groups };
}

export type SingleNodeDeserializer = (node: WorkflowNode) => WorkflowStepDraft;

function collectBranchNodes(
  edges: readonly WorkflowEdge[],
  byKey: ReadonlyMap<string, WorkflowNode>,
  parentKey: string,
  entryEvent: WorkflowNodeEvent,
  stopNodeKey: string | null = null,
): WorkflowNode[] {
  const firstEdge = findOutgoingEdge(edges, parentKey, entryEvent);
  if (!firstEdge) return [];
  const collected: WorkflowNode[] = [];
  const visited = new Set<string>([parentKey]);
  let cursor: string | undefined = firstEdge.target_node_key;
  while (cursor && cursor !== stopNodeKey && !visited.has(cursor)) {
    visited.add(cursor);
    const node = byKey.get(cursor);
    if (isTerminalNode(node)) break;
    collected.push(node!);
    cursor = findOutgoingEdge(
      edges,
      cursor,
      WORKFLOW_NODE_EVENT.COMPLETED,
    )?.target_node_key;
  }
  return collected;
}

/**
 * Deserializes a saved `Workflow` (`nodes`, `edges`, `loop_groups`) into linear
 * UI `WorkflowStepDraft[]` for the workflow editor form.
 */
export function deserializeWorkflowToDraftSteps(
  workflow:
    Pick<Workflow, "nodes" | "edges" | "loop_groups"> | null | undefined,
  deserializeNode: SingleNodeDeserializer,
): WorkflowStepDraft[] {
  const nodes = Array.isArray(workflow?.nodes) ? workflow.nodes : [];
  const edges = sortEdgesByOrder(
    Array.isArray(workflow?.edges) ? workflow.edges : [],
  );
  const loopGroups: readonly WorkflowLoopGroup[] = Array.isArray(
    workflow?.loop_groups,
  )
    ? workflow.loop_groups
    : [];
  const byKey = new Map(nodes.map((n) => [n.node_key, n]));
  const loopGroupByEntry = new Map(
    loopGroups.map((g) => [g.entry_node_key, g]),
  );

  const mainNodes = collectMainChainNodes(nodes, edges);
  return mainNodes.map((node) => {
    const draft = deserializeNode(node);

    if (isScriptType(draft.stepType)) {
      const loopGroup = loopGroupByEntry.get(node.node_key);
      if (loopGroup) {
        const failureNodes = collectBranchNodes(
          edges,
          byKey,
          node.node_key,
          WORKFLOW_NODE_EVENT.FAILED,
          node.node_key,
        );
        (
          draft as { failureSubWorkflow: WorkflowStepDraft[] }
        ).failureSubWorkflow = failureNodes.map(deserializeNode);
        (draft as { retryLimit: number | string | null }).retryLimit =
          loopGroup.iteration_limit;
      }
    }

    if (draft.stepType === WORKFLOW_GRAPH_NODE_TYPE.CREATE_PULL_REQUEST) {
      draft.reviewSubWorkflow = collectBranchNodes(
        edges,
        byKey,
        node.node_key,
        WORKFLOW_NODE_EVENT.CODE_REVIEW_ASSIGNED,
      ).map(deserializeNode);
      draft.conflictSubWorkflow = collectBranchNodes(
        edges,
        byKey,
        node.node_key,
        WORKFLOW_NODE_EVENT.PR_CONFLICT,
      ).map(deserializeNode);
      draft.mergedSubWorkflow = collectBranchNodes(
        edges,
        byKey,
        node.node_key,
        WORKFLOW_NODE_EVENT.MERGED,
      ).map(deserializeNode);
      const afNodes = collectBranchNodes(
        edges,
        byKey,
        node.node_key,
        WORKFLOW_NODE_EVENT.PR_ACTION_FAILED,
      );
      if (afNodes.length > 0) {
        draft.actionFailureSubWorkflow = {
          watchedWorkflows: [],
          autoRetry: false,
          steps: afNodes.map(deserializeNode),
        };
      }
    }

    return draft;
  });
}
