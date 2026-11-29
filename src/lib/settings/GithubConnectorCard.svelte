<script>
  import { onDestroy } from "svelte";
  import {
    disconnectGithubAccount,
    pollGithubDeviceFlow,
    startGithubDeviceFlow,
  } from "../api/connectors.js";
  import { safeHttpUrl } from "../format.js";
  import { createGithubDeviceFlow } from "../githubDeviceFlow.js";

  let { open = false, githubAccounts = [], onGithubAccountsChange } = $props();

  let ghStarting = $state(false);
  let ghFlow = $state(null);
  let ghError = $state("");
  let ghBusyId = $state(null);
  let ghDisconnectConfirm = $state(null);
  let disposed = false;

  const ghDeviceFlow = createGithubDeviceFlow({
    startFlow: (clientId) => startGithubDeviceFlow(clientId ?? null),
    pollFlow: (deviceCode, clientId) =>
      pollGithubDeviceFlow(deviceCode, clientId),
    onConnected: () => onGithubAccountsChange?.(),
    onStateChange: (next) => {
      if (disposed) return;
      ghStarting = next.starting;
      ghFlow = next.flow;
      ghError = next.error;
    },
  });

  onDestroy(() => {
    disposed = true;
    ghDeviceFlow.dispose();
  });

  let isOpen = $derived(Boolean(open));

  $effect(() => {
    if (isOpen) {
      ghDeviceFlow.clearError();
      ghDisconnectConfirm = null;
    } else {
      ghDeviceFlow.cancel();
    }
  });

  function handleStartGithubFlow() {
    ghDeviceFlow.start(null);
  }

  function handleCancelGithubFlow() {
    ghDeviceFlow.cancel();
  }

  async function handleDisconnectGithub(connectorId, force = false) {
    ghBusyId = connectorId;
    ghError = "";
    try {
      const res = await disconnectGithubAccount(connectorId, force);
      if (disposed) return;
      if (!res.disconnected && res.affected_projects > 0) {
        ghDisconnectConfirm = {
          connectorId,
          affectedProjects: res.affected_projects,
        };
      } else {
        ghDisconnectConfirm = null;
        await onGithubAccountsChange?.();
      }
    } catch (err) {
      if (!disposed) ghError = String(err);
    } finally {
      if (!disposed) ghBusyId = null;
    }
  }
</script>

<div
  data-testid="connector-card-github"
  class="rounded-xl border border-slate-800 bg-slate-950/60 p-5"
>
  <div class="flex items-start justify-between gap-4">
    <div class="min-w-0">
      <div class="flex items-center gap-2.5">
        <h4 class="text-sm font-semibold text-white">GitHub MCP</h4>
        <span
          class="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium {githubAccounts.length >
          0
            ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
            : 'bg-slate-800 text-slate-400'}"
        >
          <span
            class="h-1.5 w-1.5 rounded-full {githubAccounts.length > 0
              ? 'bg-emerald-400'
              : 'bg-slate-500'}"
          ></span>
          {githubAccounts.length > 0
            ? `${githubAccounts.length} account${githubAccounts.length === 1 ? "" : "s"}`
            : "Disconnected"}
        </span>
      </div>
      <p class="mt-1.5 text-xs text-slate-400">
        Connect one or more GitHub accounts via OAuth Device Flow (<span
          class="font-mono text-slate-300"
        >
          api.githubcopilot.com/mcp
        </span>) and assign one per project.
      </p>
    </div>
  </div>

  {#if ghError}
    <div
      class="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
    >
      {ghError}
    </div>
  {/if}

  {#if githubAccounts.length > 0}
    <div class="mt-4 space-y-2">
      {#each githubAccounts as acc (acc.id)}
        <div
          class="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-900/70 px-3.5 py-2.5"
        >
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <span class="truncate text-xs font-semibold text-white">
                {acc.account_name ?? acc.id}
              </span>
              <span
                class="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400"
              >
                {acc.assigned_project_count} project{acc.assigned_project_count ===
                1
                  ? ""
                  : "s"}
              </span>
            </div>
            {#if acc.account_email}
              <p class="mt-0.5 truncate text-[11px] text-slate-400">
                {acc.account_email}
              </p>
            {/if}
          </div>

          <button
            type="button"
            disabled={ghBusyId === acc.id}
            onclick={() => handleDisconnectGithub(acc.id, false)}
            class="shrink-0 cursor-pointer rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-[11px] font-medium text-rose-300 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {ghBusyId === acc.id ? "Removing..." : "Disconnect"}
          </button>
        </div>

        {#if ghDisconnectConfirm?.connectorId === acc.id}
          <div
            class="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200"
          >
            <p>
              This account is currently assigned to <strong>
                {ghDisconnectConfirm.affectedProjects}
              </strong>
              project{ghDisconnectConfirm.affectedProjects === 1 ? "" : "s"}.
              Disconnecting will unassign it from those projects.
            </p>
            <div class="mt-2 flex items-center gap-2">
              <button
                type="button"
                disabled={ghBusyId === acc.id}
                onclick={() => handleDisconnectGithub(acc.id, true)}
                class="cursor-pointer rounded bg-amber-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950 transition hover:bg-amber-400"
              >
                Disconnect &amp; Unassign
              </button>
              <button
                type="button"
                onclick={() => (ghDisconnectConfirm = null)}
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

  {#if ghFlow}
    {@const verificationUrl = safeHttpUrl(ghFlow.verification_uri)}
    <div
      class="mt-4 rounded-lg border border-sky-500/30 bg-sky-500/10 p-3.5 text-xs"
    >
      <div class="flex items-center justify-between gap-2">
        <span class="font-semibold text-sky-200">
          Waiting for GitHub authorization...
        </span>
        <button
          type="button"
          onclick={handleCancelGithubFlow}
          class="cursor-pointer rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300 hover:bg-slate-700"
        >
          Cancel
        </button>
      </div>
      <p class="mt-1.5 text-slate-300">
        Enter this code at
        {#if verificationUrl}
          <a
            href={verificationUrl}
            target="_blank"
            rel="noopener noreferrer"
            class="font-mono text-sky-300 underline"
          >
            {verificationUrl}
          </a>:
        {:else}
          <span class="font-mono text-slate-200">
            {ghFlow.verification_uri}
          </span>:
        {/if}
      </p>
      <div class="mt-2 flex items-center gap-2">
        <code
          class="rounded bg-slate-950 px-3 py-1.5 font-mono text-base font-bold tracking-widest text-white ring-1 ring-slate-700"
        >
          {ghFlow.user_code}
        </code>
        <button
          type="button"
          onclick={() => navigator.clipboard?.writeText(ghFlow.user_code)}
          class="cursor-pointer rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
        >
          Copy
        </button>
      </div>
    </div>
  {:else}
    <div class="mt-4">
      <button
        type="button"
        disabled={ghStarting}
        onclick={handleStartGithubFlow}
        class="cursor-pointer rounded-lg bg-sky-500 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {ghStarting
          ? "Starting..."
          : githubAccounts.length > 0
            ? "Add GitHub Account"
            : "Connect"}
      </button>
    </div>
  {/if}
</div>
