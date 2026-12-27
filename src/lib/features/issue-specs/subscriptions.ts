import { subscribe } from "$lib/transport/index.js";
import type {
  EventPayloadHandler,
  SubscribeOptions,
} from "$lib/transport/types.js";
import type { IssueDraftProgressEvent } from "./types.js";

export function onIssueDraftProgress(
  handler: EventPayloadHandler<IssueDraftProgressEvent>,
  options?: SubscribeOptions,
): () => void {
  return subscribe<IssueDraftProgressEvent>(
    "issue-draft-progress",
    handler,
    options,
  );
}
