import { getContext, setContext } from "svelte";

const WORKFLOW_FLOW_CONTEXT_KEY = Symbol("workflow-flow-context");

export function setWorkflowFlowContext(ctx) {
  return setContext(WORKFLOW_FLOW_CONTEXT_KEY, ctx);
}

export function getWorkflowFlowContext() {
  return getContext(WORKFLOW_FLOW_CONTEXT_KEY);
}
