/**
 * Extracts a human-readable error message from a thrown value or `{ ok: false, error }` store result.
 */
export function resolveActionErrorMessage(
  errorOrResult: unknown,
  fallback: string = "Action failed.",
): string {
  if (errorOrResult instanceof Error) {
    return errorOrResult.message || fallback;
  }
  if (
    errorOrResult &&
    typeof errorOrResult === "object" &&
    "error" in errorOrResult
  ) {
    const rawError = (errorOrResult as { error?: unknown }).error;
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
 */
export function isFailedActionResult(result: unknown): boolean {
  return (
    result === false ||
    (Boolean(result) &&
      typeof result === "object" &&
      "ok" in (result as Record<string, unknown>) &&
      (result as { ok?: unknown }).ok === false)
  );
}

export interface GuardedActionOptions {
  isDisposed?: () => boolean;
  getScopeKey?: () => unknown;
  setBusy?: (busy: boolean) => void;
  setError?: (message: string) => void;
  fallbackError?: string;
  checkResultFailure?: boolean;
}

export interface GuardedActionRunOverrides {
  setBusy?: (busy: boolean) => void;
  setError?: (message: string) => void;
  fallbackError?: string;
  checkResultFailure?: boolean;
}

export interface GuardedActionContext {
  isCurrent: () => boolean;
}

export interface GuardedActionRunner {
  run: <T>(
    fn: (ctx: GuardedActionContext) => Promise<T>,
    overrides?: GuardedActionRunOverrides,
  ) => Promise<T | undefined>;
  reset: () => void;
}

/**
 * Creates a sequence- and scope-guarded async action runner that manages busy/error
 * state, ignores stale completions after unmount or scope changes, and extracts
 * human-readable error messages.
 */
export function createGuardedAction({
  isDisposed = () => false,
  getScopeKey = () => null,
  setBusy = () => {},
  setError = () => {},
  fallbackError = "Action failed.",
  checkResultFailure = false,
}: GuardedActionOptions = {}): GuardedActionRunner {
  let activeSeq = 0;

  return {
    async run<T>(
      fn: (ctx: GuardedActionContext) => Promise<T>,
      overrides: GuardedActionRunOverrides = {},
    ): Promise<T | undefined> {
      const scopeKey = getScopeKey();
      const reqSeq = ++activeSeq;
      const busySetter = overrides.setBusy ?? setBusy;
      const errorSetter = overrides.setError ?? setError;
      const fallback = overrides.fallbackError ?? fallbackError;
      const checkFailure = overrides.checkResultFailure ?? checkResultFailure;

      const isCurrent = (): boolean =>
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

    reset(): void {
      activeSeq += 1;
      setBusy(false);
      setError("");
    },
  };
}
