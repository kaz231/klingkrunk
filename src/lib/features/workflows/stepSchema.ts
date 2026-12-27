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
import { isScriptStepType, WORKFLOW_STEP_TYPE } from "./steps/shared.js";
import type {
  ActionFailureSubWorkflowConfig,
  ActionFailureSubWorkflowDraft,
  AiAgentConfig,
  AiAgentStepDraft,
  CommitPushStepConfig,
  CommitPushStepDraft,
  CreatePrStepDraft,
  CreatePullRequestStepConfig,
  DetectedCodingAgent,
  GithubMcpStepConfig,
  GithubMcpStepDraft,
  IssueUpdateConfig,
  IssueUpdateDraft,
  IssueUpdateStepDraft,
  JsInstallStepConfig,
  JsInstallStepDraft,
  JsScriptStepConfig,
  JsScriptStepDraft,
  MakefileStepConfig,
  MakefileStepDraft,
  ManualSubWorkflowAny,
  ManualSubWorkflowConfig,
  ManualSubWorkflowDraft,
  ScriptStepDraft,
  SlackNotificationConfig,
  SlackNotificationDraft,
  SlackNotificationStepDraft,
  UpdatePrDescriptionStepConfig,
  UpdatePrDescriptionStepDraft,
  Workflow,
  WorkflowFormLike,
  WorkflowFormState,
  WorkflowProjectContext,
  WorkflowStepAny,
  WorkflowStepContext,
  WorkflowStepDraft,
  WorkflowStepInput,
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

export const MERGED_SUB_WORKFLOW_ALLOWED_STEP_TYPES: ReadonlySet<string> =
  new Set([
    WORKFLOW_STEP_TYPE.ISSUE_UPDATE,
    WORKFLOW_STEP_TYPE.SLACK_NOTIFICATION,
    WORKFLOW_STEP_TYPE.SCRIPT,
    WORKFLOW_STEP_TYPE.AI_AGENT,
  ]);
const MAX_U32 = 0xffffffff;

export interface ScriptRetryLimitParseResult {
  value: number;
  error: string | null;
}

/**
 * Parse and validate a script step retry limit.
 * Empty/nullish values default to {@link DEFAULT_SCRIPT_RETRY_LIMIT}.
 */
export function parseScriptRetryLimit(
  raw: unknown,
  defaultValue: number = DEFAULT_SCRIPT_RETRY_LIMIT,
): ScriptRetryLimitParseResult {
  if (raw === undefined || raw === null) {
    return { value: defaultValue, error: null };
  }
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || !Number.isInteger(raw)) {
      return {
        value: defaultValue,
        error: "Retry limit must be a non-negative whole number.",
      };
    }
    if (raw < 0) {
      return { value: defaultValue, error: "Retry limit cannot be negative." };
    }
    if (raw > MAX_U32) {
      return {
        value: defaultValue,
        error: "Retry limit must fit within a 32-bit unsigned integer.",
      };
    }
    return { value: raw, error: null };
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) {
      return { value: defaultValue, error: null };
    }
    if (!/^-?\d+$/.test(trimmed)) {
      return {
        value: defaultValue,
        error: "Retry limit must be a non-negative whole number.",
      };
    }
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed)) {
      return {
        value: defaultValue,
        error: "Retry limit must fit within a 32-bit unsigned integer.",
      };
    }
    if (parsed < 0) {
      return { value: defaultValue, error: "Retry limit cannot be negative." };
    }
    if (parsed > MAX_U32) {
      return {
        value: defaultValue,
        error: "Retry limit must fit within a 32-bit unsigned integer.",
      };
    }
    return { value: parsed === 0 ? 0 : parsed, error: null };
  }
  return {
    value: defaultValue,
    error: "Retry limit must be a non-negative whole number.",
  };
}

export function validateScriptRetryLimit(raw: unknown): string | null {
  return parseScriptRetryLimit(raw).error;
}

function normalizeLoadedRetryLimit(raw: unknown): number | string | null {
  if (raw === undefined || raw === null) {
    return DEFAULT_SCRIPT_RETRY_LIMIT;
  }
  const { value, error } = parseScriptRetryLimit(raw);
  return error === null ? value : (raw as string | number);
}

