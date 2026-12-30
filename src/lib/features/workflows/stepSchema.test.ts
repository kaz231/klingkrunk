import { describe, expect, it, vi } from "vitest";
import type { LlmModelInfo } from "$lib/features/connectors";
import {
  WORKFLOW_GRAPH_NODE_TYPE,
  WORKFLOW_NODE_EVENT,
  WORKFLOW_VALIDATION_ERROR_KIND,
  type WorkflowFormLike,
  type WorkflowGraphEdgeDraft,
  type WorkflowGraphNodeDraft,
  type WorkflowLoopGroupDraft,
  type WorkflowStepAny,
  type WorkflowStepContext,
} from "./types.js";
import {
  CLAUDE_EFFORTS,
  CLAUDE_MODELS,
  CODEX_EFFORTS,
  CODEX_MODELS,
  DEFAULT_BRANCH_TEMPLATE,
  DEFAULT_COMMIT_SUMMARY_PROMPT,
  DEFAULT_CUSTOM_PR_TEMPLATE,
  DEFAULT_LOCAL_MODEL_ID,
  DEFAULT_PR_PROMPT,
  DEFAULT_SLACK_TEMPLATE,
  GITHUB_MCP_TOOLS,
  GITHUB_NATIVE_ISSUE_STATUSES,
  GITHUB_REVIEW_EVENTS,
  PERMISSION_MODES,
  SAMPLE_AI_BRANCH_TITLE,
  SAMPLE_ISSUE,
  appendBranchPlaceholder,
  applyJsInstallCwdChange,
  applyJsScriptCwdChange,
  applyMakefilePathChange,
  buildIssueStatusOptions,
  buildStepContext,
  buildWorkflowSavePayload,
  canSaveWorkflow,
  createDefaultWorkflowForm,
  createFormState,
  createWorkflowStep,
  defaultPrBaseBranch,
  formatCommitPreview,
  formatJsCommandPreview,
  formatJsInstallPreview,
  formatMakefileCommandPreview,
  formatMakefileDirectory,
  formatMakefilePath,
  formatSampleBranchPreview,
  getAllowedEventsForNodeType,
  getGoAddButtons,
  getJsAddButtons,
  getWorkflowEventLabel,
  getWorkflowValidationError,
  loadGlobalWorkflowContext,
  loadProjectWorkflowContext,
  loadQuietly,
  loadWorkflowNodes,
  makeAiAgentStep,
  makeCommitPushStep,
  makeCreatePrStep,
  makeGithubMcpStep,
  makeIssueUpdateStep,
  makeJsInstallStep,
  makeJsScriptStep,
  makeScriptStep,
  makeSlackNotification,
  makeSlackNotificationStep,
  moveStepInList,
  parseLoopIterationLimit,
  parseScriptRetryLimit,
  resolveSelectedIssueStatus,
  resolveSelectedWorkflow,
  saveWorkflowRequest,
  serializeStepDraftToNodeInput,
  supportsNodeEvent,
  toIntOrNull,
  validateLoopIterationLimit,
  validateScriptRetryLimit,
  validateWorkflowGraphDraft,
} from "./stepSchema.js";

function startNode(nodeKey = "start"): WorkflowGraphNodeDraft {
  return {
    localKey: 1,
    nodeKey,
    nodeType: WORKFLOW_GRAPH_NODE_TYPE.START,
    label: "",
    loopGroupKey: null,
    step: null,
  };
}

function endNode(nodeKey = "end", label = ""): WorkflowGraphNodeDraft {
  return {
    localKey: 2,
    nodeKey,
    nodeType: WORKFLOW_GRAPH_NODE_TYPE.END,
    label,
    loopGroupKey: null,
    step: null,
  };
}

function stepNode(
  nodeKey: string,
  step: WorkflowStepAny,
  loopGroupKey: string | null = null,
): WorkflowGraphNodeDraft {
  return {
    localKey: step.localKey ?? 10,
    nodeKey,
    nodeType: step.stepType as WorkflowGraphNodeDraft["nodeType"],
    label: String(step.label ?? ""),
    loopGroupKey,
    step: step as WorkflowGraphNodeDraft["step"],
  };
}

function edge(
  sourceNodeKey: string,
  event: WorkflowGraphEdgeDraft["event"],
  targetNodeKey: string,
  localKey = 100,
): WorkflowGraphEdgeDraft {
  return { localKey, sourceNodeKey, event, targetNodeKey };
}

function validGraphWithStep(
  step: WorkflowStepAny,
  overrides: Partial<WorkflowFormLike> = {},
): WorkflowFormLike {
  return {
    name: "W",
    branchTemplate: "{key}",
    nodes: [startNode(), stepNode("step_1", step), endNode()],
    edges: [
      edge("start", WORKFLOW_NODE_EVENT.COMPLETED, "step_1", 101),
      edge("step_1", WORKFLOW_NODE_EVENT.COMPLETED, "end", 102),
    ],
    loopGroups: [],
    ...overrides,
  };
}

