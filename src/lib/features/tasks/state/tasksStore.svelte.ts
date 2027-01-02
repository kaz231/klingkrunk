import { untrack } from "svelte";
import { SvelteDate, SvelteMap, SvelteSet } from "svelte/reactivity";
import { logger } from "$lib/transport/index.js";
import { TOAST_TYPE } from "$lib/ui";
import type { ToastType } from "$lib/ui/patterns/ToastBanner.svelte";
import { ProjectName, type Project } from "$lib/features/projects";
import {
  archiveTask,
  exportTaskExecution,
  getPrPollStatus,
  getTaskBlackboard,
  getTaskExportFilename,
  getTaskPrDetails,
  getTrackedPrStatuses,
  listTasks,
  listTaskSteps,
  listTaskTelemetry,
  refreshTaskIssue,
  refreshTrackedPrs as refreshTrackedPrsApi,
  rerunTaskSetup,
  retryIssueUpdateStep,
  retrySlackNotificationStep,
  retryTaskWorkflow,
} from "../api.js";
import { PR_STATE } from "../prCodeReview.js";
import {
  PR_POLL_STATUS,
  deriveMergeReadyTaskIds,
  mergePrDetailsWithPollerPayload,
  type PrPollerMergePayload,
} from "../prStatus.js";
import { STEP_STATUS } from "../stepStatus.js";
import {
  onOpenTaskPr,
  onOpenTaskWorkflow,
  onPrPollStatus,
  onPrUpdated,
  onTaskAgentTerminal,
  onTaskCreated,
  onTaskPrUpdated,
  onTaskStepLog,
  onTaskStepUpdated,
  onTaskTelemetryUpdated,
} from "../subscriptions.js";
import { SUB_WORKFLOW_EVENT_STEP_TYPES } from "../timeline.js";
import type {
  PrPollStatusPayload,
  PullRequestDetails,
  StepTelemetry,
  Task,
  TaskAgentTerminalEvent,
  TaskBlackboard,
  TaskStep,
} from "../types.js";

export interface ArchiveForcePrompt {
  task: Task;
  error: string;
}

export interface TasksSidebarTarget {
  type: string;
  stepKey?: string;
}

export interface OrchestratorArchivedLike {
  archived_at?: string | null;
  subtasks?: Array<{ task_id?: number | null }> | null;
}

export interface SaveExportDialogOptions {
  title?: string;
  defaultPath?: string;
  filters?: Array<{ name: string; extensions: string[] }>;
  canCreateDirectories?: boolean;
}

export interface TasksStoreDeps {
  onLoadProjects?: () => Promise<Project[]>;
  onRefreshProjectsMeta?: (projects: Project[]) => Promise<void> | void;
  onRefreshTaskGitInfo?: (task: Task) => Promise<void> | void;
  onClearTaskGitInfo?: (taskId: number) => void;
  onTaskAgentTerminal?: (payload: TaskAgentTerminalEvent, task: Task) => void;
  onClearTaskTabs?: (
    taskId: number,
    options?: { resetActive?: boolean },
  ) => void;
  onOpenTaskView?: () => void;
  onOpenSidebar?: (sidebar: TasksSidebarTarget) => void;
  onCloseSidebar?: () => void;
  onToast?: (message: string, type?: ToastType) => void;
  saveFileDialog?: (
    options?: SaveExportDialogOptions,
  ) => Promise<string | null>;
}

export interface TasksStore {
  readonly tasks: Task[];
  readonly selectedTaskId: number | null;
  readonly loading: boolean;
  readonly errorMsg: string;
  readonly refreshingJira: boolean;
  readonly stepsByTask: Record<number, TaskStep[]>;
  readonly telemetryByTask: Record<number, Record<string, StepTelemetry>>;
  readonly blackboardByTask: Record<number, TaskBlackboard | null>;
  readonly prDetailsByTask: Record<number, PullRequestDetails>;
  readonly prLoadingByTask: Record<number, boolean>;
  readonly prErrorByTask: Record<number, string | null>;
  readonly rerunningSetup: boolean;
  readonly archivingTaskId: number | null;
  readonly exportingTaskId: number | null;
  readonly archiveForcePrompt: ArchiveForcePrompt | null;
  readonly prPollStatus: PrPollStatusPayload;
  readonly selectedTask: Task | null;
  readonly selectedTaskSteps: TaskStep[];
  readonly inProgressTaskIds: SvelteSet<number>;
  readonly mergeReadyTaskIds: SvelteSet<number>;
  readonly selectedTaskTelemetryByStep: Record<string, StepTelemetry>;
  readonly selectedTaskBlackboard: TaskBlackboard | null;
  readonly selectedTaskPrDetails: PullRequestDetails | null;
  readonly selectedTaskPrLoading: boolean;
  readonly selectedTaskPrError: string | null;
  selectTask: (id: number | null) => void;
  setErrorMsg: (msg?: string) => void;
  dismissArchiveForcePrompt: () => void;
  loadInitialData: () => Promise<void>;
  loadTaskSteps: (taskId: number) => Promise<void>;
  loadTaskBlackboard: (taskId: number) => Promise<void>;
  loadTaskPrDetails: (
    task: Task | null | undefined,
    options?: { forceRefresh?: boolean },
  ) => Promise<void>;
  handleArchiveTask: (
    task: Task | null | undefined,
    forceWorktree?: boolean,
  ) => Promise<void>;
  handleExportTask: (task: Task | null | undefined) => Promise<void>;
  handleRerunSetup: (task?: Task | null) => Promise<void>;
  handleRetryWorkflow: (
    task?: Task | null,
    stepKey?: string | null,
  ) => Promise<void>;
  handleRetrySlackNotification: (
    task: Task | null | undefined,
    stepKey: string,
  ) => Promise<void>;
  handleRetryIssueUpdate: (
    task: Task | null | undefined,
    stepKey: string,
  ) => Promise<void>;
  handleRefreshTaskIssue: (task: Task | null | undefined) => Promise<void>;
  handleTaskCreated: (
    task: Task | null | undefined,
    options?: { navigate?: boolean },
  ) => void;
  handleTaskDeleted: (deletedTask: Task | number | null | undefined) => void;
  handleOrchestratorArchived: (
    orchestrator: OrchestratorArchivedLike | null | undefined,
  ) => void;
  refreshTrackedPrs: () => Promise<void>;
  syncProjectName: (project: { id?: number | null; name?: unknown }) => void;
  init: () => () => void;
  dispose: () => void;
}

