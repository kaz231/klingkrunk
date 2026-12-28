import { describe, expect, it } from "vitest";
import { ISSUE_HOSTING } from "$lib/shared/utils/issueHosting.js";
import {
  createFormState,
  makeAiAgentStep,
  makeCreatePrStep,
  makeIssueUpdateStep,
  makeScriptStep,
  makeSlackNotificationStep,
} from "./stepSchema.js";
import {
  WORKFLOW_GRAPH_NODE_TYPE,
  WORKFLOW_NODE_EVENT,
  type WorkflowFormState,
  type WorkflowProjectLike,
  type WorkflowStepContext,
} from "./types.js";
import {
  ADD_BRANCH_MODE,
  addEdgeToForm,
  applyAddOption,
  buildWorkflowGraph,
  createLoopGroupFromNodeInForm,
  edgeCanvasId,
  getAddableOptionsForTarget,
  getSelectedNodeTitle,
  loopGroupCanvasId,
  nodeCanvasId,
  removeEdgeFromForm,
  removeLoopGroupFromForm,
  removeNodeFromForm,
  resolveSelectedNode,
  SELECTED_NODE_KIND,
  setNodeLoopGroupMembershipInForm,
  updateEdgeInForm,
  updateLoopGroupInForm,
  updateNodeMetaInForm,
  updateNodeStepInForm,
  WORKFLOW_HANDLE,
  WORKFLOW_NODE_TYPE,
} from "./workflowGraph.js";

const baseContext: WorkflowStepContext = {
  detectedAgents: [{ id: "claude", name: "Claude Code" }],
  llmModels: [
    {
      id: "qwen3-4b-instruct-2507",
      name: "Qwen 3",
      description: "",
      filename: "",
      expectedSizeBytes: 0,
      sha256: "",
      status: "installed",
      installedBytes: 0,
      downloadedBytes: 0,
      totalBytes: 0,
      localPath: "",
    },
  ],
  prTemplates: [{ name: "Default", relative_path: ".github/PR.md" }],
  remoteBranches: ["main", "develop"],
};

const baseProject: WorkflowProjectLike = {
  id: 1,
  name: "KlingKrunk",
  issue_source: ISSUE_HOSTING.JIRA,
  github_connector_id: "gh-1",
};

