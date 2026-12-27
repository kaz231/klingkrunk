import { subscribe } from "$lib/transport/index.js";
import type {
  EventPayloadHandler,
  SubscribeOptions,
} from "$lib/transport/types.js";
import type {
  AgentApprovalEvent,
  LocalIpcApprovalEvent,
  LocalIpcApprovalResolvedEvent,
} from "./types.js";

export function onAgentApprovalRequired(
  handler: EventPayloadHandler<AgentApprovalEvent>,
  options?: SubscribeOptions,
): () => void {
  return subscribe("agent://approval-required", handler, options);
}

export function onAgentApprovalResolved(
  handler: EventPayloadHandler<AgentApprovalEvent>,
  options?: SubscribeOptions,
): () => void {
  return subscribe("agent://approval-resolved", handler, options);
}

export function onLocalIpcApprovalRequired(
  handler: EventPayloadHandler<LocalIpcApprovalEvent>,
  options?: SubscribeOptions,
): () => void {
  return subscribe("local-ipc://approval-required", handler, options);
}

export function onLocalIpcApprovalResolved(
  handler: EventPayloadHandler<LocalIpcApprovalResolvedEvent>,
  options?: SubscribeOptions,
): () => void {
  return subscribe("local-ipc://approval-resolved", handler, options);
}
