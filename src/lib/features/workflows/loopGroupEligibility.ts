import {
  WORKFLOW_GRAPH_NODE_TYPE,
  WORKFLOW_VALIDATION_ERROR_KIND,
  type WorkflowFormLike,
  type WorkflowGraphEdgeDraft,
  type WorkflowGraphNodeDraft,
  type WorkflowLoopGroupDraft,
  type WorkflowValidationIssue,
} from "./types.js";

export interface IndexedAdjacency {
  adj: number[][];
  reverseAdj: number[][];
}

export const INELIGIBLE_LOOP_MEMBER_REASON = {
  NOT_ADJACENT: "not_adjacent",
  END_PATH: "end_path",
} as const;

export type IneligibleLoopMemberReason =
  (typeof INELIGIBLE_LOOP_MEMBER_REASON)[keyof typeof INELIGIBLE_LOOP_MEMBER_REASON];

export interface IneligibleLoopMember {
  idx: number;
  reason: IneligibleLoopMemberReason;
}

/**
 * Builds directed forward and reverse adjacency lists indexed by node position,
 * ignoring edges whose endpoints are missing from `keyToIdx`.
 */
export function buildIndexedAdjacency(
  nodeCount: number,
  edges: readonly WorkflowGraphEdgeDraft[],
  keyToIdx: ReadonlyMap<string, number>,
): IndexedAdjacency {
  const adj: number[][] = Array.from({ length: nodeCount }, () => []);
  const reverseAdj: number[][] = Array.from({ length: nodeCount }, () => []);
  for (const edge of edges) {
    const srcIdx = keyToIdx.get(String(edge.sourceNodeKey ?? "").trim());
    const tgtIdx = keyToIdx.get(String(edge.targetNodeKey ?? "").trim());
    if (srcIdx === undefined || tgtIdx === undefined) continue;
    adj[srcIdx].push(tgtIdx);
    reverseAdj[tgtIdx].push(srcIdx);
  }
  return { adj, reverseAdj };
}

/**
 * Returns `true` if `candidateIdx` has at least one incoming or outgoing edge
 * connecting it to any node in `memberIndices`.
 */
export function isAdjacentToMemberSet(
  candidateIdx: number,
  memberIndices: ReadonlySet<number>,
  adj: readonly (readonly number[])[],
  reverseAdj: readonly (readonly number[])[],
): boolean {
  for (const targetIdx of adj[candidateIdx] ?? []) {
    if (memberIndices.has(targetIdx)) return true;
  }
  for (const sourceIdx of reverseAdj[candidateIdx] ?? []) {
    if (memberIndices.has(sourceIdx)) return true;
  }
  return false;
}

/**
 * Returns `true` if `startIdx` has a directed path to any node in `endIndices`
 * without passing through any node in `blockedIndices`.
 */
export function hasDirectedPathToEndOutsideGroup(
  startIdx: number,
  blockedIndices: ReadonlySet<number>,
  endIndices: ReadonlySet<number>,
  adj: readonly (readonly number[])[],
): boolean {
  if (blockedIndices.has(startIdx)) return false;
  if (endIndices.has(startIdx)) return true;

  const visited = new Set<number>([startIdx]);
  const queue: number[] = [startIdx];
  for (let head = 0; head < queue.length; head += 1) {
    const u = queue[head];
    for (const v of adj[u] ?? []) {
      if (blockedIndices.has(v)) continue;
      if (endIndices.has(v)) return true;
      if (!visited.has(v)) {
        visited.add(v);
        queue.push(v);
      }
    }
  }
  return false;
}

/**
 * Computes the set of candidate node indices (not currently in `memberIndices`,
 * not start/end, and not in another loop group) eligible to join a loop group.
 */
