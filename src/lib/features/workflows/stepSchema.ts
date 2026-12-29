import type { LlmModelInfo } from "$lib/features/connectors";
import type {
  GithubWorkflowInfo,
  GoTechInfo,
  JavascriptTechInfo,
  JsPackageInfo,
  MakefileInfo,
  ProjectTechnologies,
  PrTemplateInfo,
} from "$lib/features/projects";
import { DEFAULT_ADDITIONAL_CONTEXT } from "$lib/features/tasks";
import {
  agentSupportsEffort,
  agentSupportsSandbox,
  CLAUDE_EFFORTS,
  CLAUDE_MODELS,
  CLAUDE_PERMISSION_MODES,
  CODEX_EFFORTS,
  CODEX_MODELS,
  CODEX_PERMISSION_MODES,
  LOCAL_LLM_AGENT,
  type DynamicModelsByAgent,
} from "$lib/shared/utils/codingAgents.js";
import type {
  CreateProjectWorkflowParams,
  UpdateProjectWorkflowParams,
} from "./api.js";
import { formatBranchFromTemplate } from "./branchTemplate.js";
import {
  createMinimalGraphDraft,
  DEFAULT_LOOP_ITERATION_LIMIT,
  deserializeWorkflowToFormGraph,
  serializeFormGraphToInput,
} from "./graphCodec.js";
import {
  findIneligibleLoopGroupMembers,
  INELIGIBLE_LOOP_MEMBER_REASON,
} from "./loopGroupEligibility.js";
import { isScriptStepType, WORKFLOW_STEP_TYPE } from "./steps/shared.js";
import {
  WORKFLOW_GRAPH_NODE_TYPE,
  WORKFLOW_NODE_EVENT,
  WORKFLOW_VALIDATION_ERROR_KIND,
  type AiAgentConfig,
  type AiAgentStepDraft,
  type CommitPushStepConfig,
  type CommitPushStepDraft,
  type CreatePrStepDraft,
  type CreatePullRequestStepConfig,
  type DetectedCodingAgent,
  type GithubMcpStepConfig,
  type GithubMcpStepDraft,
  type IssueUpdateConfig,
  type IssueUpdateDraft,
  type IssueUpdateStepDraft,
  type JsInstallStepConfig,
  type JsInstallStepDraft,
  type JsScriptStepConfig,
  type JsScriptStepDraft,
  type MakefileStepConfig,
  type MakefileStepDraft,
  type ScriptStepDraft,
  type SlackNotificationConfig,
  type SlackNotificationDraft,
  type SlackNotificationStepDraft,
  type UpdatePrDescriptionStepConfig,
  type UpdatePrDescriptionStepDraft,
  type Workflow,
  type WorkflowEdgeInput,
  type WorkflowFormLike,
  type WorkflowFormState,
  type WorkflowGraphEdgeDraft,
  type WorkflowGraphNodeDraft,
  type WorkflowGraphNodeType,
  type WorkflowLoopGroupDraft,
  type WorkflowLoopGroupInput,
  type WorkflowNode,
  type WorkflowNodeEvent,
  type WorkflowNodeInput,
  type WorkflowProjectContext,
  type WorkflowStepAny,
  type WorkflowStepContext,
  type WorkflowStepDraft,
  type WorkflowValidationIssue,
} from "./types.js";

export {
  CLAUDE_EFFORTS,
  CLAUDE_MODELS,
  CODEX_EFFORTS,
  CODEX_MODELS,
  CODEX_PERMISSION_MODES,
};
export const PERMISSION_MODES = CLAUDE_PERMISSION_MODES;

export const SAMPLE_ISSUE = {
  key: "PROJ-123",
  summary: "Add user login flow",
};

export const SAMPLE_AI_BRANCH_TITLE = "implement-user-login-flow";
export const DEFAULT_BRANCH_TEMPLATE = "{key}-{title}";
export const DEFAULT_LOCAL_MODEL_ID = "qwen3-4b-instruct-2507";

export const DEFAULT_SCRIPT_RETRY_LIMIT = 3;
export { DEFAULT_LOOP_ITERATION_LIMIT };

const MAX_U32 = 0xffffffff;

export interface ScriptRetryLimitParseResult {
  value: number;
  error: string | null;
}

function parseNonNegativeU32(
  raw: unknown,
  defaultValue: number,
  fieldLabel: string,
  allowEmptyDefault: boolean,
): ScriptRetryLimitParseResult {
  if (raw === undefined || raw === null) {
    return allowEmptyDefault
      ? { value: defaultValue, error: null }
      : {
          value: defaultValue,
          error: `${fieldLabel} must be a non-negative whole number.`,
        };
  }
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || !Number.isInteger(raw)) {
      return {
        value: defaultValue,
        error: `${fieldLabel} must be a non-negative whole number.`,
      };
    }
    if (raw < 0) {
      return {
        value: defaultValue,
        error: `${fieldLabel} cannot be negative.`,
      };
    }
    if (raw > MAX_U32) {
      return {
        value: defaultValue,
        error: `${fieldLabel} must fit within a 32-bit unsigned integer.`,
      };
    }
    return { value: raw, error: null };
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) {
      return allowEmptyDefault
        ? { value: defaultValue, error: null }
        : {
            value: defaultValue,
            error: `${fieldLabel} must be a non-negative whole number.`,
          };
    }
    if (!/^-?\d+$/.test(trimmed)) {
      return {
        value: defaultValue,
        error: `${fieldLabel} must be a non-negative whole number.`,
      };
    }
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed)) {
      return {
        value: defaultValue,
        error: `${fieldLabel} must fit within a 32-bit unsigned integer.`,
      };
    }
    if (parsed < 0) {
      return {
        value: defaultValue,
        error: `${fieldLabel} cannot be negative.`,
      };
    }
    if (parsed > MAX_U32) {
      return {
        value: defaultValue,
        error: `${fieldLabel} must fit within a 32-bit unsigned integer.`,
      };
    }
    return { value: parsed === 0 ? 0 : parsed, error: null };
  }
  return {
    value: defaultValue,
    error: `${fieldLabel} must be a non-negative whole number.`,
  };
}

/**
 * Parse and validate a script step retry limit.
 * Empty/nullish values default to {@link DEFAULT_SCRIPT_RETRY_LIMIT}.
 */
export function parseScriptRetryLimit(
  raw: unknown,
  defaultValue: number = DEFAULT_SCRIPT_RETRY_LIMIT,
): ScriptRetryLimitParseResult {
  return parseNonNegativeU32(raw, defaultValue, "Retry limit", true);
}

export function validateScriptRetryLimit(raw: unknown): string | null {
  return parseScriptRetryLimit(raw).error;
}

/**
 * Parse and validate a loop group iteration limit.
 */
export function parseLoopIterationLimit(
  raw: unknown,
  defaultValue: number = DEFAULT_LOOP_ITERATION_LIMIT,
): ScriptRetryLimitParseResult {
  return parseNonNegativeU32(raw, defaultValue, "Iteration limit", false);
}

export function validateLoopIterationLimit(raw: unknown): string | null {
  return parseLoopIterationLimit(raw).error;
}

function normalizeLoadedRetryLimit(raw: unknown): number | string | null {
  if (raw === undefined || raw === null) {
    return DEFAULT_SCRIPT_RETRY_LIMIT;
  }
  const { value, error } = parseScriptRetryLimit(raw);
  return error === null ? value : (raw as string | number);
}

export interface WorkflowEventDescriptor {
  readonly event: WorkflowNodeEvent;
  readonly label: string;
  readonly description: string;
}

export const WORKFLOW_EVENT_DESCRIPTORS: Readonly<
  Record<WorkflowNodeEvent, WorkflowEventDescriptor>
> = Object.freeze({
  [WORKFLOW_NODE_EVENT.COMPLETED]: Object.freeze({
    event: WORKFLOW_NODE_EVENT.COMPLETED,
    label: "Completed",
    description: "Runs when the node finishes successfully.",
  }),
  [WORKFLOW_NODE_EVENT.FAILED]: Object.freeze({
    event: WORKFLOW_NODE_EVENT.FAILED,
    label: "Failed",
    description: "Runs when the node fails.",
  }),
  [WORKFLOW_NODE_EVENT.CODE_MODIFIED]: Object.freeze({
    event: WORKFLOW_NODE_EVENT.CODE_MODIFIED,
    label: "Code Modified",
    description:
      "Runs when the AI agent changes files or commits in the worktree.",
  }),
  [WORKFLOW_NODE_EVENT.NOT_MODIFIED]: Object.freeze({
    event: WORKFLOW_NODE_EVENT.NOT_MODIFIED,
    label: "Not Modified",
    description: "Runs when the AI agent completes without worktree changes.",
  }),
  [WORKFLOW_NODE_EVENT.CODE_REVIEW_ASSIGNED]: Object.freeze({
    event: WORKFLOW_NODE_EVENT.CODE_REVIEW_ASSIGNED,
    label: "PR Review Assigned",
    description:
      "Runs when reviewers submit comments or change requests on the PR.",
  }),
  [WORKFLOW_NODE_EVENT.MERGED]: Object.freeze({
    event: WORKFLOW_NODE_EVENT.MERGED,
    label: "PR Merged",
    description: "Runs once when the pull request is merged.",
  }),
  [WORKFLOW_NODE_EVENT.PR_CONFLICT]: Object.freeze({
    event: WORKFLOW_NODE_EVENT.PR_CONFLICT,
    label: "PR Conflict",
    description: "Runs when merge conflicts are detected on the pull request.",
  }),
  [WORKFLOW_NODE_EVENT.PR_ACTION_FAILED]: Object.freeze({
    event: WORKFLOW_NODE_EVENT.PR_ACTION_FAILED,
    label: "PR Action Failed",
    description:
      "Runs when a GitHub Action on the pull request fails or is cancelled.",
  }),
});

