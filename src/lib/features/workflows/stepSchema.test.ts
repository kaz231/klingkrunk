import { describe, expect, it, vi } from "vitest";
import type { LlmModelInfo } from "$lib/features/connectors";
import type {
  CreatePrStepDraft,
  MakefileStepDraft,
  ScriptStepDraft,
  WorkflowStepContext,
} from "./types.js";
import {
  ADD_STEP_BUTTONS,
  CLAUDE_EFFORTS,
  CLAUDE_MODELS,
  CODEX_EFFORTS,
  CODEX_MODELS,
  DEFAULT_BRANCH_TEMPLATE,
  DEFAULT_COMMIT_SUMMARY_PROMPT,
  DEFAULT_CUSTOM_PR_TEMPLATE,
  DEFAULT_LOCAL_MODEL_ID,
  DEFAULT_PR_PROMPT,
  DEFAULT_SCRIPT_RETRY_LIMIT,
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
  getWorkflowValidationError,
  formatJsCommandPreview,
  formatJsInstallPreview,
  formatMakefileCommandPreview,
  formatMakefileDirectory,
  formatMakefilePath,
  formatSampleBranchPreview,
  getGoAddButtons,
  getJsAddButtons,
  loadGlobalWorkflowContext,
  loadProjectWorkflowContext,
  loadQuietly,
  loadWorkflowSteps,
  makeAiAgentStep,
  makeCommitPushStep,
  makeCreatePrStep,
  makeGithubMcpStep,
  makeJsInstallStep,
  makeJsScriptStep,
  makeMakefileStep,
  makeScriptStep,
  makeSlackNotification,
  moveStepInList,
  parseScriptRetryLimit,
  resolveSelectedIssueStatus,
  resolveSelectedWorkflow,
  saveWorkflowRequest,
  serializeWorkflowSteps,
  toIntOrNull,
  validateScriptRetryLimit,
} from "./stepSchema.js";