export function computeEligibleCandidateIndices(
  nodes: readonly WorkflowGraphNodeDraft[],
  memberIndices: ReadonlySet<number>,
  endIndices: ReadonlySet<number>,
  adj: readonly (readonly number[])[],
  reverseAdj: readonly (readonly number[])[],
): Set<number> {
  const eligible = new Set<number>();
  for (let idx = 0; idx < nodes.length; idx += 1) {
    const node = nodes[idx];
    if (
      node.nodeType === WORKFLOW_GRAPH_NODE_TYPE.START ||
      node.nodeType === WORKFLOW_GRAPH_NODE_TYPE.END ||
      node.loopGroupKey
    ) {
      continue;
    }
    if (memberIndices.size === 0) {
      eligible.add(idx);
      continue;
    }
    if (
      isAdjacentToMemberSet(idx, memberIndices, adj, reverseAdj) &&
      !hasDirectedPathToEndOutsideGroup(idx, memberIndices, endIndices, adj)
    ) {
      eligible.add(idx);
    }
  }
  return eligible;
}

/**
 * Validates that every member of a loop group can be incrementally added from
 * `entryIdx` using bidirectional adjacency and end-path exclusion, returning any
 * ineligible members in node order.
 */
export function findIneligibleLoopGroupMembers(
  entryIdx: number,
  memberIndices: ReadonlySet<number>,
  endIndices: ReadonlySet<number>,
  adj: readonly (readonly number[])[],
  reverseAdj: readonly (readonly number[])[],
): IneligibleLoopMember[] {
  const eligible = new Set<number>([entryIdx]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const memberIdx of memberIndices) {
      if (eligible.has(memberIdx)) continue;
      if (
        isAdjacentToMemberSet(memberIdx, eligible, adj, reverseAdj) &&
        !hasDirectedPathToEndOutsideGroup(memberIdx, eligible, endIndices, adj)
      ) {
        eligible.add(memberIdx);
        changed = true;
      }
    }
  }

  const ineligible: IneligibleLoopMember[] = [];
  for (const memberIdx of memberIndices) {
    if (eligible.has(memberIdx)) continue;
    const reachesEnd = hasDirectedPathToEndOutsideGroup(
      memberIdx,
      eligible,
      endIndices,
      adj,
    );
    ineligible.push({
      idx: memberIdx,
      reason: reachesEnd
        ? INELIGIBLE_LOOP_MEMBER_REASON.END_PATH
        : INELIGIBLE_LOOP_MEMBER_REASON.NOT_ADJACENT,
    });
  }
  return ineligible;
}

/**
 * Computes the set of node keys eligible to be added to `groupKey`:
 * non-start, non-end, ungrouped nodes that either seed an empty group or have
 * an incoming/outgoing edge to a current member and no directed path to an end
 * node without passing through a current group member.
 */
export function getEligibleLoopGroupCandidateKeys(
  form: WorkflowFormLike | null | undefined,
  groupKey: string,
): Set<string> {
  const nodes: readonly WorkflowGraphNodeDraft[] = Array.isArray(form?.nodes)
    ? form.nodes
    : [];
  const edges: readonly WorkflowGraphEdgeDraft[] = Array.isArray(form?.edges)
    ? form.edges
    : [];
  if (!groupKey || nodes.length === 0) return new Set();

  const keyToIdx = new Map<string, number>();
  const endIndices = new Set<number>();
  const memberIndices = new Set<number>();
  for (let idx = 0; idx < nodes.length; idx += 1) {
    const node = nodes[idx];
    keyToIdx.set(node.nodeKey, idx);
    if (node.nodeType === WORKFLOW_GRAPH_NODE_TYPE.END) {
      endIndices.add(idx);
    } else if (
      node.nodeType !== WORKFLOW_GRAPH_NODE_TYPE.START &&
      node.loopGroupKey === groupKey
    ) {
      memberIndices.add(idx);
    }
  }

  const { adj, reverseAdj } = buildIndexedAdjacency(
    nodes.length,
    edges,
    keyToIdx,
  );
  const eligibleIndices = computeEligibleCandidateIndices(
    nodes,
    memberIndices,
    endIndices,
    adj,
    reverseAdj,
  );
  return new Set([...eligibleIndices].map((idx) => nodes[idx].nodeKey));
}

/**
 * Returns `true` when `nodeKey` can be added to `groupKey` (or is already a member).
 */
