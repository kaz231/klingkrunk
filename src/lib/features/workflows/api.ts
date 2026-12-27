import { transport } from "../../transport/index.js";
import type {
  CodingAgentModel,
  DetectedCodingAgent,
  Workflow,
  WorkflowEdgeInput,
  WorkflowLoopGroupInput,
  WorkflowNodeInput,
} from "./types.js";

export interface CreateProjectWorkflowParams {
  projectId: number;
  name: string;
  isDefault: boolean;
  branchTemplate: string;
  baseBranch?: string | null;
  nodes: WorkflowNodeInput[];
  edges: WorkflowEdgeInput[];
  loopGroups: WorkflowLoopGroupInput[];
}

export interface UpdateProjectWorkflowParams {
  workflowId: number;
  name: string;
  isDefault: boolean;
  branchTemplate: string;
  baseBranch?: string | null;
  nodes: WorkflowNodeInput[];
  edges: WorkflowEdgeInput[];
  loopGroups: WorkflowLoopGroupInput[];
}

export function listProjectWorkflows(projectId: number): Promise<Workflow[]> {
  return transport.request<Workflow[]>("list_project_workflows", {
    projectId,
  });
}

export function createProjectWorkflow({
  projectId,
  name,
  isDefault,
  branchTemplate,
  baseBranch = null,
  nodes,
  edges,
  loopGroups,
}: CreateProjectWorkflowParams): Promise<Workflow> {
  return transport.request<Workflow>("create_project_workflow", {
    projectId,
    name,
    isDefault,
    branchTemplate,
    baseBranch,
    nodes,
    edges,
    loopGroups,
  });
}

export function updateProjectWorkflow({
  workflowId,
  name,
  isDefault,
  branchTemplate,
  baseBranch = null,
  nodes,
  edges,
  loopGroups,
}: UpdateProjectWorkflowParams): Promise<Workflow> {
  return transport.request<Workflow>("update_project_workflow", {
    workflowId,
    name,
    isDefault,
    branchTemplate,
    baseBranch,
    nodes,
    edges,
    loopGroups,
  });
}

export function deleteProjectWorkflow(workflowId: number): Promise<void> {
  return transport.request<void>("delete_project_workflow", { workflowId });
}

export function detectCodingAgents(): Promise<DetectedCodingAgent[]> {
  return transport.request<DetectedCodingAgent[]>("detect_coding_agents");
}

export function listCodingAgentModels(
  agentId: string,
): Promise<CodingAgentModel[]> {
  return transport.request<CodingAgentModel[]>("list_coding_agent_models", {
    agentId,
  });
}

export function listProjectBlackboardExamples(
  projectId: number,
): Promise<Record<string, string[]>> {
  return transport.request<Record<string, string[]>>(
    "list_project_blackboard_examples",
    { projectId },
  );
}
