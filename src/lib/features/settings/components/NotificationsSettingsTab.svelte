<script lang="ts">
  import { onDestroy } from "svelte";
  import {
    Alert,
    ALERT_SIZE,
    ALERT_VARIANT,
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    Switch,
  } from "$lib/ui";
  import {
    getApprovalNotificationsEnabled,
    getPrMergedNotificationsEnabled,
    getPrReadyNotificationsEnabled,
    sendTestNotification as sendTestNotificationApi,
    setApprovalNotificationsEnabled,
    setPrMergedNotificationsEnabled,
    setPrReadyNotificationsEnabled,
  } from "$lib/desktop/notifications.js";

  interface Props {
    open?: boolean;
  }

  let { open = false }: Props = $props();

  let prReadyNotificationsEnabled = $state(true);
  let prMergedNotificationsEnabled = $state(true);
  let approvalNotificationsEnabled = $state(true);
  let notificationsLoading = $state(false);
  let notificationsSaving = $state(false);
  let notificationsError = $state("");
  let loadSeq = 0;
  let disposed = false;

  onDestroy(() => {
    disposed = true;
  });

  let isOpen = $derived(Boolean(open));

  async function loadNotificationSettings(): Promise<void> {
    const seq = ++loadSeq;
    notificationsLoading = true;
    notificationsError = "";
    try {
      const [readyEnabled, mergedEnabled, approvalEnabled] = await Promise.all([
        getPrReadyNotificationsEnabled(),
        getPrMergedNotificationsEnabled(),
        getApprovalNotificationsEnabled(),
      ]);
      if (disposed || !isOpen || seq !== loadSeq) return;
      prReadyNotificationsEnabled = readyEnabled;
      prMergedNotificationsEnabled = mergedEnabled;
      approvalNotificationsEnabled = approvalEnabled;
    } catch (err) {
      if (!disposed && seq === loadSeq) {
        notificationsError = String(err);
      }
    } finally {
      if (!disposed && seq === loadSeq) {
        notificationsLoading = false;
      }
    }
  }

  $effect(() => {
    if (!isOpen) return;
    loadNotificationSettings();
  });

  async function toggleNotificationSetting(
    current: boolean,
    persist: (next: boolean) => Promise<void>,
    apply: (next: boolean) => void,
  ): Promise<void> {
    if (notificationsSaving) return;
    const next = !current;
    notificationsSaving = true;
    notificationsError = "";
    try {
      await persist(next);
      if (!disposed) {
        apply(next);
      }
    } catch (err) {
      if (!disposed) {
        notificationsError = String(err);
      }
    } finally {
      if (!disposed) {
        notificationsSaving = false;
      }
    }
  }

  async function sendTestNotification(): Promise<void> {
    notificationsError = "";
    try {
      await sendTestNotificationApi();
    } catch (err) {
      if (!disposed) {
        notificationsError = String(err);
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
        <h4 class="text-ui-sm font-semibold text-text-strong">
          AI agent approval notifications
        </h4>
        <p class="mt-ui-1 text-ui-xs/relaxed text-text-muted">
          Show a desktop notification when an AI agent step requires your
          approval while the app is in the background. Clicking it focuses the
          app and opens the matching task workflow.
        </p>
      </div>
      <Switch
        checked={approvalNotificationsEnabled}
        disabled={notificationsLoading || notificationsSaving}
        ariaLabel="Toggle AI agent approval notifications"
        onclick={() =>
          toggleNotificationSetting(
            approvalNotificationsEnabled,
            setApprovalNotificationsEnabled,
            (next) => {
              approvalNotificationsEnabled = next;
            },
          )}
      />
    </div>
  </div>
  <div
    class="rounded-ui-xl border border-border-subtle bg-surface-subtle p-ui-5"
  >
    <div class="flex items-start justify-between gap-ui-4">
      <div class="min-w-0">
        <h4 class="text-ui-sm font-semibold text-text-strong">
          PR ready-to-merge notifications
        </h4>
        <p class="mt-ui-1 text-ui-xs/relaxed text-text-muted">
          Show a macOS notification with <span class="text-text-secondary">
            Squash &amp; Merge
          </span>,
          <span class="text-text-secondary">Open in App</span>, and
          <span class="text-text-secondary">Dismiss</span> actions when a tracked
          PR becomes mergeable with passing CI and approvals while the app is in the
          background.
        </p>
      </div>
      <Switch
        checked={prReadyNotificationsEnabled}
        disabled={notificationsLoading || notificationsSaving}
        ariaLabel="Toggle PR ready-to-merge notifications"
        onclick={() =>
          toggleNotificationSetting(
            prReadyNotificationsEnabled,
            setPrReadyNotificationsEnabled,
            (next) => {
              prReadyNotificationsEnabled = next;
            },
          )}
      />
    </div>
    {#if notificationsError}
      <Alert
        variant={ALERT_VARIANT.DANGER}
        size={ALERT_SIZE.SM}
        class="mt-ui-3"
      >
        {notificationsError}
      </Alert>
    {/if}
  </div>
  <div
    class="rounded-ui-xl border border-border-subtle bg-surface-subtle p-ui-5"
  >
    <div class="flex items-start justify-between gap-ui-4">
      <div class="min-w-0">
        <h4 class="text-ui-sm font-semibold text-text-strong">
          PR merged notifications
        </h4>
        <p class="mt-ui-1 text-ui-xs/relaxed text-text-muted">
          Show a macOS notification with <span class="text-text-secondary">
            Open in App
          </span>
          and <span class="text-text-secondary">Dismiss</span> actions when a tracked
          PR is merged while the app is in the background.
        </p>
      </div>
      <Switch
        checked={prMergedNotificationsEnabled}
        disabled={notificationsLoading || notificationsSaving}
        ariaLabel="Toggle PR merged notifications"
        onclick={() =>
          toggleNotificationSetting(
            prMergedNotificationsEnabled,
            setPrMergedNotificationsEnabled,
            (next) => {
              prMergedNotificationsEnabled = next;
            },
          )}
      />
    </div>
  </div>
  <div class="flex items-center justify-end">
    <Button
      variant={BUTTON_VARIANT.SECONDARY}
      size={BUTTON_SIZE.SM}
      onclick={sendTestNotification}
    >
      Send test notification
    </Button>
  </div>
</div>
