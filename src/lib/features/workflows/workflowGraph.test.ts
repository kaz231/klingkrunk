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
  buildNodeEventMenuItems,
  buildWorkflowGraph,
  createLoopGroupFromNodeInForm,
  edgeCanvasId,
  getAddableOptionsForTarget,
  getEligibleLoopGroupCandidateKeys,
  getSelectedNodeTitle,
  isNodeEligibleForLoopGroup,
  loopGroupCanvasId,
  nodeCanvasId,
  planEdgeRemoval,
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
    // Horizontal left-to-right layout inside loop groups
    expect(fixNode.position.x).toBeGreaterThan(
      testNode.position.x + testNode.width,
    );
    expect(fixNode.position.y).toBe(testNode.position.y);
    expect(container.width).toBeGreaterThan(fixNode.position.x + fixNode.width);
    expect(container.height).toBeGreaterThan(
      fixNode.position.y + fixNode.height,
    );

    const internalForwardEdge = graph.edges.find(
      (e) => e.id === edgeCanvasId(12),
    );
    expect(internalForwardEdge?.sourceHandle).toBe(WORKFLOW_HANDLE.RIGHT);
    expect(internalForwardEdge?.targetHandle).toBe(WORKFLOW_HANDLE.LEFT);

    const loopBackEdge = graph.edges.find((e) => e.id === edgeCanvasId(13));
    expect(loopBackEdge?.data?.isLoopBack).toBe(true);
    expect(loopBackEdge?.sourceHandle).toBe(WORKFLOW_HANDLE.RIGHT);
    expect(loopBackEdge?.targetHandle).toBe(WORKFLOW_HANDLE.LEFT);
    expect(loopBackEdge?.data?.loopBackClearance).toBeGreaterThan(0);

    const exitEdge = graph.edges.find((e) => e.id === edgeCanvasId(11));
    expect(exitEdge?.data?.isExit).toBe(true);
    expect(exitEdge?.data?.isLoopBack).toBe(false);
    expect(exitEdge?.sourceHandle).toBe(WORKFLOW_HANDLE.BOTTOM);
    expect(exitEdge?.targetHandle).toBe(WORKFLOW_HANDLE.TOP);
  });

  it("arranges branched loop group members left-to-right and distributes outgoing/incoming edges", () => {
    const form: WorkflowFormState = {
      name: "Distributed & Branched Loop",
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
          label: "Test",
          loopGroupKey: "loop_1",
          step: makeScriptStep("Test", "pnpm test", { localKey: 2 }),
        },
        {
          localKey: 3,
          nodeKey: "fix_lint",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
          label: "Fix Lint",
          loopGroupKey: "loop_1",
          step: makeScriptStep("Fix Lint", "pnpm lint --fix", { localKey: 3 }),
        },
        {
          localKey: 4,
          nodeKey: "fix_types",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
          label: "Fix Types",
          loopGroupKey: "loop_1",
          step: makeScriptStep("Fix Types", "pnpm typecheck", { localKey: 4 }),
        },
        {
          localKey: 5,
          nodeKey: "verify",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
          label: "Verify",
          loopGroupKey: "loop_1",
          step: makeScriptStep("Verify", "pnpm check", { localKey: 5 }),
        },
        {
          localKey: 6,
          nodeKey: "notify_a",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
          label: "Notify A",
          loopGroupKey: null,
          step: makeScriptStep("Notify A", "echo a", { localKey: 6 }),
        },
        {
          localKey: 7,
          nodeKey: "notify_b",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
          label: "Notify B",
          loopGroupKey: null,
          step: makeScriptStep("Notify B", "echo b", { localKey: 7 }),
        },
        {
          localKey: 8,
          nodeKey: "end",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.END,
          label: "Done",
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
        // Internal loop branches: column 0 (test) -> column 1 (fix_lint, fix_types) -> column 2 (verify) -> loop back to test
        {
          localKey: 11,
          sourceNodeKey: "test",
          event: WORKFLOW_NODE_EVENT.FAILED,
          targetNodeKey: "fix_lint",
        },
        {
          localKey: 12,
          sourceNodeKey: "test",
          event: WORKFLOW_NODE_EVENT.FAILED,
          targetNodeKey: "fix_types",
        },
        {
          localKey: 13,
          sourceNodeKey: "fix_lint",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "verify",
        },
        {
          localKey: 14,
          sourceNodeKey: "fix_types",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "verify",
        },
        {
          localKey: 15,
          sourceNodeKey: "verify",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "test",
        },
        // Exit fan-out from test to notify_a, notify_b, and end
        {
          localKey: 16,
          sourceNodeKey: "test",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "notify_a",
        },
        {
          localKey: 17,
          sourceNodeKey: "test",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "notify_b",
        },
        {
          localKey: 18,
          sourceNodeKey: "notify_a",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "end",
        },
        {
          localKey: 19,
          sourceNodeKey: "notify_b",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "end",
        },
        // Parallel edges from notify_b -> end (completed & failed)
        {
          localKey: 20,
          sourceNodeKey: "notify_b",
          event: WORKFLOW_NODE_EVENT.FAILED,
          targetNodeKey: "end",
        },
      ],
      loopGroups: [
        {
          localKey: 30,
          groupKey: "loop_1",
          label: "Multi-Column Loop",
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

    const nodeById = Object.fromEntries(graph.nodes.map((n) => [n.id, n]));
    const testNode = nodeById[nodeCanvasId("test")];
    const fixLintNode = nodeById[nodeCanvasId("fix_lint")];
    const fixTypesNode = nodeById[nodeCanvasId("fix_types")];
    const verifyNode = nodeById[nodeCanvasId("verify")];

    // Columns progress strictly left-to-right; parallel nodes in column 1 stack vertically
    expect(fixLintNode.position.x).toBeGreaterThan(
      testNode.position.x + testNode.width,
    );
    expect(fixLintNode.position.x).toBe(fixTypesNode.position.x);
    expect(fixTypesNode.position.y).toBeGreaterThan(
      fixLintNode.position.y + fixLintNode.height,
    );
    expect(verifyNode.position.x).toBeGreaterThan(
      fixLintNode.position.x + fixLintNode.width,
    );

    // Horizontal outgoing edges on `test.right` distribute along Y
    const testRightEdges = graph.edges.filter(
      (e) =>
        e.data?.sourceNodeKey === "test" &&
        e.sourceHandle === WORKFLOW_HANDLE.RIGHT,
    );
    expect(testRightEdges).toHaveLength(2);
    expect(new Set(testRightEdges.map((e) => e.data?.sourceOffset)).size).toBe(
      2,
    );

    // Outgoing fan-out edges on `test.bottom` distribute along X with distinct stepPosition
    const testBottomEdges = graph.edges.filter(
      (e) =>
        e.data?.sourceNodeKey === "test" &&
        e.sourceHandle === WORKFLOW_HANDLE.BOTTOM,
    );
    expect(testBottomEdges).toHaveLength(2);
    expect(new Set(testBottomEdges.map((e) => e.data?.sourceOffset)).size).toBe(
      2,
    );
    expect(new Set(testBottomEdges.map((e) => e.data?.stepPosition)).size).toBe(
      2,
    );

    // Incoming edges on `end.top` distribute across distinct target slots & offsets
    const endIncoming = graph.edges.filter(
      (e) => e.data?.targetNodeKey === "end",
    );
    expect(endIncoming).toHaveLength(3);
    expect(new Set(endIncoming.map((e) => e.data?.targetOffset)).size).toBe(3);

    // Parallel edges between notify_b and end have staggered labelOffsetY
    const parallelToEnd = graph.edges.filter(
      (e) =>
        e.data?.sourceNodeKey === "notify_b" && e.data?.targetNodeKey === "end",
    );
    expect(parallelToEnd).toHaveLength(2);
    expect(new Set(parallelToEnd.map((e) => e.data?.labelOffsetY)).size).toBe(
      2,
    );
  });

  it("allows adding a branch step without auto-connecting it to an end node", () => {
    const form = createFormState(null, 0, baseContext);
    // Insert step_1 on start -> end
    const inserted = applyAddOption({
      form,
      sourceNodeKey: "start",
      event: WORKFLOW_NODE_EVENT.COMPLETED,
      option: { kind: "step", stepType: "ai_agent" },
      branchMode: ADD_BRANCH_MODE.INSERT,
      context: baseContext,
    });
    const nextForm = { ...form, ...inserted };

    // Add a branch on code_modified without specifying autoConnectEnd
    const branched = applyAddOption({
      form: nextForm,
      sourceNodeKey: "step_1",
      event: WORKFLOW_NODE_EVENT.CODE_MODIFIED,
      option: { kind: "step", stepType: "script" },
      branchMode: ADD_BRANCH_MODE.PARALLEL,
      context: baseContext,
    });
    expect(branched.edges.filter((e) => e.sourceNodeKey === "step_2")).toEqual(
      [],
    );
    expect(
      branched.edges.some(
        (e) =>
          e.sourceNodeKey === "step_1" &&
          e.event === WORKFLOW_NODE_EVENT.CODE_MODIFIED &&
          e.targetNodeKey === "step_2",
      ),
    ).toBe(true);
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

    // 4. Create loop group from step_2: step_1 has paths to end/end_1 outside {step_2}, so addition is blocked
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

    const blockedToggle = setNodeLoopGroupMembershipInForm(
      form,
      gk,
      "step_1",
      true,
    );
    expect(
      blockedToggle.nodes.find((n) => n.nodeKey === "step_1")?.loopGroupKey,
    ).toBeNull();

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
    form = {
      ...form,
      ...removeEdgeFromForm(form, addedEdge.localKey),
    };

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

  it("removes an edge and its unshared downstream chain while retaining shared downstream nodes", () => {
    const form = createFormState(null, 0, baseContext);
    const makeStep = (localKey: number, label: string) =>
      makeScriptStep(label, `echo ${label}`, { localKey });

    form.nodes = [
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
        nodeKey: "step_root",
        nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
        label: "Root",
        loopGroupKey: null,
        step: makeStep(2, "Root"),
      },
      {
        localKey: 3,
        nodeKey: "step_unshared_1",
        nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
        label: "Unshared 1",
        loopGroupKey: null,
        step: makeStep(3, "Unshared 1"),
      },
      {
        localKey: 4,
        nodeKey: "step_unshared_2",
        nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
        label: "Unshared 2",
        loopGroupKey: null,
        step: makeStep(4, "Unshared 2"),
      },
      {
        localKey: 5,
        nodeKey: "step_shared",
        nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
        label: "Shared",
        loopGroupKey: null,
        step: makeStep(5, "Shared"),
      },
      {
        localKey: 6,
        nodeKey: "end_shared",
        nodeType: WORKFLOW_GRAPH_NODE_TYPE.END,
        label: "Done",
        loopGroupKey: null,
        step: null,
      },
      {
        localKey: 7,
        nodeKey: "end_unshared",
        nodeType: WORKFLOW_GRAPH_NODE_TYPE.END,
        label: "Aborted",
        loopGroupKey: null,
        step: null,
      },
    ];
    form.edges = [
      {
        localKey: 10,
        sourceNodeKey: "start",
        event: WORKFLOW_NODE_EVENT.COMPLETED,
        targetNodeKey: "step_root",
      },
      {
        localKey: 11,
        sourceNodeKey: "step_root",
        event: WORKFLOW_NODE_EVENT.COMPLETED,
        targetNodeKey: "step_shared",
      },
      {
        localKey: 12,
        sourceNodeKey: "step_root",
        event: WORKFLOW_NODE_EVENT.FAILED,
        targetNodeKey: "step_unshared_1",
      },
      {
        localKey: 13,
        sourceNodeKey: "step_unshared_1",
        event: WORKFLOW_NODE_EVENT.COMPLETED,
        targetNodeKey: "step_unshared_2",
      },
      {
        localKey: 14,
        sourceNodeKey: "step_unshared_2",
        event: WORKFLOW_NODE_EVENT.COMPLETED,
        targetNodeKey: "step_shared",
      },
      {
        localKey: 15,
        sourceNodeKey: "step_unshared_1",
        event: WORKFLOW_NODE_EVENT.FAILED,
        targetNodeKey: "end_unshared",
      },
      {
        localKey: 16,
        sourceNodeKey: "step_shared",
        event: WORKFLOW_NODE_EVENT.COMPLETED,
        targetNodeKey: "end_shared",
      },
    ];

    const plan = planEdgeRemoval(form, 12);
    expect(plan.edge?.localKey).toBe(12);
    expect(plan.removedNodes.map((n) => n.nodeKey)).toEqual([
      "step_unshared_1",
      "step_unshared_2",
      "end_unshared",
    ]);

    const next = removeEdgeFromForm(form, 12);
    expect(next.nodes.map((n) => n.nodeKey)).toEqual([
      "start",
      "step_root",
      "step_shared",
      "end_shared",
    ]);
    expect(next.edges.map((e) => e.localKey)).toEqual([10, 11, 16]);
  });

  it("removes disconnected downstream cycles and empty loop groups while retaining nodes reachable by remaining paths", () => {
    const form = createFormState(null, 0, baseContext);
    form.nodes = [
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
        nodeKey: "step_entry",
        nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
        label: "Entry",
        loopGroupKey: null,
        step: makeScriptStep("Entry", "echo 1", { localKey: 2 }),
      },
      {
        localKey: 3,
        nodeKey: "step_loop_a",
        nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
        label: "Loop A",
        loopGroupKey: "loop_1",
        step: makeScriptStep("Loop A", "echo a", { localKey: 3 }),
      },
      {
        localKey: 4,
        nodeKey: "step_loop_b",
        nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
        label: "Loop B",
        loopGroupKey: "loop_1",
        step: makeScriptStep("Loop B", "echo b", { localKey: 4 }),
      },
      {
        localKey: 5,
        nodeKey: "end",
        nodeType: WORKFLOW_GRAPH_NODE_TYPE.END,
        label: "Done",
        loopGroupKey: null,
        step: null,
      },
    ];
    form.edges = [
      {
        localKey: 10,
        sourceNodeKey: "start",
        event: WORKFLOW_NODE_EVENT.COMPLETED,
        targetNodeKey: "step_entry",
      },
      {
        localKey: 11,
        sourceNodeKey: "step_entry",
        event: WORKFLOW_NODE_EVENT.COMPLETED,
        targetNodeKey: "end",
      },
      {
        localKey: 12,
        sourceNodeKey: "step_entry",
        event: WORKFLOW_NODE_EVENT.FAILED,
        targetNodeKey: "step_loop_a",
      },
      {
        localKey: 13,
        sourceNodeKey: "step_loop_a",
        event: WORKFLOW_NODE_EVENT.FAILED,
        targetNodeKey: "step_loop_b",
      },
      {
        localKey: 14,
        sourceNodeKey: "step_loop_b",
        event: WORKFLOW_NODE_EVENT.COMPLETED,
        targetNodeKey: "step_loop_a",
      },
      {
        localKey: 15,
        sourceNodeKey: "step_loop_a",
        event: WORKFLOW_NODE_EVENT.COMPLETED,
        targetNodeKey: "end",
      },
    ];
    form.loopGroups = [
      {
        localKey: 20,
        groupKey: "loop_1",
        label: "Retry Loop",
        iterationLimit: 3,
        entryNodeKey: "step_loop_a",
      },
    ];

    // Deleting the loop-back edge keeps both loop nodes because they are still reachable from start
    const afterLoopBackRemoval = removeEdgeFromForm(form, 14);
    expect(afterLoopBackRemoval.nodes.map((n) => n.nodeKey)).toEqual([
      "start",
      "step_entry",
      "step_loop_a",
      "step_loop_b",
      "end",
    ]);
    expect(afterLoopBackRemoval.edges.map((e) => e.localKey)).toEqual([
      10, 11, 12, 13, 15,
    ]);
    expect(afterLoopBackRemoval.loopGroups).toHaveLength(1);

    // Deleting the entry edge to the loop removes the unreachable cycle & empty loop group while keeping shared end
    const afterBranchRemoval = removeEdgeFromForm(form, 12);
    expect(afterBranchRemoval.nodes.map((n) => n.nodeKey)).toEqual([
      "start",
      "step_entry",
      "end",
    ]);
    expect(afterBranchRemoval.edges.map((e) => e.localKey)).toEqual([10, 11]);
    expect(afterBranchRemoval.loopGroups).toEqual([]);
  });

  it("builds friendly event menu items filtered by allowed outgoing events for each node type", () => {
    const selected: string[] = [];
    const startItems = buildNodeEventMenuItems(
      WORKFLOW_GRAPH_NODE_TYPE.START,
      (ev) => selected.push(ev),
    );
    expect(startItems.map((i) => ("label" in i ? i.label : ""))).toEqual([
      "Completed",
    ]);

    const prItems = buildNodeEventMenuItems(
      WORKFLOW_GRAPH_NODE_TYPE.CREATE_PULL_REQUEST,
      (ev) => selected.push(ev),
    );
    expect(prItems.map((i) => ("label" in i ? i.label : ""))).toEqual([
      "Completed",
      "Failed",
      "PR Review Assigned",
      "PR Merged",
      "PR Conflict",
      "PR Action Failed",
    ]);
    const mergedItem = prItems.find((i) => i.id === WORKFLOW_NODE_EVENT.MERGED);
    expect(mergedItem && "onSelect" in mergedItem).toBe(true);
    if (mergedItem && "onSelect" in mergedItem) {
      mergedItem.onSelect?.(mergedItem);
    }
    expect(selected).toEqual([WORKFLOW_NODE_EVENT.MERGED]);
  });

  it("limits loop group candidate additions to adjacent nodes outside end paths (O -> A -> B -> C -> End, B -> D, A -> E)", () => {
    const step = (localKey: number, label: string) =>
      makeScriptStep(label, `echo ${label}`, { localKey });

    const makeExampleForm = (memberKeys: string[]): WorkflowFormState => {
      const memberSet = new Set(memberKeys);
      return {
        name: "Eligibility Example",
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
          ...["O", "A", "B", "C", "D", "E"].map((key, idx) => ({
            localKey: idx + 2,
            nodeKey: key,
            nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
            label: key,
            loopGroupKey: memberSet.has(key) ? "loop_1" : null,
            step: step(idx + 2, key),
          })),
          {
            localKey: 20,
            nodeKey: "End",
            nodeType: WORKFLOW_GRAPH_NODE_TYPE.END,
            label: "End",
            loopGroupKey: null,
            step: null,
          },
        ],
        edges: [
          {
            localKey: 100,
            sourceNodeKey: "start",
            event: WORKFLOW_NODE_EVENT.COMPLETED,
            targetNodeKey: "O",
          },
          {
            localKey: 101,
            sourceNodeKey: "O",
            event: WORKFLOW_NODE_EVENT.COMPLETED,
            targetNodeKey: "A",
          },
          {
            localKey: 102,
            sourceNodeKey: "A",
            event: WORKFLOW_NODE_EVENT.COMPLETED,
            targetNodeKey: "B",
          },
          {
            localKey: 103,
            sourceNodeKey: "B",
            event: WORKFLOW_NODE_EVENT.COMPLETED,
            targetNodeKey: "C",
          },
          {
            localKey: 104,
            sourceNodeKey: "C",
            event: WORKFLOW_NODE_EVENT.COMPLETED,
            targetNodeKey: "End",
          },
          {
            localKey: 105,
            sourceNodeKey: "B",
            event: WORKFLOW_NODE_EVENT.FAILED,
            targetNodeKey: "D",
          },
          {
            localKey: 106,
            sourceNodeKey: "A",
            event: WORKFLOW_NODE_EVENT.FAILED,
            targetNodeKey: "E",
          },
        ],
        loopGroups: [
          {
            localKey: 200,
            groupKey: "loop_1",
            label: "Loop 1",
            iterationLimit: 3,
            entryNodeKey: memberKeys[0] ?? "",
          },
        ],
      };
    };

    // With A in the group: O (incoming, path to End goes through A) and E (outgoing, no path to End)
    // are allowed; B (path B -> C -> End), C (non-adjacent + path to End), and D (non-adjacent) are excluded.
    let form = makeExampleForm(["A"]);
    expect(
      [...getEligibleLoopGroupCandidateKeys(form, "loop_1")].sort(),
    ).toEqual(["E", "O"]);
    expect(isNodeEligibleForLoopGroup(form, "loop_1", "A")).toBe(true);
    expect(isNodeEligibleForLoopGroup(form, "loop_1", "O")).toBe(true);
    expect(isNodeEligibleForLoopGroup(form, "loop_1", "E")).toBe(true);
    expect(isNodeEligibleForLoopGroup(form, "loop_1", "B")).toBe(false);
    expect(isNodeEligibleForLoopGroup(form, "loop_1", "C")).toBe(false);
    expect(isNodeEligibleForLoopGroup(form, "loop_1", "D")).toBe(false);
    expect(isNodeEligibleForLoopGroup(form, "loop_1", "start")).toBe(false);
    expect(isNodeEligibleForLoopGroup(form, "loop_1", "End")).toBe(false);

    // setNodeLoopGroupMembershipInForm blocks B, C, D and allows O and E
    for (const blockedKey of ["B", "C", "D"]) {
      const blocked = setNodeLoopGroupMembershipInForm(
        form,
        "loop_1",
        blockedKey,
        true,
      );
      expect(
        blocked.nodes.find((n) => n.nodeKey === blockedKey)?.loopGroupKey,
      ).toBeNull();
    }
    form = {
      ...form,
      ...setNodeLoopGroupMembershipInForm(form, "loop_1", "O", true),
    };
    expect(form.nodes.find((n) => n.nodeKey === "O")?.loopGroupKey).toBe(
      "loop_1",
    );
    form = {
      ...form,
      ...setNodeLoopGroupMembershipInForm(form, "loop_1", "E", true),
    };
    expect(form.nodes.find((n) => n.nodeKey === "E")?.loopGroupKey).toBe(
      "loop_1",
    );

    // Removing all members leaves an empty group where any ungrouped step node can seed
    for (const key of ["O", "A", "E"]) {
      form = {
        ...form,
        ...setNodeLoopGroupMembershipInForm(form, "loop_1", key, false),
      };
    }
    expect(
      [...getEligibleLoopGroupCandidateKeys(form, "loop_1")].sort(),
    ).toEqual(["A", "B", "C", "D", "E", "O"]);
  });

  it("excludes nodes in other loop groups and nodes reaching End via external cycles or direct edges", () => {
    const step = (localKey: number, label: string) =>
      makeScriptStep(label, `echo ${label}`, { localKey });

    const form: WorkflowFormState = {
      name: "Edge Cases",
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
          nodeKey: "entry",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
          label: "Entry",
          loopGroupKey: "loop_1",
          step: step(2, "Entry"),
        },
        {
          localKey: 3,
          nodeKey: "leaf_1",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
          label: "Leaf 1",
          loopGroupKey: null,
          step: step(3, "Leaf 1"),
        },
        {
          localKey: 4,
          nodeKey: "leaf_2",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
          label: "Leaf 2",
          loopGroupKey: null,
          step: step(4, "Leaf 2"),
        },
        {
          localKey: 5,
          nodeKey: "other_member",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
          label: "Other",
          loopGroupKey: "loop_2",
          step: step(5, "Other"),
        },
        {
          localKey: 6,
          nodeKey: "direct_end_branch",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
          label: "Direct End",
          loopGroupKey: null,
          step: step(6, "Direct End"),
        },
        {
          localKey: 7,
          nodeKey: "cycle_to_end",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
          label: "Cycle End",
          loopGroupKey: null,
          step: step(7, "Cycle End"),
        },
        {
          localKey: 8,
          nodeKey: "end",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.END,
          label: "End",
          loopGroupKey: null,
          step: null,
        },
      ],
      edges: [
        {
          localKey: 10,
          sourceNodeKey: "start",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "entry",
        },
        {
          localKey: 11,
          sourceNodeKey: "entry",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "end",
        },
        {
          localKey: 12,
          sourceNodeKey: "entry",
          event: WORKFLOW_NODE_EVENT.FAILED,
          targetNodeKey: "leaf_1",
        },
        {
          localKey: 13,
          sourceNodeKey: "leaf_1",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "leaf_2",
        },
        {
          localKey: 14,
          sourceNodeKey: "entry",
          event: WORKFLOW_NODE_EVENT.FAILED,
          targetNodeKey: "other_member",
        },
        {
          localKey: 15,
          sourceNodeKey: "entry",
          event: WORKFLOW_NODE_EVENT.FAILED,
          targetNodeKey: "direct_end_branch",
        },
        {
          localKey: 16,
          sourceNodeKey: "direct_end_branch",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "end",
        },
        {
          localKey: 17,
          sourceNodeKey: "direct_end_branch",
          event: WORKFLOW_NODE_EVENT.FAILED,
          targetNodeKey: "entry",
        },
        {
          localKey: 18,
          sourceNodeKey: "entry",
          event: WORKFLOW_NODE_EVENT.FAILED,
          targetNodeKey: "cycle_to_end",
        },
        {
          localKey: 19,
          sourceNodeKey: "cycle_to_end",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "direct_end_branch",
        },
      ],
      loopGroups: [
        {
          localKey: 20,
          groupKey: "loop_1",
          label: "Loop 1",
          iterationLimit: 3,
          entryNodeKey: "entry",
        },
        {
          localKey: 21,
          groupKey: "loop_2",
          label: "Loop 2",
          iterationLimit: 2,
          entryNodeKey: "other_member",
        },
      ],
    };

    // Initially only leaf_1 is adjacent without an end path or another loop group
    expect([...getEligibleLoopGroupCandidateKeys(form, "loop_1")]).toEqual([
      "leaf_1",
    ]);

    // After adding leaf_1, leaf_2 becomes adjacent and eligible
    const nextForm: WorkflowFormState = {
      ...form,
      ...setNodeLoopGroupMembershipInForm(form, "loop_1", "leaf_1", true),
    };
    expect([...getEligibleLoopGroupCandidateKeys(nextForm, "loop_1")]).toEqual([
      "leaf_2",
    ]);
  });
});
