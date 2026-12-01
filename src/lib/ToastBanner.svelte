<script module>
  export const TOAST_TYPE = Object.freeze({
    SUCCESS: "success",
    ERROR: "error",
  });
</script>

<script>
  import { safeHttpUrl } from "./format.js";

  let { toast = null, durationMs = 4500, onDismiss } = $props();

  let safeLinkUrl = $derived(safeHttpUrl(toast?.linkUrl));
  let isError = $derived(toast?.type === TOAST_TYPE.ERROR);

  $effect(() => {
    if (!toast || toast.persistent) return;
    const timeoutMs =
      toast.durationMs ??
      (toast.linkUrl ? Math.max(durationMs, 9000) : durationMs);
    const id = setTimeout(() => {
      onDismiss?.();
    }, timeoutMs);
    return () => clearTimeout(id);
  });
</script>

{#if toast}
  <div
    role="status"
    aria-live="polite"
    data-variant={isError ? TOAST_TYPE.ERROR : TOAST_TYPE.SUCCESS}
    class="fixed right-5 bottom-11 z-50 flex max-w-md items-center gap-3 rounded-xl border px-4 py-3 text-xs shadow-2xl {isError
      ? 'border-rose-500/40 bg-slate-900 text-rose-200'
      : 'border-emerald-500/40 bg-slate-900 text-emerald-200'}"
  >
    <span
      class="h-2 w-2 shrink-0 rounded-full {isError
        ? 'bg-rose-400'
        : 'bg-emerald-400'}"
    ></span>
    <span class="flex-1">
      {toast.message}
      {#if safeLinkUrl}
        <a
          href={safeLinkUrl}
          target="_blank"
          rel="noopener noreferrer"
          class="ml-1.5 inline-flex items-center gap-0.5 font-semibold text-sky-400 underline decoration-sky-400/50 underline-offset-2 transition hover:text-sky-300"
        >
          <span>{toast.linkLabel || "Open issue"}</span>
          <span aria-hidden="true">↗</span>
        </a>
      {/if}
    </span>
    <button
      type="button"
      onclick={() => onDismiss?.()}
      aria-label="Dismiss notification"
      class="cursor-pointer text-slate-400 transition hover:text-white"
    >
      ✕
    </button>
  </div>
{/if}