describe("stepSchema constants & event helpers", () => {
  it("exports expected defaults, tool lists, and placeholders", () => {
    expect(SAMPLE_ISSUE).toEqual({
      key: "PROJ-123",
      summary: "Add user login flow",
    });
    expect(SAMPLE_AI_BRANCH_TITLE).toBe("implement-user-login-flow");
    expect(DEFAULT_BRANCH_TEMPLATE).toBe("{key}-{title}");
    expect(DEFAULT_LOCAL_MODEL_ID).toBe("qwen3-4b-instruct-2507");
    expect(CLAUDE_MODELS.map((m) => m.value)).toEqual([
      "",
      "sonnet",
      "opus",
      "haiku",
    ]);
    expect(CLAUDE_EFFORTS.map((e) => e.value)).toEqual([
      "",
      "low",
      "medium",
      "high",
      "max",
    ]);
    expect(CODEX_MODELS.map((m) => m.value)).toEqual([
      "",
      "gpt-6.2-sol",
      "gpt-6.2-astra",
      "gpt-6.1-terra",
      "gpt-6.1-sol",
      "gpt-6-astra",
      "gpt-6-luna",
    ]);
    expect(CODEX_EFFORTS).toEqual([
      { value: "", label: "Default" },
      { value: "low", label: "Light" },
      { value: "medium", label: "medium" },
      { value: "high", label: "high" },
      { value: "xhigh", label: "Extra High" },
      { value: "max", label: "max" },
      { value: "ultra", label: "ultra" },
    ]);
    expect(PERMISSION_MODES.map((p) => p.value)).toEqual([
      "default",
      "acceptEdits",
      "bypassPermissions",
    ]);
    expect(GITHUB_MCP_TOOLS).toHaveLength(9);
    expect(GITHUB_NATIVE_ISSUE_STATUSES).toEqual([
      { value: "Backlog", label: "Backlog" },
      { value: "Todo", label: "Todo" },
      { value: "In progress", label: "In progress" },
      { value: "In review", label: "In review" },
      { value: "Done", label: "Done" },
    ]);
    expect(GITHUB_REVIEW_EVENTS).toEqual([
      "COMMENT",
      "APPROVE",
      "REQUEST_CHANGES",
      "PENDING",
    ]);
    expect(DEFAULT_SLACK_TEMPLATE).toContain("{task.key}");
    expect(DEFAULT_COMMIT_SUMMARY_PROMPT).toContain("conventional commit");
    expect(DEFAULT_PR_PROMPT).toContain("pull request title");
    expect(DEFAULT_CUSTOM_PR_TEMPLATE).toContain("{summary}");
  });

  it("maps allowed outgoing events per node type matching Rust validation", () => {
    expect(getAllowedEventsForNodeType(WORKFLOW_GRAPH_NODE_TYPE.START)).toEqual(
      [WORKFLOW_NODE_EVENT.COMPLETED],
    );
    expect(getAllowedEventsForNodeType(WORKFLOW_GRAPH_NODE_TYPE.END)).toEqual(
      [],
    );
    expect(
      getAllowedEventsForNodeType(WORKFLOW_GRAPH_NODE_TYPE.AI_AGENT),
    ).toEqual([
      WORKFLOW_NODE_EVENT.COMPLETED,
      WORKFLOW_NODE_EVENT.FAILED,
      WORKFLOW_NODE_EVENT.CODE_MODIFIED,
      WORKFLOW_NODE_EVENT.NOT_MODIFIED,
    ]);
    expect(
      getAllowedEventsForNodeType(WORKFLOW_GRAPH_NODE_TYPE.CREATE_PULL_REQUEST),
    ).toEqual([
      WORKFLOW_NODE_EVENT.COMPLETED,
      WORKFLOW_NODE_EVENT.FAILED,
      WORKFLOW_NODE_EVENT.CODE_REVIEW_ASSIGNED,
      WORKFLOW_NODE_EVENT.MERGED,
      WORKFLOW_NODE_EVENT.PR_READY_FOR_REVIEW,
      WORKFLOW_NODE_EVENT.PR_CONFLICT,
      WORKFLOW_NODE_EVENT.PR_ACTION_FAILED,
    ]);
    expect(
      supportsNodeEvent(
        WORKFLOW_GRAPH_NODE_TYPE.CREATE_PULL_REQUEST,
        WORKFLOW_NODE_EVENT.PR_READY_FOR_REVIEW,
      ),
    ).toBe(true);
    expect(
      supportsNodeEvent(
        WORKFLOW_GRAPH_NODE_TYPE.GITHUB_MCP,
        WORKFLOW_NODE_EVENT.PR_READY_FOR_REVIEW,
      ),
    ).toBe(false);
    expect(
      supportsNodeEvent(
        WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
        WORKFLOW_NODE_EVENT.MERGED,
      ),
    ).toBe(false);
    expect(
      supportsNodeEvent(
        WORKFLOW_GRAPH_NODE_TYPE.AI_AGENT,
        WORKFLOW_NODE_EVENT.CODE_MODIFIED,
      ),
    ).toBe(true);
    expect(getWorkflowEventLabel(WORKFLOW_NODE_EVENT.CODE_MODIFIED)).toBe(
      "Code Modified",
    );
    expect(getWorkflowEventLabel(WORKFLOW_NODE_EVENT.PR_READY_FOR_REVIEW)).toBe(
      "PR Ready for Review",
    );
  });

  it("builds issue status options and resolves case-insensitive selection", () => {
    expect(
      buildIssueStatusOptions({ isGithub: true, currentStatus: "IN REVIEW" }),
    ).toEqual(GITHUB_NATIVE_ISSUE_STATUSES);

    expect(
      buildIssueStatusOptions({ isGithub: true, currentStatus: "legacy" }),
    ).toEqual([
      { value: "legacy", label: "legacy" },
      ...GITHUB_NATIVE_ISSUE_STATUSES,
    ]);

    expect(
      buildIssueStatusOptions({
        isGithub: false,
        jiraStatuses: ["To Do", "Done"],
        currentStatus: "In Review",
      }),
    ).toEqual([
      { value: "In Review", label: "In Review" },
      { value: "To Do", label: "To Do" },
      { value: "Done", label: "Done" },
    ]);

    expect(
      resolveSelectedIssueStatus(
        GITHUB_NATIVE_ISSUE_STATUSES,
        "  in progress ",
      ),
    ).toBe("In progress");
    expect(
      resolveSelectedIssueStatus(GITHUB_NATIVE_ISSUE_STATUSES, "   "),
    ).toBe("");
    expect(
      resolveSelectedIssueStatus(GITHUB_NATIVE_ISSUE_STATUSES, "custom"),
    ).toBe("custom");
  });
});

