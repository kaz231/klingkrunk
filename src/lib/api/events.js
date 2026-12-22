// @ts-check
import { listen } from "@tauri-apps/api/event";

/**
 * @typedef {Object} TaskStepLogEvent
 * @property {number} task_id
 * @property {string} step_key
 * @property {string} chunk
 */

/**
 * @typedef {Object} TaskStepUpdatedEvent
 * @property {number} task_id
 * @property {import("./tasks.js").TaskStep} step
 */

/**
 * @typedef {Object} TaskAgentTerminalEvent
 * @property {number} task_id
 * @property {string} step_key
 * @property {string} terminal_id
 * @property {string} title
 */

/**
 * @typedef {Object} TaskPrUpdatedEvent
 * @property {number} taskId
 * @property {string} prUrl
 */

/**
 * @typedef {Object} PrUpdatedEvent
 * @property {number} task_id
 * @property {string} pr_url
 * @property {number | null} [pr_number]
 * @property {string} pr_state
 * @property {boolean} merged
 * @property {boolean} draft
 * @property {boolean | null} mergeable
 * @property {string | null} head_sha
 * @property {string | null} review_status
 * @property {number | null} [approvals_count]
 * @property {number | null} [changes_requested_count]
 * @property {string | null} ci_status
 * @property {string | null} [checks_status]
 * @property {number | null} [comments_count]
 * @property {number | null} [resolved_comments_count]
 * @property {number | null} [review_threads_count]
 * @property {string[]} requested_reviewers
 * @property {string | null} github_updated_at
 * @property {string | null} last_error
 * @property {import("./tasks.js").PullRequestDetails | null} [details]
 */

/**
 * @typedef {Object} OpenTaskPrEvent
 * @property {number} taskId
 */

/**
 * @typedef {Object} LlmDownloadProgressEvent
 * @property {string} modelId
 * @property {string} modelName
 * @property {"downloading" | "verifying" | "completed" | "cancelled" | "error" | string} status
 * @property {number} downloadedBytes
 * @property {number} totalBytes
 * @property {string | null} error
 */

/**
 * @typedef {import("./tasks.js").PrPollStatusPayload} PrPollStatusEvent
 * @typedef {import("./tasks.js").StepTelemetry} TaskTelemetryUpdatedEvent
 */

/**
 * @template T
 * @typedef {(payload: T, event: import("@tauri-apps/api/event").Event<T>) => void} EventPayloadHandler
 */

/**
 * @typedef {Object} SubscribeOptions
 * @property {(err: unknown) => void} [onError]
 */

/**
 * @typedef {Object} SubscriptionHandle
 * @property {() => void} unsubscribe
 * @property {Promise<unknown>} ready
 */

/**
 * Invoke an unlisten callback safely, guarding both synchronous throws
 * and async promise rejections (Tauri v2 `listen()` returns an async unlisten).
 *
 * @param {(() => void | Promise<void>)} fn
 */
function invokeUnlisten(fn) {
  try {
    Promise.resolve(fn()).catch((err) => {
      console.warn("Failed to unlisten Tauri event:", err);
    });
  } catch (err) {
    console.warn("Failed to unlisten Tauri event:", err);
  }
}

/**
 * Subscribe to a Tauri event and return both an idempotent synchronous
 * `unsubscribe()` handle and a `ready` promise that settles once `listen()`
 * completes (or rejects if `listen()` rejects).
 *
 * If `unsubscribe()` is called before `listen()` resolves, the resolved
 * unlisten handle is immediately invoked and no events are ever delivered.
 *
 * @template T
 * @param {string} eventName
 * @param {EventPayloadHandler<T>} handler
 * @returns {SubscriptionHandle}
 */
export function subscribeWithReady(eventName, handler) {
  let disposed = false;
  /** @type {(() => void | Promise<void>) | null} */
  let unlistenFn = null;

  const ready = listen(eventName, (event) => {
    if (!disposed) {
      handler(event.payload, event);
    }
  });

  // Register disposal handler synchronously as the first reaction on `ready`
  // so `unlistenFn` (or immediate disposal) runs before downstream `await`s
  // without adding an extra microtask hop, and absorb unhandled rejections
  // when callers only use `unsubscribe()`.
  ready.then(
    (fn) => {
      if (disposed) {
        invokeUnlisten(fn);
      } else {
        unlistenFn = fn;
      }
    },
    () => {},
  );

  function unsubscribe() {
    if (disposed) return;
    disposed = true;
    if (unlistenFn) {
      const fn = unlistenFn;
      unlistenFn = null;
      invokeUnlisten(fn);
    }
  }

  return { unsubscribe, ready };
}

