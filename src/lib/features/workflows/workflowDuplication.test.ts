import { describe, expect, it, vi } from "vitest";
import type { Workflow, WorkflowNodeInput } from "./types.js";
import {
  DUPLICATE_NAME_SUFFIX,
  buildDuplicateWorkflowPayload,
  cloneWorkflowNodeForInput,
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

describe("cloneWorkflowNodeForInput", () => {
  it("strips persistence ids and deep-clones node configs", () => {
    const originalNode = {
      id: 42,
      workflow_id: 10,
      node_key: "open_pr",
      node_type: "create_pull_request" as const,
      label: "Open PR",
      command: "",
      loop_group_key: null,
      start_config: null,
      end_config: null,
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
      },
      js_script_config: null,
      js_install_config: null,
      slack_notification: {
        channel_id: "C123",
        message_template: "PR created: {pr_url}",
      },
    };

    const cloned = cloneWorkflowNodeForInput(originalNode);

    expect(cloned).not.toHaveProperty("id");
    expect(cloned).not.toHaveProperty("workflow_id");
    expect(cloned.node_key).toBe("open_pr");
    expect(cloned.node_type).toBe("create_pull_request");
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
    });
    expect(cloned.slack_notification).toEqual({
      channel_id: "C123",
      message_template: "PR created: {pr_url}",
    });

    // Mutating the clone must not mutate the original node
    cloned.create_pr_config!.draft = false;
    cloned.slack_notification!.channel_id = "C_CHANGED";

    expect(originalNode.create_pr_config.draft).toBe(true);
    expect(originalNode.slack_notification.channel_id).toBe("C123");
  });

  it("deep-clones Proxy-wrapped node configs (such as Svelte 5 $state proxies) without throwing", () => {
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
    const cloned = cloneWorkflowNodeForInput({
      node_key: "review",
      node_type: "ai_agent",
      label: "Review",
      command: "",
      config: proxiedConfig,
    } satisfies WorkflowNodeInput);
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
  it("copies branch_template, base_branch, nodes, ordered edges, and loop_groups with isDefault set to false", () => {
    const sourceWorkflow: Workflow = {
      id: 10,
      project_id: 7,
      name: "Full Delivery",
      is_default: true,
      branch_template: "feat/{key}-{title}",
      base_branch: "develop",
      updated_at: "",
      created_at: "",
      nodes: [
        {
          id: 200,
          workflow_id: 10,
          node_key: "start",
          node_type: "start",
          label: null,
          command: "",
          loop_group_key: null,
          start_config: {},
          end_config: null,
          config: null,
          github_config: null,
          commit_push_config: null,
          create_pr_config: null,
          js_script_config: null,
          js_install_config: null,
          slack_notification: null,
        },
        {
          id: 201,
          workflow_id: 10,
          node_key: "install",
          node_type: "js_install",
          label: "Install",
          command: "",
          loop_group_key: null,
          start_config: null,
          end_config: null,
          config: null,
          github_config: null,
          commit_push_config: null,
          create_pr_config: null,
          js_script_config: null,
          js_install_config: {
            package_manager: "pnpm",
            cwd: ".",
            args: "--frozen-lockfile",
          },
          slack_notification: null,
        },
        {
          id: 202,
          workflow_id: 10,
          node_key: "test",
          node_type: "script",
          label: "Test",
          command: "pnpm test",
          loop_group_key: "retry_loop",
          start_config: null,
          end_config: null,
          config: null,
          github_config: null,
          commit_push_config: null,
          create_pr_config: null,
          js_script_config: null,
          js_install_config: null,
          slack_notification: null,
          retry_limit: 2,
        },
        {
          id: 203,
          workflow_id: 10,
          node_key: "fix",
          node_type: "ai_agent",
          label: "Fix",
          command: "",
          loop_group_key: "retry_loop",
          start_config: null,
          end_config: null,
          config: {
            agent: "claude",
            model: "sonnet",
            effort: null,
            permission_mode: "default",
            sandbox: true,
            interactive: false,
            prompt: "Fix test failures",
          },
          github_config: null,
          commit_push_config: null,
          create_pr_config: null,
          js_script_config: null,
          js_install_config: null,
          slack_notification: null,
        },
        {
          id: 204,
          workflow_id: 10,
          node_key: "end",
          node_type: "end",
          label: null,
          command: "",
          loop_group_key: null,
          start_config: null,
          end_config: {},
          config: null,
          github_config: null,
          commit_push_config: null,
          create_pr_config: null,
          js_script_config: null,
          js_install_config: null,
          slack_notification: null,
        },
      ],
      edges: [
        {
          id: 302,
          workflow_id: 10,
          source_node_key: "install",
          event: "completed",
          target_node_key: "test",
          edge_order: 2,
        },
        {
          id: 301,
          workflow_id: 10,
          source_node_key: "start",
          event: "completed",
          target_node_key: "install",
          edge_order: 1,
        },
        {
          id: 303,
          workflow_id: 10,
          source_node_key: "test",
          event: "failed",
          target_node_key: "fix",
          edge_order: 3,
        },
        {
          id: 304,
          workflow_id: 10,
          source_node_key: "fix",
          event: "completed",
          target_node_key: "test",
          edge_order: 4,
        },
        {
          id: 305,
          workflow_id: 10,
          source_node_key: "test",
          event: "completed",
          target_node_key: "end",
          edge_order: 5,
        },
      ],
      loop_groups: [
        {
          id: 401,
          workflow_id: 10,
          group_key: "retry_loop",
          label: "Retry Loop",
          iteration_limit: 2,
          entry_node_key: "test",
        },
      ],
    };

    const payload = buildDuplicateWorkflowPayload(7, sourceWorkflow);

    expect(payload.projectId).toBe(7);
    expect(payload.name).toBe("Full Delivery - Copy");
    expect(payload.isDefault).toBe(false);
    expect(payload.branchTemplate).toBe("feat/{key}-{title}");
    expect(payload.baseBranch).toBe("develop");
    expect(payload.nodes).toHaveLength(5);
    expect(payload.nodes[0]).not.toHaveProperty("id");
    expect(payload.edges).toEqual([
      {
        source_node_key: "start",
        event: "completed",
        target_node_key: "install",
      },
      {
        source_node_key: "install",
        event: "completed",
        target_node_key: "test",
      },
      { source_node_key: "test", event: "failed", target_node_key: "fix" },
      { source_node_key: "fix", event: "completed", target_node_key: "test" },
      { source_node_key: "test", event: "completed", target_node_key: "end" },
    ]);
    expect(payload.loopGroups).toEqual([
      {
        group_key: "retry_loop",
        label: "Retry Loop",
        iteration_limit: 2,
        entry_node_key: "test",
      },
    ]);

    // Original workflow must remain unchanged
    expect(sourceWorkflow.is_default).toBe(true);
    expect(sourceWorkflow.name).toBe("Full Delivery");
  });

  it("handles workflows with null base_branch and empty graph", () => {
    const payload = buildDuplicateWorkflowPayload(3, {
      id: 1,
      project_id: 3,
      name: "Minimal",
      is_default: false,
      branch_template: "{key}",
      base_branch: null,
      nodes: [],
      edges: [],
      loop_groups: [],
    });

    expect(payload).toEqual({
      projectId: 3,
      name: "Minimal - Copy",
      isDefault: false,
      branchTemplate: "{key}",
      baseBranch: null,
      nodes: [],
      edges: [],
      loopGroups: [],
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
      updated_at: "",
      created_at: "",
      nodes: [
        {
          id: 1,
          workflow_id: 12,
          node_key: "start",
          node_type: "start",
          label: null,
          command: "",
          loop_group_key: null,
          start_config: {},
          end_config: null,
          config: null,
          github_config: null,
          commit_push_config: null,
          create_pr_config: null,
          js_script_config: null,
          js_install_config: null,
          slack_notification: null,
        },
        {
          id: 2,
          workflow_id: 12,
          node_key: "check",
          node_type: "script",
          label: "Check",
          command: "pnpm check",
          loop_group_key: null,
          start_config: null,
          end_config: null,
          config: null,
          github_config: null,
          commit_push_config: null,
          create_pr_config: null,
          js_script_config: null,
          js_install_config: null,
          slack_notification: null,
        },
        {
          id: 3,
          workflow_id: 12,
          node_key: "end",
          node_type: "end",
          label: null,
          command: "",
          loop_group_key: null,
          start_config: null,
          end_config: {},
          config: null,
          github_config: null,
          commit_push_config: null,
          create_pr_config: null,
          js_script_config: null,
          js_install_config: null,
          slack_notification: null,
        },
      ],
      edges: [
        {
          id: 1,
          workflow_id: 12,
          source_node_key: "start",
          event: "completed",
          target_node_key: "check",
          edge_order: 1,
        },
        {
          id: 2,
          workflow_id: 12,
          source_node_key: "check",
          event: "completed",
          target_node_key: "end",
          edge_order: 2,
        },
      ],
      loop_groups: [],
    });

    expect(result).toBe(created);
    expect(workflowsApi.createProjectWorkflow).toHaveBeenCalledTimes(1);
    expect(workflowsApi.createProjectWorkflow).toHaveBeenCalledWith({
      projectId: 5,
      name: "CI - Copy",
      isDefault: false,
      branchTemplate: "ci/{key}",
      baseBranch: "main",
      nodes: expect.arrayContaining([
        expect.objectContaining({
          node_key: "check",
          node_type: "script",
          label: "Check",
          command: "pnpm check",
        }),
      ]),
      edges: [
        {
          source_node_key: "start",
          event: "completed",
          target_node_key: "check",
        },
        {
          source_node_key: "check",
          event: "completed",
          target_node_key: "end",
        },
      ],
      loopGroups: [],
    });
  });
});