describe("step factories & defaultPrBaseBranch", () => {
  it("increments unique localKeys across factories", () => {
    const a = makeScriptStep("Build", "pnpm build");
    const b = makeAiAgentStep("Code");
    const c = makeGithubMcpStep("PR");
    expect(new Set([a.localKey, b.localKey, c.localKey]).size).toBe(3);
  });

  it("computes defaultPrBaseBranch priority main > master > first > main", () => {
    expect(defaultPrBaseBranch(["develop", "master", "main"])).toBe("main");
    expect(defaultPrBaseBranch(["develop", "master"])).toBe("master");
    expect(defaultPrBaseBranch(["develop", "release"])).toBe("develop");
    expect(defaultPrBaseBranch([])).toBe("main");
  });

  it("initializes all step types from context and config", () => {
    const context: WorkflowStepContext = {
      detectedAgents: [{ id: "claude", name: "Claude Code" }],
      llmModels: [{ id: "custom-gguf" } as LlmModelInfo],
      prTemplates: [{ name: "Default", relative_path: ".github/pr.md" }],
      remoteBranches: ["develop", "master"],
      primaryJsPm: "pnpm",
      jsPackages: [
        {
          cwd: "apps/web",
          name: null,
          package_manager: "pnpm",
          scripts: [{ name: "dev", command: "vite" }],
        },
        {
          cwd: "apps/api",
          name: null,
          package_manager: "npm",
          scripts: [{ name: "start", command: "node index.js" }],
        },
      ],
      jsInstallTargets: [
        { cwd: ".", name: null, package_manager: "pnpm" },
        { cwd: "apps/api", name: null, package_manager: "npm" },
      ],
    };

    expect(makeAiAgentStep("Agent", null, context)).toMatchObject({
      stepType: "ai_agent",
      agent: "claude",
      permissionMode: "default",
      interactive: false,
      prompt: "",
    });
    expect(makeGithubMcpStep("GH", null, { localKey: 99 })).toMatchObject({
      localKey: 99,
      stepType: "github_mcp",
      tool: "create_pull_request",
      title: "{key}: {title}",
      event: "COMMENT",
      draft: false,
    });
    expect(makeCommitPushStep("CP", null, context)).toMatchObject({
      stepType: "commit_push",
      agent: "local",
      model: "custom-gguf",
    });
    expect(makeCreatePrStep("PR", null, context)).toMatchObject({
      stepType: "create_pull_request",
      templatePath: ".github/pr.md",
      baseBranch: "master",
      agent: "local",
      model: "custom-gguf",
      draft: false,
    });
    expect(
      makeCreatePrStep("PR", { template_path: null }, context).templatePath,
    ).toBe("");
    expect(makeJsScriptStep("Run", { cwd: "apps/api" }, context)).toMatchObject(
      {
        stepType: "js_script",
        cwd: "apps/api",
        packageManager: "npm",
        script: "start",
      },
    );
    expect(makeJsInstallStep("Install", null, context)).toMatchObject({
      stepType: "js_install",
      cwd: ".",
      packageManager: "pnpm",
    });
  });

  it("creates steps via createWorkflowStep dispatcher", () => {
    expect(createWorkflowStep("script").stepType).toBe("script");
    expect(createWorkflowStep("ai_agent").stepType).toBe("ai_agent");
    expect(createWorkflowStep("github_mcp").stepType).toBe("github_mcp");
    expect(createWorkflowStep("commit_push").stepType).toBe("commit_push");
    expect(createWorkflowStep("create_pull_request").stepType).toBe(
      "create_pull_request",
    );
    expect(createWorkflowStep("update_pr_description").stepType).toBe(
      "update_pr_description",
    );
    expect(createWorkflowStep("issue_update").stepType).toBe("issue_update");
    expect(createWorkflowStep("slack_notification").stepType).toBe(
      "slack_notification",
    );
    expect(createWorkflowStep("js_script").stepType).toBe("js_script");
    expect(createWorkflowStep("js_install").stepType).toBe("js_install");
    expect(createWorkflowStep("makefile").stepType).toBe("makefile");
    expect(makeSlackNotification()).toEqual({
      channelId: "",
      messageTemplate: DEFAULT_SLACK_TEMPLATE,
    });
  });
});

