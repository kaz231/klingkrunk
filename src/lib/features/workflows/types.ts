import type { LlmModelInfo } from "$lib/features/connectors";
import type {
  GithubWorkflowInfo,
  JsInstallTarget,
  JsPackageInfo,
  MakefileInfo,
  Project,
  ProjectTechnologies,
  PrTemplateInfo,
} from "$lib/features/projects";
import type { DynamicModelsByAgent } from "$lib/shared/utils/codingAgents.js";
import type { BadgeVariant } from "$lib/ui/components/Badge.svelte";

export interface AiAgentConfig {
  agent: string;
  model: string | null;
  effort: string | null;
  permission_mode: string;
  sandbox?: boolean;
  interactive: boolean;
  prompt: string;
}

export interface GithubMcpStepConfig {
  tool: string;
  owner?: string | null;
  repo?: string | null;
  title?: string | null;
  body?: string | null;
  head?: string | null;
  base?: string | null;
  draft?: boolean | null;
  pull_number?: number | null;
  issue_number?: number | null;
  event?: string | null;
  workflow_id?: string | null;
  ref_name?: string | null;
  run_id?: number | null;
  job_id?: number | null;
  extra_args_json?: string | null;
}

export interface CommitPushStepConfig {
  message_template: string;
  summary_prompt?: string | null;
  agent: string;
  model?: string | null;
  effort?: string | null;
}

export const WORKFLOW_GRAPH_NODE_TYPE = Object.freeze({
  START: "start",
  END: "end",
  SCRIPT: "script",
  AI_AGENT: "ai_agent",
  GITHUB_MCP: "github_mcp",
  COMMIT_PUSH: "commit_push",
  CREATE_PULL_REQUEST: "create_pull_request",
  UPDATE_PR_DESCRIPTION: "update_pr_description",
  JS_SCRIPT: "js_script",
  JS_INSTALL: "js_install",
  MAKEFILE: "makefile",
  ISSUE_UPDATE: "issue_update",
  SLACK_NOTIFICATION: "slack_notification",
} as const);

export type WorkflowGraphNodeType =
  (typeof WORKFLOW_GRAPH_NODE_TYPE)[keyof typeof WORKFLOW_GRAPH_NODE_TYPE];

export const WORKFLOW_NODE_EVENT = Object.freeze({
  COMPLETED: "completed",
  FAILED: "failed",
  CODE_MODIFIED: "code_modified",
  NOT_MODIFIED: "not_modified",
  CODE_REVIEW_ASSIGNED: "code_review_assigned",
  MERGED: "merged",
  PR_CONFLICT: "pr_conflict",
  PR_ACTION_FAILED: "pr_action_failed",
} as const);

export type WorkflowNodeEvent =
  (typeof WORKFLOW_NODE_EVENT)[keyof typeof WORKFLOW_NODE_EVENT];

export const WORKFLOW_VALIDATION_ERROR_KIND = Object.freeze({
  METADATA: "metadata",
  NODE: "node",
  EDGE: "edge",
  LOOP_GROUP: "loop_group",
  GRAPH: "graph",
} as const);

export type WorkflowValidationErrorKind =
  (typeof WORKFLOW_VALIDATION_ERROR_KIND)[keyof typeof WORKFLOW_VALIDATION_ERROR_KIND];

export interface WorkflowValidationErrorDetails {
  kind: WorkflowValidationErrorKind;
  field?: string;
  node_key?: string;
  group_key?: string;
}

export type StartNodeConfig = Record<string, never>;
export type EndNodeConfig = Record<string, never>;

export interface CreatePullRequestStepConfig {
  template_path?: string | null;
  custom_template?: string;
  prompt?: string;
  agent: string;
  model?: string | null;
  effort?: string | null;
  base_branch?: string | null;
  draft?: boolean;
}

export interface UpdatePrDescriptionStepConfig {
  prompt?: string;
  agent: string;
  model?: string | null;
  effort?: string | null;
  base_branch?: string | null;
}

export interface JsScriptStepConfig {
  package_manager: string;
  script: string;
  cwd?: string;
  args?: string;
}

export interface JsInstallStepConfig {
  package_manager: string;
  cwd?: string;
  args?: string;
}

