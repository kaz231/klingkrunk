<script>
  import { onDestroy } from "svelte";
  import {
    getPrMergedNotificationsEnabled,
    getPrReadyNotificationsEnabled,
    sendTestNotification as sendTestNotificationApi,
    setPrMergedNotificationsEnabled,
    setPrReadyNotificationsEnabled,
  } from "../api/notifications.js";

  let { open = false } = $props();

  let prReadyNotificationsEnabled = $state(true);
  let prMergedNotificationsEnabled = $state(true);
  let notificationsLoading = $state(false);
  let notificationsSaving = $state(false);
  let notificationsError = $state("");
  let loadSeq = 0;
  let disposed = false;

  onDestroy(() => {
    disposed = true;
  });

  let isOpen = $derived(Boolean(open));

  async function loadNotificationSettings() {
    const seq = ++loadSeq;
    notificationsLoading = true;
    notificationsError = "";
    try {
      const [readyEnabled, mergedEnabled] = await Promise.all([
        getPrReadyNotificationsEnabled(),
        getPrMergedNotificationsEnabled(),
      ]);
      if (disposed || !isOpen || seq !== loadSeq) return;
      prReadyNotificationsEnabled = readyEnabled;
      prMergedNotificationsEnabled = mergedEnabled;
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

  async function togglePrReadyNotifications() {
    if (notificationsSaving) return;
    const next = !prReadyNotificationsEnabled;
    notificationsSaving = true;
    notificationsError = "";
    try {
      await setPrReadyNotificationsEnabled(next);
      if (!disposed) {
        prReadyNotificationsEnabled = next;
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

  async function togglePrMergedNotifications() {
    if (notificationsSaving) return;
    const next = !prMergedNotificationsEnabled;
    notificationsSaving = true;
    notificationsError = "";
    try {
      await setPrMergedNotificationsEnabled(next);
      if (!disposed) {
        prMergedNotificationsEnabled = next;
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

  async function sendTestNotification() {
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

<div class="space-y-4">
  <div class="rounded-xl border border-slate-800 bg-slate-950/60 p-5">
    <div class="flex items-start justify-between gap-4">
      <div class="min-w-0">
        <h4 class="text-sm font-semibold text-white">
          PR ready-to-merge notifications
        </h4>
        <p class="mt-1 text-xs leading-relaxed text-slate-400">
          Show a macOS notification with <span class="text-slate-300">
            Squash &amp; Merge
          </span>,
          <span class="text-slate-300">Open in App</span>, and
          <span class="text-slate-300">Dismiss</span> actions when a tracked PR becomes
          mergeable with passing CI and approvals while the app is in the background.
        </p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={prReadyNotificationsEnabled}
        aria-label="Toggle PR ready-to-merge notifications"
        disabled={notificationsLoading || notificationsSaving}
        onclick={togglePrReadyNotifications}
        class="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border border-transparent transition-colors focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60 {prReadyNotificationsEnabled
          ? 'bg-sky-500'
          : 'bg-slate-700'}"
      >
        <span
          class="pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform {prReadyNotificationsEnabled
            ? 'translate-x-5'
            : 'translate-x-1'}"
        ></span>
      </button>
    </div>
    {#if notificationsError}
      <p class="mt-3 text-xs text-rose-400">{notificationsError}</p>
    {/if}
  </div>
  <div class="rounded-xl border border-slate-800 bg-slate-950/60 p-5">
    <div class="flex items-start justify-between gap-4">
      <div class="min-w-0">
        <h4 class="text-sm font-semibold text-white">
          PR merged notifications
        </h4>
        <p class="mt-1 text-xs leading-relaxed text-slate-400">
          Show a macOS notification with <span class="text-slate-300">
            Open in App
          </span>
          and <span class="text-slate-300">Dismiss</span> actions when a tracked PR
          is merged while the app is in the background.
        </p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={prMergedNotificationsEnabled}
        aria-label="Toggle PR merged notifications"
        disabled={notificationsLoading || notificationsSaving}
        onclick={togglePrMergedNotifications}
        class="relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border border-transparent transition-colors focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60 {prMergedNotificationsEnabled
          ? 'bg-sky-500'
          : 'bg-slate-700'}"
      >
        <span
          class="pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform {prMergedNotificationsEnabled
            ? 'translate-x-5'
            : 'translate-x-1'}"
        ></span>
      </button>
    </div>
  </div>
  <div class="flex items-center justify-end">
    <button
      type="button"
      onclick={sendTestNotification}
      class="cursor-pointer rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-slate-600 hover:bg-slate-800"
    >
      Send test notification
    </button>
  </div>
</div>