describe("workflowGraph", () => {
  it("builds minimal graph with input task start node and end node", () => {
    const form = createFormState(null, 0, baseContext);
    const graph = buildWorkflowGraph({
      form,
      project: baseProject,
      context: baseContext,
    });

    expect(graph.nodes.map((n) => n.type)).toEqual([
      WORKFLOW_NODE_TYPE.START,
      WORKFLOW_NODE_TYPE.END,
    ]);
    expect(graph.nodes[0].id).toBe(nodeCanvasId("start"));
    expect(graph.nodes[1].id).toBe(nodeCanvasId("end"));
    expect(graph.edges).toHaveLength(1);
    expect(graph.edges[0].data).toMatchObject({
      sourceNodeKey: "start",
      event: WORKFLOW_NODE_EVENT.COMPLETED,
      targetNodeKey: "end",
      isValid: true,
    });
  });

  it("lays out multi-branch workflows with multiple branches on one event and multiple end nodes", () => {
    const form: WorkflowFormState = {
      name: "Multi-Branch",
      isDefault: true,
      branchTemplate: "feat/{key}",
      baseBranch: "main",
      nodes: [
        {
          localKey: 1,
          nodeKey: "start",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.START,
          label: "Input Task",
          loopGroupKey: null,
          step: null,
        },
        {
          localKey: 2,
          nodeKey: "implement",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.AI_AGENT,
          label: "Implement",
          loopGroupKey: null,
          step: makeAiAgentStep(
            "Implement",
            { agent: "claude", prompt: "Implement" },
            { localKey: 2 },
          ),
        },
        {
          localKey: 3,
          nodeKey: "pr",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.CREATE_PULL_REQUEST,
          label: "Open PR",
          loopGroupKey: null,
          step: makeCreatePrStep("Open PR", null, {
            ...baseContext,
            localKey: 3,
          }),
        },
        {
          localKey: 4,
          nodeKey: "notify_merged",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.SLACK_NOTIFICATION,
          label: "Notify Slack",
          loopGroupKey: null,
          step: makeSlackNotificationStep(
            "Notify Slack",
            { channel_id: "C123", message_template: "Merged" },
            { localKey: 4 },
          ),
        },
        {
          localKey: 5,
          nodeKey: "mark_done",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.ISSUE_UPDATE,
          label: "Mark Done",
          loopGroupKey: null,
          step: makeIssueUpdateStep(
            "Mark Done",
            { status: "Done" },
            { localKey: 5 },
          ),
        },
        {
          localKey: 6,
          nodeKey: "end_done",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.END,
          label: "Done",
          loopGroupKey: null,
          step: null,
        },
        {
          localKey: 7,
          nodeKey: "end_no_changes",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.END,
          label: "No Changes",
          loopGroupKey: null,
          step: null,
        },
      ],
      edges: [
        {
          localKey: 10,
          sourceNodeKey: "start",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "implement",
        },
        {
          localKey: 11,
          sourceNodeKey: "implement",
          event: WORKFLOW_NODE_EVENT.CODE_MODIFIED,
          targetNodeKey: "pr",
        },
        {
          localKey: 12,
          sourceNodeKey: "implement",
          event: WORKFLOW_NODE_EVENT.NOT_MODIFIED,
          targetNodeKey: "end_no_changes",
        },
        {
          localKey: 13,
          sourceNodeKey: "pr",
          event: WORKFLOW_NODE_EVENT.MERGED,
          targetNodeKey: "notify_merged",
        },
        {
          localKey: 14,
          sourceNodeKey: "pr",
          event: WORKFLOW_NODE_EVENT.MERGED,
          targetNodeKey: "mark_done",
        },
        {
          localKey: 15,
          sourceNodeKey: "notify_merged",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "end_done",
        },
        {
          localKey: 16,
          sourceNodeKey: "mark_done",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "end_done",
        },
      ],
      loopGroups: [],
    };

    const graph = buildWorkflowGraph({
      form,
      project: baseProject,
      context: baseContext,
    });

    const byId = Object.fromEntries(graph.nodes.map((n) => [n.id, n]));
    expect(byId[nodeCanvasId("end_done")].type).toBe(WORKFLOW_NODE_TYPE.END);
    expect(byId[nodeCanvasId("end_no_changes")].type).toBe(
      WORKFLOW_NODE_TYPE.END,
    );
    // Downstream branches sit below their sources
    expect(byId[nodeCanvasId("implement")].position.y).toBeGreaterThan(
      byId[nodeCanvasId("start")].position.y,
    );
    expect(byId[nodeCanvasId("pr")].position.y).toBeGreaterThan(
      byId[nodeCanvasId("implement")].position.y,
    );
    // Parallel branches from pr --merged--> sit side by side without overlapping
    const notifyNode = byId[nodeCanvasId("notify_merged")];
    const markDoneNode = byId[nodeCanvasId("mark_done")];
    expect(notifyNode.position.y).toBe(markDoneNode.position.y);
    expect(
      Math.abs(notifyNode.position.x - markDoneNode.position.x),
    ).toBeGreaterThanOrEqual(notifyNode.width);

    const mergedEdges = graph.edges.filter(
      (e) => e.data?.event === WORKFLOW_NODE_EVENT.MERGED,
    );
    expect(mergedEdges).toHaveLength(2);
    expect(mergedEdges.every((e) => e.data?.isValid)).toBe(true);
  });

  it("renders loop group container before member children and tags loop-back and exit edges", () => {
    const form: WorkflowFormState = {
      name: "Loop Graph",
      isDefault: true,
      branchTemplate: "{key}",
      baseBranch: "main",
      nodes: [
        {
          localKey: 1,
          nodeKey: "start",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.START,
          label: "",
          loopGroupKey: null,
          step: null,
        },
        {
          localKey: 2,
          nodeKey: "test",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
          label: "Run Tests",
          loopGroupKey: "retry_loop",
          step: makeScriptStep("Run Tests", "pnpm test", { localKey: 2 }),
        },
        {
          localKey: 3,
          nodeKey: "fix",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.AI_AGENT,
          label: "Fix Tests",
          loopGroupKey: "retry_loop",
          step: makeAiAgentStep(
            "Fix Tests",
            { agent: "claude", prompt: "Fix failures" },
            { localKey: 3 },
          ),
        },
        {
          localKey: 4,
          nodeKey: "end_ok",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.END,
          label: "Done",
          loopGroupKey: null,
          step: null,
        },
        {
          localKey: 5,
          nodeKey: "end_fail",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.END,
          label: "Failed",
          loopGroupKey: null,
          step: null,
        },
      ],
      edges: [
        {
          localKey: 10,
          sourceNodeKey: "start",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "test",
        },
        {
          localKey: 11,
          sourceNodeKey: "test",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "end_ok",
        },
        {
          localKey: 12,
          sourceNodeKey: "test",
          event: WORKFLOW_NODE_EVENT.FAILED,
          targetNodeKey: "fix",
        },
        {
          localKey: 13,
          sourceNodeKey: "fix",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "test",
        },
        {
          localKey: 14,
          sourceNodeKey: "fix",
          event: WORKFLOW_NODE_EVENT.FAILED,
          targetNodeKey: "end_fail",
        },
      ],
      loopGroups: [
        {
          localKey: 20,
          groupKey: "retry_loop",
          label: "Retry Tests",
          iterationLimit: 3,
          entryNodeKey: "test",
        },
      ],
    };

    const graph = buildWorkflowGraph({
      form,
      project: baseProject,
      context: baseContext,
    });

    const containerIdx = graph.nodes.findIndex(
      (n) => n.id === loopGroupCanvasId("retry_loop"),
    );
    const testIdx = graph.nodes.findIndex((n) => n.id === nodeCanvasId("test"));
    const fixIdx = graph.nodes.findIndex((n) => n.id === nodeCanvasId("fix"));

    expect(containerIdx).toBeGreaterThanOrEqual(0);
    // Parent container must precede child nodes for @xyflow/svelte parentId
    expect(containerIdx).toBeLessThan(testIdx);
    expect(containerIdx).toBeLessThan(fixIdx);

    const container = graph.nodes[containerIdx];
    const testNode = graph.nodes[testIdx];
    const fixNode = graph.nodes[fixIdx];
    expect(testNode.parentId).toBe(container.id);
    expect(fixNode.parentId).toBe(container.id);
    expect(container.width).toBeGreaterThan(testNode.width);
    expect(container.height).toBeGreaterThan(
      fixNode.position.y + fixNode.height,
    );

    const loopBackEdge = graph.edges.find((e) => e.id === edgeCanvasId(13));
    expect(loopBackEdge?.data?.isLoopBack).toBe(true);
    expect(loopBackEdge?.sourceHandle).toBe(WORKFLOW_HANDLE.RIGHT);
    expect(loopBackEdge?.targetHandle).toBe(WORKFLOW_HANDLE.RIGHT);

    const exitEdge = graph.edges.find((e) => e.id === edgeCanvasId(11));
    expect(exitEdge?.data?.isExit).toBe(true);
    expect(exitEdge?.data?.isLoopBack).toBe(false);
  });

  it("supports event-based add options, parallel branching, loop group CRUD, and selection resolution", () => {
    let form = createFormState(null, 0, baseContext);

    // 1. From start, only 'completed' event is allowed; inserting script replaces start -> end with start -> step_1 -> end
    const startOpts = getAddableOptionsForTarget({
      target: { sourceNodeKey: "start" },
      form,
      project: baseProject,
      context: baseContext,
    });
    expect(startOpts.allowedEvents.map((e) => e.event)).toEqual([
      WORKFLOW_NODE_EVENT.COMPLETED,
    ]);
    expect(startOpts.allowedEvents[0].hasSingleEndTarget).toBe(true);

    let res = applyAddOption({
      form,
      sourceNodeKey: "start",
      event: WORKFLOW_NODE_EVENT.COMPLETED,
      option: { kind: "step", stepType: "ai_agent" },
      branchMode: ADD_BRANCH_MODE.INSERT,
      context: baseContext,
    });
    form = { ...form, ...res };
    expect(form.nodes.map((n) => n.nodeKey)).toEqual([
      "start",
      "end",
      "step_1",
    ]);
    expect(form.edges).toHaveLength(2);

    // 2. From AI Agent, all 4 AI events are allowed; attach two parallel branches on code_modified
    const aiOpts = getAddableOptionsForTarget({
      target: { sourceNodeKey: "step_1" },
      form,
      project: baseProject,
      context: baseContext,
    });
    expect(aiOpts.allowedEvents.map((e) => e.event)).toEqual([
      WORKFLOW_NODE_EVENT.COMPLETED,
      WORKFLOW_NODE_EVENT.FAILED,
      WORKFLOW_NODE_EVENT.CODE_MODIFIED,
      WORKFLOW_NODE_EVENT.NOT_MODIFIED,
    ]);

    res = applyAddOption({
      form,
      sourceNodeKey: "step_1",
      event: WORKFLOW_NODE_EVENT.CODE_MODIFIED,
      option: { kind: "step", stepType: "script" },
      branchMode: ADD_BRANCH_MODE.PARALLEL,
      context: baseContext,
    });
    form = { ...form, ...res };

    res = applyAddOption({
      form,
      sourceNodeKey: "step_1",
      event: WORKFLOW_NODE_EVENT.CODE_MODIFIED,
      option: { kind: "step", stepType: "slack_notification" },
      branchMode: ADD_BRANCH_MODE.PARALLEL,
      context: baseContext,
    });
    form = { ...form, ...res };
    expect(
      form.edges.filter(
        (e) =>
          e.sourceNodeKey === "step_1" &&
          e.event === WORKFLOW_NODE_EVENT.CODE_MODIFIED,
      ),
    ).toHaveLength(2);

    // 3. Add a new End node on not_modified
    res = applyAddOption({
      form,
      sourceNodeKey: "step_1",
      event: WORKFLOW_NODE_EVENT.NOT_MODIFIED,
      option: { kind: "end", label: "No Changes" },
      context: baseContext,
    });
    form = { ...form, ...res };
    expect(
      form.nodes.filter((n) => n.nodeType === WORKFLOW_GRAPH_NODE_TYPE.END),
    ).toHaveLength(2);

    // 4. Create loop group from step_2, add step_1 or another node, update limit, remove loop group
    const createdLoop = createLoopGroupFromNodeInForm(
      form,
      "step_2",
      "Retry",
      4,
    );
    form = {
      ...form,
      nodes: createdLoop.nodes,
      loopGroups: createdLoop.loopGroups,
    };
    const gk = createdLoop.createdGroup.groupKey;
    expect(form.nodes.find((n) => n.nodeKey === "step_2")?.loopGroupKey).toBe(
      gk,
    );

    form.loopGroups = updateLoopGroupInForm(form, gk, { iterationLimit: 5 });
    expect(form.loopGroups[0].iterationLimit).toBe(5);

    const toggled = setNodeLoopGroupMembershipInForm(form, gk, "step_1", true);
    form = { ...form, ...toggled };
    expect(form.nodes.find((n) => n.nodeKey === "step_1")?.loopGroupKey).toBe(
      gk,
    );

    // Wire loop-back edge via addEdgeToForm / updateEdgeInForm / removeEdgeFromForm
    form.edges = addEdgeToForm(
      form,
      "step_2",
      WORKFLOW_NODE_EVENT.FAILED,
      "step_2",
    );
    const addedEdge = form.edges[form.edges.length - 1];
    form.edges = updateEdgeInForm(form, addedEdge.localKey, {
      targetNodeKey: "end",
    });
    expect(
      form.edges.find((e) => e.localKey === addedEdge.localKey)?.targetNodeKey,
    ).toBe("end");
    form.edges = removeEdgeFromForm(form, addedEdge.localKey);

    // Selection resolution & titles
    const selLoop = resolveSelectedNode(form, loopGroupCanvasId(gk));
    expect(selLoop?.kind).toBe(SELECTED_NODE_KIND.LOOP_GROUP);
    expect(getSelectedNodeTitle(selLoop)).toBe("Retry");

    const selEnd = resolveSelectedNode(form, nodeCanvasId("end_1"));
    expect(selEnd?.kind).toBe(SELECTED_NODE_KIND.END);
    expect(getSelectedNodeTitle(selEnd)).toBe("No Changes");

    form.nodes = updateNodeStepInForm(form, "step_2", {
      command: "pnpm test",
      label: "Run Tests",
    });
    form.nodes = updateNodeMetaInForm(form, "end_1", { label: "Skipped" });
    expect(form.nodes.find((n) => n.nodeKey === "end_1")?.label).toBe(
      "Skipped",
    );

    const removedLoop = removeLoopGroupFromForm(form, gk);
    form = { ...form, ...removedLoop };
    expect(form.loopGroups).toEqual([]);
    expect(form.nodes.every((n) => n.loopGroupKey === null)).toBe(true);

    const afterRemoveNode = removeNodeFromForm(form, "step_3");
    expect(afterRemoveNode.nodes.some((n) => n.nodeKey === "step_3")).toBe(
      false,
    );

    // Removing a middle linear step stitches incoming predecessor to the downstream step
    const middleRemovalForm = createFormState(null);
    const makeScriptStep = (
      localKey: number,
      label: string,
      command: string,
    ) => ({
      localKey,
      stepType: "script" as const,
      label,
      command,
      retryLimit: 3,
      slackNotification: null,
    });
    middleRemovalForm.nodes.push(
      {
        localKey: 101,
        nodeKey: "step_a",
        nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
        label: "A",
        loopGroupKey: null,
        step: makeScriptStep(101, "A", "a"),
      },
      {
        localKey: 102,
        nodeKey: "step_b",
        nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
        label: "B",
        loopGroupKey: null,
        step: makeScriptStep(102, "B", "b"),
      },
      {
        localKey: 103,
        nodeKey: "step_c",
        nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
        label: "C",
        loopGroupKey: null,
        step: makeScriptStep(103, "C", "c"),
      },
    );
    middleRemovalForm.edges = [
      {
        localKey: 201,
        sourceNodeKey: "start",
        event: WORKFLOW_NODE_EVENT.COMPLETED,
        targetNodeKey: "step_a",
      },
      {
        localKey: 202,
        sourceNodeKey: "step_a",
        event: WORKFLOW_NODE_EVENT.COMPLETED,
        targetNodeKey: "step_b",
      },
      {
        localKey: 203,
        sourceNodeKey: "step_b",
        event: WORKFLOW_NODE_EVENT.COMPLETED,
        targetNodeKey: "step_c",
      },
      {
        localKey: 204,
        sourceNodeKey: "step_c",
        event: WORKFLOW_NODE_EVENT.COMPLETED,
        targetNodeKey: "end",
      },
    ];
    const bridged = removeNodeFromForm(middleRemovalForm, "step_b");
    expect(bridged.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          sourceNodeKey: "step_a",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "step_c",
        }),
      ]),
    );
  });
});
