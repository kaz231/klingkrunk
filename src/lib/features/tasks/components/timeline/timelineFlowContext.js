// @ts-check
import { getContext, setContext } from "svelte";

const TIMELINE_FLOW_CONTEXT_KEY = Symbol("timeline-flow-context");

/**
 * Provides reactive TaskTimeline state and action callbacks to custom Svelte Flow nodes.
 * @param {Record<string, any>} context
 */
export function setTimelineFlowContext(context) {
  setContext(TIMELINE_FLOW_CONTEXT_KEY, context);
}

/**
 * Retrieves the TaskTimeline flow context from an ancestor component.
 * @returns {Record<string, any>}
 */
export function getTimelineFlowContext() {
  return getContext(TIMELINE_FLOW_CONTEXT_KEY) ?? {};
}