describe("loadWorkflowNodes & serializeStepDraftToNodeInput", () => {
  it("loads all node types and unknown fallback cleanly", () => {
    const context = {
      prTemplates: [{ name: "T", relative_path: ".github/pr.md" }],
    };
    const steps = loadWorkflowNodes(
      [
        {
          node_key: "s1",
          node_type: "script",
          label: "Test",
          command: "pnpm test",
          issue_update: {
            status: "In review",
            assign_to_me: true,
            skip_if_failed: false,
            status_condition: "completed",
          },
        },
        {
          node_key: "s2",
          node_type: "ai_agent",
          label: null,
          config: {
            agent: "claude",
            model: "sonnet",
            effort: "high",
            permission_mode: "acceptEdits",
            interactive: true,
            prompt: "Do {key}",
          },
          slack_notification: {
            channel_id: "C123",
            message_template: "Done {issue_key}",
          },
        },
        {
          node_key: "s3",
          node_type: "github_mcp",
          label: "Comment",
          github_config: {
            tool: "add_issue_comment",
            issue_number: 42,
            draft: true,
          },
        },
        {
          node_key: "s4",
          node_type: "commit_push",
          label: "Commit",
          commit_push_config: {
            message_template: "{issue_key}: {ai_summary}",
            agent: "claude",
            effort: "medium",
          },
        },
        {
          node_key: "s5",
          node_type: "create_pull_request",
          label: "PR",
          create_pr_config: null,
        },
        {
          node_key: "s6",
          node_type: "js_script",
          label: "Lint",
          js_script_config: {
            package_manager: "pnpm",
            script: "lint",
            cwd: ".",
            args: "--fix",
          },
        },
        {
          node_key: "s7",
          node_type: "js_install",
          label: "Install",
          js_install_config: {
            package_manager: "npm",
            cwd: "web",
            args: "--ci",
          },
        },
        {
          node_key: "s8",
          node_type: "legacy_unknown",
          label: "Legacy",
          command: "echo hi",
        },
      ],
      context,
    );

    expect(steps.map((s) => s.stepType)).toEqual([
      "script",
      "ai_agent",
      "github_mcp",
      "commit_push",
      "create_pull_request",
      "js_script",
      "js_install",
      "script",
    ]);
    expect(steps[0].issueUpdate).toEqual({
      status: "In review",
      assignToMe: true,
      skipIfFailed: false,
      statusCondition: "completed",
    });
    expect(steps[1].slackNotification).toEqual({
      channelId: "C123",
      messageTemplate: "Done {issue_key}",
    });
    expect(steps[7].command).toBe("echo hi");
    expect(loadWorkflowNodes(null)).toEqual([]);
  });

  it("handles toIntOrNull and non-negative integer parsers", () => {
    expect(toIntOrNull(0)).toBe(0);
    expect(toIntOrNull("0")).toBe(0);
    expect(toIntOrNull(" 42.9 ")).toBe(42);
    expect(toIntOrNull("")).toBeNull();
    expect(toIntOrNull("abc")).toBeNull();
    expect(toIntOrNull(Infinity)).toBeNull();
    expect(toIntOrNull(NaN)).toBeNull();

    expect(parseScriptRetryLimit(null)).toEqual({ value: 3, error: null });
    expect(parseScriptRetryLimit(0)).toEqual({ value: 0, error: null });
    expect(validateScriptRetryLimit("-1")).toBe(
      "Retry limit cannot be negative.",
    );
    expect(validateScriptRetryLimit("1.5")).toBe(
      "Retry limit must be a non-negative whole number.",
    );

    expect(parseLoopIterationLimit(3)).toEqual({ value: 3, error: null });
    expect(parseLoopIterationLimit("0")).toEqual({ value: 0, error: null });
    expect(validateLoopIterationLimit("")).toBe(
      "Iteration limit must be a non-negative whole number.",
    );
    expect(validateLoopIterationLimit("-2")).toBe(
      "Iteration limit cannot be negative.",
    );
  });

  it("serializes all node types to exact Rust WorkflowNodeInput wire contracts", () => {
    const scriptNode = serializeStepDraftToNodeInput(
      makeScriptStep("", " echo ok "),
      "step_1",
      "retry_loop",
    );
    expect(scriptNode).toMatchObject({
      node_key: "step_1",
      node_type: "script",
      command: "echo ok",
      loop_group_key: "retry_loop",
      retry_limit: 3,
    });

    const codexAgent = serializeStepDraftToNodeInput(
      makeAiAgentStep("Codex", {
        agent: "codex",
        model: "gpt-6.2-sol",
        effort: "xhigh",
        permission_mode: "plan",
        sandbox: true,
        prompt: "Review",
      }),
      "step_2",
    );
    expect(codexAgent.config).toEqual({
      agent: "codex",
      model: "gpt-6.2-sol",
      effort: "xhigh",
      permission_mode: "plan",
      sandbox: true,
      interactive: false,
      prompt: "Review",
    });

    const slackStep = serializeStepDraftToNodeInput(
      makeSlackNotificationStep("Notify", {
        channel_id: "C1",
        message_template: "Hi",
      }),
      "notify",
    );
    expect(slackStep).toMatchObject({
      node_key: "notify",
      node_type: "slack_notification",
      slack_notification: { channel_id: "C1", message_template: "Hi" },
    });

    const issueStep = serializeStepDraftToNodeInput(
      makeIssueUpdateStep("Done", {
        status: "Done",
        assign_to_me: true,
        skip_if_failed: false,
        status_condition: "",
      }),
      "mark_done",
    );
    expect(issueStep).toMatchObject({
      node_key: "mark_done",
      node_type: "issue_update",
      issue_update: {
        status: "Done",
        assign_to_me: true,
        skip_if_failed: false,
        status_condition: "",
      },
    });
  });
});

