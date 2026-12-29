import { describe, expect, it } from "vitest";
import { GraphRegistry } from "$lib/shared/graph";
import WorkflowEndNode from "../components/WorkflowEndNode.svelte";
import WorkflowLoopGroupNode from "../components/WorkflowLoopGroupNode.svelte";
import WorkflowStartNode from "../components/WorkflowStartNode.svelte";
import WorkflowStepNode from "../components/WorkflowStepNode.svelte";
import { WORKFLOW_GRAPH_NODE_TYPE } from "../types.js";
import {
  createWorkflowGraphRegistry,
  endNodeHandler,
  getWorkflowNodeHandler,
  loopGroupNodeHandler,
  resolveHandlerTypeForSelectedKind,
  resolveWorkflowNodeHandlerType,
  SELECTED_NODE_KIND,
  startNodeHandler,
  stepNodeHandler,
  WORKFLOW_NODE_TYPE,
  workflowGraphRegistry,
} from "./index.js";

describe("workflowGraphRegistry", () => {
  it("registers all four workflow node handlers", () => {
    expect(workflowGraphRegistry).toBeInstanceOf(GraphRegistry);
    expect(workflowGraphRegistry.listNodeHandlers().map((h) => h.type)).toEqual(
      [
        WORKFLOW_NODE_TYPE.START,
        WORKFLOW_NODE_TYPE.STEP,
        WORKFLOW_NODE_TYPE.END,
        WORKFLOW_NODE_TYPE.LOOP_GROUP,
      ],
    );

    expect(workflowGraphRegistry.getNodeHandler(WORKFLOW_NODE_TYPE.START)).toBe(
      startNodeHandler,
    );
    expect(workflowGraphRegistry.getNodeHandler(WORKFLOW_NODE_TYPE.STEP)).toBe(
      stepNodeHandler,
    );
    expect(workflowGraphRegistry.getNodeHandler(WORKFLOW_NODE_TYPE.END)).toBe(
      endNodeHandler,
    );
    expect(
      workflowGraphRegistry.getNodeHandler(WORKFLOW_NODE_TYPE.LOOP_GROUP),
    ).toBe(loopGroupNodeHandler);
  });

  it("generates SvelteFlow nodeTypes binding all four node components", () => {
    expect(workflowGraphRegistry.getNodeTypes()).toEqual({
      [WORKFLOW_NODE_TYPE.START]: WorkflowStartNode,
      [WORKFLOW_NODE_TYPE.STEP]: WorkflowStepNode,
      [WORKFLOW_NODE_TYPE.END]: WorkflowEndNode,
      [WORKFLOW_NODE_TYPE.LOOP_GROUP]: WorkflowLoopGroupNode,
    });
  });

  it("resolves persisted node types and selected node kinds to handlers", () => {
    expect(resolveWorkflowNodeHandlerType(WORKFLOW_GRAPH_NODE_TYPE.START)).toBe(
      WORKFLOW_NODE_TYPE.START,
    );
    expect(resolveWorkflowNodeHandlerType(WORKFLOW_GRAPH_NODE_TYPE.END)).toBe(
      WORKFLOW_NODE_TYPE.END,
    );
    expect(
      resolveWorkflowNodeHandlerType(WORKFLOW_GRAPH_NODE_TYPE.SCRIPT),
    ).toBe(WORKFLOW_NODE_TYPE.STEP);
    expect(
      resolveWorkflowNodeHandlerType(WORKFLOW_GRAPH_NODE_TYPE.AI_AGENT),
    ).toBe(WORKFLOW_NODE_TYPE.STEP);

    expect(getWorkflowNodeHandler(WORKFLOW_GRAPH_NODE_TYPE.START)).toBe(
      startNodeHandler,
    );
    expect(getWorkflowNodeHandler(WORKFLOW_GRAPH_NODE_TYPE.END)).toBe(
      endNodeHandler,
    );
    expect(getWorkflowNodeHandler(WORKFLOW_GRAPH_NODE_TYPE.AI_AGENT)).toBe(
      stepNodeHandler,
    );

    expect(resolveHandlerTypeForSelectedKind(SELECTED_NODE_KIND.START)).toBe(
      WORKFLOW_NODE_TYPE.START,
    );
    expect(resolveHandlerTypeForSelectedKind(SELECTED_NODE_KIND.STEP)).toBe(
      WORKFLOW_NODE_TYPE.STEP,
    );
    expect(resolveHandlerTypeForSelectedKind(SELECTED_NODE_KIND.END)).toBe(
      WORKFLOW_NODE_TYPE.END,
    );
    expect(
      resolveHandlerTypeForSelectedKind(SELECTED_NODE_KIND.LOOP_GROUP),
    ).toBe(WORKFLOW_NODE_TYPE.LOOP_GROUP);
    expect(
      resolveHandlerTypeForSelectedKind(SELECTED_NODE_KIND.EDGE),
    ).toBeNull();
  });

  it("creates isolated registry instances with all handlers registered", () => {
    const fresh = createWorkflowGraphRegistry();
    expect(fresh).not.toBe(workflowGraphRegistry);
    expect(fresh.listNodeHandlers()).toHaveLength(4);
  });
});
