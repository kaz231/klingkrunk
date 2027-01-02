import { subscribe } from "../../transport/index.js";
import type {
  EventPayloadHandler,
  SubscribeOptions,
} from "../../transport/types.js";
import type {
  OpenTaskPrEvent,
  OpenTaskWorkflowEvent,
  PrPollStatusEvent,
  PrUpdatedEvent,
  Task,
  TaskAgentTerminalEvent,
  TaskPrUpdatedEvent,
  TaskStepLogEvent,
  TaskStepUpdatedEvent,
  TaskTelemetryUpdatedEvent,
} from "./types.js";

export function onTaskStepLog(
  handler: EventPayloadHandler<TaskStepLogEvent>,
  options?: SubscribeOptions,
): () => void {
  return subscribe<TaskStepLogEvent>("task-step-log", handler, options);
}

export function onTaskStepUpdated(
  handler: EventPayloadHandler<TaskStepUpdatedEvent>,
  options?: SubscribeOptions,
): () => void {
  return subscribe<TaskStepUpdatedEvent>("task-step-updated", handler, options);
}

export function onTaskAgentTerminal(
  handler: EventPayloadHandler<TaskAgentTerminalEvent>,
  options?: SubscribeOptions,
): () => void {
  return subscribe<TaskAgentTerminalEvent>(
    "task-agent-terminal",
    handler,
    options,
  );
}

export function onTaskTelemetryUpdated(
  handler: EventPayloadHandler<TaskTelemetryUpdatedEvent>,
  options?: SubscribeOptions,
): () => void {
  return subscribe<TaskTelemetryUpdatedEvent>(
    "task-telemetry-updated",
    handler,
    options,
  );
}

export function onTaskPrUpdated(
  handler: EventPayloadHandler<TaskPrUpdatedEvent>,
  options?: SubscribeOptions,
): () => void {
  return subscribe<TaskPrUpdatedEvent>("task-pr-updated", handler, options);
}

export function onPrUpdated(
  handler: EventPayloadHandler<PrUpdatedEvent>,
  options?: SubscribeOptions,
): () => void {
  return subscribe<PrUpdatedEvent>("pr-updated", handler, options);
}

export function onOpenTaskPr(
  handler: EventPayloadHandler<OpenTaskPrEvent>,
  options?: SubscribeOptions,
): () => void {
  return subscribe<OpenTaskPrEvent>("open-task-pr", handler, options);
}

export function onOpenTaskWorkflow(
  handler: EventPayloadHandler<OpenTaskWorkflowEvent>,
  options?: SubscribeOptions,
): () => void {
  return subscribe<OpenTaskWorkflowEvent>(
    "open-task-workflow",
    handler,
    options,
  );
}

export function onPrPollStatus(
  handler: EventPayloadHandler<PrPollStatusEvent>,
  options?: SubscribeOptions,
): () => void {
  return subscribe<PrPollStatusEvent>("pr-poll-status", handler, options);
}

export function onTaskCreated(
  handler: EventPayloadHandler<Task>,
  options?: SubscribeOptions,
): () => void {
  return subscribe<Task>("task-created", handler, options);
}