const START_ALLOWED_EVENTS: readonly WorkflowNodeEvent[] = Object.freeze([
  WORKFLOW_NODE_EVENT.COMPLETED,
]);
const END_ALLOWED_EVENTS: readonly WorkflowNodeEvent[] = Object.freeze([]);
const STANDARD_ALLOWED_EVENTS: readonly WorkflowNodeEvent[] = Object.freeze([
  WORKFLOW_NODE_EVENT.COMPLETED,
  WORKFLOW_NODE_EVENT.FAILED,
]);
const AI_AGENT_ALLOWED_EVENTS: readonly WorkflowNodeEvent[] = Object.freeze([
  WORKFLOW_NODE_EVENT.COMPLETED,
  WORKFLOW_NODE_EVENT.FAILED,
  WORKFLOW_NODE_EVENT.CODE_MODIFIED,
  WORKFLOW_NODE_EVENT.NOT_MODIFIED,
]);
const CREATE_PR_ALLOWED_EVENTS: readonly WorkflowNodeEvent[] = Object.freeze([
  WORKFLOW_NODE_EVENT.COMPLETED,
  WORKFLOW_NODE_EVENT.FAILED,
  WORKFLOW_NODE_EVENT.CODE_REVIEW_ASSIGNED,
  WORKFLOW_NODE_EVENT.MERGED,
  WORKFLOW_NODE_EVENT.PR_CONFLICT,
  WORKFLOW_NODE_EVENT.PR_ACTION_FAILED,
]);

/**
 * Returns the outgoing events allowed for a workflow graph node type,
 * matching backend `WorkflowNodeType::allowed_outgoing_events`.
 */
export function getAllowedEventsForNodeType(
  nodeType: WorkflowGraphNodeType | string | null | undefined,
): readonly WorkflowNodeEvent[] {
  switch (nodeType) {
    case WORKFLOW_GRAPH_NODE_TYPE.START:
      return START_ALLOWED_EVENTS;
    case WORKFLOW_GRAPH_NODE_TYPE.END:
      return END_ALLOWED_EVENTS;
    case WORKFLOW_GRAPH_NODE_TYPE.AI_AGENT:
      return AI_AGENT_ALLOWED_EVENTS;
    case WORKFLOW_GRAPH_NODE_TYPE.CREATE_PULL_REQUEST:
      return CREATE_PR_ALLOWED_EVENTS;
    case WORKFLOW_GRAPH_NODE_TYPE.SCRIPT:
    case WORKFLOW_GRAPH_NODE_TYPE.GITHUB_MCP:
    case WORKFLOW_GRAPH_NODE_TYPE.COMMIT_PUSH:
    case WORKFLOW_GRAPH_NODE_TYPE.UPDATE_PR_DESCRIPTION:
    case WORKFLOW_GRAPH_NODE_TYPE.JS_SCRIPT:
    case WORKFLOW_GRAPH_NODE_TYPE.JS_INSTALL:
    case WORKFLOW_GRAPH_NODE_TYPE.MAKEFILE:
    case WORKFLOW_GRAPH_NODE_TYPE.ISSUE_UPDATE:
    case WORKFLOW_GRAPH_NODE_TYPE.SLACK_NOTIFICATION:
      return STANDARD_ALLOWED_EVENTS;
    default:
      return [];
  }
}

export function supportsNodeEvent(
  nodeType: WorkflowGraphNodeType | string | null | undefined,
  event: WorkflowNodeEvent | string | null | undefined,
): boolean {
  if (!event) return false;
  return getAllowedEventsForNodeType(nodeType).includes(
    event as WorkflowNodeEvent,
  );
}

export function getWorkflowEventLabel(
  event: WorkflowNodeEvent | string | null | undefined,
): string {
  if (!event) return "";
  return (
    WORKFLOW_EVENT_DESCRIPTORS[event as WorkflowNodeEvent]?.label ??
    String(event)
  );
}

export const DEFAULT_SLACK_TEMPLATE =
  "✅ Step completed for `{task.key}` ({task.title}) on `{workflow.branch}`";

export const DEFAULT_COMMIT_SUMMARY_PROMPT =
  "Write a concise, single-line conventional commit summary describing the changes below. Output only the summary line, without quotes or markdown.";

export const DEFAULT_PR_PROMPT =
  "Generate a concise, descriptive pull request title and description based on the commits and issue context.";

export const DEFAULT_UPDATE_PR_DESCRIPTION_PROMPT =
  "Update the existing pull request description to accurately reflect all recent commits and code changes on this branch while preserving existing structure, issue links, and relevant sections.";

export const DEFAULT_CUSTOM_PR_TEMPLATE =
  "## Summary\n{summary}\n\n## Issue\n[{task.key}]({task.url}) - {task.title}";

export const GITHUB_MCP_TOOLS = [
  { id: "create_pull_request", label: "Create Pull Request" },
  { id: "pull_request_read", label: "Read Pull Request" },
  { id: "add_issue_comment", label: "Add Issue Comment" },
  { id: "pull_request_review_write", label: "Write PR Review" },
  {
    id: "add_comment_to_pending_review",
    label: "Add Comment to Pending Review",
  },
  { id: "actions_list", label: "List GitHub Actions" },
  { id: "actions_get", label: "Get GitHub Action Run" },
  { id: "get_job_logs", label: "Get Job Logs" },
  { id: "actions_run_trigger", label: "Trigger GitHub Action" },
];

export const GITHUB_REVIEW_EVENTS = [
  "COMMENT",
  "APPROVE",
  "REQUEST_CHANGES",
  "PENDING",
];

let nextLocalKey = 1;

export function allocLocalKey(): number {
  return nextLocalKey++;
}

export interface IssueStatusOption {
  value: string;
  label: string;
}

export const GITHUB_NATIVE_ISSUE_STATUSES: readonly IssueStatusOption[] =
  Object.freeze([
    Object.freeze({ value: "Backlog", label: "Backlog" }),
    Object.freeze({ value: "Todo", label: "Todo" }),
    Object.freeze({ value: "In progress", label: "In progress" }),
    Object.freeze({ value: "In review", label: "In review" }),
    Object.freeze({ value: "Done", label: "Done" }),
  ]);

/**
 * Builds the Target Status dropdown options for an issue update sub-step,
 * preserving any non-matching legacy/custom status at the front.
 */
export function buildIssueStatusOptions({
  isGithub,
  jiraStatuses = [],
  currentStatus = "",
}: {
  isGithub: boolean;
  jiraStatuses?: readonly string[];
  currentStatus?: string | null;
}): IssueStatusOption[] {
  const base: IssueStatusOption[] = isGithub
    ? [...GITHUB_NATIVE_ISSUE_STATUSES]
    : jiraStatuses.map((s) => ({ value: s, label: s }));
  const current = String(currentStatus ?? "").trim();
  if (
    current &&
    base.length > 0 &&
    !base.some((opt) => opt.value.toLowerCase() === current.toLowerCase())
  ) {
    base.unshift({ value: current, label: current });
  }
  return base;
}

/**
 * Resolves the `<select>` value for an issue update status by matching
 * case-insensitively against available options.
 */
export function resolveSelectedIssueStatus(
  statusOptions: readonly IssueStatusOption[],
  currentStatus: string | null | undefined,
): string {
  const current = String(currentStatus ?? "");
  const trimmed = current.trim();
  if (!trimmed) return "";
  const matched = statusOptions.find(
    (opt) => opt.value.toLowerCase() === trimmed.toLowerCase(),
  );
  return matched ? matched.value : current;
}

export const ISSUE_UPDATE_STATUS_CONDITIONS = Object.freeze([
  { value: "", label: "Always (any parent status)" },
  { value: "completed", label: "When parent step succeeds (completed)" },
  { value: "failed", label: "When parent step fails (failed)" },
]);

export const STANDALONE_ISSUE_UPDATE_STATUS_CONDITIONS = Object.freeze([
  { value: "", label: "Always (any previous step status)" },
  { value: "completed", label: "When previous step succeeds (completed)" },
  { value: "failed", label: "When previous step fails (failed)" },
]);

export function makeIssueUpdate(
  cfg: Partial<IssueUpdateConfig> | null = null,
): IssueUpdateDraft {
  return {
    status: cfg?.status ?? "",
    assignToMe: Boolean(cfg?.assign_to_me),
    skipIfFailed: Boolean(cfg?.skip_if_failed),
    statusCondition: cfg?.status_condition ?? "",
  };
}

export function makeIssueUpdateStep(
  label: string = "",
  cfg: Partial<IssueUpdateConfig> | null = null,
  options: WorkflowStepContext = {},
): IssueUpdateStepDraft {
  return {
    localKey: options.localKey ?? allocLocalKey(),
    stepType: WORKFLOW_STEP_TYPE.ISSUE_UPDATE,
    label,
    command: "",
    status: cfg?.status ?? "",
    assignToMe: Boolean(cfg?.assign_to_me),
    skipIfFailed: Boolean(cfg?.skip_if_failed),
    statusCondition: cfg?.status_condition ?? "",
    slackNotification: null,
  };
}