describe("stepSchema constants", () => {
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
    expect(ADD_STEP_BUTTONS.map((b) => b.type)).toEqual([
      "script",
      "ai_agent",
      "github_mcp",
      "commit_push",
      "create_pull_request",
    ]);
    expect(GITHUB_MCP_TOOLS).toHaveLength(9);
    expect(GITHUB_NATIVE_ISSUE_STATUSES).toEqual([
      { value: "Backlog", label: "Backlog" },
      { value: "Todo", label: "Todo" },
      { value: "In progress", label: "In progress" },
      { value: "In review", label: "In review" },
      { value: "Done", label: "Done" },
    ]);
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
      buildIssueStatusOptions({
        isGithub: false,
        jiraStatuses: [],
        currentStatus: "In Progress",
      }),
    ).toEqual([]);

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

  it("exports remaining workflow constants and defaults", () => {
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
    expect(
      canSaveWorkflow({
        name: "W",
        branchTemplate: "{key}",
        steps: [
          {
            stepType: "script",
            command: "echo ok",
            issueUpdate: {
              status: "  ",
              assignToMe: false,
              skipIfFailed: false,
              statusCondition: "",
            },
          },
        ],
      }),
    ).toBe(false);
    expect(
      canSaveWorkflow({
        name: "W",
        branchTemplate: "{key}",
        steps: [
          {
            stepType: "script",
            command: "echo ok",
            issueUpdate: {
              status: "In Progress",
              assignToMe: true,
              skipIfFailed: true,
              statusCondition: "completed",
            },
          },
        ],
      }),
    ).toBe(true);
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

  it("initializes all 7 step types from context and config", () => {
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

    const ai = makeAiAgentStep("Agent", null, context);
    expect(ai).toMatchObject({
      stepType: "ai_agent",
      agent: "claude",
      permissionMode: "default",
      interactive: false,
      prompt: "",
    });

    const gh = makeGithubMcpStep("GH", null, { localKey: 99 });
    expect(gh).toMatchObject({
      localKey: 99,
      stepType: "github_mcp",
      tool: "create_pull_request",
      title: "{key}: {title}",
      event: "COMMENT",
      draft: false,
    });

    const cp = makeCommitPushStep("CP", null, context);
    expect(cp).toMatchObject({
      stepType: "commit_push",
      agent: "local",
      model: "custom-gguf",
      messageTemplate: "{task.key}: {ai_summary}",
      summaryPrompt: DEFAULT_COMMIT_SUMMARY_PROMPT,
    });

    const cpClaude = makeCommitPushStep(
      "CP Claude",
      { agent: "claude" },
      context,
    );
    expect(cpClaude.model).toBe("");

    // New create_pull_request step (cfg === null) selects first repo template
    const prNew = makeCreatePrStep("PR", null, context);
    expect(prNew).toMatchObject({
      stepType: "create_pull_request",
      templatePath: ".github/pr.md",
      baseBranch: "master",
      agent: "local",
      model: "custom-gguf",
      draft: false,
    });

    // Loaded create_pull_request step (cfg !== null) preserves custom template ("")
    const prLoaded = makeCreatePrStep("PR", { template_path: null }, context);
    expect(prLoaded.templatePath).toBe("");

    const js = makeJsScriptStep("Run", { cwd: "apps/api" }, context);
    expect(js).toMatchObject({
      stepType: "js_script",
      cwd: "apps/api",
      packageManager: "npm",
      script: "start",
    });

    const jsi = makeJsInstallStep("Install", null, context);
    expect(jsi).toMatchObject({
      stepType: "js_install",
      cwd: ".",
      packageManager: "pnpm",
    });
  });

  it("creates steps via createWorkflowStep dispatcher and slack helper", () => {
    expect(createWorkflowStep("script").stepType).toBe("script");
    expect(createWorkflowStep("ai_agent").stepType).toBe("ai_agent");
    expect(createWorkflowStep("github_mcp").stepType).toBe("github_mcp");
    expect(createWorkflowStep("commit_push").stepType).toBe("commit_push");
    expect(createWorkflowStep("create_pull_request").stepType).toBe(
      "create_pull_request",
    );
    expect(createWorkflowStep("js_script").stepType).toBe("js_script");
    expect(createWorkflowStep("js_install").stepType).toBe("js_install");
    expect(makeSlackNotification()).toEqual({
      channelId: "",
      messageTemplate: DEFAULT_SLACK_TEMPLATE,
    });
    expect(
      canSaveWorkflow({
        name: "W",
        branchTemplate: "{key}",
        steps: [
          {
            stepType: "script",
            command: "echo ok",
            issueUpdate: {
              status: "  ",
              assignToMe: false,
              skipIfFailed: false,
              statusCondition: "",
            },
          },
        ],
      }),
    ).toBe(false);
    expect(
      canSaveWorkflow({
        name: "W",
        branchTemplate: "{key}",
        steps: [
          {
            stepType: "script",
            command: "echo ok",
            issueUpdate: {
              status: "In Progress",
              assignToMe: true,
              skipIfFailed: true,
              statusCondition: "completed",
            },
          },
        ],
      }),
    ).toBe(true);
  });
});

describe("loadWorkflowSteps & serializeWorkflowSteps", () => {
  it("loads all 7 step types, slack sidekick, and unknown fallback cleanly", () => {
    const context = {
      prTemplates: [{ name: "T", relative_path: ".github/pr.md" }],
    };
    const steps = loadWorkflowSteps(
      [
        {
          step_type: "script",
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
          step_type: "ai_agent",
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
          step_type: "github_mcp",
          label: "Comment",
          github_config: {
            tool: "add_issue_comment",
            issue_number: 42,
            draft: true,
          },
        },
        {
          step_type: "commit_push",
          label: "Commit",
          commit_push_config: {
            message_template: "{issue_key}: {ai_summary}",
            agent: "claude",
            effort: "medium",
          },
        },
        {
          step_type: "create_pull_request",
          label: "PR",
          create_pr_config: null,
        },
        {
          step_type: "js_script",
          label: "Lint",
          js_script_config: {
            package_manager: "pnpm",
            script: "lint",
            cwd: ".",
            args: "--fix",
          },
        },
        {
          step_type: "js_install",
          label: "Install",
          js_install_config: {
            package_manager: "npm",
            cwd: "web",
            args: "--ci",
          },
        },
        { step_type: "legacy_unknown", label: "Legacy", command: "echo hi" },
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
    // Loaded create_pull_request with null config keeps templatePath "" instead of prTemplates[0]
    expect((steps[4] as CreatePrStepDraft).templatePath).toBe("");
    expect(steps[7].command).toBe("echo hi");
    expect(loadWorkflowSteps(null)).toEqual([]);
  });

  it("handles toIntOrNull edge cases including 0 and non-finite inputs", () => {
    expect(toIntOrNull(0)).toBe(0);
    expect(toIntOrNull("0")).toBe(0);
    expect(toIntOrNull(" 42.9 ")).toBe(42);
    expect(toIntOrNull("")).toBeNull();
    expect(toIntOrNull("   ")).toBeNull();
    expect(toIntOrNull(null)).toBeNull();
    expect(toIntOrNull(undefined)).toBeNull();
    expect(toIntOrNull("abc")).toBeNull();
    expect(toIntOrNull(Infinity)).toBeNull();
    expect(toIntOrNull(NaN)).toBeNull();
  });

  it("serializes all 7 step types to exact Rust WorkflowStepInput wire contracts", () => {
    const serialized = serializeWorkflowSteps([
      {
        stepType: "script",
        label: "  ",
        command: "  echo ok  ",
        slackNotification: { channelId: " C1 ", messageTemplate: " hi " },
        issueUpdate: {
          status: " In progress ",
          assignToMe: true,
          skipIfFailed: false,
          statusCondition: " COMPLETED ",
        },
      },
      {
        stepType: "ai_agent",
        label: "Code",
        agent: " claude ",
        model: "  ",
        effort: " high ",
        permissionMode: "",
        interactive: 1,
        prompt: " Implement ",
        slackNotification: null,
      },
      {
        stepType: "github_mcp",
        label: "",
        tool: "pull_request_review_write",
        owner: " org ",
        repo: " ",
        title: "",
        body: " LGTM ",
        head: "",
        base: "",
        draft: true,
        pullNumber: "0",
        issueNumber: "",
        event: "APPROVE",
        workflowId: "",
        refName: "",
        runId: "123",
        jobId: "abc",
        extraArgsJson: " {} ",
        slackNotification: null,
      },
      {
        stepType: "github_mcp",
        label: "",
        tool: "create_pull_request",
        owner: "",
        repo: "",
        title: "{key}",
        body: "",
        head: "",
        base: "",
        draft: true,
        pullNumber: "",
        issueNumber: "",
        event: "",
        workflowId: "",
        refName: "",
        runId: "",
        jobId: "",
        extraArgsJson: "",
        slackNotification: null,
      },
      {
        stepType: "commit_push",
        label: "",
        messageTemplate: " {issue_key} ",
        summaryPrompt: "  ",
        agent: "local",
        model: "qwen",
        effort: "high",
        slackNotification: null,
      },
      {
        stepType: "create_pull_request",
        label: "PR",
        templatePath: "",
        customTemplate: " Body ",
        prompt: " Prompt ",
        agent: "claude",
        model: "opus",
        effort: "max",
        baseBranch: "  ",
        draft: true,
        slackNotification: null,
      },
      {
        stepType: "js_script",
        label: "",
        packageManager: "pnpm",
        script: " test ",
        cwd: "   ",
        args: " --run ",
        slackNotification: null,
      },
      {
        stepType: "js_install",
        label: "",
        packageManager: "npm",
        cwd: " web ",
        args: " --ci ",
        slackNotification: null,
      },
    ]);

    expect(serialized[0]).toEqual({
      step_type: "script",
      label: null,
      command: "echo ok",
      config: null,
      github_config: null,
      commit_push_config: null,
      create_pr_config: null,
      update_pr_description_config: null,
      js_script_config: null,
      js_install_config: null,
      makefile_config: null,
      retry_limit: 3,
      failure_sub_workflow: [],
      slack_notification: { channel_id: "C1", message_template: "hi" },
      issue_update: {
        status: "In progress",
        assign_to_me: true,
        skip_if_failed: false,
        status_condition: "completed",
      },
    });

    expect(serialized[1].config).toEqual({
      agent: "claude",
      model: null,
      effort: "high",
      permission_mode: "default",
      sandbox: false,
      interactive: true,
      prompt: "Implement",
    });

    const agySerialized = serializeWorkflowSteps([
      {
        stepType: "ai_agent",
        label: "Agy Step",
        agent: "antigravity",
        model: "gemini-4-neon-high",
        effort: "high",
        permissionMode: "accept-edits",
        sandbox: true,
        interactive: false,
        prompt: "Build feature",
      },
    ]);
    expect(agySerialized[0].config).toEqual({
      agent: "antigravity",
      model: "gemini-4-neon-high",
      effort: null,
      permission_mode: "accept-edits",
      sandbox: true,
      interactive: false,
      prompt: "Build feature",
    });

    const codexSerialized = serializeWorkflowSteps([
      {
        stepType: "ai_agent",
        label: "Codex Step",
        agent: "codex",
        model: "gpt-6.2-sol",
        effort: "xhigh",
        permissionMode: "plan",
        sandbox: true,
        interactive: false,
        prompt: "Review architecture",
      },
      {
        stepType: "commit_push",
        label: "Codex Commit",
        messageTemplate: "{task.key}: {ai_summary}",
        summaryPrompt: "Summarize",
        agent: "codex",
        model: "gpt-6.1-sol",
        effort: "ultra",
      },
      {
        stepType: "create_pull_request",
        label: "Codex PR",
        templatePath: "",
        customTemplate: "Body",
        prompt: "PR Prompt",
        agent: "codex",
        model: "gpt-6.2-astra",
        effort: "xhigh",
        baseBranch: "main",
        draft: false,
      },
      {
        stepType: "update_pr_description",
        label: "Codex Update PR",
        prompt: "Update PR",
        agent: "codex",
        model: "gpt-5.5",
        effort: "low",
        baseBranch: "main",
      },
    ]);
    expect(codexSerialized[0].config).toEqual({
      agent: "codex",
      model: "gpt-6.2-sol",
      effort: "xhigh",
      permission_mode: "plan",
      sandbox: true,
      interactive: false,
      prompt: "Review architecture",
    });
    expect(codexSerialized[1].commit_push_config).toEqual({
      message_template: "{task.key}: {ai_summary}",
      summary_prompt: "Summarize",
      agent: "codex",
      model: "gpt-6.1-sol",
      effort: "ultra",
    });
    expect(codexSerialized[2].create_pr_config).toMatchObject({
      agent: "codex",
      model: "gpt-6.2-astra",
      effort: "xhigh",
    });
    expect(codexSerialized[3].update_pr_description_config).toEqual({
      prompt: "Update PR",
      agent: "codex",
      model: "gpt-5.5",
      effort: "low",
      base_branch: "main",
    });

    // draft is null when tool !== "create_pull_request"; pull_number 0 preserved
    expect(serialized[2].github_config).toMatchObject({
      tool: "pull_request_review_write",
      owner: "org",
      repo: null,
      draft: null,
      pull_number: 0,
      issue_number: null,
      run_id: 123,
      job_id: null,
      extra_args_json: "{}",
    });
    expect(serialized[3].github_config!.draft).toBe(true);

    // effort is null on commit_push when agent !== "claude"
    expect(serialized[4].commit_push_config).toEqual({
      message_template: "{issue_key}",
      summary_prompt: null,
      agent: "local",
      model: "qwen",
      effort: null,
    });

    expect(serialized[5]).toMatchObject({
      step_type: "create_pull_request",
      create_pr_config: {
        template_path: null,
        custom_template: "Body",
        prompt: "Prompt",
        agent: "claude",
        model: "opus",
        effort: "max",
        base_branch: null,
        draft: true,
      },
    });

    expect(serialized[6].js_script_config).toEqual({
      package_manager: "pnpm",
      script: "test",
      cwd: ".",
      args: "--run",
    });
    expect(serialized[7].js_install_config).toEqual({
      package_manager: "npm",
      cwd: "web",
      args: "--ci",
    });
    expect(
      canSaveWorkflow({
        name: "W",
        branchTemplate: "{key}",
        steps: [
          {
            stepType: "script",
            command: "echo ok",
            issueUpdate: {
              status: "  ",
              assignToMe: false,
              skipIfFailed: false,
              statusCondition: "",
            },
          },
        ],
      }),
    ).toBe(false);
    expect(
      canSaveWorkflow({
        name: "W",
        branchTemplate: "{key}",
        steps: [
          {
            stepType: "script",
            command: "echo ok",
            issueUpdate: {
              status: "In Progress",
              assignToMe: true,
              skipIfFailed: true,
              statusCondition: "completed",
            },
          },
        ],
      }),
    ).toBe(true);
  });
});

describe("canSaveWorkflow", () => {
  const base = {
    name: "CI",
    branchTemplate: "{key}-{title}",
    steps: [],
    saving: false,
    deleting: false,
  };

  it("validates workflow-level flags and metadata", () => {
    expect(canSaveWorkflow(base)).toBe(true);
    expect(canSaveWorkflow({ ...base, name: "   " })).toBe(false);
    expect(canSaveWorkflow({ ...base, branchTemplate: "" })).toBe(false);
    expect(canSaveWorkflow({ ...base, saving: true })).toBe(false);
    expect(canSaveWorkflow({ ...base, deleting: true })).toBe(false);
  });

  it("validates all 7 step types and Slack sidekick", () => {
    expect(
      canSaveWorkflow({
        ...base,
        steps: [{ stepType: "script", command: "   " }],
      }),
    ).toBe(false);
    expect(
      canSaveWorkflow({
        ...base,
        steps: [{ stepType: "ai_agent", agent: "claude", prompt: "  " }],
      }),
    ).toBe(false);
    expect(
      canSaveWorkflow({
        ...base,
        steps: [{ stepType: "github_mcp", tool: "  " }],
      }),
    ).toBe(false);
    expect(
      canSaveWorkflow({
        ...base,
        steps: [
          {
            stepType: "commit_push",
            messageTemplate: "{task.key}: {ai_summary}",
            agent: "",
          },
        ],
      }),
    ).toBe(false);
    expect(
      canSaveWorkflow({
        ...base,
        steps: [
          {
            stepType: "commit_push",
            messageTemplate: "{issue_key}: fixed",
            agent: "",
          },
        ],
      }),
    ).toBe(true);
    expect(
      canSaveWorkflow({
        ...base,
        steps: [
          {
            stepType: "create_pull_request",
            agent: "local",
            templatePath: "",
            customTemplate: "  ",
          },
        ],
      }),
    ).toBe(false);
    expect(
      canSaveWorkflow({
        ...base,
        steps: [
          {
            stepType: "create_pull_request",
            agent: "local",
            templatePath: ".github/pr.md",
            customTemplate: "",
          },
        ],
      }),
    ).toBe(true);
    expect(
      canSaveWorkflow({
        ...base,
        steps: [{ stepType: "js_script", packageManager: "pnpm", script: "" }],
      }),
    ).toBe(false);
    expect(
      canSaveWorkflow({
        ...base,
        steps: [{ stepType: "js_install", packageManager: "" }],
      }),
    ).toBe(false);
    expect(
      canSaveWorkflow({
        ...base,
        steps: [
          {
            stepType: "script",
            command: "echo ok",
            slackNotification: { channelId: " ", messageTemplate: "hi" },
          },
        ],
      }),
    ).toBe(false);
    expect(
      canSaveWorkflow({
        ...base,
        steps: [
          {
            stepType: "script",
            command: "echo ok",
            slackNotification: { channelId: "C1", messageTemplate: "hi" },
          },
        ],
      }),
    ).toBe(true);
    expect(
      canSaveWorkflow({
        name: "W",
        branchTemplate: "{key}",
        steps: [
          {
            stepType: "script",
            command: "echo ok",
            issueUpdate: {
              status: "  ",
              assignToMe: false,
              skipIfFailed: false,
              statusCondition: "",
            },
          },
        ],
      }),
    ).toBe(false);
    expect(
      canSaveWorkflow({
        name: "W",
        branchTemplate: "{key}",
        steps: [
          {
            stepType: "script",
            command: "echo ok",
            issueUpdate: {
              status: "In Progress",
              assignToMe: true,
              skipIfFailed: true,
              statusCondition: "completed",
            },
          },
        ],
      }),
    ).toBe(true);
  });
});

describe("CWD helpers, previews, and form utilities", () => {
  it("updates JS CWD patches and formats command previews", () => {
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
    expect(applyJsScriptCwdChange({ script: "build" }, ".", pkgs)).toEqual({
      cwd: ".",
      packageManager: "npm",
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
      formatJsCommandPreview({
        packageManager: "pnpm",
        script: "test",
        args: "--watch",
      }),
    ).toBe("pnpm run test --watch");
    expect(
      formatJsCommandPreview({
        packageManager: "unknown",
        script: "",
        args: "",
      }),
    ).toBe("npm run <script>");

    expect(
      formatJsInstallPreview({
        packageManager: "pnpm",
        args: "--frozen-lockfile",
      }),
    ).toBe("pnpm install --frozen-lockfile");
    expect(formatJsInstallPreview({ packageManager: "npm", args: "" })).toBe(
      "npm install",
    );

    expect(
      formatCommitPreview(
        "{task.key} ({task.key.lowercase}): {ai_summary} - {task.title} ({task.description}) {task.url} [{task.additional_context}]",
      ),
    ).toBe(
      "PROJ-123 (proj-123): feat: add user login flow - Add user login flow (Implement user login flow) https://example.atlassian.net/browse/PROJ-123 [None]",
    );
    expect(formatCommitPreview(null)).toBe("");
  });

  it("handles moveStepInList, appendBranchPlaceholder, form state, and context loaders", async () => {
    expect(moveStepInList(["a", "b", "c"], 0, -1)).toEqual(["a", "b", "c"]);
    expect(moveStepInList(["a", "b", "c"], 2, 1)).toEqual(["a", "b", "c"]);
    expect(moveStepInList(["a", "b", "c"], 0, 1)).toEqual(["b", "a", "c"]);

    expect(appendBranchPlaceholder("", "{key}")).toBe("{key}");
    expect(appendBranchPlaceholder("feat/", "{key}")).toBe("feat/{key}");
    expect(appendBranchPlaceholder("{key}-", "{title}")).toBe("{key}-{title}");
    expect(appendBranchPlaceholder("{key}", "{title}")).toBe("{key}-{title}");

    expect(createFormState(null, 2)).toEqual({
      name: "",
      isDefault: false,
      branchTemplate: "{key}-{title}",
      baseBranch: "",
      steps: [],
    });
    expect(createDefaultWorkflowForm()).toEqual({
      name: "Default Workflow",
      isDefault: true,
      branchTemplate: "{key}-{title}",
      baseBranch: "",
      steps: [],
    });
    expect(
      buildWorkflowSavePayload({
        name: " Build ",
        isDefault: true,
        branchTemplate: " {key} ",
        baseBranch: " ",
        steps: [{ stepType: "script", label: "", command: " echo 1 " }],
      }),
    ).toMatchObject({
      name: "Build",
      isDefault: true,
      branchTemplate: "{key}",
      baseBranch: null,
    });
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

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(
      await loadQuietly(Promise.reject(new Error("boom")), "fb", "warn"),
    ).toBe("fb");
    expect(warnSpy).toHaveBeenCalledTimes(1);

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
  });

  it("guards out-of-range moveStepInList indices, whitespace templatePath/agent/tool/pm, and missing pkg.scripts", async () => {
    // 1. moveStepInList bounds & invalid arguments
    const items = ["a", "b", "c"];
    expect(moveStepInList(items, -1, 1)).toBe(items);
    expect(moveStepInList(items, 3, -1)).toBe(items);
    expect(moveStepInList(items, 1, 0)).toBe(items);
    expect(moveStepInList(items, NaN, 1)).toBe(items);
    expect(moveStepInList(null as unknown as string[], 0, 1)).toBeNull();

    // 2. create_pull_request whitespace-only templatePath parity with db.rs
    expect(
      canSaveWorkflow({
        name: "PR Flow",
        branchTemplate: "{key}",
        steps: [
          {
            stepType: "create_pull_request",
            agent: "local",
            templatePath: "   ",
            customTemplate: "   ",
          },
        ],
      }),
    ).toBe(false);

    // 3. applyJsScriptCwdChange when pkg.scripts is missing
    expect(
      applyJsScriptCwdChange({ script: "test" }, "noscr", [
        { cwd: "noscr", package_manager: "npm" },
      ]),
    ).toEqual({
      cwd: "noscr",
      packageManager: "npm",
      script: "",
    });

    // 4. Whitespace-padded agent / tool / packageManager in serializeWorkflowSteps & previews
    const serialized = serializeWorkflowSteps([
      {
        stepType: "commit_push",
        messageTemplate: "{issue_key}",
        agent: " claude ",
        model: "sonnet",
        effort: " high ",
      },
      {
        stepType: "commit_push",
        messageTemplate: "{issue_key}",
        agent: " local ",
        model: "qwen",
        effort: "high",
      },
      {
        stepType: "create_pull_request",
        templatePath: "   ",
        customTemplate: "Body",
        prompt: "Prompt",
        agent: " claude ",
        model: "opus",
        effort: " medium ",
        baseBranch: "main",
        draft: true,
      },
      {
        stepType: "github_mcp",
        tool: " create_pull_request ",
        draft: true,
      },
      {
        stepType: "github_mcp",
        tool: undefined,
        draft: true,
      },
      {
        stepType: "js_script",
        packageManager: " pnpm ",
        script: " test ",
        cwd: ".",
        args: "--run",
      },
      {
        stepType: "js_install",
        packageManager: "   ",
        cwd: ".",
        args: "",
      },
    ]);

    expect(serialized[0].commit_push_config).toMatchObject({
      agent: "claude",
      effort: "high",
    });
    expect(serialized[1].commit_push_config).toMatchObject({
      agent: "local",
      effort: null,
    });
    expect(serialized[2].create_pr_config).toMatchObject({
      template_path: null,
      agent: "claude",
      effort: "medium",
    });
    expect(serialized[3].github_config).toMatchObject({
      tool: "create_pull_request",
      draft: true,
    });
    expect(serialized[4].github_config).toMatchObject({
      tool: "",
      draft: null,
    });
    expect(serialized[5].js_script_config!.package_manager).toBe("pnpm");
    expect(serialized[6].js_install_config!.package_manager).toBe("npm");

    expect(
      formatJsCommandPreview({
        packageManager: " pnpm ",
        script: "test",
        args: "--run",
      }),
    ).toBe("pnpm run test --run");
    expect(
      formatJsInstallPreview({
        packageManager: " pnpm ",
        args: "--frozen-lockfile",
      }),
    ).toBe("pnpm install --frozen-lockfile");

    // 5. Extracted shell helpers
    expect(formatSampleBranchPreview("{key}-{ai-title}")).toBe(
      "PROJ-123-implement-user-login-flow",
    );
    expect(
      formatSampleBranchPreview("feat/{task.key.lowercase}-{task.title}"),
    ).toBe("feat/proj-123-add-user-login-flow");
    expect(
      buildStepContext([{ id: "claude", name: "Claude Code" }], [], {
        prTemplates: [],
        remoteBranches: ["main"],
        techInfo: {
          javascript: {
            detected: true,
            primary_package_manager: "pnpm",
            packages: [
              { cwd: ".", name: null, package_manager: "pnpm", scripts: [] },
            ],
            install_targets: [
              { cwd: ".", name: null, package_manager: "pnpm" },
            ],
          },
        },
      }),
    ).toMatchObject({
      primaryJsPm: "pnpm",
      remoteBranches: ["main"],
    });
    expect(resolveSelectedWorkflow([], null, {})).toMatchObject({
      selectedId: "new",
    });

    const createProjectWorkflow = vi.fn().mockResolvedValue({ id: 5 });
    const updateProjectWorkflow = vi.fn().mockResolvedValue({ id: 9 });
    await saveWorkflowRequest(
      { createProjectWorkflow, updateProjectWorkflow },
      1,
      "new",
      { name: "N", isDefault: true, branchTemplate: "{key}", steps: [] },
    );
    expect(createProjectWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: 1, name: "N" }),
    );
    await saveWorkflowRequest(
      { createProjectWorkflow, updateProjectWorkflow },
      1,
      9,
      { name: "U", isDefault: false, branchTemplate: "{key}", steps: [] },
    );
    expect(updateProjectWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({ workflowId: 9, name: "U" }),
    );
  });

  it("loads, validates, and serializes reviewSubWorkflow on create_pull_request steps", () => {
    const hydrated = loadWorkflowSteps([
      {
        step_type: "create_pull_request",
        label: "Open PR",
        create_pr_config: {
          template_path: null,
          custom_template: "## Summary\n{summary}",
          prompt: "Write PR",
          agent: "local",
          model: "qwen3-4b-instruct-2507",
          base_branch: "main",
          draft: false,
          review_sub_workflow: [
            {
              step_type: "script",
              label: "Run tests",
              command: "pnpm test",
            },
          ],
        },
      },
    ]);

    const prHydrated = hydrated[0] as CreatePrStepDraft;
    expect(prHydrated.reviewSubWorkflow).toHaveLength(1);
    expect(prHydrated.reviewSubWorkflow[0].command).toBe("pnpm test");

    expect(
      canSaveWorkflow({
        name: "PR Flow",
        branchTemplate: "{key}",
        steps: hydrated,
      }),
    ).toBe(true);

    // Invalid sub-workflow step disables Save
    prHydrated.reviewSubWorkflow[0].command = "   ";
    expect(
      canSaveWorkflow({
        name: "PR Flow",
        branchTemplate: "{key}",
        steps: hydrated,
      }),
    ).toBe(false);

    // Restored command serializes into create_pr_config.review_sub_workflow
    prHydrated.reviewSubWorkflow[0].command = "pnpm test";
    const serialized = serializeWorkflowSteps(hydrated);
    expect(serialized[0].create_pr_config!.review_sub_workflow).toEqual([
      expect.objectContaining({
        step_type: "script",
        label: "Run tests",
        command: "pnpm test",
      }),
    ]);
    expect(
      canSaveWorkflow({
        name: "W",
        branchTemplate: "{key}",
        steps: [
          {
            stepType: "script",
            command: "echo ok",
            issueUpdate: {
              status: "  ",
              assignToMe: false,
              skipIfFailed: false,
              statusCondition: "",
            },
          },
        ],
      }),
    ).toBe(false);
    expect(
      canSaveWorkflow({
        name: "W",
        branchTemplate: "{key}",
        steps: [
          {
            stepType: "script",
            command: "echo ok",
            issueUpdate: {
              status: "In Progress",
              assignToMe: true,
              skipIfFailed: true,
              statusCondition: "completed",
            },
          },
        ],
      }),
    ).toBe(true);
  });

  it("validates, loads, and serializes manual sub-workflows on create_pull_request steps", async () => {
    const {
      getWorkflowValidationError,
      makeManualSubWorkflow,
      validateManualSubWorkflows,
    } = await import("./stepSchema.js");

    const singlePr = makeCreatePrStep("PR", null, {
      detectedAgents: [{ id: "claude", name: "Claude" }],
    });
    singlePr.manualSubWorkflows = [
      makeManualSubWorkflow({
        id: "m1",
        name: "",
        steps: [
          {
            step_type: "ai_agent",
            label: "Run Agent",
            config: {
              agent: "claude",
              model: null,
              effort: null,
              permission_mode: "default",
              interactive: false,
              prompt: "Do: {prompt}",
            },
          },
        ],
      }),
    ];
    expect(validateManualSubWorkflows(singlePr.manualSubWorkflows)).toBeNull();
    expect(
      getWorkflowValidationError({
        name: "W",
        branchTemplate: "{key}",
        steps: [singlePr],
      }),
    ).toBeNull();
    expect(
      canSaveWorkflow({
        name: "W",
        branchTemplate: "{key}",
        steps: [singlePr],
      }),
    ).toBe(true);

    const multiPr = {
      ...singlePr,
      manualSubWorkflows: [
        makeManualSubWorkflow({ id: "m1", name: "Lint", steps: [] }),
        makeManualSubWorkflow({ id: "m2", name: "   ", steps: [] }),
      ],
    };
    const err = getWorkflowValidationError({
      name: "W",
      branchTemplate: "{key}",
      steps: [multiPr],
    });
    expect(err).toContain("Manual sub-workflow 2");
    expect(
      canSaveWorkflow({
        name: "W",
        branchTemplate: "{key}",
        steps: [multiPr],
      }),
    ).toBe(false);

    multiPr.manualSubWorkflows[1].name = "Add Tests";
    expect(
      getWorkflowValidationError({
        name: "W",
        branchTemplate: "{key}",
        steps: [multiPr],
      }),
    ).toBeNull();
    expect(
      canSaveWorkflow({
        name: "W",
        branchTemplate: "{key}",
        steps: [multiPr],
      }),
    ).toBe(true);

    const serialized = serializeWorkflowSteps([singlePr]);
    expect(serialized[0].create_pr_config!.manual_sub_workflows).toEqual([
      {
        id: "m1",
        name: "",
        steps: [
          expect.objectContaining({
            step_type: "ai_agent",
            config: expect.objectContaining({ prompt: "Do: {prompt}" }),
          }),
        ],
      },
    ]);
  });

  it("supports makefile step creation, loading, validation, path changes, previews, and serialization", () => {
    const goMakefiles = [
      { cwd: ".", filename: "Makefile", targets: ["build", "test"] },
      { cwd: "services/api", filename: "makefile", targets: ["lint", "run"] },
    ];
    const created = createWorkflowStep("makefile", { goMakefiles });
    expect(created).toMatchObject({
      stepType: "makefile",
      makefilePath: "Makefile",
      target: "build",
      args: "",
    });
    expect(makeMakefileStep("Build", null, { goMakefiles })).toMatchObject({
      stepType: "makefile",
      label: "Build",
      makefilePath: "Makefile",
      target: "build",
    });
    expect(formatMakefilePath(goMakefiles[0])).toBe("Makefile");
    expect(formatMakefilePath(goMakefiles[1])).toBe("services/api/makefile");
    expect(formatMakefileDirectory("Makefile")).toBe("");
    expect(formatMakefileDirectory("services/api/makefile")).toBe(
      "services/api",
    );

    expect(
      applyMakefilePathChange(
        created as MakefileStepDraft,
        "services/api/makefile",
        goMakefiles,
      ),
    ).toEqual({
      makefilePath: "services/api/makefile",
      target: "lint",
    });

    expect(
      formatMakefileCommandPreview({
        makefilePath: "Makefile",
        target: "test",
        args: "-race",
      }),
    ).toBe("make test -race");
    expect(
      formatMakefileCommandPreview({
        makefilePath: "services/api/makefile",
        target: "lint",
        args: "",
      }),
    ).toBe("make -f makefile lint");

    expect(
      canSaveWorkflow({
        name: "Go CI",
        branchTemplate: "{key}",
        steps: [{ stepType: "makefile", makefilePath: "Makefile", target: "" }],
      }),
    ).toBe(false);
    expect(
      canSaveWorkflow({
        name: "Go CI",
        branchTemplate: "{key}",
        steps: [
          { stepType: "makefile", makefilePath: "Makefile", target: "test" },
        ],
      }),
    ).toBe(true);

    const hydrated = loadWorkflowSteps([
      {
        step_type: "makefile",
        label: "Run API",
        makefile_config: {
          makefile_path: "services/api/makefile",
          target: "run",
          args: "-j2",
        },
      },
    ]);
    expect(hydrated[0]).toMatchObject({
      stepType: "makefile",
      label: "Run API",
      makefilePath: "services/api/makefile",
      target: "run",
      args: "-j2",
    });

    const serialized = serializeWorkflowSteps(hydrated);
    expect(serialized[0]).toEqual({
      step_type: "makefile",
      label: "Run API",
      command: "",
      config: null,
      github_config: null,
      commit_push_config: null,
      create_pr_config: null,
      update_pr_description_config: null,
      js_script_config: null,
      js_install_config: null,
      makefile_config: {
        makefile_path: "services/api/makefile",
        target: "run",
        args: "-j2",
      },
      retry_limit: 3,
      failure_sub_workflow: [],
      slack_notification: null,
      issue_update: null,
    });

    expect(
      getGoAddButtons({
        detected: true,
        makefiles: [{ cwd: ".", filename: "Makefile", targets: ["test"] }],
      }),
    ).toEqual([{ type: "makefile", label: "Run Makefile target" }]);
    expect(
      getGoAddButtons({
        detected: true,
        makefiles: [{ cwd: ".", filename: "Makefile", targets: [] }],
      }),
    ).toEqual([]);
    expect(
      buildStepContext([], [], {
        prTemplates: [],
        remoteBranches: [],
        techInfo: {
          javascript: null,
          go: { detected: true, makefiles: goMakefiles },
        },
      }).goMakefiles,
    ).toEqual(goMakefiles);
  });

  it("supports update_pr_description validation, sub-workflow serialization, and top-level rejection", () => {
    const created = createWorkflowStep("update_pr_description", {
      llmModels: [
        { id: "qwen3-4b-instruct-2507", name: "Qwen 3" } as LlmModelInfo,
      ],
    });
    expect(created).toMatchObject({
      stepType: "update_pr_description",
      agent: "local",
      model: "qwen3-4b-instruct-2507",
      baseBranch: "",
    });

    // Top-level usage is rejected by both getWorkflowValidationError and canSaveWorkflow
    const topLevelForm = {
      name: "WF",
      branchTemplate: "{key}",
      steps: [created],
    };
    expect(getWorkflowValidationError(topLevelForm)).toBe(
      "Update PR Description steps can only be used inside PR sub-workflows.",
    );
    expect(canSaveWorkflow(topLevelForm)).toBe(false);

    // Valid inside PR review_sub_workflow and manual_sub_workflows
    const hydrated = loadWorkflowSteps([
      {
        step_type: "create_pull_request",
        label: "Create PR",
        create_pr_config: {
          template_path: null,
          custom_template: "{summary}",
          prompt: "Summarize",
          agent: "local",
          base_branch: "main",
          draft: false,
          review_sub_workflow: [
            {
              step_type: "update_pr_description",
              label: "Sync PR",
              update_pr_description_config: {
                prompt: "  Keep updated  ",
                agent: "claude",
                model: "claude-sonnet-4-5",
                effort: "high",
                base_branch: "main",
              },
            },
          ],
          manual_sub_workflows: [
            {
              id: "sync",
              name: "Sync",
              steps: [
                {
                  step_type: "update_pr_description",
                  label: null,
                  update_pr_description_config: {
                    prompt: "Manual sync",
                    agent: "antigravity",
                    model: "gemini-4-neon-high",
                    effort: "high",
                    base_branch: null,
                  },
                },
              ],
            },
          ],
        },
      },
    ]);

    expect(
      getWorkflowValidationError({
        name: "PR Flow",
        branchTemplate: "{key}",
        steps: hydrated,
      }),
    ).toBeNull();
    expect(
      canSaveWorkflow({
        name: "PR Flow",
        branchTemplate: "{key}",
        steps: hydrated,
      }),
    ).toBe(true);

    const serialized = serializeWorkflowSteps(hydrated);
    expect(
      serialized[0].create_pr_config!.review_sub_workflow![0],
    ).toMatchObject({
      step_type: "update_pr_description",
      label: "Sync PR",
      update_pr_description_config: {
        prompt: "Keep updated",
        agent: "claude",
        model: "claude-sonnet-4-5",
        effort: "high",
        base_branch: "main",
      },
    });
    expect(
      serialized[0].create_pr_config!.manual_sub_workflows![0].steps![0],
    ).toMatchObject({
      step_type: "update_pr_description",
      update_pr_description_config: {
        prompt: "Manual sync",
        agent: "antigravity",
        model: "gemini-4-neon-high",
        effort: null,
        base_branch: null,
      },
    });
  });

  it("supports failure_sub_workflow attachment and retry limit validation", () => {
    expect(DEFAULT_SCRIPT_RETRY_LIMIT).toBe(3);

    expect(parseScriptRetryLimit(undefined)).toEqual({ value: 3, error: null });
    expect(parseScriptRetryLimit("")).toEqual({ value: 3, error: null });
    expect(parseScriptRetryLimit("0")).toEqual({ value: 0, error: null });
    expect(parseScriptRetryLimit(5)).toEqual({ value: 5, error: null });
    expect(validateScriptRetryLimit(-1)).toBe(
      "Retry limit cannot be negative.",
    );
    expect(validateScriptRetryLimit("-2")).toBe(
      "Retry limit cannot be negative.",
    );
    expect(validateScriptRetryLimit(1.5)).toBe(
      "Retry limit must be a non-negative whole number.",
    );
    expect(validateScriptRetryLimit("1.5")).toBe(
      "Retry limit must be a non-negative whole number.",
    );
    expect(validateScriptRetryLimit("abc")).toBe(
      "Retry limit must be a non-negative whole number.",
    );

    const hydrated = loadWorkflowSteps([
      {
        step_type: "script",
        label: "Run tests",
        command: "cargo test",
        retry_limit: 4,
        failure_sub_workflow: [
          {
            step_type: "ai_agent",
            label: "Auto-fix",
            config: {
              agent: "claude",
              model: "sonnet",
              effort: "high",
              permission_mode: "acceptEdits",
              sandbox: false,
              interactive: false,
              prompt: "Fix error:\n{script_output}",
            },
          },
        ],
      },
      {
        step_type: "js_script",
        label: "Unit tests",
        js_script_config: {
          package_manager: "pnpm",
          script: "test",
          cwd: ".",
          args: "",
        },
        retry_limit: null,
        failure_sub_workflow: [],
      },
      {
        step_type: "makefile",
        label: "Check",
        makefile_config: {
          makefile_path: "Makefile",
          target: "check",
          args: "",
        },
        retry_limit: 2,
        failure_sub_workflow: [],
      },
    ]);

    expect((hydrated[0] as ScriptStepDraft).retryLimit).toBe(4);
    expect((hydrated[0] as ScriptStepDraft).failureSubWorkflow).toHaveLength(1);
    expect((hydrated[1] as ScriptStepDraft).retryLimit).toBe(3);
    expect((hydrated[2] as MakefileStepDraft).retryLimit).toBe(2);

    expect(
      getWorkflowValidationError({
        name: "Recovery Flow",
        branchTemplate: "{key}",
        steps: hydrated,
      }),
    ).toBeNull();
    expect(
      canSaveWorkflow({
        name: "Recovery Flow",
        branchTemplate: "{key}",
        steps: hydrated,
      }),
    ).toBe(true);

    // Reject negative / non-integer retry limits on script steps
    const negativeForm = {
      name: "Recovery Flow",
      branchTemplate: "{key}",
      steps: [{ ...hydrated[0], retryLimit: "-1" }],
    };
    expect(getWorkflowValidationError(negativeForm)).toBe(
      "Retry limit cannot be negative.",
    );
    expect(canSaveWorkflow(negativeForm)).toBe(false);

    const nonIntegerForm = {
      name: "Recovery Flow",
      branchTemplate: "{key}",
      steps: [{ ...hydrated[1], retryLimit: "2.5" }],
    };
    expect(getWorkflowValidationError(nonIntegerForm)).toBe(
      "Retry limit must be a non-negative whole number.",
    );
    expect(canSaveWorkflow(nonIntegerForm)).toBe(false);

    // Reject create_pull_request and update_pr_description inside failure_sub_workflow
    const badPrSubStepForm = {
      name: "Recovery Flow",
      branchTemplate: "{key}",
      steps: [
        {
          ...hydrated[2],
          failureSubWorkflow: [makeCreatePrStep("PR", {}, {})],
        },
      ],
    };
    expect(getWorkflowValidationError(badPrSubStepForm)).toBe(
      "Failure sub-workflows cannot include Create PR or Update PR Description steps.",
    );
    expect(canSaveWorkflow(badPrSubStepForm)).toBe(false);

    // Reject attaching failureSubWorkflow onto non-script steps
    const nonScriptAttached = {
      name: "Bad Flow",
      branchTemplate: "{key}",
      steps: [
        {
          ...makeAiAgentStep("Impl", { prompt: "x" }),
          failureSubWorkflow: [makeScriptStep("Fix", "echo fix")],
        },
      ],
    };
    expect(getWorkflowValidationError(nonScriptAttached)).toBe(
      "Only script, npm/pnpm script, and Makefile steps support failure sub-workflows.",
    );

    const serialized = serializeWorkflowSteps(hydrated);
    expect(serialized[0]).toMatchObject({
      step_type: "script",
      retry_limit: 4,
    });
    expect(serialized[0].failure_sub_workflow).toHaveLength(1);
    expect(serialized[0].failure_sub_workflow![0].config!.prompt).toBe(
      "Fix error:\n{script_output}",
    );
    expect(serialized[1].retry_limit).toBe(3);
    expect(serialized[2].retry_limit).toBe(2);
  });

  it("handles parseScriptRetryLimit edge cases (null, whitespace, -0, NaN, Infinity, > u32::MAX)", () => {
    expect(parseScriptRetryLimit(null)).toEqual({ value: 3, error: null });
    expect(parseScriptRetryLimit("   ")).toEqual({ value: 3, error: null });
    expect(Object.is(parseScriptRetryLimit("-0").value, 0)).toBe(true);
    expect(parseScriptRetryLimit("-0").error).toBeNull();
    expect(parseScriptRetryLimit(Number.NaN).error).toBe(
      "Retry limit must be a non-negative whole number.",
    );
    expect(parseScriptRetryLimit(Number.POSITIVE_INFINITY).error).toBe(
      "Retry limit must be a non-negative whole number.",
    );
    expect(parseScriptRetryLimit(4294967296).error).toBe(
      "Retry limit must fit within a 32-bit unsigned integer.",
    );
  });

  it("creates, loads, validates, and serializes standalone issue_update steps and rejects them in sub-workflows", () => {
    const created = createWorkflowStep("issue_update");
    expect(created).toMatchObject({
      stepType: "issue_update",
      status: "",
      assignToMe: false,
      skipIfFailed: false,
      statusCondition: "",
      slackNotification: null,
    });
    expect(created.issueUpdate).toBeUndefined();

    const loaded = loadWorkflowSteps([
      {
        step_type: "issue_update",
        label: "Move to In Review",
        issue_update: {
          status: "In Review",
          assign_to_me: true,
          skip_if_failed: true,
          status_condition: "completed",
        },
      },
    ]);
    expect(loaded).toHaveLength(1);
    expect(loaded[0]).toMatchObject({
      stepType: "issue_update",
      label: "Move to In Review",
      status: "In Review",
      assignToMe: true,
      skipIfFailed: true,
      statusCondition: "completed",
    });
    expect(loaded[0].issueUpdate).toBeUndefined();

    expect(
      canSaveWorkflow({
        name: "Issue Flow",
        branchTemplate: "{key}",
        steps: loaded,
      }),
    ).toBe(true);
    expect(
      canSaveWorkflow({
        name: "Issue Flow",
        branchTemplate: "{key}",
        steps: [{ ...loaded[0], status: "   " }],
      }),
    ).toBe(false);

    const serialized = serializeWorkflowSteps(loaded);
    expect(serialized[0]).toEqual({
      step_type: "issue_update",
      label: "Move to In Review",
      command: "",
      config: null,
      github_config: null,
      commit_push_config: null,
      create_pr_config: null,
      update_pr_description_config: null,
      js_script_config: null,
      js_install_config: null,
      makefile_config: null,
      slack_notification: null,
      issue_update: {
        status: "In Review",
        assign_to_me: true,
        skip_if_failed: true,
        status_condition: "completed",
      },
    });

    const withInvalidReviewSub = [
      {
        ...createWorkflowStep("create_pull_request"),
        reviewSubWorkflow: loaded,
      },
    ];
    expect(
      getWorkflowValidationError({
        name: "Bad Sub",
        branchTemplate: "{key}",
        steps: withInvalidReviewSub,
      }),
    ).toBe("Issue Update steps cannot be used inside PR sub-workflows.");
    expect(
      canSaveWorkflow({
        name: "Bad Sub",
        branchTemplate: "{key}",
        steps: withInvalidReviewSub,
      }),
    ).toBe(false);

    const withInvalidConflictSub = [
      {
        ...createWorkflowStep("create_pull_request"),
        conflictSubWorkflow: loaded,
      },
    ];
    expect(
      getWorkflowValidationError({
        name: "Bad Conflict Sub",
        branchTemplate: "{key}",
        steps: withInvalidConflictSub,
      }),
    ).toBe("Issue Update steps cannot be used inside PR sub-workflows.");
    expect(
      canSaveWorkflow({
        name: "Bad Conflict Sub",
        branchTemplate: "{key}",
        steps: withInvalidConflictSub,
      }),
    ).toBe(false);
  });

  it("loads, validates, and serializes conflict_sub_workflow on create_pull_request steps", () => {
    const validHydrated = loadWorkflowSteps([
      {
        step_type: "create_pull_request",
        label: "Open PR",
        create_pr_config: {
          template_path: null,
          custom_template: undefined,
          prompt: "Open PR",
          agent: "claude",
          model: "claude-sonnet-4-5",
          effort: "medium",
          base_branch: "main",
          draft: false,
          review_sub_workflow: undefined,
          conflict_sub_workflow: [
            {
              step_type: "ai_agent",
              label: "Resolve Conflicts",
              config: {
                agent: "claude",
                model: "claude-sonnet-4-5",
                effort: "high",
                permission_mode: "acceptEdits",
                sandbox: false,
                interactive: false,
                prompt: "Resolve conflicts cleanly.\n{conflict_context}",
              },
            },
            {
              step_type: "script",
              label: "Run Tests",
              command: "pnpm test",
            },
          ],
          manual_sub_workflows: undefined,
        },
      },
    ]);

    expect(
      getWorkflowValidationError({
        name: "Conflict Flow",
        branchTemplate: "{key}",
        steps: validHydrated,
      }),
    ).toBeNull();
    expect(
      canSaveWorkflow({
        name: "Conflict Flow",
        branchTemplate: "{key}",
        steps: validHydrated,
      }),
    ).toBe(true);

    const serialized = serializeWorkflowSteps(validHydrated);
    expect(serialized[0].create_pr_config!.conflict_sub_workflow).toHaveLength(
      2,
    );
    expect(
      serialized[0].create_pr_config!.conflict_sub_workflow![0],
    ).toMatchObject({
      step_type: "ai_agent",
      label: "Resolve Conflicts",
      config: expect.objectContaining({
        prompt: "Resolve conflicts cleanly.\n{conflict_context}",
      }),
    });
    expect(
      serialized[0].create_pr_config!.conflict_sub_workflow![1],
    ).toMatchObject({
      step_type: "script",
      command: "pnpm test",
    });

    const invalidScriptHydrated = loadWorkflowSteps([
      {
        step_type: "create_pull_request",
        label: "Open PR",
        create_pr_config: {
          prompt: "Open PR",
          agent: "claude",
          model: "claude-sonnet-4-5",
          conflict_sub_workflow: [
            {
              step_type: "script",
              label: "Broken Script",
              command: "   ",
            },
          ],
        },
      },
    ]);
    expect(
      canSaveWorkflow({
        name: "Conflict Flow",
        branchTemplate: "{key}",
        steps: invalidScriptHydrated,
      }),
    ).toBe(false);

    const nestedPrHydrated = loadWorkflowSteps([
      {
        step_type: "create_pull_request",
        label: "Open PR",
        create_pr_config: {
          prompt: "Open PR",
          agent: "claude",
          model: "claude-sonnet-4-5",
          conflict_sub_workflow: [
            {
              step_type: "create_pull_request",
              label: "Nested PR",
              create_pr_config: {
                prompt: "Nested",
                agent: "claude",
                model: "claude-sonnet-4-5",
              },
            },
          ],
        },
      },
    ]);
    expect(
      canSaveWorkflow({
        name: "Conflict Flow",
        branchTemplate: "{key}",
        steps: nestedPrHydrated,
      }),
    ).toBe(false);
  });

  it("loads, validates, and serializes merged_sub_workflow on create_pull_request steps", () => {
    const validHydrated = loadWorkflowSteps([
      {
        step_type: "create_pull_request",
        label: "Open PR",
        create_pr_config: {
          prompt: "Open PR",
          agent: "claude",
          model: "claude-sonnet-4-5",
          merged_sub_workflow: [
            {
              step_type: "issue_update",
              label: "Close Issue",
              issue_update: {
                status: "Done",
                assign_to_me: false,
                skip_if_failed: false,
                status_condition: "",
              },
            },
            {
              step_type: "slack_notification",
              label: "Announce Merge",
              slack_notification: {
                channel_id: "C-RELEASE",
                message_template: "PR {pr_url} merged!",
              },
            },
            {
              step_type: "script",
              label: "Cleanup",
              command: "echo cleaned",
            },
            {
              step_type: "ai_agent",
              label: "Release notes",
              config: {
                agent: "claude",
                model: "claude-sonnet-4-5",
                effort: null,
                permission_mode: "default",
                sandbox: false,
                interactive: false,
                prompt: "Summarize {pr_title}",
              },
            },
          ],
        },
      },
    ]);

    expect(
      canSaveWorkflow({
        name: "Merged Flow",
        branchTemplate: "{key}",
        steps: validHydrated,
      }),
    ).toBe(true);

    const serialized = serializeWorkflowSteps(validHydrated);
    expect(serialized[0].create_pr_config!.merged_sub_workflow).toHaveLength(4);
    expect(
      serialized[0].create_pr_config!.merged_sub_workflow!.map(
        (s) => s.step_type,
      ),
    ).toEqual(["issue_update", "slack_notification", "script", "ai_agent"]);
    expect(
      serialized[0].create_pr_config!.merged_sub_workflow![1]
        .slack_notification,
    ).toEqual({
      channel_id: "C-RELEASE",
      message_template: "PR {pr_url} merged!",
    });

    const invalidTypeHydrated = loadWorkflowSteps([
      {
        step_type: "create_pull_request",
        label: "Open PR",
        create_pr_config: {
          prompt: "Open PR",
          agent: "claude",
          model: "claude-sonnet-4-5",
          merged_sub_workflow: [
            {
              step_type: "commit_push",
              label: "Push",
              commit_push_config: {
                message_template: "msg",
                agent: "local",
              },
            },
          ],
        },
      },
    ]);
    expect(
      canSaveWorkflow({
        name: "Merged Flow",
        branchTemplate: "{key}",
        steps: invalidTypeHydrated,
      }),
    ).toBe(false);
  });

  it("loads, validates, and serializes action_failure_sub_workflow on create_pull_request steps and loads githubWorkflows context", async () => {
    const validHydrated = loadWorkflowSteps([
      {
        step_type: "create_pull_request",
        label: "Open PR",
        create_pr_config: {
          prompt: "Open PR",
          agent: "claude",
          model: "claude-sonnet-4-5",
          action_failure_sub_workflow: {
            watched_workflows: [
              ".github/workflows/ci.yml",
              "  .github/workflows/ci.yml ",
              "deploy.yaml",
            ],
            auto_retry: true,
            steps: [
              {
                step_type: "ai_agent",
                label: "Fix CI",
                config: {
                  agent: "claude",
                  model: "claude-sonnet-4-5",
                  effort: null,
                  permission_mode: "default",
                  sandbox: false,
                  interactive: false,
                  prompt:
                    "Fix {steps.pr_action_failure_event.workflow} ({steps.pr_action_failure_event.status}) at {steps.pr_action_failure_event.step}:\n{steps.pr_action_failure_event.logs}",
                },
              },
              {
                step_type: "commit_push",
                label: "Push Fix",
                commit_push_config: {
                  message_template: "fix ci",
                  agent: "local",
                },
              },
            ],
          },
        },
      },
    ]);

    const validPrHydrated = validHydrated[0] as CreatePrStepDraft;
    expect(validPrHydrated.actionFailureSubWorkflow).toMatchObject({
      watchedWorkflows: [".github/workflows/ci.yml", "deploy.yaml"],
      autoRetry: true,
    });
    expect(validPrHydrated.actionFailureSubWorkflow!.steps).toHaveLength(2);
    expect(
      canSaveWorkflow({
        name: "Action Failure Flow",
        branchTemplate: "{key}",
        steps: validHydrated,
      }),
    ).toBe(true);

    const serialized = serializeWorkflowSteps(validHydrated);
    expect(serialized[0].create_pr_config!.action_failure_sub_workflow).toEqual(
      {
        watched_workflows: [".github/workflows/ci.yml", "deploy.yaml"],
        auto_retry: true,
        steps: [
          expect.objectContaining({
            step_type: "ai_agent",
            label: "Fix CI",
          }),
          expect.objectContaining({
            step_type: "commit_push",
            label: "Push Fix",
          }),
        ],
      },
    );

    // Empty watched workflows fails validation when actionFailureSubWorkflow is attached
    const emptyWatchedHydrated = loadWorkflowSteps([
      {
        step_type: "create_pull_request",
        label: "Open PR",
        create_pr_config: {
          prompt: "Open PR",
          agent: "claude",
          model: "claude-sonnet-4-5",
          action_failure_sub_workflow: {
            watched_workflows: ["   "],
            steps: [
              {
                step_type: "script",
                label: "Check",
                command: "echo hi",
              },
            ],
          },
        },
      },
    ]);
    expect(
      (emptyWatchedHydrated[0] as CreatePrStepDraft).actionFailureSubWorkflow!
        .autoRetry,
    ).toBe(false);
    expect(
      serializeWorkflowSteps(emptyWatchedHydrated)[0].create_pr_config!
        .action_failure_sub_workflow!.watched_workflows,
    ).toEqual([]);
    expect(
      canSaveWorkflow({
        name: "Action Failure Flow",
        branchTemplate: "{key}",
        steps: emptyWatchedHydrated,
      }),
    ).toBe(true);

    // Rejects nested create_pull_request inside action_failure_sub_workflow
    const nestedPrHydrated = loadWorkflowSteps([
      {
        step_type: "create_pull_request",
        label: "Open PR",
        create_pr_config: {
          prompt: "Open PR",
          agent: "claude",
          model: "claude-sonnet-4-5",
          action_failure_sub_workflow: {
            watched_workflows: [".github/workflows/ci.yml"],
            auto_retry: false,
            steps: [
              {
                step_type: "create_pull_request",
                label: "Nested PR",
                create_pr_config: {
                  prompt: "Nested",
                  agent: "claude",
                  model: "claude-sonnet-4-5",
                },
              },
            ],
          },
        },
      },
    ]);
    expect(
      canSaveWorkflow({
        name: "Action Failure Flow",
        branchTemplate: "{key}",
        steps: nestedPrHydrated,
      }),
    ).toBe(false);

    // loadProjectWorkflowContext returns githubWorkflows as 4th tuple item
    const workflows = [
      {
        name: "CI",
        filename: "ci.yml",
        relative_path: ".github/workflows/ci.yml",
      },
    ];
    const [, , , loadedWorkflows] = await loadProjectWorkflowContext(
      { id: 9, path: "" },
      {
        listProjectPrTemplates: () => Promise.resolve([]),
        listProjectRemoteBranches: () => Promise.resolve(["main"]),
        detectProjectTechnologies: vi.fn(),
        listProjectGithubWorkflows: () => Promise.resolve(workflows),
      },
    );
    expect(loadedWorkflows).toEqual(workflows);
  });
});
