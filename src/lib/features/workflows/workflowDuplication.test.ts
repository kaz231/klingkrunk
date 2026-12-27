import { describe, expect, it, vi } from "vitest";
import type { Workflow, WorkflowStepInput } from "./types.js";
import {
  DUPLICATE_NAME_SUFFIX,
  buildDuplicateWorkflowPayload,
  cloneWorkflowStepForInput,
  duplicateWorkflowRequest,
  formatDuplicateWorkflowName,
} from "./workflowDuplication.js";

describe("formatDuplicateWorkflowName", () => {
  it("appends ' - Copy' to a standard workflow name", () => {
    expect(formatDuplicateWorkflowName("CI Pipeline")).toBe(
      `CI Pipeline${DUPLICATE_NAME_SUFFIX}`,
    );
  });

  it("trims surrounding whitespace before appending suffix", () => {
    expect(formatDuplicateWorkflowName("  Release Flow  ")).toBe(
      "Release Flow - Copy",
    );
  });

  it("appends another ' - Copy' when duplicating an already duplicated name", () => {
    expect(formatDuplicateWorkflowName("CI Pipeline - Copy")).toBe(
      "CI Pipeline - Copy - Copy",
    );
  });

  it("falls back gracefully for empty or nullish names", () => {
    expect(formatDuplicateWorkflowName("")).toBe("Workflow - Copy");
    expect(formatDuplicateWorkflowName("   ")).toBe("Workflow - Copy");
    expect(formatDuplicateWorkflowName(null)).toBe("Workflow - Copy");
    expect(formatDuplicateWorkflowName(undefined)).toBe("Workflow - Copy");
  });
});

describe("cloneWorkflowStepForInput", () => {
  it("strips persistence ids and deep-clones all step configs including review_sub_workflow", () => {
    const originalStep = {
      id: 42,
      workflow_id: 10,
      step_order: 2,
      step_type: "create_pull_request",
      label: "Open PR",
      command: "",
      config: null,
      github_config: null,
      commit_push_config: null,
      create_pr_config: {
        template_path: ".github/pull_request_template.md",
        custom_template: "## Summary\n{summary}",
        prompt: "Generate PR",
        agent: "claude",
        model: "sonnet",
        effort: "high",
        base_branch: "main",
        draft: true,
        review_sub_workflow: [
          {
            id: 99,
            workflow_id: 10,
            step_order: 0,
            step_type: "ai_agent",
            label: "Address review",
            command: "",
            config: {
              agent: "antigravity",
              model: "gemini-4-neon-high",
              effort: null,
              permission_mode: "accept-edits",
              sandbox: true,
              interactive: false,
              prompt: "Fix {review_comments}",
            },
            slack_notification: {
              channel_id: "C_REVIEW",
              message_template: "Reviewed {pr_url}",
            },
          },
        ],
      },
      js_script_config: null,
      js_install_config: null,
      slack_notification: {
        channel_id: "C123",
        message_template: "PR created: {pr_url}",
      },
    };

    const cloned = cloneWorkflowStepForInput(originalStep);

    expect(cloned).not.toHaveProperty("id");
    expect(cloned).not.toHaveProperty("workflow_id");
    expect(cloned).not.toHaveProperty("step_order");
    expect(cloned.step_type).toBe("create_pull_request");
    expect(cloned.label).toBe("Open PR");
    expect(cloned.create_pr_config).toEqual({
      template_path: ".github/pull_request_template.md",
      custom_template: "## Summary\n{summary}",
      prompt: "Generate PR",
      agent: "claude",
      model: "sonnet",
      effort: "high",
      base_branch: "main",
      draft: true,
      review_sub_workflow: [
        {
          step_type: "ai_agent",
          label: "Address review",
          command: "",
          config: {
            agent: "antigravity",
            model: "gemini-4-neon-high",
            effort: null,
            permission_mode: "accept-edits",
            sandbox: true,
            interactive: false,
            prompt: "Fix {review_comments}",
          },
          github_config: null,
          commit_push_config: null,
          create_pr_config: null,
          update_pr_description_config: null,
          js_script_config: null,
          js_install_config: null,
          makefile_config: null,
          slack_notification: {
            channel_id: "C_REVIEW",
            message_template: "Reviewed {pr_url}",
          },
          issue_update: null,
          retry_limit: null,
          failure_sub_workflow: [],
        },
      ],
    });
    expect(cloned.slack_notification).toEqual({
      channel_id: "C123",
      message_template: "PR created: {pr_url}",
    });

    // Mutating the clone must not mutate the original step
    cloned.create_pr_config!.draft = false;
    cloned.create_pr_config!.review_sub_workflow![0].config!.prompt = "Changed";
    cloned.slack_notification!.channel_id = "C_CHANGED";

    expect(originalStep.create_pr_config.draft).toBe(true);
    expect(
      originalStep.create_pr_config.review_sub_workflow[0].config.prompt,
    ).toBe("Fix {review_comments}");
    expect(originalStep.slack_notification.channel_id).toBe("C123");
  });

  it("deep-clones Proxy-wrapped step configs (such as Svelte 5 $state proxies) without throwing", () => {
    const proxiedConfig = new Proxy(
      {
        agent: "claude",
        model: "sonnet",
        effort: "high",
        permission_mode: "acceptEdits",
        sandbox: false,
        interactive: false,
        prompt: "Review {key}",
      },
      {},
    );
    const cloned = cloneWorkflowStepForInput({
      step_type: "ai_agent",
      label: "Review",
      command: "",
      config: proxiedConfig,
    });
    expect(cloned.config).toEqual({
      agent: "claude",
      model: "sonnet",
      effort: "high",
      permission_mode: "acceptEdits",
      sandbox: false,
      interactive: false,
      prompt: "Review {key}",
    });
  });
});