export function validateIssueUpdate(
  upd:
    | {
        status?: string | null;
        statusCondition?: string | null;
      }
    | null
    | undefined,
): string | null {
  if (!upd) return null;
  if (!String(upd.status ?? "").trim()) {
    return "Target issue status cannot be empty.";
  }
  const cond = String(upd.statusCondition ?? "")
    .trim()
    .toLowerCase();
  if (cond !== "" && cond !== "completed" && cond !== "failed") {
    return "Status condition must be empty, 'completed', or 'failed'.";
  }
  return null;
}

export function makeSlackNotification(
  cfg: Partial<SlackNotificationConfig> | null = null,
): SlackNotificationDraft {
  return {
    channelId: cfg?.channel_id ?? "",
    messageTemplate: cfg?.message_template ?? DEFAULT_SLACK_TEMPLATE,
  };
}

export function makeScriptStep(
  label: string = "",
  command: string = "",
  options: WorkflowStepContext = {},
): ScriptStepDraft {
  return {
    localKey: options.localKey ?? allocLocalKey(),
    stepType: "script",
    label,
    command,
    retryLimit: options.retryLimit ?? DEFAULT_SCRIPT_RETRY_LIMIT,
    slackNotification: null,
  };
}

export function makeAiAgentStep(
  label: string = "",
  config: Partial<AiAgentConfig> | null = null,
  context: WorkflowStepContext = {},
): AiAgentStepDraft {
  const defaultAgent = context.detectedAgents?.[0]?.id ?? "";
  return {
    localKey: context.localKey ?? allocLocalKey(),
    stepType: "ai_agent",
    label,
    command: "",
    agent: config?.agent ?? defaultAgent,
    model: config?.model ?? "",
    effort: config?.effort ?? "",
    permissionMode: config?.permission_mode ?? "default",
    sandbox: Boolean(config?.sandbox),
    interactive: Boolean(config?.interactive),
    prompt: config?.prompt ?? "",
    slackNotification: null,
  };
}

export function makeGithubMcpStep(
  label: string = "",
  cfg: Partial<GithubMcpStepConfig> | null = null,
  options: WorkflowStepContext = {},
): GithubMcpStepDraft {
  return {
    localKey: options.localKey ?? allocLocalKey(),
    stepType: "github_mcp",
    label,
    command: "",
    tool: cfg?.tool ?? "create_pull_request",
    owner: cfg?.owner ?? "",
    repo: cfg?.repo ?? "",
    title: cfg?.title ?? "{key}: {title}",
    body: cfg?.body ?? "",
    head: cfg?.head ?? "",
    base: cfg?.base ?? "",
    draft: Boolean(cfg?.draft),
    pullNumber: cfg?.pull_number ?? "",
    issueNumber: cfg?.issue_number ?? "",
    event: cfg?.event ?? "COMMENT",
    workflowId: cfg?.workflow_id ?? "",
    refName: cfg?.ref_name ?? "",
    runId: cfg?.run_id ?? "",
    jobId: cfg?.job_id ?? "",
    extraArgsJson: cfg?.extra_args_json ?? "",
    slackNotification: null,
  };
}

export function makeCommitPushStep(
  label: string = "",
  cfg: Partial<CommitPushStepConfig> | null = null,
  context: WorkflowStepContext = {},
): CommitPushStepDraft {
  const defaultLocalModel =
    context.llmModels?.[0]?.id ?? DEFAULT_LOCAL_MODEL_ID;
  const agent = cfg?.agent ?? "local";
  return {
    localKey: context.localKey ?? allocLocalKey(),
    stepType: "commit_push",
    label,
    command: "",
    messageTemplate: cfg?.message_template ?? "{task.key}: {ai_summary}",
    summaryPrompt: cfg?.summary_prompt ?? DEFAULT_COMMIT_SUMMARY_PROMPT,
    agent,
    model: cfg?.model ?? (agent === "local" ? defaultLocalModel : ""),
    effort: cfg?.effort ?? "",
    slackNotification: null,
  };
}

export function defaultPrBaseBranch(
  remoteBranches: readonly string[] = [],
): string {
  if (remoteBranches.includes("main")) return "main";
  if (remoteBranches.includes("master")) return "master";
  return remoteBranches[0] ?? "main";
}

export function makeCreatePrStep(
  label: string = "",
  cfg: Partial<CreatePullRequestStepConfig> | null = null,
  context: WorkflowStepContext = {},
): CreatePrStepDraft {
  const defaultLocalModel =
    context.llmModels?.[0]?.id ?? DEFAULT_LOCAL_MODEL_ID;
  const agent = cfg?.agent ?? "local";
  const defaultTemplatePath =
    cfg !== null
      ? (cfg.template_path ?? "")
      : (context.prTemplates?.[0]?.relative_path ?? "");
  return {
    localKey: context.localKey ?? allocLocalKey(),
    stepType: "create_pull_request",
    label,
    command: "",
    templatePath: defaultTemplatePath,
    customTemplate: cfg?.custom_template ?? DEFAULT_CUSTOM_PR_TEMPLATE,
    prompt: cfg?.prompt ?? DEFAULT_PR_PROMPT,
    agent,
    model: cfg?.model ?? (agent === "local" ? defaultLocalModel : ""),
    effort: cfg?.effort ?? "",
    baseBranch:
      cfg?.base_branch ?? defaultPrBaseBranch(context.remoteBranches ?? []),
    draft: Boolean(cfg?.draft),
    slackNotification: null,
  };
}

export function makeUpdatePrDescriptionStep(
  label: string = "",
  cfg: Partial<UpdatePrDescriptionStepConfig> | null = null,
  context: WorkflowStepContext = {},
): UpdatePrDescriptionStepDraft {
  const defaultLocalModel =
    context.llmModels?.[0]?.id ?? DEFAULT_LOCAL_MODEL_ID;
  const agent = cfg?.agent ?? LOCAL_LLM_AGENT;
  return {
    localKey: context.localKey ?? allocLocalKey(),
    stepType: WORKFLOW_STEP_TYPE.UPDATE_PR_DESCRIPTION,
    label,
    command: "",
    prompt: cfg?.prompt ?? DEFAULT_UPDATE_PR_DESCRIPTION_PROMPT,
    agent,
    model: cfg?.model ?? (agent === LOCAL_LLM_AGENT ? defaultLocalModel : ""),
    effort: cfg?.effort ?? "",
    baseBranch: cfg?.base_branch ?? "",
    slackNotification: null,
  };
}

export function makeJsScriptStep(
  label: string = "",
  cfg: Partial<JsScriptStepConfig> | null = null,
  context: WorkflowStepContext = {},
): JsScriptStepDraft {
  const jsPackages = context.jsPackages ?? [];
  const primaryJsPm = context.primaryJsPm ?? "npm";
  const fallbackPkg = jsPackages[0] ?? null;
  const cwd = cfg?.cwd ?? fallbackPkg?.cwd ?? ".";
  const pkg = jsPackages.find((p) => p.cwd === cwd) ?? fallbackPkg;
  const packageManager =
    cfg?.package_manager ?? pkg?.package_manager ?? primaryJsPm;
  const script = cfg?.script ?? pkg?.scripts?.[0]?.name ?? "";
  return {
    localKey: context.localKey ?? allocLocalKey(),
    stepType: "js_script",
    label,
    command: "",
    packageManager,
    cwd,
    script,
    args: cfg?.args ?? "",
    retryLimit: context.retryLimit ?? DEFAULT_SCRIPT_RETRY_LIMIT,
    slackNotification: null,
  };
}

export function makeJsInstallStep(
  label: string = "",
  cfg: Partial<JsInstallStepConfig> | null = null,
  context: WorkflowStepContext = {},
): JsInstallStepDraft {
  const jsInstallTargets = context.jsInstallTargets ?? [];
  const primaryJsPm = context.primaryJsPm ?? "npm";
  const fallbackTarget = jsInstallTargets[0] ?? null;
  const cwd = cfg?.cwd ?? fallbackTarget?.cwd ?? ".";
  const target = jsInstallTargets.find((t) => t.cwd === cwd) ?? fallbackTarget;
  const packageManager =
    cfg?.package_manager ?? target?.package_manager ?? primaryJsPm;
  return {
    localKey: context.localKey ?? allocLocalKey(),
    stepType: "js_install",
    label,
    command: "",
    packageManager,
    cwd,
    args: cfg?.args ?? "",
    slackNotification: null,
  };
}

export function formatMakefilePath(
  mk: { filename?: string | null; cwd?: string | null } | null | undefined,
): string {
  if (!mk) return "Makefile";
  const filename = String(mk.filename ?? "Makefile").trim() || "Makefile";
  const cwd = String(mk.cwd ?? ".").trim();
  return !cwd || cwd === "." ? filename : `${cwd}/${filename}`;
}

