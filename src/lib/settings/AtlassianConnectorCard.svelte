<script>
  import { onDestroy } from "svelte";
  import {
    connectAtlassianMcp,
    disconnectAtlassianMcp,
  } from "../api/connectors.js";

  let { open = false, connectorStatus = null, onConnectorChange } = $props();

  let connecting = $state(false);
  let disconnecting = $state(false);
  let connectorError = $state("");
  let disposed = false;

  onDestroy(() => {
    disposed = true;
  });

  let isOpen = $derived(Boolean(open));

  $effect(() => {
    if (isOpen) {
      connectorError = "";
    }
  });

  async function handleConnectAtlassian() {
    connecting = true;
    connectorError = "";
    try {
      const updated = await connectAtlassianMcp();
      onConnectorChange?.(updated);
    } catch (err) {
      if (!disposed) connectorError = String(err);
    } finally {
      if (!disposed) connecting = false;
    }
  }

  async function handleDisconnectAtlassian() {
    disconnecting = true;
    connectorError = "";
    try {
      const updated = await disconnectAtlassianMcp();
      onConnectorChange?.(updated);
    } catch (err) {
      if (!disposed) connectorError = String(err);
    } finally {
      if (!disposed) disconnecting = false;
    }
  }

  let isConnected = $derived(connectorStatus?.status === "connected");
</script>

<div
  data-testid="connector-card-atlassian"
  class="rounded-xl border border-slate-800 bg-slate-950/60 p-5"
>
  <div class="flex items-start justify-between gap-4">
    <div class="min-w-0">
      <div class="flex items-center gap-2.5">
        <h4 class="text-sm font-semibold text-white">Atlassian MCP v2</h4>
        <span
          class="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium {isConnected
            ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
            : 'bg-slate-800 text-slate-400'}"
        >
          <span
            class="h-1.5 w-1.5 rounded-full {isConnected
              ? 'bg-emerald-400'
              : 'bg-slate-500'}"
          ></span>
          {isConnected ? "Connected" : "Disconnected"}
        </span>
      </div>
      <p class="mt-1 font-mono text-xs text-slate-400">
        https://mcp.atlassian.com/v2/mcp
      </p>
      <p class="mt-2 text-xs text-slate-400">
        Connect your Atlassian Cloud account via OAuth 2.1 to search and read
        Jira issues.
      </p>
    </div>

    {#if isConnected}
      <button
        type="button"
        disabled={disconnecting}
        onclick={handleDisconnectAtlassian}
        class="shrink-0 cursor-pointer rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {disconnecting ? "Disconnecting..." : "Disconnect"}
      </button>
    {:else}
      <button
        type="button"
        disabled={connecting}
        onclick={handleConnectAtlassian}
        class="shrink-0 cursor-pointer rounded-lg bg-sky-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {connecting ? "Waiting for browser..." : "Connect"}
      </button>
    {/if}
  </div>

  {#if isConnected}
    <div class="mt-4 border-t border-slate-800/80 pt-4 text-xs">
      <span
        class="block text-[11px] font-medium tracking-wide text-slate-500 uppercase"
      >
        Connected Account
      </span>
      <span class="mt-1 block font-medium text-slate-200">
        {connectorStatus.account_name ??
          connectorStatus.account_email ??
          "Atlassian User"}
      </span>
      {#if connectorStatus.account_email && connectorStatus.account_name}
        <span class="block text-slate-400">
          {connectorStatus.account_email}
        </span>
      {/if}
    </div>
  {/if}

  {#if connectorError}
    <div
      class="mt-4 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
    >
      {connectorError}
    </div>
  {/if}
</div>
