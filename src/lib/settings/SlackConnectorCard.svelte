<script>
  import { onDestroy } from "svelte";
  import {
    connectSlackMcp,
    disconnectSlackAccount,
  } from "../api/connectors.js";

  let { open = false, slackAccounts = [], onSlackAccountsChange } = $props();

  let slackConnecting = $state(false);
  let slackError = $state("");
  let slackBusyId = $state(null);
  let slackDisconnectConfirm = $state(null);
  let slackShowAdvanced = $state(false);
  let slackCustomClientId = $state("");
  let slackCustomClientSecret = $state("");
  let slackCustomRedirectUri = $state("");
  let disposed = false;

  onDestroy(() => {
    disposed = true;
  });

  let isOpen = $derived(Boolean(open));

  $effect(() => {
    if (isOpen) {
      slackError = "";
      slackDisconnectConfirm = null;
    }
  });

  async function handleConnectSlack() {
    slackConnecting = true;
    slackError = "";
    try {
      await connectSlackMcp({
        clientId: slackCustomClientId.trim() || null,
        clientSecret: slackCustomClientSecret.trim() || null,
        redirectUri: slackCustomRedirectUri.trim() || null,
      });
      await onSlackAccountsChange?.();
    } catch (err) {
      if (!disposed) slackError = String(err);
    } finally {
      if (!disposed) slackConnecting = false;
    }
  }

  async function handleDisconnectSlack(connectorId, force = false) {
    slackBusyId = connectorId;
    slackError = "";
    try {
      const res = await disconnectSlackAccount(connectorId, force);
      if (disposed) return;
      if (res.requires_confirmation) {
        slackDisconnectConfirm = {
          connectorId,
          affectedProjects: res.assigned_project_count ?? 1,
        };
      } else {
        slackDisconnectConfirm = null;
        await onSlackAccountsChange?.();
      }
    } catch (err) {
      if (!disposed) slackError = String(err);
    } finally {
      if (!disposed) slackBusyId = null;
    }
  }
</script>

<div
  data-testid="connector-card-slack"
  class="rounded-xl border border-slate-800 bg-slate-950/60 p-5"
>
  <div class="flex items-start justify-between gap-4">
    <div>
      <div class="flex items-center gap-2.5">
        <h4 class="text-sm font-semibold text-white">Slack MCP</h4>
        <span
          class="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium {slackAccounts.length >
          0
            ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
            : 'bg-slate-800 text-slate-400'}"
        >
          <span
            class="h-1.5 w-1.5 rounded-full {slackAccounts.length > 0
              ? 'bg-emerald-400'
              : 'bg-slate-500'}"
          ></span>
          {slackAccounts.length > 0
            ? `${slackAccounts.length} workspace${slackAccounts.length === 1 ? "" : "s"}`
            : "Disconnected"}
        </span>
      </div>
      <p class="mt-1 text-xs text-slate-400">
        Connect one or more Slack workspaces via OAuth PKCE (<span
          class="font-mono text-slate-300"
        >
          mcp.slack.com/mcp
        </span>) and assign one per project for step notifications.
      </p>
    </div>
  </div>

  {#if slackError}
    <div
      class="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
    >
      {slackError}
    </div>
  {/if}

  {#if slackAccounts.length > 0}
    <div class="mt-4 space-y-2">
      {#each slackAccounts as acc (acc.id)}
        <div
          class="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-900/70 px-3.5 py-2.5"
        >
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <span class="truncate text-xs font-semibold text-white">
                {acc.workspace_name ?? acc.id}
              </span>
              {#if acc.account_name}
                <span class="truncate text-[11px] text-slate-400">
                  @{acc.account_name}
                </span>
              {/if}
              <span
                class="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400"
              >
                {acc.assigned_project_count} project{acc.assigned_project_count ===
                1
                  ? ""
                  : "s"}
              </span>
            </div>
            {#if acc.workspace_url}
              <p class="mt-0.5 truncate text-[11px] text-slate-500">
                {acc.workspace_url}
              </p>
            {/if}
          </div>

          <button
            type="button"
            disabled={slackBusyId === acc.id}
            onclick={() => handleDisconnectSlack(acc.id, false)}
            class="shrink-0 cursor-pointer rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-[11px] font-medium text-rose-300 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {slackBusyId === acc.id ? "Removing..." : "Disconnect"}
          </button>
        </div>

        {#if slackDisconnectConfirm?.connectorId === acc.id}
          <div
            class="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200"
          >
            <p>
              This workspace is currently assigned to <strong>
                {slackDisconnectConfirm.affectedProjects}
              </strong>
              project{slackDisconnectConfirm.affectedProjects === 1 ? "" : "s"}.
              Disconnecting will unassign it from those projects.
            </p>
            <div class="mt-2 flex items-center gap-2">
              <button
                type="button"
                disabled={slackBusyId === acc.id}
                onclick={() => handleDisconnectSlack(acc.id, true)}
                class="cursor-pointer rounded bg-amber-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950 transition hover:bg-amber-400"
              >
                Disconnect &amp; Unassign
              </button>
              <button
                type="button"
                onclick={() => (slackDisconnectConfirm = null)}
                class="cursor-pointer rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
              >
                Cancel
              </button>
            </div>
          </div>
        {/if}
      {/each}
    </div>
  {/if}

  <div class="mt-4 space-y-2.5">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <button
        type="button"
        onclick={() => (slackShowAdvanced = !slackShowAdvanced)}
        class="cursor-pointer text-[11px] text-slate-400 underline hover:text-slate-200"
      >
        {slackShowAdvanced
          ? "Hide OAuth overrides"
          : "OAuth overrides (Client ID / Redirect URI)"}
      </button>

      <button
        type="button"
        disabled={slackConnecting}
        onclick={handleConnectSlack}
        class="cursor-pointer rounded-lg bg-sky-500 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {slackConnecting
          ? "Waiting for Slack..."
          : slackAccounts.length > 0
            ? "Add Slack Workspace"
            : "Connect"}
      </button>
    </div>

    {#if slackShowAdvanced}
      <div
        class="grid gap-2.5 rounded-lg border border-slate-800 bg-slate-900/60 p-3 sm:grid-cols-3"
      >
        <label class="block text-[11px] text-slate-400">
          <span class="mb-1 block font-medium text-slate-300">
            Client ID (optional)
          </span>
          <input
            type="text"
            bind:value={slackCustomClientId}
            placeholder="12692588905076.12690818640593"
            class="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-[11px] text-slate-200 placeholder:text-slate-600 focus:border-sky-500 focus:outline-none"
          />
        </label>
        <label class="block text-[11px] text-slate-400">
          <span class="mb-1 block font-medium text-slate-300">
            Client Secret (optional)
          </span>
          <input
            type="password"
            bind:value={slackCustomClientSecret}
            placeholder="Only if PKCE not enabled"
            class="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-[11px] text-slate-200 placeholder:text-slate-600 focus:border-sky-500 focus:outline-none"
          />
        </label>
        <label class="block text-[11px] text-slate-400">
          <span class="mb-1 block font-medium text-slate-300">
            Redirect URI (optional)
          </span>
          <input
            type="text"
            bind:value={slackCustomRedirectUri}
            placeholder="https://klingkrunk.kaz2313.workers.dev/slack-callback"
            class="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-[11px] text-slate-200 placeholder:text-slate-600 focus:border-sky-500 focus:outline-none"
          />
        </label>
      </div>
    {/if}
  </div>
</div>