describe("buildDuplicateWorkflowPayload", () => {
  it("copies branch_template, base_branch, and ordered steps with isDefault set to false", () => {
    const sourceWorkflow = {
      id: 10,
      project_id: 7,
      name: "Full Delivery",
      is_default: true,
      branch_template: "feat/{key}-{title}",
      base_branch: "develop",
      steps: [
        {
          id: 202,
          workflow_id: 10,
          step_order: 2,
          step_type: "js_script",
          label: "Test",
          command: "",
          js_script_config: {
            package_manager: "pnpm",
            script: "test",
            cwd: "apps/web",
            args: "--run",
          },
        },
        {
          id: 201,
          workflow_id: 10,
          step_order: 0,
          step_type: "js_install",
          label: "Install",
          command: "",
          js_install_config: {
            package_manager: "pnpm",
            cwd: ".",
            args: "--frozen-lockfile",
          },
        },
        {
          id: 203,
          workflow_id: 10,
          step_order: 1,
          step_type: "script",
          label: "Lint",
          command: "pnpm lint",
        },
      ],
    } as unknown as Workflow;

    const payload = buildDuplicateWorkflowPayload(7, sourceWorkflow);

    expect(payload).toEqual({
      projectId: 7,
      name: "Full Delivery - Copy",
      isDefault: false,
      branchTemplate: "feat/{key}-{title}",
      baseBranch: "develop",
      steps: [
        {
          step_type: "js_install",
          label: "Install",
          command: "",
          config: null,
          github_config: null,
          commit_push_config: null,
          create_pr_config: null,
          update_pr_description_config: null,
          js_script_config: null,
          js_install_config: {
            package_manager: "pnpm",
            cwd: ".",
            args: "--frozen-lockfile",
          },
          makefile_config: null,
          slack_notification: null,
          issue_update: null,
          retry_limit: null,
          failure_sub_workflow: [],
        },
        {
          step_type: "script",
          label: "Lint",
          command: "pnpm lint",
          config: null,
          github_config: null,
          commit_push_config: null,
          create_pr_config: null,
          update_pr_description_config: null,
          js_script_config: null,
          js_install_config: null,
          makefile_config: null,
          slack_notification: null,
          issue_update: null,
          retry_limit: null,
          failure_sub_workflow: [],
        },
        {
          step_type: "js_script",
          label: "Test",
          command: "",
          config: null,
          github_config: null,
          commit_push_config: null,
          create_pr_config: null,
          update_pr_description_config: null,
          js_script_config: {
            package_manager: "pnpm",
            script: "test",
            cwd: "apps/web",
            args: "--run",
          },
          js_install_config: null,
          makefile_config: null,
          slack_notification: null,
          issue_update: null,
          retry_limit: null,
          failure_sub_workflow: [],
        },
      ],
    });

    // Original workflow must remain unchanged
    expect(sourceWorkflow.is_default).toBe(true);
    expect(sourceWorkflow.name).toBe("Full Delivery");
    expect(sourceWorkflow.steps.map((s) => s.id)).toEqual([202, 201, 203]);
  });

  it("handles workflows with null base_branch and empty steps", () => {
    const payload = buildDuplicateWorkflowPayload(3, {
      id: 1,
      project_id: 3,
      name: "Minimal",
      is_default: false,
      branch_template: "{key}",
      base_branch: null,
      steps: [],
    });

    expect(payload).toEqual({
      projectId: 3,
      name: "Minimal - Copy",
      isDefault: false,
      branchTemplate: "{key}",
      baseBranch: null,
      steps: [],
    });
  });
});

