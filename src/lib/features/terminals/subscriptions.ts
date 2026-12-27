import { subscribe, subscribeWithReady } from "../../transport/index.js";
import type {
  EventPayloadHandler,
  SubscribeOptions,
  SubscriptionHandle,
} from "../../transport/types.js";

export function onTerminalOutput(
  id: string,
  handler: EventPayloadHandler<number[]>,
  options?: SubscribeOptions,
): () => void {
  return subscribe(`terminal-output-${id}`, handler, options);
}

export function onTerminalExit(
  id: string,
  handler: EventPayloadHandler<null>,
  options?: SubscribeOptions,
): () => void {
  return subscribe(`terminal-exit-${id}`, handler, options);
}

export function onTerminalOutputWithReady(
  id: string,
  handler: EventPayloadHandler<number[]>,
): SubscriptionHandle {
  return subscribeWithReady(`terminal-output-${id}`, handler);
}

export function onTerminalExitWithReady(
  id: string,
  handler: EventPayloadHandler<null>,
): SubscriptionHandle {
  return subscribeWithReady(`terminal-exit-${id}`, handler);
}
