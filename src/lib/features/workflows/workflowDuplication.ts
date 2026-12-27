import type { CreateProjectWorkflowParams } from "./api.js";
import {
  cloneWorkflowForGraphInput,
  cloneWorkflowNodeForInput,
} from "./graphCodec.js";
import type { Workflow } from "./types.js";

export const DUPLICATE_NAME_SUFFIX = " - Copy";
export { cloneWorkflowNodeForInput };

/**
 * Formats the name for a duplicated workflow by appending the `- Copy` suffix.
 */
export function formatDuplicateWorkflowName(
  name: string | null | undefined,
): string {
  const base = String(name ?? "").trim();
  return base
    ? `${base}${DUPLICATE_NAME_SUFFIX}`
    : `Workflow${DUPLICATE_NAME_SUFFIX}`;
}

/**
 * Builds the `createProjectWorkflow` payload for duplicating an existing workflow.
 * Preserves `branch_template`, `base_branch`, and the full graph (`nodes`, `edges`,
 * `loop_groups`), sets `isDefault: false`, and appends ` - Copy` to the name.
 */
export function buildDuplicateWorkflowPayload(
  projectId: number,
  workflow: Partial<Workflow> | null | undefined,
): CreateProjectWorkflowParams {
  const graph = cloneWorkflowForGraphInput(workflow);
  return {
    projectId,
    name: formatDuplicateWorkflowName(workflow?.name),
    isDefault: false,
    branchTemplate: workflow?.branch_template ?? "",
    baseBranch: workflow?.base_branch ?? null,
    nodes: graph.nodes,
    edges: graph.edges,
    loopGroups: graph.loop_groups,
  };
}

export interface WorkflowsDuplicateApi {
  createProjectWorkflow: (
    params: CreateProjectWorkflowParams,
  ) => Promise<Workflow>;
}

/**
 * Executes the workflow duplication IPC request via `workflowsApi`.
 */
export function duplicateWorkflowRequest(
  workflowsApi: WorkflowsDuplicateApi,
  projectId: number,
  workflow: Partial<Workflow> | null | undefined,
): Promise<Workflow> {
  return workflowsApi.createProjectWorkflow(
    buildDuplicateWorkflowPayload(projectId, workflow),
  );
}
