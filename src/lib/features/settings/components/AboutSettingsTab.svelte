<script lang="ts">
  import { onDestroy } from "svelte";
  import { getAppVersion } from "$lib/desktop/index.js";
  import {
    Alert,
    ALERT_SIZE,
    ALERT_VARIANT,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    CopyButton,
  } from "$lib/ui";

  interface Props {
    open?: boolean;
  }

  let { open = false }: Props = $props();

  let appVersion = $state<string | null>(null);
  let loading = $state(false);
  let loadError = $state("");
  let loadSeq = 0;
  let disposed = false;

  onDestroy(() => {
    disposed = true;
  });

  let isOpen = $derived(Boolean(open));

  async function loadAboutInfo(): Promise<void> {
    const seq = ++loadSeq;
    loading = true;
    loadError = "";
    try {
      const version = await getAppVersion();
      if (disposed || !isOpen || seq !== loadSeq) return;
      const trimmed = String(version ?? "").trim();
      appVersion = trimmed || null;
    } catch (err) {
      if (!disposed && seq === loadSeq) {
        loadError = err instanceof Error ? err.message : String(err);
      }
    } finally {
      if (!disposed && seq === loadSeq) {
        loading = false;
      }
    }
  }

  $effect(() => {
    if (!isOpen) return;
    loadAboutInfo();
  });
</script>

<div class="space-y-ui-4">
  <div
    class="rounded-ui-xl border border-border-subtle bg-surface-subtle p-ui-5"
  >
    <div class="min-w-0">
      <h4 class="text-ui-sm font-semibold text-text-strong">KlingKrunk</h4>
      <p class="mt-ui-1 text-ui-xs/relaxed text-text-muted">
        AI-assisted software development orchestrator.
      </p>
    </div>

    <div
      class="mt-ui-4 flex items-center justify-between gap-ui-4 border-t border-border-subtle pt-ui-4"
    >
      <div class="min-w-0">
        <div class="text-ui-xs font-medium text-text-secondary">Version</div>
        <div class="mt-ui-1">
          {#if loading && appVersion === null}
            <span class="text-ui-sm text-text-muted">Loading...</span>
          {:else if appVersion}
            <span
              data-testid="about-app-version"
              class="font-mono text-ui-sm font-semibold text-text-strong"
            >
              {appVersion}
            </span>
          {:else}
            <span class="text-ui-sm text-text-muted">Unavailable</span>
          {/if}
        </div>
      </div>

      {#if appVersion}
        <CopyButton
          value={appVersion}
          label="Copy"
          aria-label="Copy app version"
          variant={BUTTON_VARIANT.SECONDARY}
          size={BUTTON_SIZE.SM}
        />
      {/if}
    </div>
  </div>

  {#if loadError}
    <Alert variant={ALERT_VARIANT.DANGER} size={ALERT_SIZE.SM}>
      {loadError}
    </Alert>
  {/if}
</div>
