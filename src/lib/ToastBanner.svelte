<script>
  let { toast = null, durationMs = 4500, onDismiss } = $props();

  $effect(() => {
    if (!toast) return;
    const id = setTimeout(() => {
      onDismiss?.();
    }, durationMs);
    return () => clearTimeout(id);
  });
</script>

{#if toast}
  <div
    role="status"
    aria-live="polite"
    data-variant={toast.type === "error" ? "error" : "success"}
    class="fixed right-5 bottom-11 z-50 flex max-w-sm items-center gap-3 rounded-xl border px-4 py-3 text-xs shadow-2xl {toast.type ===
    'error'
      ? 'border-rose-500/40 bg-slate-900 text-rose-200'
      : 'border-emerald-500/40 bg-slate-900 text-emerald-200'}"
  >
    <span
      class="h-2 w-2 shrink-0 rounded-full {toast.type === 'error'
        ? 'bg-rose-400'
        : 'bg-emerald-400'}"
    ></span>
    <span class="flex-1">{toast.message}</span>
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