export function makeMakefileStep(
  label: string = "",
  cfg: Partial<MakefileStepConfig> | null = null,
  context: WorkflowStepContext = {},
): MakefileStepDraft {
  const goMakefiles = context.goMakefiles ?? [];
  const defaultMk =
    goMakefiles.find((m) => (m.targets?.length ?? 0) > 0) ??
    goMakefiles[0] ??
    null;
  const makefilePath =
    cfg?.makefile_path ??
    (defaultMk ? formatMakefilePath(defaultMk) : "Makefile");
  const mk =
    goMakefiles.find((m) => formatMakefilePath(m) === makefilePath) ??
    defaultMk;
  const target = cfg?.target ?? mk?.targets?.[0] ?? "";
  return {
    localKey: context.localKey ?? allocLocalKey(),
    stepType: WORKFLOW_STEP_TYPE.MAKEFILE,
    label,
    command: "",
    makefilePath,
    target,
    args: cfg?.args ?? "",
    retryLimit: context.retryLimit ?? DEFAULT_SCRIPT_RETRY_LIMIT,
    slackNotification: null,
  };
}

export function makeSlackNotificationStep(
  label: string = "",
  cfg: Partial<SlackNotificationConfig> | null = null,
  context: WorkflowStepContext = {},
): SlackNotificationStepDraft {
  return {
    localKey: context.localKey ?? allocLocalKey(),
    stepType: WORKFLOW_STEP_TYPE.SLACK_NOTIFICATION,
    label,
    command: "",
    channelId: cfg?.channel_id ?? "",
    messageTemplate: cfg?.message_template ?? DEFAULT_SLACK_TEMPLATE,
    slackNotification: null,
  };
}

export function createWorkflowStep(
  type: string,
  context: WorkflowStepContext = {},
): WorkflowStepDraft {
  switch (type) {
    case "ai_agent":
      return makeAiAgentStep("", null, context);
    case "github_mcp":
      return makeGithubMcpStep("", null, context);
    case "commit_push":
      return makeCommitPushStep("", null, context);
    case "create_pull_request":
      return makeCreatePrStep("", null, context);
    case WORKFLOW_STEP_TYPE.UPDATE_PR_DESCRIPTION:
      return makeUpdatePrDescriptionStep("", null, context);
    case WORKFLOW_STEP_TYPE.ISSUE_UPDATE:
      return makeIssueUpdateStep("", null, context);
    case WORKFLOW_STEP_TYPE.SLACK_NOTIFICATION:
      return makeSlackNotificationStep("", null, context);
    case "js_script":
      return makeJsScriptStep("", null, context);
    case "js_install":
      return makeJsInstallStep("", null, context);
    case WORKFLOW_STEP_TYPE.MAKEFILE:
      return makeMakefileStep("", null, context);
    default:
      return makeScriptStep("", "", context);
  }
}

export function loadWorkflowNode(
  s: Partial<WorkflowNode> | Partial<WorkflowNodeInput>,
  context: WorkflowStepContext = {},
): WorkflowStepDraft {
  const label = s.label ?? "";
  const nodeType = s.node_type;
  let base: WorkflowStepDraft;
  switch (nodeType) {
    case "ai_agent":
      base = makeAiAgentStep(label, s.config ?? null, context);
      break;
    case "github_mcp":
      base = makeGithubMcpStep(label, s.github_config ?? null, context);
      break;
    case "commit_push":
      base = makeCommitPushStep(label, s.commit_push_config ?? null, context);
      break;
    case "create_pull_request":
      base = makeCreatePrStep(label, s.create_pr_config ?? {}, context);
      break;
    case WORKFLOW_STEP_TYPE.UPDATE_PR_DESCRIPTION:
      base = makeUpdatePrDescriptionStep(
        label,
        s.update_pr_description_config ?? null,
        context,
      );
      break;
    case WORKFLOW_STEP_TYPE.ISSUE_UPDATE:
      base = makeIssueUpdateStep(label, s.issue_update ?? null, context);
      break;
    case WORKFLOW_STEP_TYPE.SLACK_NOTIFICATION:
      base = makeSlackNotificationStep(
        label,
        s.slack_notification ?? null,
        context,
      );
      break;
    case "js_script":
      base = makeJsScriptStep(label, s.js_script_config ?? null, context);
      break;
    case "js_install":
      base = makeJsInstallStep(label, s.js_install_config ?? null, context);
      break;
    case WORKFLOW_STEP_TYPE.MAKEFILE:
      base = makeMakefileStep(label, s.makefile_config ?? null, context);
      break;
    default:
      base = makeScriptStep(label, s.command ?? "", context);
      break;
  }
  if (isScriptStepType(base.stepType)) {
    const scriptBase = base as
      ScriptStepDraft | JsScriptStepDraft | MakefileStepDraft;
    scriptBase.retryLimit = normalizeLoadedRetryLimit(s.retry_limit);
  }
  if (
    s.slack_notification &&
    nodeType !== WORKFLOW_STEP_TYPE.SLACK_NOTIFICATION
  ) {
    base.slackNotification = makeSlackNotification(s.slack_notification);
  }
  if (s.issue_update && nodeType !== WORKFLOW_STEP_TYPE.ISSUE_UPDATE) {
    base.issueUpdate = makeIssueUpdate(s.issue_update);
  }
  return base;
}

export function loadWorkflowNodes(
  rawNodes: readonly Partial<WorkflowNodeInput>[] | null | undefined = [],
  context: WorkflowStepContext = {},
): WorkflowStepDraft[] {
  return (rawNodes ?? []).map((node) => loadWorkflowNode(node, context));
}

function bfsReachable(
  seeds: readonly number[],
  adjacency: readonly number[][],
): boolean[] {
  const visited = Array<boolean>(adjacency.length).fill(false);
  const queue: number[] = [];
  for (const seed of seeds) {
    if (seed >= 0 && seed < adjacency.length && !visited[seed]) {
      visited[seed] = true;
      queue.push(seed);
    }
  }
  for (let head = 0; head < queue.length; head += 1) {
    const u = queue[head];
    for (const v of adjacency[u]) {
      if (!visited[v]) {
        visited[v] = true;
        queue.push(v);
      }
    }
  }
  return visited;
}