export const ADD_STEP_BUTTONS = [
  {
    type: "script",
    label: "Add Script Step",
    buttonClass:
      "border-slate-700 bg-slate-900/40 text-sky-400 hover:border-sky-500/50 hover:bg-slate-900",
  },
  {
    type: "ai_agent",
    label: "Add AI Agent Step",
    buttonClass:
      "border-violet-500/40 bg-violet-500/5 text-violet-300 hover:border-violet-400/70 hover:bg-violet-500/10",
  },
  {
    type: "github_mcp",
    label: "Add GitHub MCP Step",
    buttonClass:
      "border-emerald-500/40 bg-emerald-500/5 text-emerald-300 hover:border-emerald-400/70 hover:bg-emerald-500/10",
  },
  {
    type: "commit_push",
    label: "Add Commit & Push Step",
    buttonClass:
      "border-amber-500/40 bg-amber-500/5 text-amber-300 hover:border-amber-400/70 hover:bg-amber-500/10",
  },
  {
    type: "create_pull_request",
    label: "Add Create Pull Request Step",
    buttonClass:
      "border-teal-500/40 bg-teal-500/5 text-teal-300 hover:border-teal-400/70 hover:bg-teal-500/10",
  },
];

export const SUB_WORKFLOW_ADD_STEP_BUTTONS = ADD_STEP_BUTTONS.filter(
  (btn) => btn.type !== "create_pull_request",
);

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
    failureSubWorkflow: options.failureSubWorkflow ?? [],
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

export function makeManualSubWorkflow(
  cfg: Partial<ManualSubWorkflowConfig> | null = null,
  context: WorkflowStepContext = {},
): ManualSubWorkflowDraft {
  const localKey = context.localKey ?? allocLocalKey();
  return {
    localKey,
    id: String(cfg?.id ?? "").trim() || `manual_${localKey}`,
    name: cfg?.name ?? "",
    steps: loadWorkflowSteps(cfg?.steps ?? [], context),
  };
}

/**
 * Trims and case-insensitively deduplicates watched workflow identifiers.
 */
