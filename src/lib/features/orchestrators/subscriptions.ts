import { subscribe } from "../../transport/index.js";
import type {
  EventPayloadHandler,
  SubscribeOptions,
} from "../../transport/types.js";
import type { Orchestrator } from "./types.js";

/**
 * Subscribe to `orchestrator-updated` events and return an explicit unsubscribe function.
 */
export function onOrchestratorUpdated(
  handler: EventPayloadHandler<Orchestrator>,
  options?: SubscribeOptions,
): () => void {
  return subscribe("orchestrator-updated", handler, options);
}