/**
 * Subscribe to a Tauri event and synchronously return an idempotent
 * `unsubscribe()` function. Rejections from `listen()` are handled without
 * producing unhandled promise rejections.
 *
 * @template T
 * @param {string} eventName
 * @param {EventPayloadHandler<T>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function subscribe(eventName, handler, options = {}) {
  let disposed = false;
  const sub = subscribeWithReady(eventName, handler);

  sub.ready.catch((err) => {
    if (!disposed) {
      const onError =
        options?.onError ??
        ((e) => console.warn(`Failed to subscribe to ${eventName}:`, e));
      onError(err);
    }
  });

  return () => {
    disposed = true;
    sub.unsubscribe();
  };
}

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
 * @param {EventPayloadHandler<LlmDownloadProgressEvent>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function onLlmDownloadProgress(handler, options) {
  return subscribe("llm-download-progress", handler, options);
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
 * @param {EventPayloadHandler<null>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function onLlmUsageRecorded(handler, options) {
  return subscribe("llm-usage-recorded", handler, options);
}

/**
 * @param {string} id
 * @param {EventPayloadHandler<number[]>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function onTerminalOutput(id, handler, options) {
  return subscribe(`terminal-output-${id}`, handler, options);
}

/**
 * @param {string} id
 * @param {EventPayloadHandler<null>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function onTerminalExit(id, handler, options) {
  return subscribe(`terminal-exit-${id}`, handler, options);
}

/**
 * @param {string} id
 * @param {EventPayloadHandler<number[]>} handler
 * @returns {SubscriptionHandle}
 */
export function onTerminalOutputWithReady(id, handler) {
  return subscribeWithReady(`terminal-output-${id}`, handler);
}

/**
 * @typedef {Object} IssueDraftProgressEvent
 * @property {string} request_id
 * @property {string} message
 * @property {string} kind
 */

/**
 * @param {EventPayloadHandler<IssueDraftProgressEvent>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function onIssueDraftProgress(handler, options) {
  return subscribe("issue-draft-progress", handler, options);
}

/**
 * @typedef {Object} GithubCredentialsExpiredEvent
 * @property {string | null} connectorId
 * @property {string | null} accountName
 * @property {string} error
 */

/**
 * @param {EventPayloadHandler<GithubCredentialsExpiredEvent>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function onGithubCredentialsExpired(handler, options) {
  return subscribe("github-mcp-credentials-expired", handler, options);
}

/**
 * @param {string} id
 * @param {EventPayloadHandler<null>} handler
 * @returns {SubscriptionHandle}
 */
export function onTerminalExitWithReady(id, handler) {
  return subscribeWithReady(`terminal-exit-${id}`, handler);
}

/**
 * @typedef {Object} AgentApprovalEvent
 * @property {string} requestId
 * @property {string} runId
 * @property {string} agent
 * @property {string} toolName
 * @property {string} target
 * @property {string} preview
 * @property {string} reason
 */

/**
 * @param {EventPayloadHandler<AgentApprovalEvent>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function onAgentApprovalRequired(handler, options) {
  return subscribe("agent://approval-required", handler, options);
}

/**
 * @param {EventPayloadHandler<AgentApprovalEvent>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function onAgentApprovalResolved(handler, options) {
  return subscribe("agent://approval-resolved", handler, options);
}

/**
 * @typedef {"read_only" | "standard_write" | "privileged" | "destructive" | "irreversible"} LocalIpcActionRiskClass
 */

/**
 * @typedef {Object} LocalIpcApprovalEvent
 * @property {string} requestId
 * @property {string} method
 * @property {LocalIpcActionRiskClass | string} riskClass
 * @property {number | null} targetProjectId
 * @property {number | null} targetWorkflowId
 * @property {string} summary
 * @property {string[]} reasons
 * @property {number} peerUid
 * @property {number | null} clientPid
 * @property {string | null} clientName
 */

/**
 * @typedef {Object} LocalIpcApprovalResolvedEvent
 * @property {string} requestId
 * @property {"allow" | "deny" | string} decision
 * @property {string | null} [reason]
 */

/**
 * @param {EventPayloadHandler<LocalIpcApprovalEvent>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function onLocalIpcApprovalRequired(handler, options) {
  return subscribe("local-ipc://approval-required", handler, options);
}

/**
 * @param {EventPayloadHandler<LocalIpcApprovalResolvedEvent>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function onLocalIpcApprovalResolved(handler, options) {
  return subscribe("local-ipc://approval-resolved", handler, options);
}

/**
 * @param {EventPayloadHandler<import("./orchestrators.js").Orchestrator>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function onOrchestratorUpdated(handler, options) {
  return subscribe("orchestrator-updated", handler, options);
}

/**
 * @param {EventPayloadHandler<import("./tasks.js").Task>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function onTaskCreated(handler, options) {
  return subscribe("task-created", handler, options);
}