function hasDirectedCycleInSubset(
  subset: ReadonlySet<number>,
  adjacency: readonly number[][],
): boolean {
  const state = new Map<number, number>();
  function dfs(u: number): boolean {
    state.set(u, 1);
    for (const v of adjacency[u]) {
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

function tarjanSccs(adjacency: readonly number[][]): number[][] {
  const n = adjacency.length;
  let index = 0;
  const indices: (number | undefined)[] = Array(n).fill(undefined);
  const lowlink: number[] = Array(n).fill(0);
  const stack: number[] = [];
  const onStack: boolean[] = Array(n).fill(false);
  const sccs: number[][] = [];

  function strongConnect(v: number): void {
    indices[v] = index;
    lowlink[v] = index;
    index += 1;
    stack.push(v);
    onStack[v] = true;

    for (const w of adjacency[v]) {
      if (indices[w] === undefined) {
        strongConnect(w);
        lowlink[v] = Math.min(lowlink[v], lowlink[w]);
      } else if (onStack[w]) {
        lowlink[v] = Math.min(lowlink[v], indices[w]!);
      }
    }

    if (lowlink[v] === indices[v]) {
      const comp: number[] = [];
      while (stack.length > 0) {
        const w = stack.pop()!;
        onStack[w] = false;
        comp.push(w);
        if (w === v) break;
      }
      sccs.push(comp);
    }
  }

  for (let v = 0; v < n; v += 1) {
    if (indices[v] === undefined) {
      strongConnect(v);
    }
  }
  return sccs;
}

function describeNodeForError(node: WorkflowGraphNodeDraft): string {
  const label = String(node.label ?? node.step?.label ?? "").trim();
  return label || node.nodeKey;
}

/**
 * Validates the unified workflow graph draft (`nodes`, `edges`, `loopGroups`)
 * against the same invariants enforced by the Rust backend.
 */
export function validateWorkflowGraphDraft(
  form: WorkflowFormLike | null | undefined,
): WorkflowValidationIssue[] {
  const issues: WorkflowValidationIssue[] = [];
  const nodes: readonly WorkflowGraphNodeDraft[] = Array.isArray(form?.nodes)
    ? form.nodes
    : [];
  const edges: readonly WorkflowGraphEdgeDraft[] = Array.isArray(form?.edges)
    ? form.edges
    : [];
  const loopGroups: readonly WorkflowLoopGroupDraft[] = Array.isArray(
    form?.loopGroups,
  )
    ? form.loopGroups
    : [];

  if (nodes.length === 0) {
    issues.push({
      kind: WORKFLOW_VALIDATION_ERROR_KIND.GRAPH,
      message:
        "Workflow graph must contain at least one start and one end node.",
    });
    return issues;
  }

  const keyToIdx = new Map<string, number>();
  const startIndices: number[] = [];
  const endIndices: number[] = [];

  for (let idx = 0; idx < nodes.length; idx += 1) {
    const node = nodes[idx];
    const nodeKey = String(node.nodeKey ?? "").trim();
    if (!nodeKey) {
      issues.push({
        kind: WORKFLOW_VALIDATION_ERROR_KIND.NODE,
        message: `Workflow node ${idx + 1} key cannot be empty.`,
      });
      continue;
    }
    if (keyToIdx.has(nodeKey)) {
      issues.push({
        kind: WORKFLOW_VALIDATION_ERROR_KIND.NODE,
        message: `Duplicate workflow node key '${nodeKey}'.`,
        nodeKey,
      });
      continue;
    }
    keyToIdx.set(nodeKey, idx);

    if (node.nodeType === WORKFLOW_GRAPH_NODE_TYPE.START) {
      startIndices.push(idx);
      if (node.loopGroupKey) {
        issues.push({
          kind: WORKFLOW_VALIDATION_ERROR_KIND.NODE,
          message: `Start node '${nodeKey}' cannot belong to a loop group.`,
          nodeKey,
        });
      }
    } else if (node.nodeType === WORKFLOW_GRAPH_NODE_TYPE.END) {
      endIndices.push(idx);
      if (node.loopGroupKey) {
        issues.push({
          kind: WORKFLOW_VALIDATION_ERROR_KIND.NODE,
          message: `End node '${describeNodeForError(node)}' cannot belong to a loop group.`,
          nodeKey,
        });
      }
    } else if (node.step) {
      if (isScriptStepType(node.step.stepType)) {
        const retryErr = validateScriptRetryLimit(
          (node.step as ScriptStepDraft | JsScriptStepDraft | MakefileStepDraft)
            .retryLimit,
        );
        if (retryErr) {
          issues.push({
            kind: WORKFLOW_VALIDATION_ERROR_KIND.NODE,
            message: `${describeNodeForError(node)}: ${retryErr}`,
            nodeKey,
          });
        }
      }
      if (!isStepAndNotificationValid(node.step)) {
        issues.push({
          kind: WORKFLOW_VALIDATION_ERROR_KIND.NODE,
          message: `Node '${describeNodeForError(node)}' has incomplete or invalid configuration.`,
          nodeKey,
        });
      }
    } else {
      issues.push({
        kind: WORKFLOW_VALIDATION_ERROR_KIND.NODE,
        message: `Node '${describeNodeForError(node)}' configuration is missing.`,
        nodeKey,
      });
    }
  }

  if (startIndices.length === 0) {
    issues.push({
      kind: WORKFLOW_VALIDATION_ERROR_KIND.GRAPH,
      message: "Workflow graph must contain exactly one start node.",
    });
  } else if (startIndices.length > 1) {
    issues.push({
      kind: WORKFLOW_VALIDATION_ERROR_KIND.GRAPH,
      message: "Workflow graph cannot contain more than one start node.",
    });
  }
  if (endIndices.length === 0) {
    issues.push({
      kind: WORKFLOW_VALIDATION_ERROR_KIND.GRAPH,
      message: "Workflow graph must contain at least one end node.",
    });
  }

  const adj: number[][] = Array.from({ length: nodes.length }, () => []);
  const reverseAdj: number[][] = Array.from({ length: nodes.length }, () => []);
  const seenEdges = new Set<string>();

  for (const edge of edges) {
    const srcKey = String(edge.sourceNodeKey ?? "").trim();
    const tgtKey = String(edge.targetNodeKey ?? "").trim();
    const srcIdx = keyToIdx.get(srcKey);
    const tgtIdx = keyToIdx.get(tgtKey);
    if (srcIdx === undefined) {
      issues.push({
        kind: WORKFLOW_VALIDATION_ERROR_KIND.EDGE,
        message: `Edge references unknown source node '${srcKey}'.`,
        nodeKey: srcKey,
        edgeLocalKey: edge.localKey,
      });
      continue;
    }
    if (tgtIdx === undefined) {
      issues.push({
        kind: WORKFLOW_VALIDATION_ERROR_KIND.EDGE,
        message: `Edge references unknown target node '${tgtKey}'.`,
        nodeKey: tgtKey,
        edgeLocalKey: edge.localKey,
      });
      continue;
    }
    const srcNode = nodes[srcIdx];
    if (srcNode.nodeType === WORKFLOW_GRAPH_NODE_TYPE.END) {
      issues.push({
        kind: WORKFLOW_VALIDATION_ERROR_KIND.EDGE,
        message: `End node '${describeNodeForError(srcNode)}' cannot have outgoing edges.`,
        nodeKey: srcKey,
        edgeLocalKey: edge.localKey,
      });
      continue;
    }
    if (!supportsNodeEvent(srcNode.nodeType, edge.event)) {
      issues.push({
        kind: WORKFLOW_VALIDATION_ERROR_KIND.EDGE,
        message: `Node '${describeNodeForError(srcNode)}' (type '${srcNode.nodeType}') does not support outgoing event '${edge.event}'.`,
        nodeKey: srcKey,
        edgeLocalKey: edge.localKey,
      });
      continue;
    }
    const triple = `${srcKey}::${edge.event}::${tgtKey}`;
    if (seenEdges.has(triple)) {
      issues.push({
        kind: WORKFLOW_VALIDATION_ERROR_KIND.EDGE,
        message: `Duplicate edge from '${describeNodeForError(srcNode)}' on event '${edge.event}' to '${describeNodeForError(nodes[tgtIdx])}'.`,
        nodeKey: srcKey,
        edgeLocalKey: edge.localKey,
      });
      continue;
    }
    seenEdges.add(triple);
    adj[srcIdx].push(tgtIdx);
    reverseAdj[tgtIdx].push(srcIdx);
  }

  const endIndicesSet = new Set<number>(endIndices);
  const groupKeys = new Set<string>();
  for (const group of loopGroups) {
    const groupKey = String(group.groupKey ?? "").trim();
    const groupLabel =
      String(group.label ?? "").trim() || groupKey || "Loop group";
    if (!groupKey) {
      issues.push({
        kind: WORKFLOW_VALIDATION_ERROR_KIND.LOOP_GROUP,
        message: "Loop group key cannot be empty.",
      });
      continue;
    }
    if (groupKeys.has(groupKey)) {
      issues.push({
        kind: WORKFLOW_VALIDATION_ERROR_KIND.LOOP_GROUP,
        message: `Duplicate loop group key '${groupKey}'.`,
        groupKey,
      });
      continue;
    }
    groupKeys.add(groupKey);

    const limitErr = validateLoopIterationLimit(group.iterationLimit);
    if (limitErr) {
      issues.push({
        kind: WORKFLOW_VALIDATION_ERROR_KIND.LOOP_GROUP,
        message: `Loop group '${groupLabel}': ${limitErr}`,
        groupKey,
      });
    }

    const entryKey = String(group.entryNodeKey ?? "").trim();
    const entryIdx = keyToIdx.get(entryKey);
    if (!entryKey || entryIdx === undefined) {
      issues.push({
        kind: WORKFLOW_VALIDATION_ERROR_KIND.LOOP_GROUP,
        message: `Loop group '${groupLabel}' must specify a valid entry node.`,
        groupKey,
      });
      continue;
    }
    const entryNode = nodes[entryIdx];
    if (
      entryNode.nodeType === WORKFLOW_GRAPH_NODE_TYPE.START ||
      entryNode.nodeType === WORKFLOW_GRAPH_NODE_TYPE.END
    ) {
      issues.push({
        kind: WORKFLOW_VALIDATION_ERROR_KIND.LOOP_GROUP,
        message: `Loop group '${groupLabel}' entry node cannot be a start or end node.`,
        groupKey,
        nodeKey: entryKey,
      });
      continue;
    }
    if (entryNode.loopGroupKey !== groupKey) {
      issues.push({
        kind: WORKFLOW_VALIDATION_ERROR_KIND.LOOP_GROUP,
        message: `Loop group '${groupLabel}' entry node '${describeNodeForError(entryNode)}' must belong to the loop group.`,
        groupKey,
        nodeKey: entryKey,
      });
      continue;
    }

    const memberSet = new Set<number>();
    for (let idx = 0; idx < nodes.length; idx += 1) {
      if (nodes[idx].loopGroupKey === groupKey) {
        memberSet.add(idx);
      }
    }

    for (let u = 0; u < adj.length; u += 1) {
      if (memberSet.has(u)) continue;
      for (const v of adj[u]) {
        if (memberSet.has(v) && v !== entryIdx) {
          issues.push({
            kind: WORKFLOW_VALIDATION_ERROR_KIND.LOOP_GROUP,
            message: `Edge from '${describeNodeForError(nodes[u])}' enters loop group '${groupLabel}' at non-entry node '${describeNodeForError(nodes[v])}'.`,
            groupKey,
            nodeKey: nodes[v].nodeKey,
          });
        }
      }
    }

    let hasLoopBack = false;
    let hasExit = false;
    for (const u of memberSet) {
      for (const v of adj[u]) {
        if (v === entryIdx) hasLoopBack = true;
        if (!memberSet.has(v)) hasExit = true;
      }
    }
    if (!hasLoopBack) {
      issues.push({
        kind: WORKFLOW_VALIDATION_ERROR_KIND.LOOP_GROUP,
        message: `Loop group '${groupLabel}' must have at least one loop-back edge targeting '${describeNodeForError(entryNode)}'.`,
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
      for (const v of adj[u]) {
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
          message: `Node '${describeNodeForError(nodes[memberIdx])}' inside loop group '${groupLabel}' is unreachable from entry node '${describeNodeForError(entryNode)}'.`,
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
        message: `Loop group '${groupLabel}' contains a nested cycle that does not pass through entry node '${describeNodeForError(entryNode)}'.`,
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
        message: `Node '${describeNodeForError(memberNode)}' inside loop group '${groupLabel}' ${detail}.`,
        groupKey,
        nodeKey: memberNode.nodeKey,
      });
    }
  }

  for (const node of nodes) {
    if (node.loopGroupKey && !groupKeys.has(node.loopGroupKey)) {
      issues.push({
        kind: WORKFLOW_VALIDATION_ERROR_KIND.LOOP_GROUP,
        message: `Node '${describeNodeForError(node)}' references unknown loop group '${node.loopGroupKey}'.`,
        groupKey: node.loopGroupKey,
        nodeKey: node.nodeKey,
      });
    }
  }

  if (startIndices.length === 1) {
    const fromStart = bfsReachable([startIndices[0]], adj);
    for (let idx = 0; idx < nodes.length; idx += 1) {
      if (!fromStart[idx]) {
        issues.push({
          kind: WORKFLOW_VALIDATION_ERROR_KIND.GRAPH,
          message: `Node '${describeNodeForError(nodes[idx])}' is disconnected (unreachable from start node).`,
          nodeKey: nodes[idx].nodeKey,
        });
      }
    }
  }

  const sccs = tarjanSccs(adj);
  for (const comp of sccs) {
    const isCycle =
      comp.length > 1 || (comp.length === 1 && adj[comp[0]].includes(comp[0]));
    if (!isCycle) continue;

    const distinctGroups = new Set<string>();
    for (const idx of comp) {
      const gk = nodes[idx].loopGroupKey;
      if (!gk) {
        issues.push({
          kind: WORKFLOW_VALIDATION_ERROR_KIND.GRAPH,
          message: `Arbitrary cycle detected outside loop groups involving node '${describeNodeForError(nodes[idx])}'.`,
          nodeKey: nodes[idx].nodeKey,
        });
        break;
      }
      distinctGroups.add(gk);
    }
    if (distinctGroups.size > 1) {
      issues.push({
        kind: WORKFLOW_VALIDATION_ERROR_KIND.LOOP_GROUP,
        message: `Nested loop groups are not allowed (cycle spans multiple loop groups).`,
      });
    }
  }

  return issues;
}

/**
 * Returns the first form-level validation error message to display in the workflow editor,
 * or `null` when the graph is structurally valid.
 */
export function getWorkflowValidationError(
  form: WorkflowFormLike | null | undefined,
): string | null {
  const issues = validateWorkflowGraphDraft(form);
  const structuralOrGraphIssue = issues.find(
    (issue) =>
      issue.kind === WORKFLOW_VALIDATION_ERROR_KIND.GRAPH ||
      issue.kind === WORKFLOW_VALIDATION_ERROR_KIND.EDGE ||
      issue.kind === WORKFLOW_VALIDATION_ERROR_KIND.LOOP_GROUP,
  );
  if (structuralOrGraphIssue) {
    return structuralOrGraphIssue.message;
  }
  const nodes: readonly WorkflowGraphNodeDraft[] = Array.isArray(form?.nodes)
    ? form.nodes
    : [];
  for (const node of nodes) {
    if (node.step && isScriptStepType(node.step.stepType)) {
      const retryErr = validateScriptRetryLimit(
        (node.step as ScriptStepDraft | JsScriptStepDraft | MakefileStepDraft)
          .retryLimit,
      );
      if (retryErr) return retryErr;
    }
  }
  return null;
}

function isStepAndNotificationValid(s: WorkflowStepAny): boolean {
  return (
    isStepValid(s) &&
    (!s.slackNotification ||
      (String(s.slackNotification.channelId ?? "").trim().length > 0 &&
        String(s.slackNotification.messageTemplate ?? "").trim().length > 0)) &&
    validateIssueUpdate(s.issueUpdate) === null
  );
}

function isScriptRetryValid(s: WorkflowStepAny): boolean {
  return validateScriptRetryLimit(s.retryLimit) === null;
}

function isStepValid(s: WorkflowStepAny): boolean {
  switch (s.stepType) {
    case "ai_agent":
      return (
        String(s.agent ?? "").trim().length > 0 &&
        String(s.prompt ?? "").trim().length > 0
      );
    case "github_mcp":
      return String(s.tool ?? "").trim().length > 0;
    case "commit_push": {
      const msg = String(s.messageTemplate ?? "");
      return (
        msg.trim().length > 0 &&
        (!msg.includes("{ai_summary}") ||
          String(s.agent ?? "").trim().length > 0)
      );
    }
    case "create_pull_request":
      return (
        String(s.agent ?? "").trim().length > 0 &&
        (String(s.templatePath ?? "").trim().length > 0 ||
          String(s.customTemplate ?? "").trim().length > 0)
      );
    case WORKFLOW_STEP_TYPE.UPDATE_PR_DESCRIPTION:
      return String(s.agent ?? "").trim().length > 0;
    case WORKFLOW_STEP_TYPE.ISSUE_UPDATE:
      return validateIssueUpdate(s) === null;
    case WORKFLOW_STEP_TYPE.SLACK_NOTIFICATION:
      return (
        String(s.channelId ?? "").trim().length > 0 &&
        String(s.messageTemplate ?? "").trim().length > 0
      );
    case "js_script":
      return (
        String(s.packageManager ?? "").trim().length > 0 &&
        String(s.script ?? "").trim().length > 0 &&
        isScriptRetryValid(s)
      );
    case "js_install":
      return String(s.packageManager ?? "").trim().length > 0;
    case WORKFLOW_STEP_TYPE.MAKEFILE:
      return (
        String(s.makefilePath ?? "").trim().length > 0 &&
        String(s.target ?? "").trim().length > 0 &&
        isScriptRetryValid(s)
      );
    default:
      return String(s.command ?? "").trim().length > 0 && isScriptRetryValid(s);
  }
}

/**
 * Checks whether the workflow form satisfies client-side save preconditions.
 * Note: `github_mcp.extraArgsJson` JSON syntax, `js_script`/`js_install` `cwd`
 * path-traversal, and `packageManager` allowlist checks are intentionally
 * validated server-side by `db.rs::validate_workflow_inputs` so users receive
 * actionable server error messages on Save.
 */
export function canSaveWorkflow({
  name,
  branchTemplate,
  nodes = [],
  edges = [],
  loopGroups = [],
  saving = false,
  deleting = false,
  duplicating = false,
}: WorkflowFormLike & {
  saving?: boolean;
  deleting?: boolean;
  duplicating?: boolean;
}): boolean {
  return (
    String(name ?? "").trim().length > 0 &&
    String(branchTemplate ?? "").trim().length > 0 &&
    validateWorkflowGraphDraft({ nodes, edges, loopGroups }).length === 0 &&
    !saving &&
    !deleting &&
    !duplicating
  );
}

export function toIntOrNull(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  const str = String(val).trim();
  if (!str) return null;
  const n = Number(str);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

function trimOrNull(val: unknown): string | null {
  return String(val ?? "").trim() || null;
}

function serializeScriptRetryLimit(s: WorkflowStepAny): number {
  const { value, error } = parseScriptRetryLimit(s.retryLimit);
  return error === null ? value : DEFAULT_SCRIPT_RETRY_LIMIT;
}

export function serializeStepDraftToNodeInput(
  s: WorkflowStepAny,
  nodeKey: string,
  loopGroupKey: string | null = null,
): WorkflowNodeInput {
  const slack_notification: SlackNotificationConfig | null = s.slackNotification
    ? {
        channel_id: String(s.slackNotification.channelId ?? "").trim(),
        message_template: String(
          s.slackNotification.messageTemplate ?? "",
        ).trim(),
      }
    : null;

  const issue_update: IssueUpdateConfig | null = s.issueUpdate
    ? {
        status: String(s.issueUpdate.status ?? "").trim(),
        assign_to_me: Boolean(s.issueUpdate.assignToMe),
        skip_if_failed: Boolean(s.issueUpdate.skipIfFailed),
        status_condition: String(s.issueUpdate.statusCondition ?? "")
          .trim()
          .toLowerCase(),
      }
    : null;

  const base: WorkflowNodeInput = {
    node_key: nodeKey,
    node_type: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
    label: trimOrNull(s.label),
    command: "",
    loop_group_key: loopGroupKey,
    start_config: null,
    end_config: null,
    config: null,
    github_config: null,
    commit_push_config: null,
    create_pr_config: null,
    update_pr_description_config: null,
    js_script_config: null,
    js_install_config: null,
    makefile_config: null,
    slack_notification,
    issue_update,
    retry_limit: null,
  };

  if (s.stepType === "ai_agent") {
    const agent = String(s.agent ?? "").trim();
    return {
      ...base,
      node_type: WORKFLOW_GRAPH_NODE_TYPE.AI_AGENT,
      config: {
        agent,
        model: trimOrNull(s.model),
        effort: agentSupportsEffort(agent) ? trimOrNull(s.effort) : null,
        permission_mode: s.permissionMode || "default",
        sandbox: agentSupportsSandbox(agent) ? Boolean(s.sandbox) : false,
        interactive: Boolean(s.interactive),
        prompt: String(s.prompt ?? "").trim(),
      },
    };
  }

  if (s.stepType === "github_mcp") {
    const tool = String(s.tool ?? "").trim();
    return {
      ...base,
      node_type: WORKFLOW_GRAPH_NODE_TYPE.GITHUB_MCP,
      github_config: {
        tool,
        owner: trimOrNull(s.owner),
        repo: trimOrNull(s.repo),
        title: trimOrNull(s.title),
        body: trimOrNull(s.body),
        head: trimOrNull(s.head),
        base: trimOrNull(s.base),
        draft: tool === "create_pull_request" ? Boolean(s.draft) : null,
        pull_number: toIntOrNull(s.pullNumber),
        issue_number: toIntOrNull(s.issueNumber),
        event: trimOrNull(s.event),
        workflow_id: trimOrNull(s.workflowId),
        ref_name: trimOrNull(s.refName),
        run_id: toIntOrNull(s.runId),
        job_id: toIntOrNull(s.jobId),
        extra_args_json: trimOrNull(s.extraArgsJson),
      },
    };
  }

  if (s.stepType === "commit_push") {
    const agent = String(s.agent ?? "").trim() || "local";
    return {
      ...base,
      node_type: WORKFLOW_GRAPH_NODE_TYPE.COMMIT_PUSH,
      commit_push_config: {
        message_template: String(s.messageTemplate ?? "").trim(),
        summary_prompt: trimOrNull(s.summaryPrompt),
        agent,
        model: trimOrNull(s.model),
        effort: agentSupportsEffort(agent) ? trimOrNull(s.effort) : null,
      },
    };
  }

  if (s.stepType === "create_pull_request") {
    const agent = String(s.agent ?? "").trim() || "local";
    return {
      ...base,
      node_type: WORKFLOW_GRAPH_NODE_TYPE.CREATE_PULL_REQUEST,
      create_pr_config: {
        template_path: trimOrNull(s.templatePath),
        custom_template: String(s.customTemplate ?? "").trim(),
        prompt: String(s.prompt ?? "").trim(),
        agent,
        model: trimOrNull(s.model),
        effort: agentSupportsEffort(agent) ? trimOrNull(s.effort) : null,
        base_branch: trimOrNull(s.baseBranch),
        draft: Boolean(s.draft),
      },
    };
  }

  if (s.stepType === WORKFLOW_STEP_TYPE.UPDATE_PR_DESCRIPTION) {
    const agent = String(s.agent ?? "").trim() || LOCAL_LLM_AGENT;
    return {
      ...base,
      node_type: WORKFLOW_GRAPH_NODE_TYPE.UPDATE_PR_DESCRIPTION,
      update_pr_description_config: {
        prompt: String(s.prompt ?? "").trim(),
        agent,
        model: trimOrNull(s.model),
        effort: agentSupportsEffort(agent) ? trimOrNull(s.effort) : null,
        base_branch: trimOrNull(s.baseBranch),
      },
    };
  }

  if (s.stepType === WORKFLOW_STEP_TYPE.ISSUE_UPDATE) {
    return {
      ...base,
      node_type: WORKFLOW_GRAPH_NODE_TYPE.ISSUE_UPDATE,
      issue_update: {
        status: String(s.status ?? "").trim(),
        assign_to_me: Boolean(s.assignToMe),
        skip_if_failed: Boolean(s.skipIfFailed),
        status_condition: String(s.statusCondition ?? "")
          .trim()
          .toLowerCase(),
      },
    };
  }

  if (s.stepType === WORKFLOW_STEP_TYPE.SLACK_NOTIFICATION) {
    return {
      ...base,
      node_type: WORKFLOW_GRAPH_NODE_TYPE.SLACK_NOTIFICATION,
      slack_notification: {
        channel_id: String(s.channelId ?? "").trim(),
        message_template: String(s.messageTemplate ?? "").trim(),
      },
    };
  }

  if (s.stepType === "js_script") {
    return {
      ...base,
      retry_limit: serializeScriptRetryLimit(s),
      node_type: WORKFLOW_GRAPH_NODE_TYPE.JS_SCRIPT,
      js_script_config: {
        package_manager: String(s.packageManager ?? "").trim() || "npm",
        script: String(s.script ?? "").trim(),
        cwd: String(s.cwd ?? ".").trim() || ".",
        args: String(s.args ?? "").trim(),
      },
    };
  }

  if (s.stepType === "js_install") {
    return {
      ...base,
      node_type: WORKFLOW_GRAPH_NODE_TYPE.JS_INSTALL,
      js_install_config: {
        package_manager: String(s.packageManager ?? "").trim() || "npm",
        cwd: String(s.cwd ?? ".").trim() || ".",
        args: String(s.args ?? "").trim(),
      },
    };
  }

  if (s.stepType === WORKFLOW_STEP_TYPE.MAKEFILE) {
    return {
      ...base,
      retry_limit: serializeScriptRetryLimit(s),
      node_type: WORKFLOW_GRAPH_NODE_TYPE.MAKEFILE,
      makefile_config: {
        makefile_path: String(s.makefilePath ?? "").trim() || "Makefile",
        target: String(s.target ?? "").trim(),
        args: String(s.args ?? "").trim(),
      },
    };
  }

  return {
    ...base,
    retry_limit: serializeScriptRetryLimit(s),
    command: String(s.command ?? "").trim(),
  };
}

export interface JsScriptCwdPatch {
  cwd: string;
  packageManager?: string;
  script?: string;
}

export function applyJsScriptCwdChange(
  step: { script?: string | null } | null | undefined,
  newCwd: string,
  jsPackages: readonly {
    cwd: string;
    package_manager: string;
    scripts?: readonly { name: string }[];
  }[] = [],
): JsScriptCwdPatch {
  const patch: JsScriptCwdPatch = { cwd: newCwd };
  const pkg = jsPackages.find((p) => p.cwd === newCwd);
  if (pkg) {
    const scripts = pkg.scripts ?? [];
    patch.packageManager = pkg.package_manager;
    if (!scripts.some((s) => s.name === step?.script)) {
      patch.script = scripts[0]?.name ?? "";
    }
  }
  return patch;
}

export interface JsInstallCwdPatch {
  cwd: string;
  packageManager?: string;
}

export function applyJsInstallCwdChange(
  _step: unknown,
  newCwd: string,
  jsInstallTargets: readonly {
    cwd: string;
    package_manager: string;
  }[] = [],
): JsInstallCwdPatch {
  const patch: JsInstallCwdPatch = { cwd: newCwd };
  const target = jsInstallTargets.find((t) => t.cwd === newCwd);
  if (target) {
    patch.packageManager = target.package_manager;
  }
  return patch;
}

export function formatJsCommandPreview(
  step:
    | {
        packageManager?: string | null;
        script?: string | null;
        args?: string | null;
      }
    | null
    | undefined,
): string {
  const pm =
    String(step?.packageManager ?? "").trim() === "pnpm" ? "pnpm" : "npm";
  const script = String(step?.script ?? "").trim() || "<script>";
  const args = String(step?.args ?? "").trim();
  if (!args) return `${pm} run ${script}`;
  return pm === "npm"
    ? `${pm} run ${script} -- ${args}`
    : `${pm} run ${script} ${args}`;
}

export function formatJsInstallPreview(
  step:
    { packageManager?: string | null; args?: string | null } | null | undefined,
): string {
  const pm =
    String(step?.packageManager ?? "").trim() === "pnpm" ? "pnpm" : "npm";
  const args = String(step?.args ?? "").trim();
  return args ? `${pm} install ${args}` : `${pm} install`;
}

export interface MakefilePathPatch {
  makefilePath: string;
  target?: string;
}

export function applyMakefilePathChange(
  step: { target?: string | null } | null | undefined,
  newPath: string,
  goMakefiles: readonly MakefileInfo[] = [],
): MakefilePathPatch {
  const patch: MakefilePathPatch = { makefilePath: newPath };
  const mk = goMakefiles.find((m) => formatMakefilePath(m) === newPath);
  if (mk) {
    const targets = mk.targets ?? [];
    if (!step?.target || !targets.includes(step.target)) {
      patch.target = targets[0] ?? "";
    }
  }
  return patch;
}

export function formatMakefileDirectory(
  makefilePath: string | null | undefined,
): string {
  const raw = String(makefilePath ?? "").trim();
  const idx = raw.lastIndexOf("/");
  return idx > 0 ? raw.slice(0, idx) : "";
}

export function formatMakefileCommandPreview(
  step:
    | {
        makefilePath?: string | null;
        target?: string | null;
        args?: string | null;
      }
    | null
    | undefined,
): string {
  const rawPath = String(step?.makefilePath ?? "").trim();
  const idx = rawPath.lastIndexOf("/");
  const filename = idx >= 0 ? rawPath.slice(idx + 1) : rawPath || "Makefile";
  const target = String(step?.target ?? "").trim() || "<target>";
  const args = String(step?.args ?? "").trim();
  const base =
    filename === "Makefile"
      ? `make ${target}`
      : `make -f ${filename} ${target}`;
  return args ? `${base} ${args}` : base;
}

export function formatSampleBranchPreview(
  branchTemplate: string | null | undefined,
): string {
  return formatBranchFromTemplate(
    branchTemplate,
    SAMPLE_ISSUE,
    SAMPLE_AI_BRANCH_TITLE,
  );
}

export function formatCommitPreview(
  template: string | null | undefined,
): string {
  return String(template ?? "")
    .replaceAll("{task.key}", SAMPLE_ISSUE.key)
    .replaceAll("{task.key.lowercase}", SAMPLE_ISSUE.key.toLowerCase())
    .replaceAll("{ai_summary}", "feat: add user login flow")
    .replaceAll("{task.title}", SAMPLE_ISSUE.summary)
    .replaceAll("{task.description}", "Implement user login flow")
    .replaceAll("{task.url}", "https://example.atlassian.net/browse/PROJ-123")
    .replaceAll("{task.additional_context}", DEFAULT_ADDITIONAL_CONTEXT)
    .replaceAll("{workflow.project}", "example-project")
    .replaceAll("{workflow.repository}", "acme/example-project")
    .replaceAll("{workflow.branch}", "feat/PROJ-123-add-user-login-flow")
    .replaceAll(
      "{workflow.pr_url}",
      "https://github.com/acme/example-project/pull/42",
    );
}

export function moveStepInList<T>(
  steps: readonly T[],
  idx: number,
  delta: number,
): T[] {
  if (
    !Array.isArray(steps) ||
    !Number.isInteger(idx) ||
    !Number.isInteger(delta) ||
    delta === 0
  ) {
    return steps as T[];
  }
  const target = idx + delta;
  if (idx < 0 || idx >= steps.length || target < 0 || target >= steps.length) {
    return steps as T[];
  }
  const copy = [...steps];
  const [item] = copy.splice(idx, 1);
  copy.splice(target, 0, item);
  return copy;
}

export function appendBranchPlaceholder(
  branchTemplate: string | null | undefined,
  token: string,
): string {
  const current = branchTemplate ?? "";
  return current
    ? `${current}${current.endsWith("-") || current.endsWith("/") ? "" : "-"}${token}`
    : token;
}

export interface WorkflowSavePayload {
  name: string;
  isDefault: boolean;
  branchTemplate: string;
  baseBranch: string | null;
  nodes: WorkflowNodeInput[];
  edges: WorkflowEdgeInput[];
  loopGroups: WorkflowLoopGroupInput[];
}

export function buildWorkflowSavePayload({
  name,
  isDefault,
  branchTemplate,
  baseBranch,
  nodes,
  edges,
  loopGroups,
}: WorkflowFormLike): WorkflowSavePayload {
  const graph = serializeFormGraphToInput(
    { nodes, edges, loopGroups },
    serializeStepDraftToNodeInput,
  );
  return {
    name: String(name ?? "").trim(),
    isDefault: Boolean(isDefault),
    branchTemplate: String(branchTemplate ?? "").trim(),
    baseBranch: String(baseBranch ?? "").trim() || null,
    nodes: graph.nodes,
    edges: graph.edges,
    loopGroups: graph.loop_groups,
  };
}

export function createFormState(
  wf: Workflow | null | undefined,
  existingCount: number = 0,
  context: WorkflowStepContext = {},
): WorkflowFormState {
  if (!wf) {
    const minimal = createMinimalGraphDraft(allocLocalKey);
    return {
      name: "",
      isDefault: existingCount === 0,
      branchTemplate: DEFAULT_BRANCH_TEMPLATE,
      baseBranch: "",
      nodes: minimal.nodes,
      edges: minimal.edges,
      loopGroups: minimal.loopGroups,
    };
  }
  const graph = deserializeWorkflowToFormGraph(
    wf,
    (node) => loadWorkflowNode(node, context),
    allocLocalKey,
  );
  return {
    name: wf.name,
    isDefault: wf.is_default,
    branchTemplate: wf.branch_template || DEFAULT_BRANCH_TEMPLATE,
    baseBranch: wf.base_branch ?? "",
    nodes: graph.nodes,
    edges: graph.edges,
    loopGroups: graph.loopGroups,
  };
}

export function createDefaultWorkflowForm(): WorkflowFormState {
  const minimal = createMinimalGraphDraft(allocLocalKey);
  return {
    name: "Default Workflow",
    isDefault: true,
    branchTemplate: DEFAULT_BRANCH_TEMPLATE,
    baseBranch: "",
    nodes: minimal.nodes,
    edges: minimal.edges,
    loopGroups: minimal.loopGroups,
  };
}

export const EMPTY_PROJECT_CONTEXT: WorkflowProjectContext = {
  prTemplates: [],
  githubWorkflows: [],
  remoteBranches: [],
  techInfo: null,
};

export function buildStepContext(
  detectedAgents: DetectedCodingAgent[],
  llmModels: LlmModelInfo[],
  projectCtx: Partial<WorkflowProjectContext> | null | undefined,
  agentModels: DynamicModelsByAgent = {},
): WorkflowStepContext {
  const jsTech = projectCtx?.techInfo?.javascript ?? null;
  const goTech = projectCtx?.techInfo?.go ?? null;
  return {
    detectedAgents,
    llmModels,
    agentModels,
    prTemplates: projectCtx?.prTemplates ?? [],
    githubWorkflows: projectCtx?.githubWorkflows ?? [],
    remoteBranches: projectCtx?.remoteBranches ?? [],
    jsPackages: jsTech?.packages ?? [],
    jsInstallTargets: jsTech?.install_targets ?? [],
    primaryJsPm: jsTech?.primary_package_manager ?? "npm",
    goMakefiles: goTech?.makefiles ?? [],
  };
}

export interface ResolvedSelectedWorkflow {
  selectedId: number | "new";
  form: WorkflowFormState;
}

export function resolveSelectedWorkflow(
  list: readonly Workflow[],
  preferSelectId: number | null | undefined,
  stepContext: WorkflowStepContext,
): ResolvedSelectedWorkflow {
  const target =
    (preferSelectId && list.find((w) => w.id === preferSelectId)) || list[0];
  return {
    selectedId: target ? target.id : "new",
    form: target
      ? createFormState(target, list.length, stepContext)
      : createDefaultWorkflowForm(),
  };
}

export interface WorkflowsSaveApi {
  createProjectWorkflow: (
    params: CreateProjectWorkflowParams,
  ) => Promise<Workflow>;
  updateProjectWorkflow: (
    params: UpdateProjectWorkflowParams,
  ) => Promise<Workflow>;
}

export function saveWorkflowRequest(
  workflowsApi: WorkflowsSaveApi,
  projectId: number,
  selectedId: number | "new" | null,
  form: WorkflowFormLike,
): Promise<Workflow> {
  const payload = buildWorkflowSavePayload(form);
  return selectedId === "new" || selectedId === null
    ? workflowsApi.createProjectWorkflow({ projectId, ...payload })
    : workflowsApi.updateProjectWorkflow({
        workflowId: selectedId,
        ...payload,
      });
}

export interface AddTechStepButton {
  type: string;
  label: string;
}

export function getJsAddButtons(
  jsTech:
    | Partial<JavascriptTechInfo>
    | {
        detected?: boolean;
        primary_package_manager?: string;
        packages?: readonly Partial<JsPackageInfo>[];
      }
    | null
    | undefined,
): AddTechStepButton[] {
  const pm = jsTech?.primary_package_manager ?? "npm";
  return [
    ...(jsTech?.detected
      ? [{ type: "js_install", label: `Install ${pm} dependencies` }]
      : []),
    ...((jsTech?.packages?.length ?? 0) > 0
      ? [{ type: "js_script", label: `Run ${pm} script` }]
      : []),
  ];
}

export function getGoAddButtons(
  goTech:
    | Partial<GoTechInfo>
    | {
        detected?: boolean;
        makefiles?: readonly Partial<MakefileInfo>[];
      }
    | null
    | undefined,
): AddTechStepButton[] {
  const hasTargets =
    goTech?.detected &&
    (goTech?.makefiles?.some((m) => (m.targets?.length ?? 0) > 0) ?? false);
  return hasTargets
    ? [{ type: WORKFLOW_STEP_TYPE.MAKEFILE, label: "Run Makefile target" }]
    : [];
}

export function loadQuietly<T>(
  promise: Promise<T>,
  fallback: T,
  warnMsg: string,
): Promise<T> {
  return promise.catch((err) => {
    console.warn(warnMsg, err);
    return fallback;
  });
}

export interface GlobalWorkflowContextDeps {
  detectCodingAgents: () => Promise<DetectedCodingAgent[]>;
  listLlmModels: () => Promise<LlmModelInfo[]>;
}

export function loadGlobalWorkflowContext({
  detectCodingAgents,
  listLlmModels,
}: GlobalWorkflowContextDeps): Promise<
  [DetectedCodingAgent[], LlmModelInfo[]]
> {
  return Promise.all([
    loadQuietly(detectCodingAgents(), [], "Failed to detect coding agents:"),
    loadQuietly(listLlmModels(), [], "Failed to list LLM models:"),
  ]);
}

export interface ProjectWorkflowContextDeps {
  listProjectPrTemplates: (projectId: number) => Promise<PrTemplateInfo[]>;
  listProjectGithubWorkflows?: (
    projectId: number,
  ) => Promise<GithubWorkflowInfo[]>;
  listProjectRemoteBranches: (projectId: number) => Promise<string[]>;
  detectProjectTechnologies: (
    path: string,
  ) => Promise<ProjectTechnologies | null>;
}

export function loadProjectWorkflowContext(
  project: { id: number; path?: string | null },
  {
    listProjectPrTemplates,
    listProjectGithubWorkflows,
    listProjectRemoteBranches,
    detectProjectTechnologies,
  }: ProjectWorkflowContextDeps,
): Promise<
  [PrTemplateInfo[], string[], ProjectTechnologies | null, GithubWorkflowInfo[]]
> {
  return Promise.all([
    loadQuietly(
      listProjectPrTemplates(project.id),
      [],
      "Failed to list project PR templates:",
    ),
    loadQuietly(
      listProjectRemoteBranches(project.id),
      [],
      "Failed to list project remote branches:",
    ),
    project.path
      ? loadQuietly(
          detectProjectTechnologies(project.path),
          null,
          "Failed to detect project technologies:",
        )
      : Promise.resolve(null),
    typeof listProjectGithubWorkflows === "function"
      ? loadQuietly(
          listProjectGithubWorkflows(project.id),
          [],
          "Failed to list project GitHub workflows:",
        )
      : Promise.resolve([]),
  ]);
}
