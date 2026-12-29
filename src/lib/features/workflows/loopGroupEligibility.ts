import {
  WORKFLOW_GRAPH_NODE_TYPE,
  type WorkflowGraphEdgeDraft,
  type WorkflowGraphNodeDraft,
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
