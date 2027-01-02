import { subscribe } from "$lib/transport/index.js";
import type {
  EventPayloadHandler,
  SubscribeOptions,
} from "$lib/transport/types.js";
import type { GithubCredentialsExpiredEvent } from "./types.js";

export function onGithubCredentialsExpired(
  handler: EventPayloadHandler<GithubCredentialsExpiredEvent>,
  options?: SubscribeOptions,
): () => void {
  return subscribe("github-mcp-credentials-expired", handler, options);
}
