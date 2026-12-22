import { TOAST_TYPE } from "$lib/ui";
import { onOrchestratorUpdated } from "../api/events.js";
import {
  ORCHESTRATOR_SUBTASK_STATUS,
  archiveOrchestrator,
  getOrchestrator,
  isOrchestratorArchived,
  listOrchestrators,
  retryOrchestratorSubtask,
  startOrchestrator,
} from "../api/orchestrators.js";

/**
 * Create a reactive store managing project orchestrators, active sidebar list,
 * and live orchestrator-updated event updates.
 *
 * @param {Object} [deps]
 * @param {(orchestrator: import("../api/orchestrators.js").Orchestrator) => void} [deps.onOrchestratorArchived]
 * @param {(message: string, type?: "success" | "error") => void} [deps.onToast]
 */
export function createOrchestratorsStore(deps = {}) {
  let orchestrators = $state([]);
  let selectedOrchestratorId = $state(null);
  let loading = $state(false);
  let archivingOrchestratorId = $state(null);
  let errorMsg = $state("");

  let initialized = false;
  let disposed = false;
  let epoch = 0;
  let refreshReqSeq = 0;
  let unsubscribers = [];

  let activeOrchestrators = $derived(
    orchestrators.filter((o) => !isOrchestratorArchived(o)),
  );

  let selectedOrchestrator = $derived(
    orchestrators.find((o) => o.id === selectedOrchestratorId) ?? null,
  );

  function upsertOrchestrator(orch) {
    if (disposed || !orch || typeof orch.id !== "number") return;
    const exists = orchestrators.some((o) => o.id === orch.id);
    orchestrators = exists
      ? orchestrators.map((o) => (o.id === orch.id ? orch : o))
      : [orch, ...orchestrators];
  }

  function notifyIfArchived(orch) {
    if (!disposed && isOrchestratorArchived(orch)) {
      deps.onOrchestratorArchived?.(orch);
    }
  }

  function findNewlyFailedSubtask(prevOrch, nextOrch) {
    const subtasks = Array.isArray(nextOrch?.subtasks) ? nextOrch.subtasks : [];
    const prevSubtasks = Array.isArray(prevOrch?.subtasks)
      ? prevOrch.subtasks
      : [];
    for (const sub of subtasks) {
      if (sub?.status !== ORCHESTRATOR_SUBTASK_STATUS.FAILED) continue;
      const prevSub = prevSubtasks.find(
        (item) =>
          (item?.id != null && item.id === sub.id) ||
          (item?.issue_key && item.issue_key === sub.issue_key),
      );
      if (prevSub?.status !== ORCHESTRATOR_SUBTASK_STATUS.FAILED) {
        return sub;
      }
    }
    return null;
  }

  function notifySubtaskWorkflowFailed(subtask, orchError = "") {
    if (disposed) return;
    const reason =
      (typeof subtask?.error === "string" && subtask.error.trim()) ||
      (typeof orchError === "string" && orchError.trim()) ||
      "";
    const key =
      typeof subtask?.issue_key === "string" && subtask.issue_key.trim()
        ? subtask.issue_key.trim()
        : "";
    const message = key
      ? reason
        ? `Running workflow failed for ${key}: ${reason}`
        : `Running workflow failed for ${key}.`
      : reason
        ? `Running workflow failed: ${reason}`
        : "Running workflow failed.";
    deps.onToast?.(message, TOAST_TYPE.ERROR);
  }

  function selectOrchestrator(id) {
    if (disposed) return;
    selectedOrchestratorId = id ?? null;
  }

  function setErrorMsg(msg = "") {
    if (disposed) return;
    errorMsg = msg;
  }

  async function refresh() {
    if (disposed) return;
    const reqEpoch = epoch;
    const reqSeq = ++refreshReqSeq;
    loading = true;
    errorMsg = "";
    try {
      const list = await listOrchestrators(false);
      if (disposed || reqEpoch !== epoch || reqSeq !== refreshReqSeq) return;
      const incoming = Array.isArray(list) ? list : [];
      // Preserve a selected archived orchestrator already loaded in memory so its view stays readable.
      const selectedArchived =
        selectedOrchestratorId != null
          ? orchestrators.find(
              (o) =>
                o.id === selectedOrchestratorId &&
                isOrchestratorArchived(o) &&
                !incoming.some((item) => item.id === o.id),
            )
          : null;
      orchestrators = selectedArchived
        ? [...incoming, selectedArchived]
        : incoming;
    } catch (err) {
      if (disposed || reqEpoch !== epoch || reqSeq !== refreshReqSeq) return;
      errorMsg = err instanceof Error ? err.message : String(err);
    } finally {
      if (!disposed && reqEpoch === epoch && reqSeq === refreshReqSeq) {
        loading = false;
      }
    }
  }

  async function ensureLoaded(orchestratorId) {
    if (disposed || orchestratorId == null) return null;
    const existing = orchestrators.find((o) => o.id === orchestratorId);
    if (existing) return existing;
    const reqEpoch = epoch;
    try {
      const fetched = await getOrchestrator(orchestratorId);
      if (disposed || reqEpoch !== epoch || !fetched) return null;
      upsertOrchestrator(fetched);
      return fetched;
    } catch (err) {
      if (!disposed && reqEpoch === epoch) {
        errorMsg = err instanceof Error ? err.message : String(err);
      }
      return null;
    }
  }

  async function start(input) {
    if (disposed) return null;
    errorMsg = "";
    const created = await startOrchestrator(input);
    if (!disposed && created) {
      upsertOrchestrator(created);
      selectedOrchestratorId = created.id;
    }
    return created;
  }

  async function retrySubtask(orchestratorId, subtaskId) {
    if (disposed) return null;
    errorMsg = "";
    try {
      const updated = await retryOrchestratorSubtask(orchestratorId, subtaskId);
      if (!disposed && updated) {
        upsertOrchestrator(updated);
      }
      return updated;
    } catch (err) {
      if (!disposed) {
        const msg = err instanceof Error ? err.message : String(err);
        errorMsg = msg;
        const targetOrch = orchestrators.find((o) => o.id === orchestratorId);
        const targetSub = targetOrch?.subtasks?.find((s) => s.id === subtaskId);
        notifySubtaskWorkflowFailed({
          issue_key: targetSub?.issue_key ?? "",
          error: msg,
        });
      }
      return null;
    }
  }

  async function archive(orchestratorId, forceWorktree = false) {
    if (
      disposed ||
      orchestratorId == null ||
      archivingOrchestratorId !== null
    ) {
      return null;
    }
    const reqEpoch = epoch;
    archivingOrchestratorId = orchestratorId;
    errorMsg = "";
    try {
      const archived = await archiveOrchestrator(orchestratorId, forceWorktree);
      if (disposed || reqEpoch !== epoch) return null;
      if (archived) {
        upsertOrchestrator(archived);
        notifyIfArchived(archived);
      }
      return archived;
    } finally {
      if (
        !disposed &&
        reqEpoch === epoch &&
        archivingOrchestratorId === orchestratorId
      ) {
        archivingOrchestratorId = null;
      }
    }
  }

  function dispose() {
    disposed = true;
    epoch += 1;
    initialized = false;
    archivingOrchestratorId = null;
    for (const unsub of unsubscribers) {
      try {
        unsub?.();
      } catch {
        // Ignore cleanup errors
      }
    }
    unsubscribers = [];
  }

  function init() {
    if (initialized) return dispose;
    initialized = true;
    disposed = false;
    epoch += 1;
    const initEpoch = epoch;

    unsubscribers = [
      onOrchestratorUpdated((orch) => {
        if (disposed || initEpoch !== epoch) return;
        const prev = orchestrators.find((o) => o.id === orch?.id) ?? null;
        const newlyFailed = findNewlyFailedSubtask(prev, orch);
        upsertOrchestrator(orch);
        if (newlyFailed) {
          notifySubtaskWorkflowFailed(newlyFailed, orch?.error);
        }
        notifyIfArchived(orch);
      }),
    ];
    void refresh();
    return dispose;
  }

  return {
    get orchestrators() {
      return orchestrators;
    },
    get activeOrchestrators() {
      return activeOrchestrators;
    },
    get selectedOrchestratorId() {
      return selectedOrchestratorId;
    },
    get selectedOrchestrator() {
      return selectedOrchestrator;
    },
    get loading() {
      return loading;
    },
    get archivingOrchestratorId() {
      return archivingOrchestratorId;
    },
    get errorMsg() {
      return errorMsg;
    },
    upsertOrchestrator,
    selectOrchestrator,
    setErrorMsg,
    refresh,
    ensureLoaded,
    start,
    retrySubtask,
    archive,
    init,
    dispose,
  };
}