export function isNodeEligibleForLoopGroup(
  form: WorkflowFormLike | null | undefined,
  groupKey: string,
  nodeKey: string,
): boolean {
  const nodes: readonly WorkflowGraphNodeDraft[] = Array.isArray(form?.nodes)
    ? form.nodes
    : [];
  const target = nodes.find((n) => n.nodeKey === nodeKey);
  if (target?.loopGroupKey === groupKey) {
    return (
      target.nodeType !== WORKFLOW_GRAPH_NODE_TYPE.START &&
      target.nodeType !== WORKFLOW_GRAPH_NODE_TYPE.END
    );
  }
  return getEligibleLoopGroupCandidateKeys(form, groupKey).has(nodeKey);
}

function hasDirectedCycleInSubset(
  subset: ReadonlySet<number>,
  adjacency: readonly (readonly number[])[],
): boolean {
  const state = new Map<number, number>();
  function dfs(u: number): boolean {
    state.set(u, 1);
    for (const v of adjacency[u] ?? []) {
      if (!subset.has(v)) continue;
      const st = state.get(v) ?? 0;
      if (st === 1) return true;
      if (st === 0 && dfs(v)) return true;
    }
    state.set(u, 2);
    return false;
  }
  for (const nodeIdx of subset) {
    if ((state.get(nodeIdx) ?? 0) === 0 && dfs(nodeIdx)) {
      return true;
    }
  }
  return false;
}

export interface ValidateLoopGroupStructureParams {
  readonly group: WorkflowLoopGroupDraft;
  readonly nodes: readonly WorkflowGraphNodeDraft[];
  readonly keyToIdx: ReadonlyMap<string, number>;
  readonly endIndicesSet: ReadonlySet<number>;
  readonly adj: readonly (readonly number[])[];
  readonly reverseAdj: readonly (readonly number[])[];
  readonly limitError: string | null;
  readonly describeNode: (node: WorkflowGraphNodeDraft) => string;
}

/**
 * Validates a single loop group's limit, entry node, reachability, cycle
 * containment, loop-back/exit edges, and member eligibility.
 */