export interface MakefileStepConfig {
  makefile_path?: string;
  target: string;
  args?: string;
}

export interface SlackNotificationConfig {
  channel_id: string;
  message_template: string;
}

export interface IssueUpdateConfig {
  status: string;
  assign_to_me: boolean;
  skip_if_failed: boolean;
  status_condition: string;
}

export interface WorkflowNodeInput {
  node_key: string;
  node_type: WorkflowGraphNodeType | string;
  label?: string | null;
  command?: string;
  loop_group_key?: string | null;
  start_config?: StartNodeConfig | null;
  end_config?: EndNodeConfig | null;
  config?: AiAgentConfig | null;
  github_config?: GithubMcpStepConfig | null;
  commit_push_config?: CommitPushStepConfig | null;
  create_pr_config?: CreatePullRequestStepConfig | null;
  update_pr_description_config?: UpdatePrDescriptionStepConfig | null;
  js_script_config?: JsScriptStepConfig | null;
  js_install_config?: JsInstallStepConfig | null;
  makefile_config?: MakefileStepConfig | null;
  slack_notification?: SlackNotificationConfig | null;
  issue_update?: IssueUpdateConfig | null;
  retry_limit?: number | null;
}

export interface WorkflowNode {
  id: number;
  workflow_id: number;
  node_key: string;
  node_type: WorkflowGraphNodeType;
  label: string | null;
  command: string;
  loop_group_key: string | null;
  start_config: StartNodeConfig | null;
  end_config: EndNodeConfig | null;
  config: AiAgentConfig | null;
  github_config: GithubMcpStepConfig | null;
  commit_push_config: CommitPushStepConfig | null;
  create_pr_config: CreatePullRequestStepConfig | null;
  update_pr_description_config?: UpdatePrDescriptionStepConfig | null;
  js_script_config: JsScriptStepConfig | null;
  js_install_config: JsInstallStepConfig | null;
  makefile_config?: MakefileStepConfig | null;
  slack_notification: SlackNotificationConfig | null;
  issue_update?: IssueUpdateConfig | null;
  retry_limit?: number | null;
}

export interface WorkflowEdgeInput {
  source_node_key: string;
  event: WorkflowNodeEvent;
  target_node_key: string;
}

export interface WorkflowEdge {
  id: number;
  workflow_id: number;
  source_node_key: string;
  event: WorkflowNodeEvent;
  target_node_key: string;
  edge_order: number;
}

export interface WorkflowLoopGroupInput {
  group_key: string;
  label?: string | null;
  iteration_limit: number;
  entry_node_key: string;
}

export interface WorkflowLoopGroup {
  id: number;
  workflow_id: number;
  group_key: string;
  label: string | null;
  iteration_limit: number;
  entry_node_key: string;
}

export interface WorkflowGraphInput {
  nodes: WorkflowNodeInput[];
  edges: WorkflowEdgeInput[];
  loop_groups: WorkflowLoopGroupInput[];
}

export type Workflow = {
  id: number;
  project_id: number;
  name: string;
  is_default: boolean;
  branch_template: string;
  base_branch: string | null;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  loop_groups: WorkflowLoopGroup[];
  updated_at: string;
  created_at: string;
};

export interface DetectedCodingAgent {
  id: string;
  name: string;
  path?: string;
}

export interface CodingAgentModel {
  id: string;
  label: string;
}

export interface SlackNotificationDraft {
  channelId: string;
  messageTemplate: string;
}

export interface IssueUpdateDraft {
  status: string;
  assignToMe: boolean;
  skipIfFailed: boolean;
  statusCondition: string;
}

export interface ManualSubWorkflowDraft {
  localKey: number;
  id: string;
  name: string;
  steps: WorkflowStepDraft[];
}

export interface ActionFailureSubWorkflowDraft {
  watchedWorkflows: string[];
  autoRetry: boolean;
  steps: WorkflowStepDraft[];
}

export interface WorkflowStepDraftBase {
  localKey: number;
  stepType: string;
  label: string;
  command: string;
  slackNotification: SlackNotificationDraft | null;
  issueUpdate?: IssueUpdateDraft | null;
}