describe("duplicateWorkflowRequest", () => {
  it("calls workflowsApi.createProjectWorkflow with the built duplicate payload", async () => {
    const created = { id: 99, name: "CI - Copy" } as Workflow;
    const workflowsApi = {
      createProjectWorkflow: vi.fn().mockResolvedValue(created),
    };

    const result = await duplicateWorkflowRequest(workflowsApi, 5, {
      id: 12,
      project_id: 5,
      name: "CI",
      is_default: true,
      branch_template: "ci/{key}",
      base_branch: "main",
      steps: [
        {
          id: 1,
          workflow_id: 12,
          step_order: 0,
          step_type: "script",
          label: "Check",
          command: "pnpm check",
        },
      ],
    } as unknown as Workflow);

    expect(result).toBe(created);
    expect(workflowsApi.createProjectWorkflow).toHaveBeenCalledTimes(1);
    expect(workflowsApi.createProjectWorkflow).toHaveBeenCalledWith({
      projectId: 5,
      name: "CI - Copy",
      isDefault: false,
      branchTemplate: "ci/{key}",
      baseBranch: "main",
      steps: [
        {
          step_type: "script",
          label: "Check",
          command: "pnpm check",
          config: null,
          github_config: null,
          commit_push_config: null,
          create_pr_config: null,
          update_pr_description_config: null,
          js_script_config: null,
          js_install_config: null,
          makefile_config: null,
          slack_notification: null,
          issue_update: null,
          retry_limit: null,
          failure_sub_workflow: [],
        },
      ],
    });
  });

  it("deep-clones script retry_limit and failure_sub_workflow without sharing references", () => {
    const original = {
      id: 40,
      workflow_id: 10,
      step_order: 0,
      step_type: "script",
      label: "Run tests",
      command: "cargo test",
      retry_limit: 4,
      failure_sub_workflow: [
        {
          id: 41,
          workflow_id: 10,
          step_order: 0,
          parent_step_id: 40,
          step_type: "ai_agent",
          label: "Repair",
          command: "",
          config: {
            agent: "claude",
            model: "sonnet",
            effort: "high",
            permission_mode: "acceptEdits",
            sandbox: false,
            interactive: false,
            prompt: "Fix:\n{script_output}",
          },
        },
      ],
    } as unknown as WorkflowStepInput;

    const cloned = cloneWorkflowStepForInput(original);
    expect(cloned.retry_limit).toBe(4);
    expect(cloned.failure_sub_workflow).toHaveLength(1);
    expect(cloned.failure_sub_workflow![0]).not.toHaveProperty("id");
    expect(cloned.failure_sub_workflow![0].config!.prompt).toBe(
      "Fix:\n{script_output}",
    );

    cloned.failure_sub_workflow![0].config!.prompt = "Mutated";
    expect(original.failure_sub_workflow![0].config!.prompt).toBe(
      "Fix:\n{script_output}",
    );
  });

  it("deep-clones create_pr_config.conflict_sub_workflow independently of the original step", () => {
    const originalStep = {
      id: 42,
      workflow_id: 9,
      step_order: 0,
      step_type: "create_pull_request",
      label: "Open PR",
      command: "",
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
            id: 43,
            workflow_id: 9,
            step_order: 0,
            step_type: "ai_agent",
            label: "Resolve Conflicts",
            command: "",
            config: {
              agent: "claude",
              model: "claude-sonnet-4-5",
              effort: "high",
              permission_mode: "acceptEdits",
              sandbox: false,
              interactive: false,
              prompt: "Resolve merge conflicts.\n{conflict_context}",
            },
          },
        ],
      },
    } as unknown as WorkflowStepInput;

    const cloned = cloneWorkflowStepForInput(originalStep);
    expect(cloned.create_pr_config!.conflict_sub_workflow).toHaveLength(1);
    expect(
      cloned.create_pr_config!.conflict_sub_workflow![0],
    ).not.toHaveProperty("id");
    expect(
      cloned.create_pr_config!.conflict_sub_workflow![0].config!.prompt,
    ).toBe("Resolve merge conflicts.\n{conflict_context}");

    cloned.create_pr_config!.conflict_sub_workflow![0].config!.prompt =
      "Mutated";
    expect(
      originalStep.create_pr_config!.conflict_sub_workflow![0].config!.prompt,
    ).toBe("Resolve merge conflicts.\n{conflict_context}");
  });

  it("deep-clones create_pr_config.merged_sub_workflow independently of the original step", () => {
    const originalStep = {
      id: 50,
      workflow_id: 9,
      step_order: 0,
      step_type: "create_pull_request",
      label: "Open PR",
      command: "",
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
        conflict_sub_workflow: [],
        merged_sub_workflow: [
          {
            id: 51,
            workflow_id: 9,
            step_order: 0,
            step_type: "slack_notification",
            label: "Notify Release",
            command: "",
            slack_notification: {
              channel_id: "C-REL",
              message_template: "Merged {pr_url}",
            },
          },
        ],
      },
    } as unknown as WorkflowStepInput;

    const cloned = cloneWorkflowStepForInput(originalStep);
    expect(cloned.create_pr_config!.merged_sub_workflow).toHaveLength(1);
    expect(cloned.create_pr_config!.merged_sub_workflow![0]).not.toHaveProperty(
      "id",
    );
    expect(
      cloned.create_pr_config!.merged_sub_workflow![0].slack_notification!
        .message_template,
    ).toBe("Merged {pr_url}");

    cloned.create_pr_config!.merged_sub_workflow![0].slack_notification!.message_template =
      "Mutated";
    expect(
      originalStep.create_pr_config!.merged_sub_workflow![0].slack_notification!
        .message_template,
    ).toBe("Merged {pr_url}");
  });

  it("deep-clones create_pr_config.action_failure_sub_workflow independently of the original step", () => {
    const originalStep = {
      id: 60,
      workflow_id: 9,
      step_order: 0,
      step_type: "create_pull_request",
      label: "Open PR",
      command: "",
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
        conflict_sub_workflow: [],
        merged_sub_workflow: [],
        action_failure_sub_workflow: {
          watched_workflows: [".github/workflows/ci.yml"],
          auto_retry: true,
          steps: [
            {
              id: 61,
              workflow_id: 9,
              step_order: 0,
              step_type: "ai_agent",
              label: "Fix CI",
              command: "",
              config: {
                agent: "claude",
                model: "claude-sonnet-4-5",
                permission_mode: "default",
                sandbox: false,
                interactive: false,
                prompt: "Fix {steps.pr_action_failure_event.workflow}",
              },
            },
          ],
        },
      },
    } as unknown as WorkflowStepInput;

    const cloned = cloneWorkflowStepForInput(originalStep);
    expect(cloned.create_pr_config!.action_failure_sub_workflow).toEqual({
      watched_workflows: [".github/workflows/ci.yml"],
      auto_retry: true,
      steps: [
        {
          step_type: "ai_agent",
          label: "Fix CI",
          command: "",
          config: {
            agent: "claude",
            model: "claude-sonnet-4-5",
            permission_mode: "default",
            sandbox: false,
            interactive: false,
            prompt: "Fix {steps.pr_action_failure_event.workflow}",
          },
          github_config: null,
          commit_push_config: null,
          create_pr_config: null,
          update_pr_description_config: null,
          js_script_config: null,
          js_install_config: null,
          makefile_config: null,
          slack_notification: null,
          issue_update: null,
          retry_limit: null,
          failure_sub_workflow: [],
        },
      ],
    });
    expect(
      cloned.create_pr_config!.action_failure_sub_workflow!.steps![0],
    ).not.toHaveProperty("id");

    cloned.create_pr_config!.action_failure_sub_workflow!.watched_workflows!.push(
      ".github/workflows/lint.yml",
    );
    cloned.create_pr_config!.action_failure_sub_workflow!.steps![0].config!.prompt =
      "Mutated";
    expect(
      originalStep.create_pr_config!.action_failure_sub_workflow!
        .watched_workflows,
    ).toEqual([".github/workflows/ci.yml"]);
    expect(
      originalStep.create_pr_config!.action_failure_sub_workflow!.steps![0]
        .config!.prompt,
    ).toBe("Fix {steps.pr_action_failure_event.workflow}");
  });
});
