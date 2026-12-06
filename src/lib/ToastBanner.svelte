<script module>
  export const TOAST_TYPE = Object.freeze({
    SUCCESS: "success",
    ERROR: "error",
  });

  export const TOAST_KIND = Object.freeze({
    GITHUB_CREDENTIALS_EXPIRED: "github_credentials_expired",
  });
</script>

<script>
  import { safeHttpUrl } from "./format.js";

  let { toast = null, durationMs = 4500, onDismiss } = $props();

  let safeLinkUrl = $derived(safeHttpUrl(toast?.linkUrl));
  let hasAction = $derived(
    Boolean(toast?.actionLabel && typeof toast?.onAction === "function"),
  );
  let isError = $derived(toast?.type === TOAST_TYPE.ERROR);

  $effect(() => {
    if (!toast || toast.persistent) return;
    const timeoutMs =
      toast.durationMs ??
      (toast.linkUrl || hasAction ? Math.max(durationMs, 9000) : durationMs);
    const id = setTimeout(() => {
      onDismiss?.();
    }, timeoutMs);
    return () => clearTimeout(id);
  });

  function handleActionClick() {
    const action = toast?.onAction;
    onDismiss?.();
    action?.();
  }
</script>

{#if toast}
  <div
    role="status"
    aria-live="polite"
    data-variant={isError ? TOAST_TYPE.ERROR : TOAST_TYPE.SUCCESS}
    class="fixed right-ui-5 bottom-11 z-50 flex max-w-md items-center gap-ui-3 rounded-ui-xl border bg-surface-base px-ui-4 py-ui-3 text-ui-xs shadow-2xl {isError
      ? 'border-status-danger-border text-status-danger-text'
      : 'border-status-success-border text-status-success-text'}"
  >
    <span
      class="size-ui-2 shrink-0 rounded-ui-full {isError
        ? 'bg-status-danger'
        : 'bg-status-success'}"
    ></span>
    <span class="flex-1">
      {toast.message}
      {#if safeLinkUrl}
        <a
          href={safeLinkUrl}
          target="_blank"
          rel="noopener noreferrer"
          class="ml-ui-1-5 inline-flex items-center gap-ui-1 font-semibold text-accent-primary underline decoration-accent-border underline-offset-2 transition hover:text-accent-hover"
        >
          <span>{toast.linkLabel || "Open issue"}</span>
          <span aria-hidden="true">↗</span>
        </a>
      {/if}
      {#if hasAction}
        <button
          type="button"
          onclick={handleActionClick}
          class="ml-ui-1-5 inline cursor-pointer font-semibold text-accent-primary underline decoration-accent-border underline-offset-2 transition hover:text-accent-hover"
        >
          {toast.actionLabel}
        </button>
      {/if}
    </span>
    <button
      type="button"
      onclick={() => onDismiss?.()}
      aria-label="Dismiss notification"
      class="cursor-pointer text-text-muted transition hover:text-text-strong"
    >
      ✕
    </button>
  </div>
{/if}
