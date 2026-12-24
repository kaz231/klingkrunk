// @ts-check
import { RIGHT_SIDEBAR_MODE } from "../../rightSidebarConfig.js";
import { STEP_STATUS } from "../../stepStatus.js";
import { SUB_WORKFLOW_EVENT_STEP_TYPES } from "../../timeline.js";

export const CONTEXT_EMPTY_REASON = Object.freeze({
  MISSING_BLACKBOARD: "missing_blackboard",
  NOT_COMPLETED: "not_completed",
  NO_CONTEXT: "no_context",
});

export const CONTEXT_VIEW_KIND = Object.freeze({
  EMPTY: "empty",
  INPUT_TASK: "input_task",
  STEP: "step",
});

const WORKFLOW_FIELD_ORDER = Object.freeze([
  "project",
  "repository",
  "branch",
  "pr_url",
]);

const TASK_FIELD_ORDER = Object.freeze([
  "key",
  "title",
  "description",
  "url",
  "additional_context",
]);

const STEP_FIELD_ORDER = Object.freeze([
  "name",
  "output",
  "workflow",
  "status",
  "step",
  "logs",
  "source_branch",
  "target_branch",
  "pr_title",
  "prompt",
]);

/**
 * @typedef {Object} ContextFieldItem
 * @property {string} key
 * @property {string} path
 * @property {string} value
 * @property {boolean} isEmpty
 * @property {boolean} isMultiline
 */

/**
 * @typedef {Object} ParsedTaskBlackboard
 * @property {Record<string, unknown> | null} workflow
 * @property {Record<string, unknown> | null} task
 * @property {Record<string, unknown> | null} steps
 * @property {Record<string, unknown> | null} step_contexts
 */

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * @param {unknown} raw
 * @returns {string}
 */
function stringifyFieldValue(raw) {
  if (raw === null || raw === undefined) return "";
  if (typeof raw === "string") return raw;
  if (typeof raw === "number" || typeof raw === "boolean") {
    return String(raw);
  }
  try {
    return JSON.stringify(raw, null, 2);
  } catch {
    return "";
  }
}

/**
 * Safely parses and validates a task blackboard payload (object or JSON string).
 * Returns `null` when missing or malformed.
 *
 * @param {unknown} raw
 * @returns {ParsedTaskBlackboard | null}
 */