interface PendingStepLogEntry {
  taskId: number;
  stepKey: string;
  chunks: string[];
}

interface ActiveStepLoadTracker {
  reqSeq: number;
  steps: Record<string, TaskStep>;
  telemetry: Record<string, StepTelemetry>;
}

/**
 * Create a reactive store managing tasks, workflow steps, telemetry, PR details,
 * PR poll status, rAF-batched step logs, and reactive task selection effects.
 */
export function createTasksStore(deps: TasksStoreDeps = {}): TasksStore {
  let tasks = $state<Task[]>([]);
  let selectedTaskId = $state<number | null>(null);
  let loading = $state(true);
  let errorMsg = $state("");
  let refreshingJira = $state(false);

  let stepsByTask = $state<Record<number, TaskStep[]>>({});
  let telemetryByTask = $state<Record<number, Record<string, StepTelemetry>>>(
    {},
  );
  let blackboardByTask = $state<Record<number, TaskBlackboard | null>>({});
  let prStatusByTask = $state<Record<number, PrPollerMergePayload>>({});
  let prDetailsByTask = $state<Record<number, PullRequestDetails>>({});
  let prLoadingByTask = $state<Record<number, boolean>>({});
  let prErrorByTask = $state<Record<number, string | null>>({});
  let rerunningSetup = $state(false);
  let archivingTaskId = $state<number | null>(null);
  let exportingTaskId = $state<number | null>(null);
  let archiveForcePrompt = $state<ArchiveForcePrompt | null>(null);
  let prPollStatus = $state<PrPollStatusPayload>({
    status: PR_POLL_STATUS.IDLE,
    completed: 0,
    total: 0,
    lastPolledAtMs: null,
    rateLimitedUntilMs: null,
  });

  const pendingStepLogs = new SvelteMap<string, PendingStepLogEntry>();
  let logFlushRafId: number | null = null;

  let initialized = false;
  let disposed = false;
  let epoch = 0;
  let initialDataReqSeq = 0;
  let loadedStepsByTask: Record<number, boolean> = Object.create(null);
  let activeStepLoadsByTask: Record<number, ActiveStepLoadTracker> =
    Object.create(null);
  let fullPrDetailsByTask: Record<number, string | true> = Object.create(null);
  const stepsReqSeqByTask: Record<number, number> = Object.create(null);
  const blackboardReqSeqByTask: Record<number, number> = Object.create(null);
  const prReqSeqByTask: Record<number, number> = Object.create(null);
  const taskActionSeqById: Record<number, number> = Object.create(null);
  let stopEffectRoot: (() => void) | null = null;
  let unsubscribers: Array<() => void> = [];
  let gitInterval: ReturnType<typeof setInterval> | null = null;
  let focusHandler: (() => void) | null = null;

  function stepLogBufferKey(taskId: number, stepKey: string): string {
    return `${taskId}\0${stepKey}`;
  }

  function clearPendingStepLogs(
    taskId: number,
    stepKey: string | null = null,
  ): void {
    if (stepKey !== null) {
      pendingStepLogs.delete(stepLogBufferKey(taskId, stepKey));
    } else {
      for (const [key, entry] of pendingStepLogs.entries()) {
        if (entry.taskId === taskId) {
          pendingStepLogs.delete(key);
        }
      }
    }
    if (pendingStepLogs.size === 0 && logFlushRafId !== null) {
      cancelAnimationFrame(logFlushRafId);
      logFlushRafId = null;
    }
  }

  function flushPendingStepLogs(
    filterTaskId: number | null = null,
    filterStepKey: string | null = null,
  ): void {
    if (disposed || pendingStepLogs.size === 0) return;

    const groupedByTask = new SvelteMap<number, SvelteMap<string, string>>();
    for (const [key, entry] of pendingStepLogs.entries()) {
      if (
        filterTaskId !== null &&
        (entry.taskId !== filterTaskId ||
          (filterStepKey !== null && entry.stepKey !== filterStepKey))
      ) {
        continue;
      }
      pendingStepLogs.delete(key);
      if (entry.chunks.length === 0) continue;
      let stepMap = groupedByTask.get(entry.taskId);
      if (!stepMap) {
        stepMap = new SvelteMap();
        groupedByTask.set(entry.taskId, stepMap);
      }
      stepMap.set(entry.stepKey, entry.chunks.join(""));
    }

    if (pendingStepLogs.size === 0 && logFlushRafId !== null) {
      cancelAnimationFrame(logFlushRafId);
      logFlushRafId = null;
    }

    if (groupedByTask.size === 0) return;

    let nextStepsByTask: Record<number, TaskStep[]> | null = null;
    for (const [taskId, stepChunks] of groupedByTask.entries()) {
      const activeLoad = activeStepLoadsByTask[taskId];
      if (activeLoad) {
        for (const [stepKey, appended] of stepChunks.entries()) {
          const patched = activeLoad.steps[stepKey];
          if (patched && appended) {
            activeLoad.steps[stepKey] = {
              ...patched,
              logs: (patched.logs ?? "") + appended,
            };
          }
        }
      }
      const existing = stepsByTask[taskId];
      if (!existing) continue;
      let changed = false;
      const updatedSteps = existing.map((s) => {
        const appended = stepChunks.get(s.step_key);
        if (!appended) return s;
        changed = true;
        return { ...s, logs: (s.logs ?? "") + appended };
      });
      if (changed) {
        if (!nextStepsByTask) {
          nextStepsByTask = { ...stepsByTask };
        }
        nextStepsByTask[taskId] = updatedSteps;
      }
    }
    if (nextStepsByTask) {
      stepsByTask = nextStepsByTask;
    }
  }

  function enqueueStepLog(
    taskId: number,
    stepKey: string,
    chunk: string,
  ): void {
    if (disposed || !chunk || !stepsByTask[taskId]) return;
    const key = stepLogBufferKey(taskId, stepKey);
    let entry = pendingStepLogs.get(key);
    if (!entry) {
      entry = { taskId, stepKey, chunks: [] };
      pendingStepLogs.set(key, entry);
    }
    entry.chunks.push(chunk);
    if (logFlushRafId === null) {
      logFlushRafId = requestAnimationFrame(() => {
        logFlushRafId = null;
        if (disposed) return;
        flushPendingStepLogs();
      });
    }
  }

  const selectedTask = $derived(
    tasks.find((t) => t.id === selectedTaskId) ?? null,
  );

  const selectedTaskSteps = $derived(
    selectedTask ? (stepsByTask[selectedTask.id] ?? []) : [],
  );

  const inProgressTaskIds = $derived(
    new SvelteSet(
      tasks
        .filter((t) => {
          const steps = stepsByTask[t.id];
          return steps !== undefined
            ? steps.some((s) => s.status === "in_progress")
            : Boolean(t.has_in_progress_step);
        })
        .map((t) => t.id),
    ),
  );

  const mergeReadyTaskIds = $derived(
    new SvelteSet(
      deriveMergeReadyTaskIds(tasks, prStatusByTask, prDetailsByTask),
    ),
  );

  const selectedTaskTelemetryByStep = $derived(
    selectedTask ? (telemetryByTask[selectedTask.id] ?? {}) : {},
  );

  const selectedTaskBlackboard = $derived(
    selectedTask ? (blackboardByTask[selectedTask.id] ?? null) : null,
  );

  const selectedTaskPrDetails = $derived(
    selectedTask ? (prDetailsByTask[selectedTask.id] ?? null) : null,
  );

  const selectedTaskPrLoading = $derived(
    selectedTask ? Boolean(prLoadingByTask[selectedTask.id]) : false,
  );

  const selectedTaskPrError = $derived(
    selectedTask ? (prErrorByTask[selectedTask.id] ?? null) : null,
  );

  const selectedTaskGitKey = $derived(
    selectedTask && !selectedTask.archived_at && selectedTask.worktree_path
      ? `${selectedTask.id}:${selectedTask.worktree_path}`
      : null,
  );

  const loadedSelectedTaskId = $derived(selectedTask?.id ?? null);

  const selectedTaskPrKey = $derived(
    selectedTask?.pr_url ? `${selectedTask.id}:${selectedTask.pr_url}` : null,
  );

  function selectTask(id: number | null): void {
    if (disposed) return;
    selectedTaskId = id;
  }

  function setErrorMsg(msg = ""): void {
    if (disposed) return;
    errorMsg = msg;
  }

  function dismissArchiveForcePrompt(): void {
    if (disposed) return;
    archiveForcePrompt = null;
  }

  function isTaskActionCurrent(
    taskId: number,
    reqEpoch: number,
    reqActionSeq: number,
  ): boolean {
    return (
      !disposed &&
      reqEpoch === epoch &&
      (taskActionSeqById[taskId] ?? 0) === reqActionSeq &&
      tasks.some((t) => t.id === taskId)
    );
  }

  async function loadTaskPrDetails(
    task: Task | null | undefined,
    { forceRefresh = false }: { forceRefresh?: boolean } = {},
  ): Promise<void> {
    if (disposed || !task?.id || !task?.pr_url) return;
    const taskId = task.id;
    const prUrl = task.pr_url;
    const reqEpoch = epoch;
    const reqSeq = (prReqSeqByTask[taskId] ?? 0) + 1;
    prReqSeqByTask[taskId] = reqSeq;
    prLoadingByTask = { ...prLoadingByTask, [taskId]: true };
    prErrorByTask = { ...prErrorByTask, [taskId]: null };
    try {
      const details = forceRefresh
        ? await getTaskPrDetails(task.project_id, prUrl, { forceRefresh: true })
        : await getTaskPrDetails(task.project_id, prUrl);
      if (disposed || reqEpoch !== epoch || prReqSeqByTask[taskId] !== reqSeq) {
        return;
      }
      fullPrDetailsByTask[taskId] = prUrl;
      prDetailsByTask = { ...prDetailsByTask, [taskId]: details };
    } catch (err) {
      if (disposed || reqEpoch !== epoch || prReqSeqByTask[taskId] !== reqSeq) {
        return;
      }
      prErrorByTask = { ...prErrorByTask, [taskId]: String(err) };
    } finally {
      if (
        !disposed &&
        reqEpoch === epoch &&
        prReqSeqByTask[taskId] === reqSeq
      ) {
        prLoadingByTask = { ...prLoadingByTask, [taskId]: false };
      }
    }
  }

  function reconcileExistingLogs(
    logs: string,
    existing: TaskStep | undefined,
  ): string {
    const existingLogs = existing?.logs ?? "";
    if (existingLogs.length > logs.length && existingLogs.startsWith(logs)) {
      return existingLogs;
    }
    return logs;
  }

  function mergeLoadedSteps(
    fetchedSteps: TaskStep[],
    existingSteps: TaskStep[] | undefined,
    patchedDuringLoad: Record<string, TaskStep>,
  ): TaskStep[] {
    const existingByKey: Record<string, TaskStep> = Object.create(null);
    for (const s of existingSteps ?? []) {
      existingByKey[s.step_key] = s;
    }
    const seenKeys: Record<string, boolean> = Object.create(null);
    const merged = fetchedSteps.map((fetched) => {
      seenKeys[fetched.step_key] = true;
      const existing = existingByKey[fetched.step_key];
      const patched = patchedDuringLoad[fetched.step_key];
      if (patched) {
        const patchedLogs = patched.logs ?? "";
        const fetchedLogs = fetched.logs ?? "";
        const isResetStatus =
          patched.status === "pending" || patched.status === "in_progress";
        let logs =
          patchedLogs.length >= fetchedLogs.length || isResetStatus
            ? patchedLogs
            : fetchedLogs.startsWith(patchedLogs)
              ? fetchedLogs
              : patchedLogs;
        logs = reconcileExistingLogs(logs, existing);
        return logs === patched.logs ? patched : { ...patched, logs };
      }
      if (!existing) return fetched;
      const fetchedLogs = fetched.logs ?? "";
      const logs = reconcileExistingLogs(fetchedLogs, existing);
      return logs === fetchedLogs ? fetched : { ...fetched, logs };
    });
    for (const stepKey of Object.keys(patchedDuringLoad)) {
      if (!seenKeys[stepKey]) {
        const patched = patchedDuringLoad[stepKey];
        const logs = reconcileExistingLogs(
          patched.logs ?? "",
          existingByKey[stepKey],
        );
        merged.push(logs === patched.logs ? patched : { ...patched, logs });
      }
    }
    return merged;
  }

  async function loadTaskBlackboard(taskId: number): Promise<void> {
    if (disposed || !taskId) return;
    const reqEpoch = epoch;
    const reqSeq = (blackboardReqSeqByTask[taskId] ?? 0) + 1;
    blackboardReqSeqByTask[taskId] = reqSeq;
    try {
      const blackboard = await getTaskBlackboard(taskId);
      if (
        disposed ||
        reqEpoch !== epoch ||
        blackboardReqSeqByTask[taskId] !== reqSeq
      ) {
        return;
      }
      blackboardByTask = {
        ...blackboardByTask,
        [taskId]: blackboard ?? null,
      };
    } catch (err) {
      if (
        disposed ||
        reqEpoch !== epoch ||
        blackboardReqSeqByTask[taskId] !== reqSeq
      ) {
        return;
      }
      logger.warn(
        "features.tasks",
        "Failed to load task blackboard",
        { task_id: taskId },
        err,
      );
    }
  }

  async function loadTaskSteps(taskId: number): Promise<void> {
    if (disposed || !taskId) return;
    const reqEpoch = epoch;
    const reqSeq = (stepsReqSeqByTask[taskId] ?? 0) + 1;
    stepsReqSeqByTask[taskId] = reqSeq;
    flushPendingStepLogs(taskId);
    const loadTracker: ActiveStepLoadTracker = {
      reqSeq,
      steps: Object.create(null),
      telemetry: Object.create(null),
    };
    activeStepLoadsByTask[taskId] = loadTracker;
    try {
      const [steps, telemetryList] = await Promise.all([
        listTaskSteps(taskId),
        listTaskTelemetry(taskId),
      ]);
      if (
        disposed ||
        reqEpoch !== epoch ||
        stepsReqSeqByTask[taskId] !== reqSeq
      ) {
        return;
      }
      delete activeStepLoadsByTask[taskId];
      const mergedSteps = mergeLoadedSteps(
        steps,
        stepsByTask[taskId],
        loadTracker.steps,
      );
      loadedStepsByTask[taskId] = true;
      stepsByTask = {
        ...stepsByTask,
        [taskId]: mergedSteps,
      };
      const byStep: Record<string, StepTelemetry> = {
        ...(telemetryByTask[taskId] ?? {}),
      };
      for (const item of telemetryList) {
        byStep[item.step_key] = item;
      }
      for (const stepKey of Object.keys(loadTracker.telemetry)) {
        byStep[stepKey] = loadTracker.telemetry[stepKey];
      }
      telemetryByTask = {
        ...telemetryByTask,
        [taskId]: byStep,
      };
      flushPendingStepLogs(taskId);
    } catch (err) {
      if (
        disposed ||
        reqEpoch !== epoch ||
        stepsReqSeqByTask[taskId] !== reqSeq
      ) {
        return;
      }
      delete activeStepLoadsByTask[taskId];
      logger.warn(
        "features.tasks",
        "Failed to load task steps and telemetry",
        { task_id: taskId },
        err,
      );
    }
  }

  async function handleArchiveTask(
    task: Task | null | undefined,
    forceWorktree = false,
  ): Promise<void> {
    if (disposed || !task || task.archived_at || archivingTaskId === task.id) {
      return;
    }
    const reqEpoch = epoch;
    const reqActionSeq = taskActionSeqById[task.id] ?? 0;
    archivingTaskId = task.id;
    errorMsg = "";
    try {
      const updated = await archiveTask(task.id, forceWorktree);
      if (!isTaskActionCurrent(task.id, reqEpoch, reqActionSeq)) return;
      tasks = tasks.map((t) => (t.id === updated.id ? updated : t));
      deps.onClearTaskTabs?.(task.id, { resetActive: true });
      deps.onClearTaskGitInfo?.(task.id);
      archiveForcePrompt = null;
    } catch (err) {
      if (!isTaskActionCurrent(task.id, reqEpoch, reqActionSeq)) return;
      const msg = String(err);
      if (!forceWorktree) {
        archiveForcePrompt = { task, error: msg };
      } else {
        archiveForcePrompt = null;
        errorMsg = msg;
      }
    } finally {
      if (!disposed && reqEpoch === epoch && archivingTaskId === task.id) {
        archivingTaskId = null;
      }
    }
  }

  async function handleExportTask(
    task: Task | null | undefined,
  ): Promise<void> {
    if (disposed || !task || exportingTaskId === task.id) {
      return;
    }
    const reqEpoch = epoch;
    const reqActionSeq = taskActionSeqById[task.id] ?? 0;
    exportingTaskId = task.id;
    errorMsg = "";
    try {
      const defaultPath = await getTaskExportFilename(task.id);
      if (!isTaskActionCurrent(task.id, reqEpoch, reqActionSeq)) return;
      if (!deps.saveFileDialog) {
        throw new Error("Save file dialog is unavailable");
      }
      const selectedPath = await deps.saveFileDialog({
        title: "Export Workflow Execution",
        defaultPath,
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (!isTaskActionCurrent(task.id, reqEpoch, reqActionSeq)) return;
      if (!selectedPath) {
        return;
      }
      await exportTaskExecution(task.id, selectedPath);
      if (!isTaskActionCurrent(task.id, reqEpoch, reqActionSeq)) return;
      deps.onToast?.("Workflow execution exported.", TOAST_TYPE.SUCCESS);
    } catch (err) {
      logger.error(
        "features.tasks",
        "Failed to export workflow execution",
        { task_id: task.id },
        err,
      );
      if (!isTaskActionCurrent(task.id, reqEpoch, reqActionSeq)) return;
      errorMsg = String(err);
    } finally {
      if (!disposed && reqEpoch === epoch && exportingTaskId === task.id) {
        exportingTaskId = null;
      }
    }
  }

  async function handleRerunSetup(
    task: Task | null = selectedTask,
  ): Promise<void> {
    if (disposed || !task || rerunningSetup) return;
    const reqEpoch = epoch;
    const reqActionSeq = taskActionSeqById[task.id] ?? 0;
    rerunningSetup = true;
    errorMsg = "";
    try {
      const step = await rerunTaskSetup(task.id);
      if (!isTaskActionCurrent(task.id, reqEpoch, reqActionSeq)) return;
      clearPendingStepLogs(task.id, step.step_key);
      const existing = stepsByTask[task.id] ?? [];
      const idx = existing.findIndex((s) => s.step_key === step.step_key);
      const updated =
        idx >= 0
          ? existing.map((s) => (s.step_key === step.step_key ? step : s))
          : [...existing, step];
      stepsByTask = {
        ...stepsByTask,
        [task.id]: updated,
      };
      deps.onOpenSidebar?.({ type: "logs", stepKey: step.step_key });
    } catch (err) {
      if (!isTaskActionCurrent(task.id, reqEpoch, reqActionSeq)) return;
      errorMsg = String(err);
    } finally {
      if (!disposed && reqEpoch === epoch) {
        rerunningSetup = false;
      }
    }
  }

  async function handleRetryWorkflow(
    task: Task | null = selectedTask,
    stepKey: string | null = null,
  ): Promise<void> {
    if (disposed || !task || rerunningSetup) return;
    const reqEpoch = epoch;
    const reqActionSeq = taskActionSeqById[task.id] ?? 0;
    rerunningSetup = true;
    errorMsg = "";
    try {
      const resetSteps = await retryTaskWorkflow(task.id, stepKey);
      if (!isTaskActionCurrent(task.id, reqEpoch, reqActionSeq)) return;
      if (resetSteps.length > 0) {
        for (const s of resetSteps) {
          clearPendingStepLogs(task.id, s.step_key);
        }
        const byKey = new SvelteMap(
          (stepsByTask[task.id] ?? []).map((s) => [s.step_key, s]),
        );
        for (const s of resetSteps) {
          byKey.set(s.step_key, s);
        }
        stepsByTask = {
          ...stepsByTask,
          [task.id]: Array.from(byKey.values()),
        };
        const existingTelemetry = { ...(telemetryByTask[task.id] ?? {}) };
        for (const s of resetSteps) {
          delete existingTelemetry[s.step_key];
        }
        telemetryByTask = {
          ...telemetryByTask,
          [task.id]: existingTelemetry,
        };
        deps.onOpenSidebar?.({
          type: "logs",
          stepKey: resetSteps[0].step_key,
        });
      }
    } catch (err) {
      if (!isTaskActionCurrent(task.id, reqEpoch, reqActionSeq)) return;
      errorMsg = String(err);
    } finally {
      if (!disposed && reqEpoch === epoch) {
        rerunningSetup = false;
      }
    }
  }

  async function handleRetrySlackNotification(
    task: Task | null | undefined = selectedTask,
    stepKey?: string,
  ): Promise<void> {
    if (disposed || !task || !stepKey) return;
    const reqEpoch = epoch;
    const reqActionSeq = taskActionSeqById[task.id] ?? 0;
    try {
      await retrySlackNotificationStep(task.id, stepKey);
      if (!isTaskActionCurrent(task.id, reqEpoch, reqActionSeq)) return;
    } catch (err) {
      if (!isTaskActionCurrent(task.id, reqEpoch, reqActionSeq)) return;
      errorMsg = String(err);
    }
  }

  async function handleRetryIssueUpdate(
    task: Task | null | undefined = selectedTask,
    stepKey?: string,
  ): Promise<void> {
    if (disposed || !task || !stepKey) return;
    const reqEpoch = epoch;
    const reqActionSeq = taskActionSeqById[task.id] ?? 0;
    try {
      await retryIssueUpdateStep(task.id, stepKey);
      if (!isTaskActionCurrent(task.id, reqEpoch, reqActionSeq)) return;
    } catch (err) {
      if (!isTaskActionCurrent(task.id, reqEpoch, reqActionSeq)) return;
      errorMsg = String(err);
    }
  }

  function applyPollerPrStatus(
    payload: PrPollerMergePayload | null | undefined,
    targetTask: Task | null,
    { isStartupHydration = false }: { isStartupHydration?: boolean } = {},
  ): void {
    if (!payload?.task_id) return;
    const taskId = payload.task_id;
    if (
      targetTask?.pr_url &&
      payload.pr_url &&
      targetTask.pr_url !== payload.pr_url
    ) {
      return;
    }

    if (
      !(payload.last_error && !payload.details && taskId in prStatusByTask) &&
      !(isStartupHydration && taskId in prStatusByTask)
    ) {
      prStatusByTask = { ...prStatusByTask, [taskId]: payload };
    }

    if (isStartupHydration && taskId in prDetailsByTask) {
      return;
    }

    const existing = prDetailsByTask[taskId] ?? null;
    if (payload.last_error && !payload.details) {
      if (!isStartupHydration || !(taskId in prErrorByTask)) {
        prErrorByTask = { ...prErrorByTask, [taskId]: payload.last_error };
      }
      return;
    }

    prErrorByTask = { ...prErrorByTask, [taskId]: null };
    const merged = mergePrDetailsWithPollerPayload(
      existing,
      payload,
      targetTask?.pr_url,
    );
    if (merged) {
      if (payload.details) {
        fullPrDetailsByTask[taskId] =
          targetTask?.pr_url ?? payload.pr_url ?? merged.url ?? true;
      }
      prDetailsByTask = { ...prDetailsByTask, [taskId]: merged };
    }
  }

  async function loadInitialData(): Promise<void> {
    if (disposed) return;
    const reqEpoch = epoch;
    const reqSeq = ++initialDataReqSeq;
    loading = true;
    errorMsg = "";
    try {
      const [taskList, projectList, trackedPrStatuses] = await Promise.all([
        listTasks(),
        deps.onLoadProjects ? deps.onLoadProjects() : Promise.resolve([]),
        getTrackedPrStatuses().catch((err) => {
          logger.warn(
            "features.tasks",
            "Failed to load tracked PR statuses",
            undefined,
            err,
          );
          return [];
        }),
      ]);
      if (disposed || reqEpoch !== epoch || reqSeq !== initialDataReqSeq) {
        return;
      }
      tasks = taskList;

      if (Array.isArray(trackedPrStatuses) && trackedPrStatuses.length > 0) {
        const tasksById = new SvelteMap(taskList.map((t) => [t.id, t]));
        for (const status of trackedPrStatuses) {
          const task = status?.task_id
            ? (tasksById.get(status.task_id) ?? null)
            : null;
          if (!task?.pr_url) continue;
          applyPollerPrStatus(status, task, { isStartupHydration: true });
        }
      }

      if (
        taskList.length > 0 &&
        !taskList.some((t) => t.id === selectedTaskId)
      ) {
        selectedTaskId = taskList[0].id;
      }

      await deps.onRefreshProjectsMeta?.(projectList);
      if (disposed || reqEpoch !== epoch || reqSeq !== initialDataReqSeq) {
        return;
      }
    } catch (err) {
      if (disposed || reqEpoch !== epoch || reqSeq !== initialDataReqSeq) {
        return;
      }
      errorMsg = String(err);
    } finally {
      if (!disposed && reqEpoch === epoch && reqSeq === initialDataReqSeq) {
        loading = false;
      }
    }
  }

  async function handleRefreshTaskIssue(
    task: Task | null | undefined,
  ): Promise<void> {
    if (disposed || !task || refreshingJira) return;
    const reqEpoch = epoch;
    const reqActionSeq = taskActionSeqById[task.id] ?? 0;
    refreshingJira = true;
    errorMsg = "";
    try {
      const updated = await refreshTaskIssue(task.id);
      if (!isTaskActionCurrent(task.id, reqEpoch, reqActionSeq)) return;
      tasks = tasks.map((t) => (t.id === updated.id ? updated : t));
    } catch (err) {
      if (!isTaskActionCurrent(task.id, reqEpoch, reqActionSeq)) return;
      errorMsg = String(err);
    } finally {
      if (!disposed && reqEpoch === epoch) {
        refreshingJira = false;
      }
    }
  }

  function handleTaskCreated(
    task: Task | null | undefined,
    { navigate = true }: { navigate?: boolean } = {},
  ): void {
    if (disposed || !task) return;
    tasks = [task, ...tasks.filter((t) => t.id !== task.id)];
    if (navigate) {
      selectedTaskId = task.id;
      deps.onOpenTaskView?.();
    }
  }

  function omitKey<TValue>(
    obj: Record<number, TValue>,
    key: number,
  ): Record<number, TValue> {
    if (!(key in obj)) return obj;
    const { [key]: _, ...rest } = obj;
    return rest;
  }

  function handleTaskDeleted(
    deletedTask: Task | number | null | undefined,
  ): void {
    if (disposed || !deletedTask) return;
    const taskId =
      typeof deletedTask === "object" ? deletedTask.id : deletedTask;
    if (!taskId) return;
    taskActionSeqById[taskId] = (taskActionSeqById[taskId] ?? 0) + 1;
    stepsReqSeqByTask[taskId] = (stepsReqSeqByTask[taskId] ?? 0) + 1;
    blackboardReqSeqByTask[taskId] = (blackboardReqSeqByTask[taskId] ?? 0) + 1;
    prReqSeqByTask[taskId] = (prReqSeqByTask[taskId] ?? 0) + 1;
    delete loadedStepsByTask[taskId];
    delete activeStepLoadsByTask[taskId];
    delete fullPrDetailsByTask[taskId];
    clearPendingStepLogs(taskId);
    deps.onClearTaskTabs?.(taskId, { resetActive: false });
    deps.onClearTaskGitInfo?.(taskId);
    if (archiveForcePrompt?.task?.id === taskId) {
      archiveForcePrompt = null;
    }
    stepsByTask = omitKey(stepsByTask, taskId);
    telemetryByTask = omitKey(telemetryByTask, taskId);
    blackboardByTask = omitKey(blackboardByTask, taskId);
    prStatusByTask = omitKey(prStatusByTask, taskId);
    prDetailsByTask = omitKey(prDetailsByTask, taskId);
    prLoadingByTask = omitKey(prLoadingByTask, taskId);
    prErrorByTask = omitKey(prErrorByTask, taskId);
    const remaining = tasks.filter((t) => t.id !== taskId);
    tasks = remaining;
    if (selectedTaskId === taskId) {
      selectedTaskId = remaining[0]?.id ?? null;
      deps.onCloseSidebar?.();
    }
  }

  function handleOrchestratorArchived(
    orchestrator: OrchestratorArchivedLike | null | undefined,
  ): void {
    if (disposed || !orchestrator) return;
    const taskIds = new SvelteSet<number>(
      (Array.isArray(orchestrator.subtasks) ? orchestrator.subtasks : [])
        .map((s) => s.task_id)
        .filter((id): id is number => id != null),
    );
    if (taskIds.size === 0) return;
    const archivedAt =
      orchestrator.archived_at || new SvelteDate().toISOString();
    const newlyArchivedIds: number[] = [];
    tasks = tasks.map((t) => {
      if (!taskIds.has(t.id) || t.archived_at) return t;
      newlyArchivedIds.push(t.id);
      return {
        ...t,
        archived_at: archivedAt,
        worktree_name: "",
        worktree_path: "",
        has_in_progress_step: false,
      };
    });
    for (const taskId of newlyArchivedIds) {
      deps.onClearTaskTabs?.(taskId, { resetActive: true });
      deps.onClearTaskGitInfo?.(taskId);
    }
  }

  function syncProjectName(project: {
    id?: number | null;
    name?: unknown;
  }): void {
    if (disposed) return;
    const nextTasks = ProjectName.syncItems(tasks, project);
    if (nextTasks !== tasks) {
      tasks = nextTasks;
    }
  }

  async function refreshTrackedPrs(): Promise<void> {
    if (disposed) return;
    try {
      await refreshTrackedPrsApi();
    } catch (err) {
      if (disposed) return;
      logger.warn(
        "features.tasks",
        "Failed to refresh tracked PRs",
        undefined,
        err,
      );
    }
  }

  function dispose(): void {
    disposed = true;
    epoch += 1;
    activeStepLoadsByTask = Object.create(null);
    if (!initialized && unsubscribers.length === 0 && !stopEffectRoot) return;
    initialized = false;
    if (stopEffectRoot) {
      stopEffectRoot();
      stopEffectRoot = null;
    }
    for (const unsub of unsubscribers) {
      unsub();
    }
    unsubscribers = [];
    if (logFlushRafId !== null) {
      cancelAnimationFrame(logFlushRafId);
      logFlushRafId = null;
    }
    pendingStepLogs.clear();
    if (gitInterval !== null) {
      clearInterval(gitInterval);
      gitInterval = null;
    }
    if (focusHandler) {
      window.removeEventListener("focus", focusHandler);
      focusHandler = null;
    }
  }

  function init(): () => void {
    if (initialized) return dispose;
    initialized = true;
    disposed = false;
    epoch += 1;
    const initEpoch = epoch;
    loadedStepsByTask = Object.create(null);
    activeStepLoadsByTask = Object.create(null);
    fullPrDetailsByTask = Object.create(null);
    prLoadingByTask = {};
    rerunningSetup = false;
    archivingTaskId = null;
    exportingTaskId = null;
    refreshingJira = false;

    loadInitialData();
    getPrPollStatus()
      .then((status) => {
        if (!disposed && initEpoch === epoch && status) prPollStatus = status;
      })
      .catch((err) => {
        if (disposed || initEpoch !== epoch) return;
        logger.warn(
          "features.tasks",
          "Failed to load PR poll status",
          undefined,
          err,
        );
      });

    stopEffectRoot = $effect.root(() => {
      $effect(() => {
        if (!selectedTaskGitKey) return;
        untrack(() => {
          if (selectedTask) {
            deps.onRefreshTaskGitInfo?.(selectedTask);
          }
        });
      });

      $effect(() => {
        const taskId = loadedSelectedTaskId;
        if (!taskId) return;
        untrack(() => {
          if (!loadedStepsByTask[taskId]) {
            loadTaskSteps(taskId);
            loadTaskBlackboard(taskId);
          }
        });
      });

      $effect(() => {
        if (!selectedTaskPrKey) return;
        untrack(() => {
          const task = selectedTask;
          if (
            task &&
            task.pr_url &&
            fullPrDetailsByTask[task.id] !== task.pr_url &&
            !prLoadingByTask[task.id] &&
            (!prErrorByTask[task.id] || prDetailsByTask[task.id])
          ) {
            loadTaskPrDetails(task);
          }
        });
      });
    });

    unsubscribers = [
      onTaskStepLog((payload) => {
        if (disposed || initEpoch !== epoch) return;
        const { task_id, step_key, chunk } = payload;
        enqueueStepLog(task_id, step_key, chunk);
      }),
      onTaskStepUpdated((payload) => {
        if (disposed || initEpoch !== epoch) return;
        const { task_id, step } = payload;
        flushPendingStepLogs(task_id, step.step_key);
        const existing = stepsByTask[task_id] ?? [];
        const prevStep = existing.find((s) => s.step_key === step.step_key);
        const isResetStatus =
          step.status === "pending" || step.status === "in_progress";
        const mergedLogs =
          typeof step.logs === "string"
            ? step.logs.length > 0 || isResetStatus
              ? step.logs
              : (prevStep?.logs ?? "")
            : isResetStatus
              ? ""
              : (prevStep?.logs ?? "");
        const mergedStep =
          mergedLogs === step.logs ? step : { ...step, logs: mergedLogs };
        const next = prevStep
          ? existing.map((s) => (s.step_key === step.step_key ? mergedStep : s))
          : [...existing, mergedStep];
        const activeLoad = activeStepLoadsByTask[task_id];
        if (activeLoad) {
          activeLoad.steps[step.step_key] = mergedStep;
        }
        stepsByTask = {
          ...stepsByTask,
          [task_id]: next,
        };
        if (
          (task_id === selectedTaskId || task_id in blackboardByTask) &&
          (step.status === STEP_STATUS.COMPLETED ||
            step.status === STEP_STATUS.FAILED ||
            SUB_WORKFLOW_EVENT_STEP_TYPES.has(step.step_type))
        ) {
          loadTaskBlackboard(task_id);
        }
      }),
      onTaskAgentTerminal((payload) => {
        if (disposed || initEpoch !== epoch) return;
        const task = tasks.find((t) => t.id === payload.task_id) ?? null;
        if (!task || task.archived_at) return;
        deps.onTaskAgentTerminal?.(payload, task);
      }),
      onTaskTelemetryUpdated((payload) => {
        if (disposed || initEpoch !== epoch) return;
        const { task_id, step_key } = payload;
        const activeLoad = activeStepLoadsByTask[task_id];
        if (activeLoad) {
          activeLoad.telemetry[step_key] = payload;
        }
        const existing = telemetryByTask[task_id] ?? {};
        telemetryByTask = {
          ...telemetryByTask,
          [task_id]: {
            ...existing,
            [step_key]: payload,
          },
        };
      }),
      onTaskPrUpdated((payload) => {
        if (disposed || initEpoch !== epoch) return;
        const { taskId, prUrl } = payload;
        const prevTask = tasks.find((t) => t.id === taskId);
        const urlChanged = prevTask?.pr_url !== prUrl;
        tasks = tasks.map((t) =>
          t.id === taskId ? { ...t, pr_url: prUrl } : t,
        );
        if (urlChanged) {
          delete fullPrDetailsByTask[taskId];
          prStatusByTask = omitKey(prStatusByTask, taskId);
          prDetailsByTask = omitKey(prDetailsByTask, taskId);
          prErrorByTask = omitKey(prErrorByTask, taskId);
        }
        const updatedTask = tasks.find((t) => t.id === taskId);
        if (updatedTask && taskId === selectedTaskId) {
          loadTaskPrDetails(updatedTask);
        }
        if (taskId === selectedTaskId || taskId in blackboardByTask) {
          loadTaskBlackboard(taskId);
        }
      }),
      onPrUpdated((payload) => {
        if (disposed || initEpoch !== epoch) return;
        if (!payload?.task_id) return;
        const taskId = payload.task_id;
        const targetTask = tasks.find((t) => t.id === taskId) ?? null;
        applyPollerPrStatus(payload, targetTask);
        if (
          taskId === selectedTaskId &&
          targetTask &&
          !payload.details &&
          !payload.last_error &&
          !payload.merged &&
          payload.pr_state !== PR_STATE.MERGED &&
          !prLoadingByTask[taskId]
        ) {
          loadTaskPrDetails(targetTask);
        }
      }),
      onOpenTaskPr((payload) => {
        if (disposed || initEpoch !== epoch) return;
        const { taskId } = payload ?? {};
        if (!taskId) return;
        const targetTask = tasks.find((t) => t.id === taskId);
        if (!targetTask) return;
        selectedTaskId = taskId;
        deps.onOpenTaskView?.();
        deps.onOpenSidebar?.({ type: "pr" });
        loadTaskPrDetails(targetTask);
      }),
      onOpenTaskWorkflow((payload) => {
        if (disposed || initEpoch !== epoch) return;
        const { taskId } = payload ?? {};
        if (
          typeof taskId !== "number" ||
          !Number.isInteger(taskId) ||
          taskId <= 0
        ) {
          logger.warn(
            "features.tasks",
            "Ignoring open-task-workflow event with invalid taskId",
            { task_id: taskId ?? null },
          );
          return;
        }
        const targetTask = tasks.find((t) => t.id === taskId);
        if (!targetTask) {
          logger.warn(
            "features.tasks",
            "Ignoring open-task-workflow event for unknown task",
            { task_id: taskId },
          );
          return;
        }
        selectedTaskId = taskId;
        deps.onOpenTaskView?.();
      }),
      onPrPollStatus((payload) => {
        if (disposed || initEpoch !== epoch) return;
        if (payload) prPollStatus = payload;
      }),
      onTaskCreated((task) => {
        if (disposed || initEpoch !== epoch) return;
        handleTaskCreated(task, { navigate: false });
      }),
    ];

    gitInterval = setInterval(() => {
      if (!disposed && selectedTask) {
        deps.onRefreshTaskGitInfo?.(selectedTask);
      }
    }, 5_000);

    focusHandler = () => {
      if (!disposed && selectedTask) {
        deps.onRefreshTaskGitInfo?.(selectedTask);
      }
    };
    window.addEventListener("focus", focusHandler);

    return dispose;
  }

  return {
    get tasks() {
      return tasks;
    },
    get selectedTaskId() {
      return selectedTaskId;
    },
    get loading() {
      return loading;
    },
    get errorMsg() {
      return errorMsg;
    },
    get refreshingJira() {
      return refreshingJira;
    },
    get stepsByTask() {
      return stepsByTask;
    },
    get telemetryByTask() {
      return telemetryByTask;
    },
    get blackboardByTask() {
      return blackboardByTask;
    },
    get prDetailsByTask() {
      return prDetailsByTask;
    },
    get prLoadingByTask() {
      return prLoadingByTask;
    },
    get prErrorByTask() {
      return prErrorByTask;
    },
    get rerunningSetup() {
      return rerunningSetup;
    },
    get archivingTaskId() {
      return archivingTaskId;
    },
    get exportingTaskId() {
      return exportingTaskId;
    },
    get archiveForcePrompt() {
      return archiveForcePrompt;
    },
    get prPollStatus() {
      return prPollStatus;
    },
    get selectedTask() {
      return selectedTask;
    },
    get selectedTaskSteps() {
      return selectedTaskSteps;
    },
    get inProgressTaskIds() {
      return inProgressTaskIds;
    },
    get mergeReadyTaskIds() {
      return mergeReadyTaskIds;
    },
    get selectedTaskTelemetryByStep() {
      return selectedTaskTelemetryByStep;
    },
    get selectedTaskBlackboard() {
      return selectedTaskBlackboard;
    },
    get selectedTaskPrDetails() {
      return selectedTaskPrDetails;
    },
    get selectedTaskPrLoading() {
      return selectedTaskPrLoading;
    },
    get selectedTaskPrError() {
      return selectedTaskPrError;
    },
    selectTask,
    setErrorMsg,
    dismissArchiveForcePrompt,
    loadInitialData,
    loadTaskSteps,
    loadTaskBlackboard,
    loadTaskPrDetails,
    handleArchiveTask,
    handleExportTask,
    handleRerunSetup,
    handleRetryWorkflow,
    handleRetrySlackNotification,
    handleRetryIssueUpdate,
    handleRefreshTaskIssue,
    handleTaskCreated,
    handleTaskDeleted,
    handleOrchestratorArchived,
    refreshTrackedPrs,
    syncProjectName,
    init,
    dispose,
  };
}