function normalizeWatchedWorkflows(rawList: unknown): string[] {
  if (!Array.isArray(rawList)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of rawList) {
    const trimmed = String(raw ?? "").trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

export function makeActionFailureSubWorkflow(
  cfg: Partial<ActionFailureSubWorkflowConfig> | null = null,
  context: WorkflowStepContext = {},
): ActionFailureSubWorkflowDraft {
  return {
    watchedWorkflows: normalizeWatchedWorkflows(cfg?.watched_workflows),
    autoRetry: Boolean(cfg?.auto_retry),
    steps: loadWorkflowSteps(cfg?.steps ?? [], context),
  };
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
    reviewSubWorkflow: loadWorkflowSteps(
      cfg?.review_sub_workflow ?? [],
      context,
    ),
    manualSubWorkflows: (cfg?.manual_sub_workflows ?? []).map((mw) =>
      makeManualSubWorkflow(mw, context),
    ),
    conflictSubWorkflow: loadWorkflowSteps(
      cfg?.conflict_sub_workflow ?? [],
      context,
    ),
    mergedSubWorkflow: loadWorkflowSteps(
      cfg?.merged_sub_workflow ?? [],
      context,
    ),
    actionFailureSubWorkflow: cfg?.action_failure_sub_workflow
      ? makeActionFailureSubWorkflow(cfg.action_failure_sub_workflow, context)
      : null,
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
    failureSubWorkflow: context.failureSubWorkflow ?? [],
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
    failureSubWorkflow: context.failureSubWorkflow ?? [],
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

export function loadWorkflowSteps(
  rawSteps: readonly WorkflowStepInput[] | null | undefined = [],
  context: WorkflowStepContext = {},
): WorkflowStepDraft[] {
  return (rawSteps ?? []).map((s) => {
    const label = s.label ?? "";
    let base: WorkflowStepDraft;
    switch (s.step_type) {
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
      scriptBase.failureSubWorkflow = Array.isArray(s.failure_sub_workflow)
        ? loadWorkflowSteps(s.failure_sub_workflow, context)
        : [];
    }
    if (
      s.slack_notification &&
      s.step_type !== WORKFLOW_STEP_TYPE.SLACK_NOTIFICATION
    ) {
      base.slackNotification = makeSlackNotification(s.slack_notification);
    }
    if (s.issue_update && s.step_type !== WORKFLOW_STEP_TYPE.ISSUE_UPDATE) {
      base.issueUpdate = makeIssueUpdate(s.issue_update);
    }
    return base;
  });
}

/**
 * Returns a validation error message if a pull request step's manual sub-workflows
 * violate the naming rule (non-empty name required when multiple manual sub-workflows exist).
 */
export function validateManualSubWorkflows(
  manualSubWorkflows: readonly ManualSubWorkflowAny[] | null | undefined,
): string | null {
  const list = Array.isArray(manualSubWorkflows) ? manualSubWorkflows : [];
  if (list.length <= 1) return null;
  for (let i = 0; i < list.length; i += 1) {
    if (!String(list[i]?.name ?? "").trim()) {
      return `Manual sub-workflow ${i + 1} requires a non-empty name when a pull request step has multiple manual sub-workflows.`;
    }
  }
  return null;
}

function validateFailureSubWorkflow(
  steps: readonly WorkflowStepAny[] | undefined,
): string | null {
  if (!Array.isArray(steps) || steps.length === 0) return null;
  for (const sub of steps) {
    if (
      sub?.stepType === WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST ||
      sub?.stepType === WORKFLOW_STEP_TYPE.UPDATE_PR_DESCRIPTION
    ) {
      return "Failure sub-workflows cannot include Create PR or Update PR Description steps.";
    }
    if (
      Array.isArray(sub?.failureSubWorkflow) &&
      sub.failureSubWorkflow.length > 0
    ) {
      return "Steps inside a failure sub-workflow cannot have their own failure sub-workflow.";
    }
  }
  return null;
}

/**
 * Returns the first form-level validation error message to display in the workflow editor,
 * or `null` when no explicit validation banner error is present.
 */
export function getWorkflowValidationError(
  form: WorkflowFormLike | null | undefined,
): string | null {
  const steps: readonly WorkflowStepAny[] = Array.isArray(form?.steps)
    ? form.steps
    : [];
  for (const step of steps) {
    if (step?.stepType === WORKFLOW_STEP_TYPE.UPDATE_PR_DESCRIPTION) {
      return "Update PR Description steps can only be used inside PR sub-workflows.";
    }
    if (isScriptStepType(step?.stepType)) {
      const retryErr = validateScriptRetryLimit(step.retryLimit);
      if (retryErr) return retryErr;
      const failureErr = validateFailureSubWorkflow(step.failureSubWorkflow);
      if (failureErr) return failureErr;
    } else if (
      Array.isArray(step?.failureSubWorkflow) &&
      step.failureSubWorkflow.length > 0
    ) {
      return "Only script, npm/pnpm script, and Makefile steps support failure sub-workflows.";
    }
    if (step?.stepType === WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST) {
      const hasDisallowedSubIssueUpdate =
        (step.reviewSubWorkflow ?? []).some(
          (sub) => sub?.stepType === WORKFLOW_STEP_TYPE.ISSUE_UPDATE,
        ) ||
        (step.conflictSubWorkflow ?? []).some(
          (sub) => sub?.stepType === WORKFLOW_STEP_TYPE.ISSUE_UPDATE,
        ) ||
        (step.actionFailureSubWorkflow?.steps ?? []).some(
          (sub) => sub?.stepType === WORKFLOW_STEP_TYPE.ISSUE_UPDATE,
        ) ||
        (step.manualSubWorkflows ?? []).some((mw) =>
          (mw?.steps ?? []).some(
            (sub) => sub?.stepType === WORKFLOW_STEP_TYPE.ISSUE_UPDATE,
          ),
        );
      if (hasDisallowedSubIssueUpdate) {
        return "Issue Update steps cannot be used inside PR sub-workflows.";
      }
      const manualErr = validateManualSubWorkflows(step.manualSubWorkflows);
      if (manualErr) return manualErr;
      const disallowedMerged = (step.mergedSubWorkflow ?? []).find(
        (sub) => !MERGED_SUB_WORKFLOW_ALLOWED_STEP_TYPES.has(sub?.stepType),
      );
      if (disallowedMerged) {
        return `Merged sub-workflow does not support "${disallowedMerged.stepType}" steps.`;
      }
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

function isScriptRetryAndFailureValid(s: WorkflowStepAny): boolean {
  if (validateScriptRetryLimit(s.retryLimit) !== null) return false;
  return (s.failureSubWorkflow ?? []).every(
    (sub) =>
      sub.stepType !== WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST &&
      sub.stepType !== WORKFLOW_STEP_TYPE.UPDATE_PR_DESCRIPTION &&
      !(
        Array.isArray(sub.failureSubWorkflow) &&
        sub.failureSubWorkflow.length > 0
      ) &&
      isStepAndNotificationValid(sub),
  );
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
    case "create_pull_request": {
      const manualList = Array.isArray(s.manualSubWorkflows)
        ? s.manualSubWorkflows
        : [];
      return (
        String(s.agent ?? "").trim().length > 0 &&
        (String(s.templatePath ?? "").trim().length > 0 ||
          String(s.customTemplate ?? "").trim().length > 0) &&
        (s.reviewSubWorkflow ?? []).every(
          (sub) =>
            sub.stepType !== "create_pull_request" &&
            sub.stepType !== WORKFLOW_STEP_TYPE.ISSUE_UPDATE &&
            isStepAndNotificationValid(sub),
        ) &&
        validateManualSubWorkflows(manualList) === null &&
        manualList.every((mw) =>
          (mw?.steps ?? []).every(
            (sub) =>
              sub.stepType !== "create_pull_request" &&
              sub.stepType !== WORKFLOW_STEP_TYPE.ISSUE_UPDATE &&
              isStepAndNotificationValid(sub),
          ),
        ) &&
        (s.conflictSubWorkflow ?? []).every(
          (sub) =>
            sub.stepType !== "create_pull_request" &&
            sub.stepType !== WORKFLOW_STEP_TYPE.ISSUE_UPDATE &&
            isStepAndNotificationValid(sub),
        ) &&
        (s.mergedSubWorkflow ?? []).every(
          (sub) =>
            MERGED_SUB_WORKFLOW_ALLOWED_STEP_TYPES.has(sub.stepType) &&
            isStepAndNotificationValid(sub),
        ) &&
        (!s.actionFailureSubWorkflow ||
          (s.actionFailureSubWorkflow.steps ?? []).every(
            (sub) =>
              sub.stepType !== WORKFLOW_STEP_TYPE.CREATE_PULL_REQUEST &&
              sub.stepType !== WORKFLOW_STEP_TYPE.ISSUE_UPDATE &&
              isStepAndNotificationValid(sub),
          ))
      );
    }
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
        isScriptRetryAndFailureValid(s)
      );
    case "js_install":
      return String(s.packageManager ?? "").trim().length > 0;
    case WORKFLOW_STEP_TYPE.MAKEFILE:
      return (
        String(s.makefilePath ?? "").trim().length > 0 &&
        String(s.target ?? "").trim().length > 0 &&
        isScriptRetryAndFailureValid(s)
      );
    default:
      return (
        String(s.command ?? "").trim().length > 0 &&
        isScriptRetryAndFailureValid(s)
      );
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
  steps = [],
  saving = false,
  deleting = false,
  duplicating = false,
}: {
  name?: string;
  branchTemplate?: string;
  steps?: readonly WorkflowStepAny[];
  saving?: boolean;
  deleting?: boolean;
  duplicating?: boolean;
}): boolean {
  return (
    String(name ?? "").trim().length > 0 &&
    String(branchTemplate ?? "").trim().length > 0 &&
    !steps.some(
      (s) => s?.stepType === WORKFLOW_STEP_TYPE.UPDATE_PR_DESCRIPTION,
    ) &&
    steps.every(isStepAndNotificationValid) &&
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

function serializeScriptRetryAndFailure(s: WorkflowStepAny): {
  retry_limit: number;
  failure_sub_workflow: WorkflowStepInput[];
} {
  const { value, error } = parseScriptRetryLimit(s.retryLimit);
  return {
    retry_limit: error === null ? value : DEFAULT_SCRIPT_RETRY_LIMIT,
    failure_sub_workflow: serializeWorkflowSteps(s.failureSubWorkflow ?? []),
  };
}

export function serializeWorkflowSteps(
  steps: readonly WorkflowStepAny[] = [],
): WorkflowStepInput[] {
  return steps.map((s) => {
    const slack_notification: SlackNotificationConfig | null =
      s.slackNotification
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

    const base: WorkflowStepInput = {
      step_type: "script",
      label: trimOrNull(s.label),
      command: "",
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
    };

    if (s.stepType === "ai_agent") {
      const agent = String(s.agent ?? "").trim();
      return {
        ...base,
        step_type: "ai_agent",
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
        step_type: "github_mcp",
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
        step_type: "commit_push",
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
        step_type: "create_pull_request",
        create_pr_config: {
          template_path: trimOrNull(s.templatePath),
          custom_template: String(s.customTemplate ?? "").trim(),
          prompt: String(s.prompt ?? "").trim(),
          agent,
          model: trimOrNull(s.model),
          effort: agentSupportsEffort(agent) ? trimOrNull(s.effort) : null,
          base_branch: trimOrNull(s.baseBranch),
          draft: Boolean(s.draft),
          review_sub_workflow: serializeWorkflowSteps(
            s.reviewSubWorkflow ?? [],
          ),
          manual_sub_workflows: (s.manualSubWorkflows ?? []).map((mw, idx) => ({
            id: String(mw?.id ?? "").trim() || `manual_${idx + 1}`,
            name: String(mw?.name ?? "").trim(),
            steps: serializeWorkflowSteps(mw?.steps ?? []),
          })),
          conflict_sub_workflow: serializeWorkflowSteps(
            s.conflictSubWorkflow ?? [],
          ),
          merged_sub_workflow: serializeWorkflowSteps(
            s.mergedSubWorkflow ?? [],
          ),
          action_failure_sub_workflow: s.actionFailureSubWorkflow
            ? {
                watched_workflows: normalizeWatchedWorkflows(
                  s.actionFailureSubWorkflow.watchedWorkflows,
                ),
                auto_retry: Boolean(s.actionFailureSubWorkflow.autoRetry),
                steps: serializeWorkflowSteps(
                  s.actionFailureSubWorkflow.steps ?? [],
                ),
              }
            : null,
        },
      };
    }

    if (s.stepType === WORKFLOW_STEP_TYPE.UPDATE_PR_DESCRIPTION) {
      const agent = String(s.agent ?? "").trim() || LOCAL_LLM_AGENT;
      return {
        ...base,
        step_type: WORKFLOW_STEP_TYPE.UPDATE_PR_DESCRIPTION,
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
        step_type: WORKFLOW_STEP_TYPE.ISSUE_UPDATE,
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
        step_type: WORKFLOW_STEP_TYPE.SLACK_NOTIFICATION,
        slack_notification: {
          channel_id: String(s.channelId ?? "").trim(),
          message_template: String(s.messageTemplate ?? "").trim(),
        },
      };
    }

    if (s.stepType === "js_script") {
      return {
        ...base,
        ...serializeScriptRetryAndFailure(s),
        step_type: "js_script",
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
        step_type: "js_install",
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
        ...serializeScriptRetryAndFailure(s),
        step_type: WORKFLOW_STEP_TYPE.MAKEFILE,
        makefile_config: {
          makefile_path: String(s.makefilePath ?? "").trim() || "Makefile",
          target: String(s.target ?? "").trim(),
          args: String(s.args ?? "").trim(),
        },
      };
    }

    return {
      ...base,
      ...serializeScriptRetryAndFailure(s),
      command: String(s.command ?? "").trim(),
    };
  });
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
  steps: WorkflowStepInput[];
}

export function buildWorkflowSavePayload({
  name,
  isDefault,
  branchTemplate,
  baseBranch,
  steps,
}: WorkflowFormLike): WorkflowSavePayload {
  return {
    name: String(name ?? "").trim(),
    isDefault: Boolean(isDefault),
    branchTemplate: String(branchTemplate ?? "").trim(),
    baseBranch: String(baseBranch ?? "").trim() || null,
    steps: serializeWorkflowSteps(steps ?? []),
  };
}

export function createFormState(
  wf: Workflow | null | undefined,
  existingCount: number = 0,
  context: WorkflowStepContext = {},
): WorkflowFormState {
  if (!wf) {
    return {
      name: "",
      isDefault: existingCount === 0,
      branchTemplate: DEFAULT_BRANCH_TEMPLATE,
      baseBranch: "",
      steps: [],
    };
  }
  return {
    name: wf.name,
    isDefault: wf.is_default,
    branchTemplate: wf.branch_template || DEFAULT_BRANCH_TEMPLATE,
    baseBranch: wf.base_branch ?? "",
    steps: loadWorkflowSteps(wf.steps, context),
  };
}

export function createDefaultWorkflowForm(): WorkflowFormState {
  return {
    name: "Default Workflow",
    isDefault: true,
    branchTemplate: DEFAULT_BRANCH_TEMPLATE,
    baseBranch: "",
    steps: [],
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
