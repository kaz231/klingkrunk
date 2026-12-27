import type {
  GithubDeviceFlowPollResult,
  GithubDeviceFlowStart,
} from "./types.js";

export type GithubDeviceFlowPollLike = Pick<
  GithubDeviceFlowPollResult,
  "status"
> &
  Partial<GithubDeviceFlowPollResult>;

export interface GithubDeviceFlowState<
  TFlow extends GithubDeviceFlowStart = GithubDeviceFlowStart,
> {
  starting: boolean;
  flow: TFlow | null;
  error: string;
}

export interface GithubDeviceFlowOptions<
  TFlow extends GithubDeviceFlowStart = GithubDeviceFlowStart,
  TPoll extends GithubDeviceFlowPollLike = GithubDeviceFlowPollLike,
> {
  startFlow: (clientId?: string | null) => Promise<TFlow | null | undefined>;
  pollFlow: (deviceCode: string, clientId: string) => Promise<TPoll>;
  onConnected?: (res: TPoll) => Promise<void> | void;
  onStateChange?: (state: GithubDeviceFlowState<TFlow>) => void;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (id: unknown) => void;
}

export interface GithubDeviceFlowController<
  TFlow extends GithubDeviceFlowStart = GithubDeviceFlowStart,
> {
  start: (clientId?: string | null) => Promise<TFlow | null>;
  cancel: () => void;
  reset: () => void;
  clearError: () => void;
  dispose: () => void;
  getState: () => GithubDeviceFlowState<TFlow>;
}

/**
 * Computes the next polling interval (in seconds) after a `slow_down` response.
 * Uses explicit server-reported interval when positive/finite, otherwise adds 5s.
 */
export function computeNextPollIntervalSecs(
  currentIntervalSecs: unknown,
  reportedIntervalSecs: unknown,
): number {
  const reported = Number(reportedIntervalSecs);
  if (
    reportedIntervalSecs != null &&
    reportedIntervalSecs !== "" &&
    typeof reportedIntervalSecs !== "boolean" &&
    Number.isFinite(reported) &&
    reported > 0
  ) {
    return Math.max(1, reported);
  }

  const current = Number(currentIntervalSecs);
  const base =
    currentIntervalSecs != null &&
    currentIntervalSecs !== "" &&
    typeof currentIntervalSecs !== "boolean" &&
    Number.isFinite(current) &&
    current > 0
      ? current
      : 5;
  return base + 5;
}

/**
 * Converts a polling interval in seconds into a clamped millisecond delay (>= 1000ms).
 */
export function getPollDelayMs(intervalSecs: unknown): number {
  const parsed = Number(intervalSecs);
  const secs =
    intervalSecs != null &&
    intervalSecs !== "" &&
    typeof intervalSecs !== "boolean" &&
    Number.isFinite(parsed) &&
    parsed > 0
      ? parsed
      : 5;
  return Math.max(1, secs) * 1000;
}

/**
 * Creates a race-safe GitHub OAuth Device Flow controller with generation guards,
 * `slow_down` backoff, expiry tracking, and deterministic timer cleanup.
 */
export function createGithubDeviceFlow<
  TFlow extends GithubDeviceFlowStart = GithubDeviceFlowStart,
  TPoll extends GithubDeviceFlowPollLike = GithubDeviceFlowPollLike,
>({
  startFlow,
  pollFlow,
  onConnected,
  onStateChange,
  now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
}: GithubDeviceFlowOptions<TFlow, TPoll>): GithubDeviceFlowController<TFlow> {
  let starting = false;
  let flow: TFlow | null = null;
  let error = "";
  let timerId: unknown = null;
  let runSeq = 0;
  let expiresAtMs: number | null = null;
  let disposed = false;

  function emit(): void {
    if (!disposed) {
      onStateChange?.({ starting, flow, error });
    }
  }

  function clearScheduledTimer(): void {
    if (timerId !== null) {
      clearTimer(timerId);
      timerId = null;
    }
  }

  function expireFlow(): void {
    error = "GitHub authorization expired";
    flow = null;
    expiresAtMs = null;
    emit();
  }

  function schedulePoll(seq: number, intervalSecs: unknown): void {
    clearScheduledTimer();
    if (disposed || seq !== runSeq || !flow) return;

    timerId = setTimer(async () => {
      timerId = null;
      if (disposed || seq !== runSeq || !flow) return;

      const activeFlow = flow;
      try {
        const res = await pollFlow(
          activeFlow.device_code,
          activeFlow.client_id,
        );
        if (disposed || seq !== runSeq || !flow) return;

        if (res?.status === "connected") {
          flow = null;
          expiresAtMs = null;
          emit();
          try {
            await onConnected?.(res);
          } catch (err) {
            if (!disposed && seq === runSeq) {
              error = String(err);
              emit();
            }
          }
        } else if (res?.status === "pending") {
          if (expiresAtMs !== null && now() >= expiresAtMs) {
            expireFlow();
          } else {
            schedulePoll(seq, flow.interval);
          }
        } else if (res?.status === "slow_down") {
          if (expiresAtMs !== null && now() >= expiresAtMs) {
            expireFlow();
          } else {
            const nextInterval = computeNextPollIntervalSecs(
              flow.interval,
              res.interval,
            );
            flow = { ...flow, interval: nextInterval };
            emit();
            schedulePoll(seq, nextInterval);
          }
        } else {
          error =
            res?.error || `GitHub authorization ${res?.status ?? "error"}`;
          flow = null;
          expiresAtMs = null;
          emit();
        }
      } catch (err) {
        if (disposed || seq !== runSeq) return;
        error = String(err);
        flow = null;
        expiresAtMs = null;
        emit();
      }
    }, getPollDelayMs(intervalSecs));
  }

  async function start(clientId: string | null = null): Promise<TFlow | null> {
    if (disposed || starting) return null;
    const seq = ++runSeq;
    clearScheduledTimer();
    expiresAtMs = null;
    starting = true;
    flow = null;
    error = "";
    emit();

    try {
      const nextFlow = await startFlow(clientId);
      if (disposed || seq !== runSeq) return null;

      if (!nextFlow) {
        starting = false;
        error = "Failed to start GitHub authorization";
        emit();
        return null;
      }

      flow = nextFlow;
      const expiresIn = Number(nextFlow.expires_in);
      expiresAtMs =
        nextFlow.expires_in != null &&
        Number.isFinite(expiresIn) &&
        expiresIn > 0
          ? now() + expiresIn * 1000
          : null;
      starting = false;
      emit();
      schedulePoll(seq, nextFlow.interval);
      return nextFlow;
    } catch (err) {
      if (!disposed && seq === runSeq) {
        starting = false;
        error = String(err);
        emit();
      }
      return null;
    }
  }

  function cancel(): void {
    runSeq += 1;
    clearScheduledTimer();
    expiresAtMs = null;
    starting = false;
    flow = null;
    emit();
  }

  function reset(): void {
    runSeq += 1;
    clearScheduledTimer();
    expiresAtMs = null;
    starting = false;
    flow = null;
    error = "";
    emit();
  }

  function clearError(): void {
    if (!error) return;
    error = "";
    emit();
  }

  function dispose(): void {
    disposed = true;
    runSeq += 1;
    clearScheduledTimer();
    expiresAtMs = null;
    starting = false;
    flow = null;
  }

  function getState(): GithubDeviceFlowState<TFlow> {
    return { starting, flow, error };
  }

  return {
    start,
    cancel,
    reset,
    clearError,
    dispose,
    getState,
  };
}