describe("unified graph validation & canSaveWorkflow", () => {
  it("validates metadata, step configs, missing end nodes, invalid events, and loop groups", () => {
    const valid = validGraphWithStep(makeScriptStep("Run", "pnpm test"));
    expect(validateWorkflowGraphDraft(valid)).toEqual([]);
    expect(getWorkflowValidationError(valid)).toBeNull();
    expect(canSaveWorkflow(valid)).toBe(true);

    expect(canSaveWorkflow({ ...valid, name: "   " })).toBe(false);
    expect(canSaveWorkflow({ ...valid, branchTemplate: "" })).toBe(false);
    expect(canSaveWorkflow({ ...valid, saving: true })).toBe(false);
    expect(canSaveWorkflow({ ...valid, deleting: true })).toBe(false);

    // Invalid step config blocks save
    expect(
      canSaveWorkflow(validGraphWithStep(makeScriptStep("Run", "   "))),
    ).toBe(false);
    expect(
      canSaveWorkflow(
        validGraphWithStep(
          makeAiAgentStep("AI", { agent: "claude", prompt: "" }),
        ),
      ),
    ).toBe(false);
    expect(
      canSaveWorkflow(
        validGraphWithStep(makeIssueUpdateStep("Issue", { status: "   " })),
      ),
    ).toBe(false);
    expect(
      canSaveWorkflow(
        validGraphWithStep(
          makeSlackNotificationStep("Slack", {
            channel_id: "",
            message_template: "hi",
          }),
        ),
      ),
    ).toBe(false);

    // Missing end node
    const missingEnd: WorkflowFormLike = {
      name: "No End",
      branchTemplate: "{key}",
      nodes: [startNode(), stepNode("s1", makeScriptStep("Run", "echo 1"))],
      edges: [edge("start", WORKFLOW_NODE_EVENT.COMPLETED, "s1")],
      loopGroups: [],
    };
    expect(getWorkflowValidationError(missingEnd)).toContain(
      "at least one end node",
    );
    expect(canSaveWorkflow(missingEnd)).toBe(false);

    // Invalid event on source node
    const invalidEvent: WorkflowFormLike = {
      name: "Bad Event",
      branchTemplate: "{key}",
      nodes: [
        startNode(),
        stepNode("s1", makeScriptStep("Run", "echo 1")),
        endNode(),
      ],
      edges: [
        edge("start", WORKFLOW_NODE_EVENT.COMPLETED, "s1", 1),
        edge("s1", WORKFLOW_NODE_EVENT.MERGED, "end", 2),
      ],
      loopGroups: [],
    };
    expect(getWorkflowValidationError(invalidEvent)).toContain(
      "does not support outgoing event 'merged'",
    );
    expect(canSaveWorkflow(invalidEvent)).toBe(false);

    // Disconnected node
    const disconnected: WorkflowFormLike = {
      name: "Disconnected",
      branchTemplate: "{key}",
      nodes: [
        startNode(),
        stepNode("s1", makeScriptStep("Run", "echo 1")),
        endNode(),
      ],
      edges: [edge("start", WORKFLOW_NODE_EVENT.COMPLETED, "end")],
      loopGroups: [],
    };
    expect(getWorkflowValidationError(disconnected)).toContain(
      "unreachable from start node",
    );
    expect(canSaveWorkflow(disconnected)).toBe(false);

    // Step-terminated branch (no edge to an end node) is valid when reachable from start
    // and at least one end node exists in the workflow
    const stepTerminatedBranch: WorkflowFormLike = {
      name: "Step-Terminated Review Branch",
      branchTemplate: "{key}",
      nodes: [
        startNode(),
        stepNode(
          "pr",
          makeCreatePrStep("Open PR", {
            agent: "claude",
            custom_template: "{summary}",
          }),
        ),
        stepNode(
          "review_fix",
          makeAiAgentStep("Fix Review", { agent: "claude", prompt: "Fix" }),
        ),
        stepNode("commit_fix", makeScriptStep("Commit", "git commit -am fix")),
        endNode(),
      ],
      edges: [
        edge("start", WORKFLOW_NODE_EVENT.COMPLETED, "pr", 1),
        edge("pr", WORKFLOW_NODE_EVENT.COMPLETED, "end", 2),
        edge("pr", WORKFLOW_NODE_EVENT.CODE_REVIEW_ASSIGNED, "review_fix", 3),
        edge("review_fix", WORKFLOW_NODE_EVENT.COMPLETED, "commit_fix", 4),
      ],
      loopGroups: [],
    };
    expect(validateWorkflowGraphDraft(stepTerminatedBranch)).toEqual([]);
    expect(getWorkflowValidationError(stepTerminatedBranch)).toBeNull();
    expect(canSaveWorkflow(stepTerminatedBranch)).toBe(true);
  });

  it("validates bounded loop groups and rejects missing loop-back, missing exit, or negative limits", () => {
    const testStep = makeScriptStep("Run Tests", "pnpm test", { localKey: 10 });
    const fixStep = makeAiAgentStep(
      "Fix Tests",
      { agent: "claude", prompt: "Fix failures" },
      { localKey: 11 },
    );
    const loopGroup: WorkflowLoopGroupDraft = {
      localKey: 50,
      groupKey: "retry_loop",
      label: "Retry Loop",
      iterationLimit: 3,
      entryNodeKey: "test",
    };

    const validLoop: WorkflowFormLike = {
      name: "Loop Flow",
      branchTemplate: "{key}",
      nodes: [
        startNode(),
        stepNode("test", testStep, "retry_loop"),
        stepNode("fix", fixStep, "retry_loop"),
        endNode("end_ok", "Done"),
      ],
      edges: [
        edge("start", WORKFLOW_NODE_EVENT.COMPLETED, "test", 1),
        edge("test", WORKFLOW_NODE_EVENT.COMPLETED, "end_ok", 2),
        edge("test", WORKFLOW_NODE_EVENT.FAILED, "fix", 3),
        edge("fix", WORKFLOW_NODE_EVENT.COMPLETED, "test", 4),
      ],
      loopGroups: [loopGroup],
    };

    expect(validateWorkflowGraphDraft(validLoop)).toEqual([]);
    expect(getWorkflowValidationError(validLoop)).toBeNull();
    expect(canSaveWorkflow(validLoop)).toBe(true);

    // Missing loop-back edge
    const noLoopBack: WorkflowFormLike = {
      ...validLoop,
      edges: validLoop.edges!.filter(
        (e) => e.targetNodeKey !== "test" || e.sourceNodeKey === "start",
      ),
    };
    expect(getWorkflowValidationError(noLoopBack)).toContain("loop-back edge");
    expect(canSaveWorkflow(noLoopBack)).toBe(false);

    // Missing exit edge
    const noExit: WorkflowFormLike = {
      ...validLoop,
      edges: [
        edge("start", WORKFLOW_NODE_EVENT.COMPLETED, "test", 1),
        edge("start", WORKFLOW_NODE_EVENT.COMPLETED, "end_ok", 2),
        edge("test", WORKFLOW_NODE_EVENT.FAILED, "fix", 3),
        edge("fix", WORKFLOW_NODE_EVENT.COMPLETED, "test", 4),
      ],
    };
    expect(getWorkflowValidationError(noExit)).toContain("exit edge");
    expect(canSaveWorkflow(noExit)).toBe(false);

    // Negative iteration limit
    const negLimit: WorkflowFormLike = {
      ...validLoop,
      loopGroups: [{ ...loopGroup, iterationLimit: -1 }],
    };
    expect(
      validateWorkflowGraphDraft(negLimit).some(
        (i) => i.kind === WORKFLOW_VALIDATION_ERROR_KIND.LOOP_GROUP,
      ),
    ).toBe(true);
    expect(getWorkflowValidationError(negLimit)).toContain(
      "iteration limit cannot be negative".replace("iteration", "Iteration"),
    );
    expect(canSaveWorkflow(negLimit)).toBe(false);

    // Arbitrary cycle outside loop group
    const outsideCycle: WorkflowFormLike = {
      name: "Bad Cycle",
      branchTemplate: "{key}",
      nodes: [
        startNode(),
        stepNode("a", makeScriptStep("A", "echo a", { localKey: 1 })),
        stepNode("b", makeScriptStep("B", "echo b", { localKey: 2 })),
        endNode(),
      ],
      edges: [
        edge("start", WORKFLOW_NODE_EVENT.COMPLETED, "a", 1),
        edge("a", WORKFLOW_NODE_EVENT.FAILED, "b", 2),
        edge("b", WORKFLOW_NODE_EVENT.COMPLETED, "a", 3),
        edge("a", WORKFLOW_NODE_EVENT.COMPLETED, "end", 4),
      ],
      loopGroups: [],
    };
    expect(getWorkflowValidationError(outsideCycle)).toContain(
      "Arbitrary cycle detected outside loop groups",
    );
    expect(canSaveWorkflow(outsideCycle)).toBe(false);
  });

  it("rejects ineligible loop group members on end paths or without adjacency (O -> A -> B -> C -> End, B -> D, A -> E)", () => {
    const s = (localKey: number, label: string) =>
      makeScriptStep(label, `echo ${label}`, { localKey });

    const baseNodes = (members: Set<string>): WorkflowGraphNodeDraft[] => [
      startNode(),
      stepNode("O", s(10, "O"), members.has("O") ? "loop_1" : null),
      stepNode("A", s(11, "A"), members.has("A") ? "loop_1" : null),
      stepNode("B", s(12, "B"), members.has("B") ? "loop_1" : null),
      stepNode("C", s(13, "C"), members.has("C") ? "loop_1" : null),
      stepNode("D", s(14, "D"), members.has("D") ? "loop_1" : null),
      stepNode("E", s(15, "E"), members.has("E") ? "loop_1" : null),
      endNode("End", "End"),
    ];

    const loopGroup: WorkflowLoopGroupDraft = {
      localKey: 50,
      groupKey: "loop_1",
      label: "Loop 1",
      iterationLimit: 3,
      entryNodeKey: "A",
    };

    // Valid when A, O, and E are in the loop (start -> A -> E -> O -> A, A -> B -> C -> End, B -> D):
    // O has incoming edge to A (O -> A) and E has outgoing edge from A (A -> E), neither reaches End outside group.
    const validBidirectional: WorkflowFormLike = {
      name: "Valid Loop",
      branchTemplate: "{key}",
      nodes: baseNodes(new Set(["A", "E", "O"])),
      edges: [
        edge("start", WORKFLOW_NODE_EVENT.COMPLETED, "A", 1),
        edge("O", WORKFLOW_NODE_EVENT.COMPLETED, "A", 2),
        edge("A", WORKFLOW_NODE_EVENT.COMPLETED, "B", 3),
        edge("B", WORKFLOW_NODE_EVENT.COMPLETED, "C", 4),
        edge("C", WORKFLOW_NODE_EVENT.COMPLETED, "End", 5),
        edge("B", WORKFLOW_NODE_EVENT.FAILED, "D", 6),
        edge("A", WORKFLOW_NODE_EVENT.FAILED, "E", 7),
        edge("E", WORKFLOW_NODE_EVENT.COMPLETED, "O", 8),
      ],
      loopGroups: [loopGroup],
    };
    expect(validateWorkflowGraphDraft(validBidirectional)).toEqual([]);
    expect(canSaveWorkflow(validBidirectional)).toBe(true);

    // Rejects B when B is in the loop group (B -> C -> End reaches End outside group, even with B -> A loop-back)
    const includesB: WorkflowFormLike = {
      name: "Invalid B",
      branchTemplate: "{key}",
      nodes: baseNodes(new Set(["A", "B"])),
      edges: [
        edge("start", WORKFLOW_NODE_EVENT.COMPLETED, "A", 1),
        edge("start", WORKFLOW_NODE_EVENT.COMPLETED, "O", 2),
        edge("O", WORKFLOW_NODE_EVENT.COMPLETED, "A", 3),
        edge("A", WORKFLOW_NODE_EVENT.COMPLETED, "B", 4),
        edge("B", WORKFLOW_NODE_EVENT.FAILED, "A", 5),
        edge("B", WORKFLOW_NODE_EVENT.COMPLETED, "C", 6),
        edge("C", WORKFLOW_NODE_EVENT.COMPLETED, "End", 7),
        edge("B", WORKFLOW_NODE_EVENT.FAILED, "D", 8),
        edge("A", WORKFLOW_NODE_EVENT.FAILED, "E", 9),
      ],
      loopGroups: [loopGroup],
    };
    const bIssues = validateWorkflowGraphDraft(includesB);
    expect(
      bIssues.some(
        (i) =>
          i.kind === WORKFLOW_VALIDATION_ERROR_KIND.LOOP_GROUP &&
          i.nodeKey === "B" &&
          i.message.includes("directed path to an end node"),
      ),
    ).toBe(true);
    expect(canSaveWorkflow(includesB)).toBe(false);

    // Rejects C (non-adjacent to A and reaches End)
    const includesC: WorkflowFormLike = {
      ...includesB,
      name: "Invalid C",
      nodes: baseNodes(new Set(["A", "E", "C"])),
      edges: [
        edge("start", WORKFLOW_NODE_EVENT.COMPLETED, "A", 1),
        edge("start", WORKFLOW_NODE_EVENT.COMPLETED, "O", 2),
        edge("O", WORKFLOW_NODE_EVENT.COMPLETED, "A", 3),
        edge("A", WORKFLOW_NODE_EVENT.COMPLETED, "B", 4),
        edge("B", WORKFLOW_NODE_EVENT.COMPLETED, "C", 5),
        edge("C", WORKFLOW_NODE_EVENT.COMPLETED, "End", 6),
        edge("B", WORKFLOW_NODE_EVENT.FAILED, "D", 7),
        edge("A", WORKFLOW_NODE_EVENT.FAILED, "E", 8),
        edge("E", WORKFLOW_NODE_EVENT.COMPLETED, "A", 9),
      ],
    };
    expect(
      validateWorkflowGraphDraft(includesC).some(
        (i) =>
          i.kind === WORKFLOW_VALIDATION_ERROR_KIND.LOOP_GROUP &&
          i.nodeKey === "C",
      ),
    ).toBe(true);

    // Rejects D (not adjacent to A or E even though D has no path to End)
    const includesD: WorkflowFormLike = {
      ...includesC,
      name: "Invalid D",
      nodes: baseNodes(new Set(["A", "E", "D"])),
    };
    expect(
      validateWorkflowGraphDraft(includesD).some(
        (i) =>
          i.kind === WORKFLOW_VALIDATION_ERROR_KIND.LOOP_GROUP &&
          i.nodeKey === "D" &&
          i.message.includes("not adjacent"),
      ),
    ).toBe(true);
  });
});

