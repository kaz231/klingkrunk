// @ts-check

/**
 * Extracts a human-readable error message from a thrown value or `{ ok: false, error }` store result.
 *
 * @param {unknown} errorOrResult
 * @param {string} [fallback]
 * @returns {string}
 */
export function resolveActionErrorMessage(
  errorOrResult,
  fallback = "Action failed.",
) {
  if (errorOrResult instanceof Error) {
    return errorOrResult.message || fallback;
  }
  if (
    errorOrResult &&
    typeof errorOrResult === "object" &&
    "error" in errorOrResult
  ) {
    const rawError = /** @type {{ error?: unknown }} */ (errorOrResult).error;
    const msg =
      typeof rawError === "string" ? rawError : String(rawError ?? "");
    return msg || fallback;
  }
  if (typeof errorOrResult === "string") {
    return errorOrResult || fallback;
  }
  return errorOrResult ? String(errorOrResult) : fallback;
}

/**
 * Checks whether an async store/action result explicitly signals failure (`false` or `{ ok: false }`).
 *
 * @param {unknown} result
 * @returns {boolean}
 */
export function isFailedActionResult(result) {
  return (
    result === false ||
    (Boolean(result) &&
      typeof result === "object" &&
      "ok" in /** @type {Record<string, unknown>} */ (result) &&
      /** @type {{ ok?: unknown }} */ (result).ok === false)
  );
}

/**
 * Creates a sequence- and scope-guarded async action runner that manages busy/error
 * state, ignores stale completions after unmount or scope changes, and extracts
 * human-readable error messages.
 *
 * @param {{
 *   isDisposed?: () => boolean,
 *   getScopeKey?: () => unknown,
 *   setBusy?: (busy: boolean) => void,
 *   setError?: (message: string) => void,
 *   fallbackError?: string,
 *   checkResultFailure?: boolean,
 * }} [options]
 */
export function createGuardedAction({
  isDisposed = () => false,
  getScopeKey = () => null,
  setBusy = () => {},
  setError = () => {},
  fallbackError = "Action failed.",
  checkResultFailure = false,
} = {}) {
  let activeSeq = 0;

  return {
    /**
     * Runs `fn` under the active sequence & scope guard.
     *
     * @template T
     * @param {(ctx: { isCurrent: () => boolean }) => Promise<T>} fn
     * @param {{
     *   setBusy?: (busy: boolean) => void,
     *   setError?: (message: string) => void,
     *   fallbackError?: string,
     *   checkResultFailure?: boolean,
     * }} [overrides]
     * @returns {Promise<T | undefined>}
     */
    async run(fn, overrides = {}) {
      const scopeKey = getScopeKey();
      const reqSeq = ++activeSeq;
      const busySetter = overrides.setBusy ?? setBusy;
      const errorSetter = overrides.setError ?? setError;
      const fallback = overrides.fallbackError ?? fallbackError;
      const checkFailure = overrides.checkResultFailure ?? checkResultFailure;

      const isCurrent = () =>
        !isDisposed() && reqSeq === activeSeq && getScopeKey() === scopeKey;

      errorSetter("");
      busySetter(true);
      try {
        const result = await fn({ isCurrent });
        if (!isCurrent()) {
          return undefined;
        }
        if (checkFailure && isFailedActionResult(result)) {
          errorSetter(resolveActionErrorMessage(result, fallback));
        }
        return result;
      } catch (err) {
        if (isCurrent()) {
          errorSetter(resolveActionErrorMessage(err, fallback));
        }
        return undefined;
      } finally {
        if (!isDisposed() && reqSeq === activeSeq) {
          busySetter(false);
        }
      }
    },

    /**
     * Invalidates any in-flight action and resets busy and error state.
     */
    reset() {
      activeSeq += 1;
      setBusy(false);
      setError("");
    },
  };
}