export interface ScriptStepDraft extends WorkflowStepDraftBase {
  stepType: "script";
  retryLimit: number | string | null;
  failureSubWorkflow: WorkflowStepDraft[];
  failureSubWorkflowEnabled?: boolean;
}

export interface AiAgentStepDraft extends WorkflowStepDraftBase {
  stepType: "ai_agent";
  agent: string;
  model: string;
  effort: string;
  permissionMode: string;
  sandbox: boolean;
  interactive: boolean;
  prompt: string;
}

export interface GithubMcpStepDraft extends WorkflowStepDraftBase {
  stepType: "github_mcp";
  tool: string;
  owner: string;
  repo: string;
  title: string;
  body: string;
  head: string;
  base: string;
  draft: boolean;
  pullNumber: number | string;
  issueNumber: number | string;
  event: string;
  workflowId: string;
  refName: string;
  runId: number | string;
  jobId: number | string;
  extraArgsJson: string;
}

export interface CommitPushStepDraft extends WorkflowStepDraftBase {
  stepType: "commit_push";
  messageTemplate: string;
  summaryPrompt: string;
  agent: string;
  model: string;
  effort: string;
}

export interface CreatePrStepDraft extends WorkflowStepDraftBase {
  stepType: "create_pull_request";
  templatePath: string;
  customTemplate: string;
  prompt: string;
  agent: string;
  model: string;
  effort: string;
  baseBranch: string;
  draft: boolean;
  reviewSubWorkflow: WorkflowStepDraft[];
  reviewSubWorkflowEnabled?: boolean;
  manualSubWorkflows: ManualSubWorkflowDraft[];
  conflictSubWorkflow: WorkflowStepDraft[];
  conflictSubWorkflowEnabled?: boolean;
  mergedSubWorkflow: WorkflowStepDraft[];
  mergedSubWorkflowEnabled?: boolean;
  actionFailureSubWorkflow: ActionFailureSubWorkflowDraft | null;
}

export interface UpdatePrDescriptionStepDraft extends WorkflowStepDraftBase {
  stepType: "update_pr_description";
  prompt: string;
  agent: string;
  model: string;
  effort: string;
  baseBranch: string;
}

export interface IssueUpdateStepDraft extends WorkflowStepDraftBase {
  stepType: "issue_update";
  status: string;
  assignToMe: boolean;
  skipIfFailed: boolean;
  statusCondition: string;
}

export interface SlackNotificationStepDraft extends WorkflowStepDraftBase {
  stepType: "slack_notification";
  channelId: string;
  messageTemplate: string;
}

export interface JsScriptStepDraft extends WorkflowStepDraftBase {
  stepType: "js_script";
  packageManager: string;
  cwd: string;
  script: string;
  args: string;
  retryLimit: number | string | null;
  failureSubWorkflow: WorkflowStepDraft[];
  failureSubWorkflowEnabled?: boolean;
}

export interface JsInstallStepDraft extends WorkflowStepDraftBase {
  stepType: "js_install";
  packageManager: string;
  cwd: string;
  args: string;
}

export interface MakefileStepDraft extends WorkflowStepDraftBase {
  stepType: "makefile";
  makefilePath: string;
  target: string;
  args: string;
  retryLimit: number | string | null;
  failureSubWorkflow: WorkflowStepDraft[];
  failureSubWorkflowEnabled?: boolean;
}

export type WorkflowStepDraft =
  | ScriptStepDraft
  | AiAgentStepDraft
  | GithubMcpStepDraft
  | CommitPushStepDraft
  | CreatePrStepDraft
  | UpdatePrDescriptionStepDraft
  | IssueUpdateStepDraft
  | SlackNotificationStepDraft
  | JsScriptStepDraft
  | JsInstallStepDraft
  | MakefileStepDraft;

export interface ManualSubWorkflowAny {
  localKey?: number;
  id?: string;
  name?: string;
  steps?: WorkflowStepAny[];
}

export interface ActionFailureSubWorkflowAny {
  watchedWorkflows?: string[];
  autoRetry?: boolean;
  steps?: WorkflowStepAny[];
}

