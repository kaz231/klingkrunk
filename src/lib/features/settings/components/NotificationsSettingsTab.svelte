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
    DESKTOP_NOTIFICATION,
    type DesktopNotification,
    getNotificationEnabled,
    sendTestNotification as sendTestNotificationApi,
    setNotificationEnabled,
  } from "$lib/desktop/notifications.js";

  interface Props {
    open?: boolean;
  }

  let { open = false }: Props = $props();

  let enabledByNotification = $state<Record<DesktopNotification, boolean>>({
    [DESKTOP_NOTIFICATION.APPROVAL]: true,
    [DESKTOP_NOTIFICATION.PR_READY]: true,
    [DESKTOP_NOTIFICATION.PR_MERGED]: true,
  });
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
      const notifications = Object.values(DESKTOP_NOTIFICATION);
      const values = await Promise.all(
        notifications.map((notification) =>
          getNotificationEnabled(notification),
        ),
      );
      if (disposed || !isOpen || seq !== loadSeq) return;
      enabledByNotification = Object.fromEntries(
        notifications.map((notification, idx) => [notification, values[idx]]),
      ) as Record<DesktopNotification, boolean>;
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
    notification: DesktopNotification,
  ): Promise<void> {
    if (notificationsSaving) return;
    const next = !enabledByNotification[notification];
    notificationsSaving = true;
    notificationsError = "";
    try {
      await setNotificationEnabled(notification, next);
      if (!disposed) {
        enabledByNotification[notification] = next;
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
        checked={enabledByNotification[DESKTOP_NOTIFICATION.APPROVAL]}
        disabled={notificationsLoading || notificationsSaving}
        ariaLabel="Toggle AI agent approval notifications"
        onclick={() => toggleNotificationSetting(DESKTOP_NOTIFICATION.APPROVAL)}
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
        checked={enabledByNotification[DESKTOP_NOTIFICATION.PR_READY]}
        disabled={notificationsLoading || notificationsSaving}
        ariaLabel="Toggle PR ready-to-merge notifications"
        onclick={() => toggleNotificationSetting(DESKTOP_NOTIFICATION.PR_READY)}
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
        checked={enabledByNotification[DESKTOP_NOTIFICATION.PR_MERGED]}
        disabled={notificationsLoading || notificationsSaving}
        ariaLabel="Toggle PR merged notifications"
        onclick={() =>
          toggleNotificationSetting(DESKTOP_NOTIFICATION.PR_MERGED)}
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