describe("CWD helpers, previews, form state, and context loaders", () => {
  it("updates JS & Makefile patches and formats previews", () => {
    const pkgs = [
      {
        cwd: ".",
        package_manager: "npm",
        scripts: [{ name: "test" }, { name: "build" }],
      },
      { cwd: "web", package_manager: "pnpm", scripts: [{ name: "dev" }] },
    ];
    expect(applyJsScriptCwdChange({ script: "test" }, "web", pkgs)).toEqual({
      cwd: "web",
      packageManager: "pnpm",
      script: "dev",
    });
    expect(
      applyJsInstallCwdChange({}, "web", [
        { cwd: "web", package_manager: "pnpm" },
      ]),
    ).toEqual({ cwd: "web", packageManager: "pnpm" });

    expect(
      formatJsCommandPreview({
        packageManager: "npm",
        script: "test",
        args: "--watch",
      }),
    ).toBe("npm run test -- --watch");
    expect(
      formatJsInstallPreview({
        packageManager: "pnpm",
        args: "--frozen-lockfile",
      }),
    ).toBe("pnpm install --frozen-lockfile");

    const goMakefiles = [
      { cwd: ".", filename: "Makefile", targets: ["build", "test"] },
      { cwd: "services/api", filename: "makefile", targets: ["lint", "run"] },
    ];
    expect(
      applyMakefilePathChange(
        { target: "build" },
        "services/api/makefile",
        goMakefiles,
      ),
    ).toEqual({
      makefilePath: "services/api/makefile",
      target: "lint",
    });
    expect(formatMakefilePath(goMakefiles[1])).toBe("services/api/makefile");
    expect(formatMakefileDirectory("services/api/makefile")).toBe(
      "services/api",
    );
    expect(
      formatMakefileCommandPreview({
        makefilePath: "services/api/makefile",
        target: "run",
        args: "PORT=8080",
      }),
    ).toBe("make -f makefile run PORT=8080");
    expect(
      getGoAddButtons({
        detected: true,
        makefiles: goMakefiles,
      }),
    ).toEqual([{ type: "makefile", label: "Run Makefile target" }]);
    expect(
      getJsAddButtons({
        detected: true,
        primary_package_manager: "pnpm",
        packages: [{ cwd: "." }],
      }),
    ).toEqual([
      { type: "js_install", label: "Install pnpm dependencies" },
      { type: "js_script", label: "Run pnpm script" },
    ]);

    expect(
      formatCommitPreview(
        "{task.key} ({task.key.lowercase}): {ai_summary} - {task.title}",
      ),
    ).toBe(
      "PROJ-123 (proj-123): feat: add user login flow - Add user login flow",
    );
    expect(formatSampleBranchPreview("{key}-{ai-title}")).toBe(
      "PROJ-123-implement-user-login-flow",
    );
  });

  it("handles form state, payload building, workflow resolution, and context loaders", async () => {
    expect(moveStepInList(["a", "b", "c"], 0, 1)).toEqual(["b", "a", "c"]);
    expect(appendBranchPlaceholder("feat/", "{key}")).toBe("feat/{key}");

    const newForm = createFormState(null, 2);
    expect(newForm.name).toBe("");
    expect(newForm.isDefault).toBe(false);
    expect(newForm.nodes.map((n) => n.nodeType)).toEqual(["start", "end"]);
    expect(newForm.edges).toHaveLength(1);

    const defForm = createDefaultWorkflowForm();
    expect(defForm.name).toBe("Default Workflow");
    expect(defForm.isDefault).toBe(true);
    expect(defForm.nodes.map((n) => n.nodeType)).toEqual(["start", "end"]);

    const payload = buildWorkflowSavePayload({
      ...newForm,
      name: " Build ",
      isDefault: true,
      branchTemplate: " {key} ",
      baseBranch: " ",
    });
    expect(payload).toMatchObject({
      name: "Build",
      isDefault: true,
      branchTemplate: "{key}",
      baseBranch: null,
      loopGroups: [],
    });
    expect(payload.nodes.map((n) => n.node_type)).toEqual(["start", "end"]);

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(
      await loadQuietly(Promise.reject(new Error("boom")), "fb", "warn"),
    ).toBe("fb");
    const globalCtx = await loadGlobalWorkflowContext({
      detectCodingAgents: () =>
        Promise.resolve([{ id: "claude", name: "Claude Code" }]),
      listLlmModels: () => Promise.reject(new Error("no llm")),
    });
    expect(globalCtx).toEqual([[{ id: "claude", name: "Claude Code" }], []]);
    const projCtx = await loadProjectWorkflowContext(
      { id: 1, path: "" },
      {
        listProjectPrTemplates: () => Promise.resolve([]),
        listProjectRemoteBranches: () => Promise.resolve(["main"]),
        detectProjectTechnologies: vi.fn(),
        listProjectGithubWorkflows: () => Promise.resolve([]),
      },
    );
    expect(projCtx).toEqual([[], ["main"], null, []]);
    warnSpy.mockRestore();

    expect(
      buildStepContext([{ id: "claude", name: "Claude Code" }], [], {
        prTemplates: [],
        remoteBranches: ["main"],
      }),
    ).toMatchObject({ remoteBranches: ["main"] });
    expect(resolveSelectedWorkflow([], null, {})).toMatchObject({
      selectedId: "new",
    });

    const createProjectWorkflow = vi.fn().mockResolvedValue({ id: 5 });
    const updateProjectWorkflow = vi.fn().mockResolvedValue({ id: 9 });
    await saveWorkflowRequest(
      { createProjectWorkflow, updateProjectWorkflow },
      1,
      "new",
      newForm,
    );
    expect(createProjectWorkflow).toHaveBeenCalledTimes(1);
    await saveWorkflowRequest(
      { createProjectWorkflow, updateProjectWorkflow },
      1,
      9,
      newForm,
    );
    expect(updateProjectWorkflow).toHaveBeenCalledTimes(1);
  });
});
