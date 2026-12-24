// @ts-check
import { transport } from "../../transport/index.js";

/**
 * @typedef {import("./types.js").Workflow} Workflow
 * @typedef {import("./types.js").WorkflowStepInput} WorkflowStepInput
 * @typedef {import("./types.js").DetectedCodingAgent} DetectedCodingAgent
 * @typedef {import("./types.js").CodingAgentModel} CodingAgentModel
 */

/**
 * @param {number} projectId
 * @returns {Promise<Workflow[]>}
 */
export function listProjectWorkflows(projectId) {
  return transport.request("list_project_workflows", { projectId });
}

/**
 * @param {{ projectId: number, name: string, isDefault: boolean, branchTemplate: string, baseBranch?: string | null, steps: WorkflowStepInput[] }} params
 * @returns {Promise<Workflow>}
 */
export function createProjectWorkflow({
  projectId,
  name,
  isDefault,
  branchTemplate,
  baseBranch = null,
  steps,
}) {
  return transport.request("create_project_workflow", {
    projectId,
    name,
    isDefault,
    branchTemplate,
    baseBranch,
    steps,
  });
}

/**
 * @param {{ workflowId: number, name: string, isDefault: boolean, branchTemplate: string, baseBranch?: string | null, steps: WorkflowStepInput[] }} params
 * @returns {Promise<Workflow>}
 */
export function updateProjectWorkflow({
  workflowId,
  name,
  isDefault,
  branchTemplate,
  baseBranch = null,
  steps,
}) {
  return transport.request("update_project_workflow", {
    workflowId,
    name,
    isDefault,
    branchTemplate,
    baseBranch,
    steps,
  });
}

/**
 * @param {number} workflowId
 * @returns {Promise<void>}
 */
export function deleteProjectWorkflow(workflowId) {
  return transport.request("delete_project_workflow", { workflowId });
}

/**
 * @returns {Promise<DetectedCodingAgent[]>}
 */
export function detectCodingAgents() {
  return transport.request("detect_coding_agents");
}

/**
 * @param {string} agentId
 * @returns {Promise<CodingAgentModel[]>}
 */
export function listCodingAgentModels(agentId) {
  return transport.request("list_coding_agent_models", { agentId });
}

/**
 * @param {number} projectId
 * @returns {Promise<Record<string, string[]>>}
 */
export function listProjectBlackboardExamples(projectId) {
  return transport.request("list_project_blackboard_examples", { projectId });
}