export type WorkflowStepAny = {
  localKey?: number;
  stepType: string;
  label?: string | null;
  command?: string | null;
  slackNotification?: SlackNotificationDraft | null;
  issueUpdate?: IssueUpdateDraft | null;
  retryLimit?: number | string | null;
  failureSubWorkflow?: WorkflowStepAny[];
  failureSubWorkflowEnabled?: boolean;
  agent?: string | null;
  model?: string | null;
  effort?: string | null;
  permissionMode?: string | null;
  sandbox?: boolean;
  interactive?: boolean | number;
  prompt?: string | null;
  tool?: string | null;
  owner?: string | null;
  repo?: string | null;
  title?: string | null;
  body?: string | null;
  head?: string | null;
  base?: string | null;
  draft?: boolean;
  pullNumber?: number | string | null;
  issueNumber?: number | string | null;
  event?: string | null;
  workflowId?: string | null;
  refName?: string | null;
  runId?: number | string | null;
  jobId?: number | string | null;
  extraArgsJson?: string | null;
  messageTemplate?: string | null;
  summaryPrompt?: string | null;
  templatePath?: string | null;
  customTemplate?: string | null;
  baseBranch?: string | null;
  reviewSubWorkflow?: WorkflowStepAny[];
  reviewSubWorkflowEnabled?: boolean;
  manualSubWorkflows?: ManualSubWorkflowAny[];
  conflictSubWorkflow?: WorkflowStepAny[];
  conflictSubWorkflowEnabled?: boolean;
  mergedSubWorkflow?: WorkflowStepAny[];
  mergedSubWorkflowEnabled?: boolean;
  actionFailureSubWorkflow?: ActionFailureSubWorkflowAny | null;
  packageManager?: string | null;
  cwd?: string | null;
  script?: string | null;
  args?: string | null;
  makefilePath?: string | null;
  target?: string | null;
  channelId?: string | null;
  status?: string | null;
  assignToMe?: boolean;
  skipIfFailed?: boolean;
  statusCondition?: string | null;
};

export type WorkflowStepLike = {
  stepType?: string | null;
  label?: string | null;
  command?: string | null;
};

export interface WorkflowFormState {
  name: string;
  isDefault: boolean;
  branchTemplate: string;
  baseBranch: string;
  steps: WorkflowStepDraft[];
}

export interface WorkflowFormLike {
  name?: string;
  isDefault?: boolean;
  branchTemplate?: string;
  baseBranch?: string;
  steps?: readonly WorkflowStepAny[];
}

export interface WorkflowProjectContext {
  prTemplates: PrTemplateInfo[];
  githubWorkflows: GithubWorkflowInfo[];
  remoteBranches: string[];
  techInfo: ProjectTechnologies | null;
}

export interface WorkflowStepContext {
  localKey?: number;
  retryLimit?: number | string | null;
  failureSubWorkflow?: WorkflowStepDraft[];
  detectedAgents?: DetectedCodingAgent[];
  llmModels?: LlmModelInfo[];
  agentModels?: DynamicModelsByAgent;
  prTemplates?: PrTemplateInfo[];
  githubWorkflows?: GithubWorkflowInfo[];
  remoteBranches?: string[];
  jsPackages?: JsPackageInfo[];
  jsInstallTargets?: JsInstallTarget[];
  primaryJsPm?: string;
  goMakefiles?: MakefileInfo[];
  techInfo?: ProjectTechnologies | null;
}

export type WorkflowProjectLike =
  | Project
  | {
      id?: number | null;
      name?: string | null;
      issue_source?: string | null;
      github_connector_id?: string | null;
    }
  | null;

export interface WorkflowStepSummary {
  typeLabel: string;
  badgeVariant: BadgeVariant | (string & {});
  title: string;
  subtitle: string;
  warning: string;
  isValid: boolean;
  isJs?: boolean;
  isGo?: boolean;
}

export type WorkflowAddTarget =
  | { kind: "main_end" }
  | { kind: "step"; stepLocalKey: number; stepIndex?: number }
  | { kind: "review_end"; parentLocalKey: number }
  | { kind: "conflict_end"; parentLocalKey: number }
  | { kind: "merged_end"; parentLocalKey: number }
  | { kind: "action_failure_end"; parentLocalKey: number }
  | { kind: "manual_end"; parentLocalKey: number; manualLocalKey: number }
  | { kind: "failure_end"; parentLocalKey: number };
