import { describe, expect, it } from "vitest";
import {
  GRAPH_ADD_BRANCH_MODE,
  GRAPH_ADD_OPTION_KIND,
  GRAPH_ELEMENT_KIND,
  GraphService,
} from "$lib/shared/graph";
import { ISSUE_HOSTING } from "$lib/shared/utils/issueHosting.js";
import {
  endNodeHandler,
  loopGroupCanvasId,
  loopGroupNodeHandler,
  nodeCanvasId,
  parseNodeCanvasId,
  startNodeHandler,
  stepNodeHandler,
  WORKFLOW_EDGE_TYPE,
  WORKFLOW_HANDLE,
  WORKFLOW_NODE_TYPE,
  workflowGraphRegistry,
} from "./nodes/index.js";
import { edgeCanvasId, eventEdgeHandler } from "./edges/index.js";
import {
  createFormState,
  makeAiAgentStep,
  makeScriptStep,
} from "./stepSchema.js";
import {
  WORKFLOW_GRAPH_NODE_TYPE,
  WORKFLOW_NODE_EVENT,
  type WorkflowFormState,
  type WorkflowProjectLike,
  type WorkflowStepContext,
} from "./types.js";
import {
  applyWorkflowAddOption,
  buildWorkflowCanvasGraph,
  canCreateWorkflowLoopGroup,
  createWorkflowGraphActionCallbacks,
  createWorkflowGraphService,
  createWorkflowLoopGroup,
  createWorkflowLoopGroupFromCanvas,
  formToGraphInput,
  getWorkflowGraphService,
  getWorkflowSelectionTitle,
  resolveEdgeRemovalPreview,
  syncGraphToForm,
  updateWorkflowStartNode,
} from "./workflowGraphService.js";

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

