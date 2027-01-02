<script lang="ts">
  import { onDestroy } from "svelte";
  import { Alert, ALERT_SIZE, ALERT_VARIANT, Switch } from "$lib/ui";
  import {
    getDebugLogsEnabled,
    setDebugLogsEnabled,
  } from "$lib/desktop/logs.js";

  interface Props {
    open?: boolean;
  }

  let { open = false }: Props = $props();

  let debugLogsEnabled = $state(false);
  let logsLoading = $state(false);
  let logsSaving = $state(false);
  let logsError = $state("");
  let loadSeq = 0;
  let disposed = false;

  onDestroy(() => {
    disposed = true;
  });

  let isOpen = $derived(Boolean(open));

  async function loadLogSettings(): Promise<void> {
    const seq = ++loadSeq;
    logsLoading = true;
    logsError = "";
    try {
      const enabled = await getDebugLogsEnabled();
      if (disposed || !isOpen || seq !== loadSeq) return;
      debugLogsEnabled = Boolean(enabled);
    } catch (err) {
      if (!disposed && seq === loadSeq) {
        logsError = err instanceof Error ? err.message : String(err);
      }
    } finally {
      if (!disposed && seq === loadSeq) {
        logsLoading = false;
      }
    }
  }

  $effect(() => {
    if (!isOpen) return;
    loadLogSettings();
  });

  async function toggleDebugLogs(): Promise<void> {
    if (logsLoading || logsSaving) return;
    const next = !debugLogsEnabled;
    logsSaving = true;
    logsError = "";
    try {
      await setDebugLogsEnabled(next);
      if (!disposed) {
        debugLogsEnabled = next;
      }
    } catch (err) {
      if (!disposed) {
        logsError = err instanceof Error ? err.message : String(err);
      }
    } finally {
      if (!disposed) {
        logsSaving = false;
      }
    }
  }
</script>

<div class="space-y-ui-4">
  <div
    class="rounded-ui-xl border border-border-subtle bg-surface-subtle p-ui-5"
  >
    <div class="flex items-start justify-between gap-ui-4">
      <div class="min-w-0">
        <h4 class="text-ui-sm font-semibold text-text-strong">Debug logs</h4>
        <p class="mt-ui-1 text-ui-xs/relaxed text-text-muted">
          Write debug-level entries, including bounded and redacted external MCP
          responses, to the runtime log file. Disabled by default to limit disk
          and memory usage.
        </p>
      </div>
      <Switch
        checked={debugLogsEnabled}
        disabled={logsLoading || logsSaving}
        ariaLabel="Toggle debug logs"
        onclick={toggleDebugLogs}
      />
    </div>
  </div>

  {#if logsError}
    <Alert variant={ALERT_VARIANT.DANGER} size={ALERT_SIZE.SM}>
      {logsError}
    </Alert>
  {/if}
</div>
