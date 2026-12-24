// @ts-check
import { subscribe } from "../../transport/index.js";

/**
 * @template T
 * @typedef {import("../../transport/types.js").EventPayloadHandler<T>} EventPayloadHandler
 */

/**
 * @typedef {import("../../transport/types.js").SubscribeOptions} SubscribeOptions
 */

/**
 * @typedef {import("./types.js").TaskStepLogEvent} TaskStepLogEvent
 * @typedef {import("./types.js").TaskStepUpdatedEvent} TaskStepUpdatedEvent
 * @typedef {import("./types.js").TaskAgentTerminalEvent} TaskAgentTerminalEvent
 * @typedef {import("./types.js").TaskTelemetryUpdatedEvent} TaskTelemetryUpdatedEvent
 * @typedef {import("./types.js").TaskPrUpdatedEvent} TaskPrUpdatedEvent
 * @typedef {import("./types.js").PrUpdatedEvent} PrUpdatedEvent
 * @typedef {import("./types.js").OpenTaskPrEvent} OpenTaskPrEvent
 * @typedef {import("./types.js").PrPollStatusEvent} PrPollStatusEvent
 * @typedef {import("./types.js").Task} Task
 */

/**
 * @param {EventPayloadHandler<TaskStepLogEvent>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function onTaskStepLog(handler, options) {
  return subscribe("task-step-log", handler, options);
}

/**
 * @param {EventPayloadHandler<TaskStepUpdatedEvent>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function onTaskStepUpdated(handler, options) {
  return subscribe("task-step-updated", handler, options);
}

/**
 * @param {EventPayloadHandler<TaskAgentTerminalEvent>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function onTaskAgentTerminal(handler, options) {
  return subscribe("task-agent-terminal", handler, options);
}

/**
 * @param {EventPayloadHandler<TaskTelemetryUpdatedEvent>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function onTaskTelemetryUpdated(handler, options) {
  return subscribe("task-telemetry-updated", handler, options);
}

/**
 * @param {EventPayloadHandler<TaskPrUpdatedEvent>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function onTaskPrUpdated(handler, options) {
  return subscribe("task-pr-updated", handler, options);
}

/**
 * @param {EventPayloadHandler<PrUpdatedEvent>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function onPrUpdated(handler, options) {
  return subscribe("pr-updated", handler, options);
}

/**
 * @param {EventPayloadHandler<OpenTaskPrEvent>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function onOpenTaskPr(handler, options) {
  return subscribe("open-task-pr", handler, options);
}

/**
 * @param {EventPayloadHandler<PrPollStatusEvent>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function onPrPollStatus(handler, options) {
  return subscribe("pr-poll-status", handler, options);
}

/**
 * @param {EventPayloadHandler<Task>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function onTaskCreated(handler, options) {
  return subscribe("task-created", handler, options);
}