describe("workflowGraphService", () => {
  it("constructs a GraphService backed by workflowGraphRegistry", () => {
    const workflowGraphService = getWorkflowGraphService();
    expect(workflowGraphService).toBeInstanceOf(GraphService);
    expect(workflowGraphService.getRegistry()).toBe(workflowGraphRegistry);
    expect(workflowGraphService.getNodeTypes()).toEqual(
      workflowGraphRegistry.getNodeTypes(),
    );
    expect(workflowGraphService.getEdgeTypes()).toEqual(
      workflowGraphRegistry.getEdgeTypes(),
    );
    const readOnly = createWorkflowGraphService({ editable: false });
    expect(readOnly.isEditable).toBe(false);
  });

  it("builds minimal canvas graph with start and end nodes via GraphService", () => {
    const form = createFormState(null, 0, baseContext);
    const graph = buildWorkflowCanvasGraph({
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

  it("lays out loop group containers before children and tags loop-back, internal, and exit edges", () => {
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

    const graph = buildWorkflowCanvasGraph({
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
    expect(containerIdx).toBeLessThan(testIdx);
    expect(containerIdx).toBeLessThan(fixIdx);

    const container = graph.nodes[containerIdx];
    const testNode = graph.nodes[testIdx];
    const fixNode = graph.nodes[fixIdx];
    expect(testNode.parentId).toBe(container.id);
    expect(fixNode.parentId).toBe(container.id);
    expect(fixNode.position.x).toBeGreaterThan(
      testNode.position.x + testNode.width,
    );
    expect(fixNode.position.y).toBe(testNode.position.y);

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

  it("distributes parallel edge handle slots, stepPosition, and label offsets", () => {
    const form: WorkflowFormState = {
      name: "Distributed Edges",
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
          nodeKey: "notify_a",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
          label: "Notify A",
          loopGroupKey: null,
          step: makeScriptStep("Notify A", "echo a", { localKey: 2 }),
        },
        {
          localKey: 3,
          nodeKey: "notify_b",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
          label: "Notify B",
          loopGroupKey: null,
          step: makeScriptStep("Notify B", "echo b", { localKey: 3 }),
        },
        {
          localKey: 4,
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
          targetNodeKey: "notify_a",
        },
        {
          localKey: 11,
          sourceNodeKey: "start",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "notify_b",
        },
        {
          localKey: 12,
          sourceNodeKey: "notify_a",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "end",
        },
        {
          localKey: 13,
          sourceNodeKey: "notify_b",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "end",
        },
        {
          localKey: 14,
          sourceNodeKey: "notify_b",
          event: WORKFLOW_NODE_EVENT.FAILED,
          targetNodeKey: "end",
        },
      ],
      loopGroups: [],
    };

    const graph = buildWorkflowCanvasGraph({
      form,
      project: baseProject,
      context: baseContext,
    });

    const endIncoming = graph.edges.filter(
      (e) => e.data?.targetNodeKey === "end",
    );
    expect(endIncoming).toHaveLength(3);
    expect(new Set(endIncoming.map((e) => e.data?.targetOffset)).size).toBe(3);

    const parallelToEnd = graph.edges.filter(
      (e) =>
        e.data?.sourceNodeKey === "notify_b" && e.data?.targetNodeKey === "end",
    );
    expect(parallelToEnd).toHaveLength(2);
    expect(new Set(parallelToEnd.map((e) => e.data?.labelOffsetY)).size).toBe(
      2,
    );
  });

  it("resolves add options, applies insert/parallel/existing mutations, and resolves selections via GraphService", () => {
    let form = createFormState(null, 0, baseContext);
    const handlerCtx = {
      form,
      project: baseProject,
      stepContext: baseContext,
    };

    const workflowGraphService = getWorkflowGraphService();
    // 1. Resolve add options from start
    const startOptsRes = workflowGraphService.resolveAddOptions(
      formToGraphInput(form),
      nodeCanvasId("start"),
      {},
      handlerCtx,
    );
    expect(startOptsRes.ok).toBe(true);
    if (!startOptsRes.ok) return;
    expect(startOptsRes.value.allowedTriggers.map((t) => t.id)).toEqual([
      WORKFLOW_NODE_EVENT.COMPLETED,
    ]);
    expect(startOptsRes.value.allowedTriggers[0].existingEdgeCount).toBe(1);
    expect(
      startOptsRes.value.creatableNodeOptions.some(
        (o) => o.id === "step:ai_agent",
      ),
    ).toBe(true);
    expect(
      startOptsRes.value.creatableNodeOptions.some((o) => o.id === "end"),
    ).toBe(true);

    // 2. Insert AI Agent between start and end
    const insertRes = applyWorkflowAddOption({
      form,
      params: {
        kind: GRAPH_ADD_OPTION_KIND.NEW_NODE,
        sourceNodeId: nodeCanvasId("start"),
        edgeType: WORKFLOW_EDGE_TYPE.EVENT,
        edgeData: {
          localKey: 0,
          sourceNodeKey: "start",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "",
        },
        nodeType: WORKFLOW_NODE_TYPE.STEP,
        nodeData: stepNodeHandler.createDefaultData(handlerCtx, {
          stepType: "ai_agent",
        }),
        branchMode: GRAPH_ADD_BRANCH_MODE.INSERT,
      },
      context: handlerCtx,
    });
    expect(insertRes.ok).toBe(true);
    if (!insertRes.ok) return;
    form = { ...form, ...syncGraphToForm(insertRes.value.graph) };
    expect(form.nodes.map((n) => n.nodeKey)).toEqual([
      "start",
      "end",
      "step_1",
    ]);
    expect(form.edges).toHaveLength(2);
    expect(insertRes.value.selectedElementId).toBe(nodeCanvasId("step_1"));

    // 3. Selection resolution for step, loop group, end, and edge
    const selStep = workflowGraphService.resolveSelection(
      formToGraphInput(form),
      nodeCanvasId("step_1"),
      { ...handlerCtx, form },
    );
    expect(selStep.ok).toBe(true);
    if (!selStep.ok || !selStep.value) return;
    expect(selStep.value.kind).toBe(GRAPH_ELEMENT_KIND.NODE);
    expect(selStep.value.handler).toBe(stepNodeHandler);
    expect(getWorkflowSelectionTitle(selStep.value, handlerCtx)).toBe(
      "AI Agent",
    );

    // 4. Add parallel script step on code_modified and a new End node on not_modified
    const parallelRes = applyWorkflowAddOption({
      form,
      params: {
        kind: GRAPH_ADD_OPTION_KIND.NEW_NODE,
        sourceNodeId: nodeCanvasId("step_1"),
        edgeType: WORKFLOW_EDGE_TYPE.EVENT,
        edgeData: {
          localKey: 0,
          sourceNodeKey: "step_1",
          event: WORKFLOW_NODE_EVENT.CODE_MODIFIED,
          targetNodeKey: "",
        },
        nodeType: WORKFLOW_NODE_TYPE.STEP,
        nodeData: stepNodeHandler.createDefaultData(handlerCtx, {
          stepType: "script",
        }),
        branchMode: GRAPH_ADD_BRANCH_MODE.PARALLEL,
      },
      context: handlerCtx,
    });
    expect(parallelRes.ok).toBe(true);
    if (!parallelRes.ok) return;
    form = { ...form, ...syncGraphToForm(parallelRes.value.graph) };

    const endRes = applyWorkflowAddOption({
      form,
      params: {
        kind: GRAPH_ADD_OPTION_KIND.NEW_NODE,
        sourceNodeId: nodeCanvasId("step_1"),
        edgeType: WORKFLOW_EDGE_TYPE.EVENT,
        edgeData: {
          localKey: 0,
          sourceNodeKey: "step_1",
          event: WORKFLOW_NODE_EVENT.NOT_MODIFIED,
          targetNodeKey: "",
        },
        nodeType: WORKFLOW_NODE_TYPE.END,
        nodeData: endNodeHandler.createDefaultData(handlerCtx, {
          label: "No Changes",
        }),
      },
      context: handlerCtx,
    });
    expect(endRes.ok).toBe(true);
    if (!endRes.ok) return;
    form = { ...form, ...syncGraphToForm(endRes.value.graph) };

    const selEnd = workflowGraphService.resolveSelection(
      formToGraphInput(form),
      nodeCanvasId("end_1"),
      { ...handlerCtx, form },
    );
    expect(selEnd.ok).toBe(true);
    if (!selEnd.ok || !selEnd.value) return;
    expect(selEnd.value.handler).toBe(endNodeHandler);
    expect(getWorkflowSelectionTitle(selEnd.value, handlerCtx)).toBe(
      "No Changes",
    );

    // 5. Loop group creation, membership, update, and removal via GraphService
    const loopRes = createWorkflowLoopGroup({
      form,
      entryNodeKey: "step_2",
      label: "Retry",
      iterationLimit: 4,
      context: { ...handlerCtx, form },
    });
    expect(loopRes.ok).toBe(true);
    if (!loopRes.ok) return;
    form = { ...form, ...syncGraphToForm(loopRes.value.graph) };
    const gk = form.loopGroups[0].groupKey;
    expect(form.nodes.find((n) => n.nodeKey === "step_2")?.loopGroupKey).toBe(
      gk,
    );

    const selLoop = workflowGraphService.resolveSelection(
      formToGraphInput(form),
      loopGroupCanvasId(gk),
      { ...handlerCtx, form },
    );
    expect(selLoop.ok).toBe(true);
    if (!selLoop.ok || !selLoop.value) return;
    expect(selLoop.value.handler).toBe(loopGroupNodeHandler);
    expect(getWorkflowSelectionTitle(selLoop.value, handlerCtx)).toBe("Retry");

    // Start node update
    updateWorkflowStartNode({
      form,
      patch: { label: "Custom Trigger", branchTemplate: "fix/{key}" },
    });
    expect(form.branchTemplate).toBe("fix/{key}");
    expect(form.nodes.find((n) => n.nodeKey === "start")?.label).toBe(
      "Custom Trigger",
    );

    const selStart = workflowGraphService.resolveSelection(
      formToGraphInput(form),
      nodeCanvasId("start"),
      { ...handlerCtx, form },
    );
    expect(selStart.ok).toBe(true);
    if (!selStart.ok || !selStart.value) return;
    expect(selStart.value.handler).toBe(startNodeHandler);

    // Edge selection
    const firstEdge = form.edges[0];
    const selEdge = workflowGraphService.resolveSelection(
      formToGraphInput(form),
      edgeCanvasId(firstEdge.localKey),
      { ...handlerCtx, form },
    );
    expect(selEdge.ok).toBe(true);
    if (!selEdge.ok || !selEdge.value) return;
    expect(selEdge.value.handler).toBe(eventEdgeHandler);
    expect(getWorkflowSelectionTitle(selEdge.value, handlerCtx)).toBe(
      "Edge · Completed",
    );
  });

  it("plans and executes cascading edge removal while retaining shared nodes and emptying containers", () => {
    const form: WorkflowFormState = {
      name: "Edge Removal",
      isDefault: false,
      branchTemplate: "feat/{key}",
      baseBranch: "main",
      nodes: [
        {
          localKey: 1,
          nodeKey: "start",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.START,
          label: "Start",
          loopGroupKey: null,
          step: null,
        },
        {
          localKey: 2,
          nodeKey: "step_1",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.AI_AGENT,
          label: "Step 1",
          loopGroupKey: null,
          step: makeAiAgentStep("Step 1", { agent: "claude", prompt: "Go" }),
        },
        {
          localKey: 3,
          nodeKey: "step_2",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
          label: "Unshared Branch",
          loopGroupKey: "loop_1",
          step: makeScriptStep("Unshared Branch", "pnpm test"),
        },
        {
          localKey: 4,
          nodeKey: "step_3",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
          label: "Shared Target",
          loopGroupKey: null,
          step: makeScriptStep("Shared Target", "pnpm build"),
        },
        {
          localKey: 5,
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
          targetNodeKey: "step_1",
        },
        {
          localKey: 11,
          sourceNodeKey: "step_1",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "step_3",
        },
        {
          localKey: 12,
          sourceNodeKey: "step_1",
          event: WORKFLOW_NODE_EVENT.FAILED,
          targetNodeKey: "step_2",
        },
        {
          localKey: 13,
          sourceNodeKey: "step_2",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "step_3",
        },
        {
          localKey: 14,
          sourceNodeKey: "step_3",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "end",
        },
      ],
      loopGroups: [
        {
          localKey: 20,
          groupKey: "loop_1",
          label: "Retry",
          iterationLimit: 3,
          entryNodeKey: "step_2",
        },
      ],
    };

    const workflowGraphService = getWorkflowGraphService();
    const graphInput = formToGraphInput(form);
    const planRes = workflowGraphService.planEdgeRemoval(
      graphInput,
      edgeCanvasId(12),
    );
    expect(planRes.ok).toBe(true);
    if (!planRes.ok) return;
    expect(planRes.value.removedNodes.map((n) => n.id)).toEqual([
      nodeCanvasId("step_2"),
    ]);
    expect(planRes.value.removedContainerIds).toEqual([
      loopGroupCanvasId("loop_1"),
    ]);

    const removeRes = workflowGraphService.removeEdge(
      graphInput,
      edgeCanvasId(12),
    );
    expect(removeRes.ok).toBe(true);
    if (!removeRes.ok) return;
    const next = syncGraphToForm(removeRes.value.graph);
    expect(next.nodes.map((n) => n.nodeKey)).toEqual([
      "start",
      "step_1",
      "step_3",
      "end",
    ]);
    expect(next.loopGroups).toEqual([]);
  });

  it("creates a loop group from canvas using first ungrouped step", () => {
    const form: WorkflowFormState = {
      ...createFormState(null, 0, baseContext),
      nodes: [
        {
          localKey: 1,
          nodeKey: "start",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.START,
          label: "Start",
          loopGroupKey: null,
          step: null,
        },
        {
          localKey: 2,
          nodeKey: "step_1",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
          label: "Lint",
          loopGroupKey: null,
          step: makeScriptStep("Lint", "pnpm lint"),
        },
        {
          localKey: 3,
          nodeKey: "end",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.END,
          label: "Done",
          loopGroupKey: null,
          step: null,
        },
      ],
    };

    const res = createWorkflowLoopGroupFromCanvas({ form });
    expect(res?.ok).toBe(true);
    if (!res || !res.ok) return;
    const next = syncGraphToForm(res.value.graph);
    expect(next.loopGroups).toHaveLength(1);
    expect(next.loopGroups[0].entryNodeKey).toBe("step_1");
    expect(next.nodes.find((n) => n.nodeKey === "step_1")?.loopGroupKey).toBe(
      next.loopGroups[0].groupKey,
    );
  });

  it("bridges linear predecessor edges when removing a middle step node via GraphService", () => {
    const workflowGraphService = getWorkflowGraphService();
    const form: WorkflowFormState = {
      ...createFormState(null, 0, baseContext),
      nodes: [
        {
          localKey: 1,
          nodeKey: "start",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.START,
          label: "Start",
          loopGroupKey: null,
          step: null,
        },
        {
          localKey: 2,
          nodeKey: "step_a",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
          label: "A",
          loopGroupKey: null,
          step: makeScriptStep("A", "echo a", { localKey: 2 }),
        },
        {
          localKey: 3,
          nodeKey: "step_b",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
          label: "B",
          loopGroupKey: null,
          step: makeScriptStep("B", "echo b", { localKey: 3 }),
        },
        {
          localKey: 4,
          nodeKey: "step_c",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
          label: "C",
          loopGroupKey: null,
          step: makeScriptStep("C", "echo c", { localKey: 4 }),
        },
        {
          localKey: 5,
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
          targetNodeKey: "step_a",
        },
        {
          localKey: 11,
          sourceNodeKey: "step_a",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "step_b",
        },
        {
          localKey: 12,
          sourceNodeKey: "step_b",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "step_c",
        },
        {
          localKey: 13,
          sourceNodeKey: "step_c",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "end",
        },
      ],
    };

    const res = workflowGraphService.removeNode(
      formToGraphInput(form),
      nodeCanvasId("step_b"),
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const next = syncGraphToForm(res.value.graph);
    expect(next.nodes.map((n) => n.nodeKey)).toEqual([
      "start",
      "step_a",
      "step_c",
      "end",
    ]);
    expect(next.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          sourceNodeKey: "step_a",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "step_c",
        }),
      ]),
    );
  });

  it("computes skip-column arc height for multi-column horizontal loop edges", () => {
    const form: WorkflowFormState = {
      name: "Skip Loop",
      isDefault: true,
      branchTemplate: "{key}",
      baseBranch: "main",
      nodes: [
        {
          localKey: 1,
          nodeKey: "start",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.START,
          label: "Start",
          loopGroupKey: null,
          step: null,
        },
        {
          localKey: 2,
          nodeKey: "s1",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
          label: "S1",
          loopGroupKey: "loop_1",
          step: makeScriptStep("S1", "echo 1", { localKey: 2 }),
        },
        {
          localKey: 3,
          nodeKey: "s2",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
          label: "S2",
          loopGroupKey: "loop_1",
          step: makeScriptStep("S2", "echo 2", { localKey: 3 }),
        },
        {
          localKey: 4,
          nodeKey: "s3",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
          label: "S3",
          loopGroupKey: "loop_1",
          step: makeScriptStep("S3", "echo 3", { localKey: 4 }),
        },
        {
          localKey: 5,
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
          targetNodeKey: "s1",
        },
        {
          localKey: 11,
          sourceNodeKey: "s1",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "s2",
        },
        {
          localKey: 12,
          sourceNodeKey: "s2",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "s3",
        },
        {
          localKey: 13,
          sourceNodeKey: "s1",
          event: WORKFLOW_NODE_EVENT.FAILED,
          targetNodeKey: "s3",
        },
        {
          localKey: 14,
          sourceNodeKey: "s3",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "s1",
        },
        {
          localKey: 15,
          sourceNodeKey: "s1",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "end",
        },
      ],
      loopGroups: [
        {
          localKey: 20,
          groupKey: "loop_1",
          label: "Skip Loop",
          iterationLimit: 3,
          entryNodeKey: "s1",
        },
      ],
    };

    const graph = buildWorkflowCanvasGraph({
      form,
      project: baseProject,
      context: baseContext,
    });

    const skipEdge = graph.edges.find((e) => e.id === edgeCanvasId(13));
    expect(skipEdge?.data?.loopSkipArcHeight).toBeGreaterThan(0);
  });

  it("parses node canvas IDs and checks loop-group eligibility", () => {
    expect(parseNodeCanvasId(nodeCanvasId("step_1"))).toBe("step_1");
    expect(parseNodeCanvasId("step_1")).toBe("step_1");

    const emptyForm = createFormState(null, 0, baseContext);
    expect(canCreateWorkflowLoopGroup(emptyForm)).toBe(false);

    const stepForm: WorkflowFormState = {
      ...emptyForm,
      nodes: [
        ...emptyForm.nodes,
        {
          localKey: 2,
          nodeKey: "s1",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
          label: "Build",
          loopGroupKey: null,
          step: makeScriptStep("npm run build"),
        },
      ],
    };
    expect(canCreateWorkflowLoopGroup(stepForm)).toBe(true);
  });

  it("projects edge removal plans and dispatches graph action callbacks through GraphService", () => {
    const form: WorkflowFormState = {
      name: "Callbacks Test",
      isDefault: false,
      branchTemplate: "{key}",
      baseBranch: "main",
      nodes: [
        {
          localKey: 1,
          nodeKey: "start",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.START,
          label: "Start",
          loopGroupKey: null,
          step: null,
        },
        {
          localKey: 2,
          nodeKey: "s1",
          nodeType: WORKFLOW_GRAPH_NODE_TYPE.SCRIPT,
          label: "Lint",
          loopGroupKey: null,
          step: makeScriptStep("pnpm lint"),
        },
        {
          localKey: 3,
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
          targetNodeKey: "s1",
        },
        {
          localKey: 11,
          sourceNodeKey: "s1",
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: "end",
        },
      ],
      loopGroups: [],
    };

    const service = getWorkflowGraphService();
    const plan = service.planEdgeRemoval(
      formToGraphInput(form),
      edgeCanvasId(10),
    );
    expect(plan.ok).toBe(true);
    const preview = resolveEdgeRemovalPreview(
      plan.ok ? plan.value : null,
      form.nodes,
    );
    expect(preview.edge?.localKey).toBe(10);
    expect(preview.sourceNode?.nodeKey).toBe("start");
    expect(preview.targetNode?.nodeKey).toBe("s1");
    expect(preview.removedNodes.map((n) => n.nodeKey)).toEqual(["s1", "end"]);

    let selectedId: string | null = nodeCanvasId("s1");
    let openedBranchSource: string | null = null;
    let requestedRemoveEdgeKey: number | null = null;
    const callbacks = createWorkflowGraphActionCallbacks({
      service,
      getForm: () => form,
      getContext: () => ({
        form,
        project: baseProject,
        stepContext: baseContext,
      }),
      setSelectedElementId: (id) => {
        selectedId = id;
      },
      openAddBranch: (sourceKey) => {
        openedBranchSource = sourceKey;
      },
      requestRemoveEdge: (edgeKey) => {
        requestedRemoveEdgeKey = edgeKey;
      },
    });

    callbacks.onUpdateStep?.("s1", { label: "Lint Updated" });
    expect(form.nodes.find((n) => n.nodeKey === "s1")?.label).toBe(
      "Lint Updated",
    );
    callbacks.onUpdateEndLabel?.("end", "Finished");
    expect(form.nodes.find((n) => n.nodeKey === "end")?.label).toBe("Finished");
    callbacks.onOpenAddBranch?.("s1");
    expect(openedBranchSource).toBe("s1");
    callbacks.onRemoveEdge?.(11);
    expect(requestedRemoveEdgeKey).toBe(11);

    callbacks.onCreateLoopGroupFromNode?.("s1");
    expect(form.loopGroups).toHaveLength(1);
    expect(selectedId).toBe(loopGroupCanvasId(form.loopGroups[0].groupKey));
    callbacks.onRemoveLoopGroup?.(form.loopGroups[0].groupKey);
    expect(form.loopGroups).toHaveLength(0);
    expect(selectedId).toBeNull();
  });
});
