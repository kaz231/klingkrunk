<script module lang="ts">
  export const UPDATE_STATE = Object.freeze({
    IDLE: "idle",
    CHECKING: "checking",
    UP_TO_DATE: "up_to_date",
    AVAILABLE: "available",
    INSTALLING: "installing",
  } as const);

  export type UpdateState = (typeof UPDATE_STATE)[keyof typeof UPDATE_STATE];
</script>

<script lang="ts">
  import { onDestroy } from "svelte";
  import {
    checkForUpdate,
    getAppVersion,
    installUpdateAndRelaunch,
    relaunchApp,
    type AppUpdate,
    type UpdateDownloadEvent,
    type UpdaterCapabilities,
  } from "$lib/desktop/index.js";
  import {
    Alert,
    ALERT_SIZE,
    ALERT_VARIANT,
    Badge,
    BADGE_VARIANT,
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    CopyButton,
  } from "$lib/ui";

  interface Props {
    open?: boolean;
    updater?: UpdaterCapabilities | undefined;
  }

  let { open = false, updater = undefined }: Props = $props();

  let appVersion = $state<string | null>(null);
  let loading = $state(false);
  let loadError = $state("");
  let updateState = $state<UpdateState>(UPDATE_STATE.IDLE);
  let availableUpdate = $state<AppUpdate | null>(null);
  let updateError = $state("");
  let downloadedBytes = $state(0);
  let totalBytes = $state<number | null>(null);

  let loadSeq = 0;
  let updateSeq = 0;
  let disposed = false;

  let resolvedUpdater = $derived<UpdaterCapabilities>(
    updater ?? {
      check: checkForUpdate,
      installAndRelaunch: installUpdateAndRelaunch,
      relaunch: relaunchApp,
    },
  );

  function closePendingUpdate(): void {
    if (!availableUpdate) return;
    const pending = availableUpdate;
    availableUpdate = null;
    void pending.close().catch(() => {});
  }

  function resetUpdateState(): void {
    ++updateSeq;
    closePendingUpdate();
    updateState = UPDATE_STATE.IDLE;
    updateError = "";
    downloadedBytes = 0;
    totalBytes = null;
  }

  onDestroy(() => {
    disposed = true;
    resetUpdateState();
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

  async function checkUpdates(): Promise<void> {
    if (
      updateState === UPDATE_STATE.CHECKING ||
      updateState === UPDATE_STATE.INSTALLING
    ) {
      return;
    }
    const seq = ++updateSeq;
    closePendingUpdate();
    updateState = UPDATE_STATE.CHECKING;
    updateError = "";
    downloadedBytes = 0;
    totalBytes = null;

    try {
      const nextUpdate = await resolvedUpdater.check();
      if (disposed || !isOpen || seq !== updateSeq) {
        if (nextUpdate) {
          void nextUpdate.close().catch(() => {});
        }
        return;
      }
      if (!nextUpdate) {
        updateState = UPDATE_STATE.UP_TO_DATE;
        return;
      }
      availableUpdate = nextUpdate;
      updateState = UPDATE_STATE.AVAILABLE;
    } catch (err) {
      if (!disposed && isOpen && seq === updateSeq) {
        updateError = err instanceof Error ? err.message : String(err);
        updateState = UPDATE_STATE.IDLE;
      }
    }
  }

  async function installAvailableUpdate(): Promise<void> {
    const target = availableUpdate;
    if (!target || updateState === UPDATE_STATE.INSTALLING) {
      return;
    }
    const seq = ++updateSeq;
    updateState = UPDATE_STATE.INSTALLING;
    updateError = "";
    downloadedBytes = 0;
    totalBytes = null;

    const handleDownloadEvent = (event: UpdateDownloadEvent): void => {
      if (disposed || !isOpen || seq !== updateSeq) return;
      if (event.event === "Started") {
        totalBytes = event.data.contentLength ?? null;
      } else if (event.event === "Progress") {
        downloadedBytes += event.data.chunkLength;
      }
    };

    try {
      await resolvedUpdater.installAndRelaunch(target, handleDownloadEvent);
      if (!disposed && seq === updateSeq) {
        availableUpdate = null;
      }
    } catch (err) {
      if (!disposed && isOpen && seq === updateSeq) {
        updateError = err instanceof Error ? err.message : String(err);
        updateState = UPDATE_STATE.AVAILABLE;
      }
    }
  }

  let installProgressPct = $derived(
    totalBytes && totalBytes > 0
      ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100))
      : null,
  );

  let updateStatusText = $derived.by(() => {
    if (updateState === UPDATE_STATE.CHECKING) {
      return "Checking for updates...";
    }
    if (updateState === UPDATE_STATE.UP_TO_DATE) {
      return appVersion
        ? `You're up to date (${appVersion}).`
        : "You're up to date.";
    }
    if (updateState === UPDATE_STATE.AVAILABLE && availableUpdate) {
      return `Version ${availableUpdate.version} is available to install.`;
    }
    if (updateState === UPDATE_STATE.INSTALLING) {
      return installProgressPct !== null
        ? `Downloading and installing update (${installProgressPct}%)...`
        : "Downloading and installing update...";
    }
    return "Check GitHub Releases for newer versions.";
  });

  $effect(() => {
    if (!isOpen) {
      resetUpdateState();
      return;
    }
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

  <div
    class="rounded-ui-xl border border-border-subtle bg-surface-subtle p-ui-5"
  >
    <div class="flex items-start justify-between gap-ui-4">
      <div class="min-w-0">
        <div class="flex flex-wrap items-center gap-ui-2">
          <h4 class="text-ui-sm font-semibold text-text-strong">Updates</h4>
          {#if updateState === UPDATE_STATE.UP_TO_DATE}
            <Badge variant={BADGE_VARIANT.SUCCESS}>Up to date</Badge>
          {:else if updateState === UPDATE_STATE.AVAILABLE && availableUpdate}
            <Badge variant={BADGE_VARIANT.ACCENT}>
              v{availableUpdate.version} available
            </Badge>
          {:else if updateState === UPDATE_STATE.INSTALLING}
            <Badge variant={BADGE_VARIANT.INFO}>Installing</Badge>
          {/if}
        </div>
        <p
          data-testid="about-update-status"
          class="mt-ui-1 text-ui-xs/relaxed text-text-muted"
        >
          {updateStatusText}
        </p>
        {#if (updateState === UPDATE_STATE.AVAILABLE || updateState === UPDATE_STATE.INSTALLING) && availableUpdate?.body}
          <p class="mt-ui-2 text-ui-xs/relaxed text-text-secondary">
            {availableUpdate.body}
          </p>
        {/if}
      </div>

      <div class="shrink-0">
        {#if updateState === UPDATE_STATE.AVAILABLE || updateState === UPDATE_STATE.INSTALLING}
          <Button
            variant={BUTTON_VARIANT.PRIMARY}
            size={BUTTON_SIZE.SM}
            disabled={updateState === UPDATE_STATE.INSTALLING}
            onclick={installAvailableUpdate}
          >
            {updateState === UPDATE_STATE.INSTALLING
              ? "Installing..."
              : "Install update"}
          </Button>
        {:else}
          <Button
            variant={BUTTON_VARIANT.SECONDARY}
            size={BUTTON_SIZE.SM}
            disabled={updateState === UPDATE_STATE.CHECKING}
            onclick={checkUpdates}
          >
            {updateState === UPDATE_STATE.CHECKING
              ? "Checking..."
              : "Check for updates"}
          </Button>
        {/if}
      </div>
    </div>
  </div>

  {#if loadError}
    <Alert variant={ALERT_VARIANT.DANGER} size={ALERT_SIZE.SM}>
      {loadError}
    </Alert>
  {/if}

  {#if updateError}
    <Alert
      variant={ALERT_VARIANT.DANGER}
      size={ALERT_SIZE.SM}
      data-testid="about-update-error"
    >
      {updateError}
    </Alert>
  {/if}
</div>