export function parseTaskBlackboard(raw) {
  if (raw === null || raw === undefined) return null;

  let candidate = raw;
  if (typeof candidate === "string") {
    const trimmed = candidate.trim();
    if (!trimmed) return null;
    try {
      candidate = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }

  if (!isPlainObject(candidate)) return null;

  const workflow = isPlainObject(candidate.workflow)
    ? candidate.workflow
    : null;
  const task = isPlainObject(candidate.task) ? candidate.task : null;
  const steps = isPlainObject(candidate.steps) ? candidate.steps : null;
  const step_contexts = isPlainObject(candidate.step_contexts)
    ? candidate.step_contexts
    : null;

  if (!workflow && !task && !steps && !step_contexts) {
    return null;
  }

  return { workflow, task, steps, step_contexts };
}

/**
 * Formats an object's fields in canonical order followed by any extra sorted keys.
 *
 * @param {Record<string, unknown> | null} record
 * @param {readonly string[]} preferredOrder
 * @param {string} prefixPath
 * @returns {ContextFieldItem[]}
 */
export function formatBlackboardFields(record, preferredOrder, prefixPath) {
  if (!isPlainObject(record)) return [];

  /** @type {string[]} */
  const orderedKeys = [];
  const seen = new Set();

  for (const key of preferredOrder) {
    if (Object.hasOwn(record, key)) {
      orderedKeys.push(key);
      seen.add(key);
    }
  }

  const extraKeys = Object.keys(record)
    .filter((key) => !seen.has(key))
    .sort();
  orderedKeys.push(...extraKeys);

  return orderedKeys.map((key) => {
    const value = stringifyFieldValue(record[key]);
    const trimmed = value.trim();
    return {
      key,
      path: `${prefixPath}.${key}`,
      value,
      isEmpty: trimmed.length === 0,
      isMultiline: value.includes("\n") || value.length > 120,
    };
  });
}

/**
 * Resolves the displayable blackboard context model for the active workflow node.
 *
 * @param {Object} params
 * @param {string | null | undefined} params.mode
 * @param {Record<string, any> | null | undefined} [params.step]
 * @param {unknown} params.blackboard
 * @returns {{
 *   kind: "empty",
 *   reason: string,
 * } | {
 *   kind: "input_task",
 *   workflowFields: ContextFieldItem[],
 *   taskFields: ContextFieldItem[],
 * } | {
 *   kind: "step",
 *   blackboardKey: string,
 *   fields: ContextFieldItem[],
 * }}
 */
export function resolveNodeBlackboardContext({
  mode,
  step = null,
  blackboard,
}) {
  const parsed = parseTaskBlackboard(blackboard);
  if (!parsed) {
    if (
      step &&
      !SUB_WORKFLOW_EVENT_STEP_TYPES.has(step.step_type) &&
      step.status !== STEP_STATUS.COMPLETED
    ) {
      return {
        kind: CONTEXT_VIEW_KIND.EMPTY,
        reason: CONTEXT_EMPTY_REASON.NOT_COMPLETED,
      };
    }
    return {
      kind: CONTEXT_VIEW_KIND.EMPTY,
      reason: CONTEXT_EMPTY_REASON.MISSING_BLACKBOARD,
    };
  }

  if (mode === RIGHT_SIDEBAR_MODE.JIRA || !step) {
    const workflowFields = formatBlackboardFields(
      parsed.workflow,
      WORKFLOW_FIELD_ORDER,
      "workflow",
    );
    const taskFields = formatBlackboardFields(
      parsed.task,
      TASK_FIELD_ORDER,
      "task",
    );
    if (workflowFields.length === 0 && taskFields.length === 0) {
      return {
        kind: CONTEXT_VIEW_KIND.EMPTY,
        reason: CONTEXT_EMPTY_REASON.NO_CONTEXT,
      };
    }
    return {
      kind: CONTEXT_VIEW_KIND.INPUT_TASK,
      workflowFields,
      taskFields,
    };
  }

  const isEventStep = SUB_WORKFLOW_EVENT_STEP_TYPES.has(step.step_type);
  if (!isEventStep && step.status !== STEP_STATUS.COMPLETED) {
    return {
      kind: CONTEXT_VIEW_KIND.EMPTY,
      reason: CONTEXT_EMPTY_REASON.NOT_COMPLETED,
    };
  }

  const stepKey = typeof step.step_key === "string" ? step.step_key : "";
  if (
    stepKey &&
    parsed.step_contexts &&
    Object.hasOwn(parsed.step_contexts, stepKey)
  ) {
    const mapped = parsed.step_contexts[stepKey];
    if (isPlainObject(mapped) && isPlainObject(mapped.fields)) {
      const blackboardKey =
        typeof mapped.blackboard_key === "string" &&
        mapped.blackboard_key.trim()
          ? mapped.blackboard_key.trim()
          : stepKey;
      const fields = formatBlackboardFields(
        mapped.fields,
        STEP_FIELD_ORDER,
        `steps.${blackboardKey}`,
      );
      if (fields.length > 0) {
        return {
          kind: CONTEXT_VIEW_KIND.STEP,
          blackboardKey,
          fields,
        };
      }
    }
  }

  // Fallback for callers providing raw Blackboard JSON without precomputed step_contexts.
  if (stepKey && parsed.steps && Object.hasOwn(parsed.steps, stepKey)) {
    const rawStep = parsed.steps[stepKey];
    if (isPlainObject(rawStep)) {
      const fields = formatBlackboardFields(
        rawStep,
        STEP_FIELD_ORDER,
        `steps.${stepKey}`,
      );
      if (fields.length > 0) {
        return {
          kind: CONTEXT_VIEW_KIND.STEP,
          blackboardKey: stepKey,
          fields,
        };
      }
    }
  }

  return {
    kind: CONTEXT_VIEW_KIND.EMPTY,
    reason: CONTEXT_EMPTY_REASON.NO_CONTEXT,
  };
}

/**
 * Returns user-facing empty-state copy for the given empty reason.
 *
 * @param {string} reason
 * @returns {{ title: string, description: string }}
 */
export function getContextEmptyMessage(reason) {
  switch (reason) {
    case CONTEXT_EMPTY_REASON.NOT_COMPLETED:
      return {
        title: "No context generated yet",
        description:
          "Blackboard context will appear once this step finishes running.",
      };
    case CONTEXT_EMPTY_REASON.MISSING_BLACKBOARD:
      return {
        title: "No blackboard context recorded",
        description:
          "Task blackboard data is unavailable or has not been initialized yet.",
      };
    default:
      return {
        title: "No context generated",
        description:
          "This node did not write any fields to the task blackboard.",
      };
  }
}
