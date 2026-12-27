import { subscribe } from "$lib/transport/index.js";
import type {
  EventPayloadHandler,
  SubscribeOptions,
} from "$lib/transport/types.js";
import type {
  GithubCredentialsExpiredEvent,
  LlmDownloadProgressEvent,
} from "./types.js";

export function onLlmDownloadProgress(
  handler: EventPayloadHandler<LlmDownloadProgressEvent>,
  options?: SubscribeOptions,
): () => void {
  return subscribe("llm-download-progress", handler, options);
}

export function onLlmUsageRecorded(
  handler: EventPayloadHandler<null>,
  options?: SubscribeOptions,
): () => void {
  return subscribe("llm-usage-recorded", handler, options);
}

export function onGithubCredentialsExpired(
  handler: EventPayloadHandler<GithubCredentialsExpiredEvent>,
  options?: SubscribeOptions,
): () => void {
  return subscribe("github-mcp-credentials-expired", handler, options);
}