export function validateLoopGroupStructure({
  group,
  nodes,
  keyToIdx,
  endIndicesSet,
  adj,
  reverseAdj,
  limitError,
  describeNode,
}: ValidateLoopGroupStructureParams): WorkflowValidationIssue[] {
  const issues: WorkflowValidationIssue[] = [];
  const groupKey = String(group.groupKey ?? "").trim();
  const groupLabel =
    String(group.label ?? "").trim() || groupKey || "Loop group";

  if (limitError) {
    issues.push({
      kind: WORKFLOW_VALIDATION_ERROR_KIND.LOOP_GROUP,
      message: `Loop group '${groupLabel}': ${limitError}`,
      field: "iterationLimit",
      groupKey,
    });
  }

  const entryKey = String(group.entryNodeKey ?? "").trim();
  const entryIdx = keyToIdx.get(entryKey);
  if (!entryKey || entryIdx === undefined) {
    issues.push({
      kind: WORKFLOW_VALIDATION_ERROR_KIND.LOOP_GROUP,
      message: `Loop group '${groupLabel}' must specify a valid entry node.`,
      field: "entryNodeKey",
      groupKey,
    });
    return issues;
  }

  const entryNode = nodes[entryIdx];
  if (
    entryNode.nodeType === WORKFLOW_GRAPH_NODE_TYPE.START ||
    entryNode.nodeType === WORKFLOW_GRAPH_NODE_TYPE.END
  ) {
    issues.push({
      kind: WORKFLOW_VALIDATION_ERROR_KIND.LOOP_GROUP,
      message: `Loop group '${groupLabel}' entry node cannot be a start or end node.`,
      field: "entryNodeKey",
      groupKey,
      nodeKey: entryKey,
    });
    return issues;
  }

  if (entryNode.loopGroupKey !== groupKey) {
    issues.push({
      kind: WORKFLOW_VALIDATION_ERROR_KIND.LOOP_GROUP,
      message: `Loop group '${groupLabel}' entry node '${describeNode(entryNode)}' must belong to the loop group.`,
      field: "entryNodeKey",
      groupKey,
      nodeKey: entryKey,
    });
    return issues;
  }

  const memberSet = new Set<number>();
  for (let idx = 0; idx < nodes.length; idx += 1) {
    if (nodes[idx].loopGroupKey === groupKey) {
      memberSet.add(idx);
    }
  }

  for (let u = 0; u < adj.length; u += 1) {
    if (memberSet.has(u)) continue;
    for (const v of adj[u] ?? []) {
      if (memberSet.has(v) && v !== entryIdx) {
        issues.push({
          kind: WORKFLOW_VALIDATION_ERROR_KIND.LOOP_GROUP,
          message: `Edge from '${describeNode(nodes[u])}' enters loop group '${groupLabel}' at non-entry node '${describeNode(nodes[v])}'.`,
          groupKey,
          nodeKey: nodes[v].nodeKey,
        });
      }
    }
  }

  let hasLoopBack = false;
  let hasExit = false;
  for (const u of memberSet) {
    for (const v of adj[u] ?? []) {
      if (v === entryIdx) hasLoopBack = true;
      if (!memberSet.has(v)) hasExit = true;
    }
  }
  if (!hasLoopBack) {
    issues.push({
      kind: WORKFLOW_VALIDATION_ERROR_KIND.LOOP_GROUP,
      message: `Loop group '${groupLabel}' must have at least one loop-back edge targeting '${describeNode(entryNode)}'.`,
      groupKey,
      nodeKey: entryKey,
    });
  }
  if (!hasExit) {
    issues.push({
      kind: WORKFLOW_VALIDATION_ERROR_KIND.LOOP_GROUP,
      message: `Loop group '${groupLabel}' must have at least one exit edge leaving the loop group.`,
      groupKey,
    });
  }

  const visitedInGroup = new Set<number>([entryIdx]);
  const queue = [entryIdx];
  for (let head = 0; head < queue.length; head += 1) {
    const u = queue[head];
    for (const v of adj[u] ?? []) {
      if (memberSet.has(v) && !visitedInGroup.has(v)) {
        visitedInGroup.add(v);
        queue.push(v);
      }
    }
  }
  for (const memberIdx of memberSet) {
    if (!visitedInGroup.has(memberIdx)) {
      issues.push({
        kind: WORKFLOW_VALIDATION_ERROR_KIND.LOOP_GROUP,
        message: `Node '${describeNode(nodes[memberIdx])}' inside loop group '${groupLabel}' is unreachable from entry node '${describeNode(entryNode)}'.`,
        groupKey,
        nodeKey: nodes[memberIdx].nodeKey,
      });
    }
  }

  const bodyWithoutEntry = new Set(memberSet);
  bodyWithoutEntry.delete(entryIdx);
  if (hasDirectedCycleInSubset(bodyWithoutEntry, adj)) {
    issues.push({
      kind: WORKFLOW_VALIDATION_ERROR_KIND.LOOP_GROUP,
      message: `Loop group '${groupLabel}' contains a nested cycle that does not pass through entry node '${describeNode(entryNode)}'.`,
      groupKey,
      nodeKey: entryKey,
    });
  }

  const ineligibleMembers = findIneligibleLoopGroupMembers(
    entryIdx,
    memberSet,
    endIndicesSet,
    adj,
    reverseAdj,
  );
  for (const ineligible of ineligibleMembers) {
    const memberNode = nodes[ineligible.idx];
    const detail =
      ineligible.reason === INELIGIBLE_LOOP_MEMBER_REASON.END_PATH
        ? `has a directed path to an end node outside the loop group`
        : `is not adjacent to an eligible member of the loop group`;
    issues.push({
      kind: WORKFLOW_VALIDATION_ERROR_KIND.LOOP_GROUP,
      message: `Node '${describeNode(memberNode)}' inside loop group '${groupLabel}' ${detail}.`,
      groupKey,
      nodeKey: memberNode.nodeKey,
    });
  }

  return issues;
}
