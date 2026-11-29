// @ts-check

/**
 * Computes the next polling interval (in seconds) after a `slow_down` response.
 * Uses explicit server-reported interval when positive/finite, otherwise adds 5s.
 * @param {unknown} currentIntervalSecs
 * @param {unknown} reportedIntervalSecs
 * @returns {number}
 */
export function computeNextPollIntervalSecs(
  currentIntervalSecs,
  reportedIntervalSecs,
) {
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
 * @param {unknown} intervalSecs
 * @returns {number}
 */
export function getPollDelayMs(intervalSecs) {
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
 * @param {{
 *   startFlow: (clientId?: string | null) => Promise<any>,
 *   pollFlow: (deviceCode: string, clientId?: string | null) => Promise<any>,
 *   onConnected?: (res: any) => Promise<void> | void,
 *   onStateChange?: (state: { starting: boolean, flow: any, error: string }) => void,
 *   now?: () => number,
 *   setTimer?: (fn: () => void, ms: number) => any,
 *   clearTimer?: (id: any) => void,
 * }} options
 */
export function createGithubDeviceFlow({
  startFlow,
  pollFlow,
  onConnected,
  onStateChange,
  now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
}) {
  let starting = false;
  /** @type {any} */
  let flow = null;
  let error = "";
  /** @type {any} */
  let timerId = null;
  let runSeq = 0;
  /** @type {number | null} */
  let expiresAtMs = null;
  let disposed = false;

  function emit() {
    if (!disposed) {
      onStateChange?.({ starting, flow, error });
    }
  }

  function clearScheduledTimer() {
    if (timerId !== null) {
      clearTimer(timerId);
      timerId = null;
    }
  }

  function expireFlow() {
    error = "GitHub authorization expired";
    flow = null;
    expiresAtMs = null;
    emit();
  }

  /**
   * @param {number} seq
   * @param {unknown} intervalSecs
   */
  function schedulePoll(seq, intervalSecs) {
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

  async function start(clientId = null) {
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

  function cancel() {
    runSeq += 1;
    clearScheduledTimer();
    expiresAtMs = null;
    starting = false;
    flow = null;
    emit();
  }

  function reset() {
    runSeq += 1;
    clearScheduledTimer();
    expiresAtMs = null;
    starting = false;
    flow = null;
    error = "";
    emit();
  }

  function clearError() {
    if (!error) return;
    error = "";
    emit();
  }

  function dispose() {
    disposed = true;
    runSeq += 1;
    clearScheduledTimer();
    expiresAtMs = null;
    starting = false;
    flow = null;
  }

  function getState() {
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
