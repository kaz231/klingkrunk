<script lang="ts">
  import { onDestroy } from "svelte";
  import {
    createGithubDeviceFlow,
    disconnectGithubAccount,
    pollGithubDeviceFlow,
    startGithubDeviceFlow,
    type GithubAccountStatus,
    type GithubDeviceFlowStart,
  } from "$lib/features/connectors";
  import { safeHttpUrl } from "$lib/shared/utils/format.js";

  interface DisconnectConfirmState {
    connectorId: string;
    affectedProjects: number;
  }

  interface Props {
    open?: boolean;
    githubAccounts?: GithubAccountStatus[];
    onGithubAccountsChange?: (() => Promise<unknown> | void) | undefined;
  }

  let {
    open = false,
    githubAccounts = [],
    onGithubAccountsChange = undefined,
  }: Props = $props();

  let ghStarting = $state(false);
  let ghFlow = $state<GithubDeviceFlowStart | null>(null);
  let ghError = $state("");
  let ghBusyId = $state<string | null>(null);
  let ghDisconnectConfirm = $state<DisconnectConfirmState | null>(null);
  let disposed = false;

  const ghDeviceFlow = createGithubDeviceFlow({
    startFlow: (clientId) => startGithubDeviceFlow(clientId ?? null),
    pollFlow: (deviceCode, clientId) =>
      pollGithubDeviceFlow(deviceCode, clientId),
    onConnected: async () => {
      await onGithubAccountsChange?.();
    },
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

  function handleStartGithubFlow(): void {
    ghDeviceFlow.start(null);
  }

  function handleCancelGithubFlow(): void {
    ghDeviceFlow.cancel();
  }

  async function handleDisconnectGithub(
    connectorId: string,
    force = false,
  ): Promise<void> {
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
  class="rounded-xl border border-border-subtle bg-surface-canvas/60 p-5"
>
  <div class="flex items-start justify-between gap-4">
    <div class="min-w-0">
      <div class="flex items-center gap-2.5">
        <h4 class="text-sm font-semibold text-text-strong">GitHub MCP</h4>
        <span
          class="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-caption font-medium {githubAccounts.length >
          0
            ? 'bg-status-success-subtle text-status-success-text ring-1 ring-status-success-border'
            : 'bg-surface-elevated text-text-muted'}"
        >
          <span
            class="size-1.5 rounded-full {githubAccounts.length > 0
              ? 'bg-status-success'
              : 'bg-text-subtle'}"
          ></span>
          {githubAccounts.length > 0
            ? `${githubAccounts.length} account${githubAccounts.length === 1 ? "" : "s"}`
            : "Disconnected"}
        </span>
      </div>
      <p class="mt-1.5 text-xs text-text-muted">
        Connect one or more GitHub accounts via OAuth Device Flow (<span
          class="font-mono text-text-secondary"
        >
          api.githubcopilot.com/mcp
        </span>) and assign one per project.
      </p>
    </div>
  </div>

  {#if ghError}
    <div
      class="mt-3 rounded-lg border border-status-danger-border bg-status-danger-subtle px-3 py-2 text-xs text-status-danger-text"
    >
      {ghError}
    </div>
  {/if}

  {#if githubAccounts.length > 0}
    <div class="mt-4 space-y-2">
      {#each githubAccounts as acc (acc.id)}
        <div
          class="flex items-center justify-between gap-3 rounded-lg border border-border-subtle bg-surface-base/70 px-3.5 py-2.5"
        >
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <span class="truncate text-xs font-semibold text-text-strong">
                {acc.account_name ?? acc.id}
              </span>
              <span
                class="rounded-ui-sm bg-surface-elevated px-1.5 py-0.5 text-2xs text-text-muted"
              >
                {acc.assigned_project_count} project{acc.assigned_project_count ===
                1
                  ? ""
                  : "s"}
              </span>
            </div>
            {#if acc.account_email}
              <p class="mt-0.5 truncate text-caption text-text-muted">
                {acc.account_email}
              </p>
            {/if}
          </div>

          <button
            type="button"
            disabled={ghBusyId === acc.id}
            onclick={() => handleDisconnectGithub(acc.id, false)}
            class="shrink-0 cursor-pointer rounded-lg border border-status-danger-border bg-status-danger-subtle px-2.5 py-1 text-caption font-medium text-status-danger-text transition hover:bg-status-danger-subtle disabled:cursor-not-allowed disabled:opacity-50"
          >
            {ghBusyId === acc.id ? "Removing..." : "Disconnect"}
          </button>
        </div>

        {#if ghDisconnectConfirm?.connectorId === acc.id}
          <div
            class="rounded-lg border border-status-warning-border bg-status-warning-subtle px-3.5 py-2.5 text-xs text-status-warning-text"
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
                class="cursor-pointer rounded-ui-sm bg-status-warning px-2.5 py-1 text-caption font-semibold text-text-inverse transition hover:bg-status-warning-hover"
              >
                Disconnect &amp; Unassign
              </button>
              <button
                type="button"
                onclick={() => (ghDisconnectConfirm = null)}
                class="cursor-pointer rounded-ui-sm border border-border-default bg-surface-elevated px-2.5 py-1 text-caption text-text-secondary hover:bg-surface-hover"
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
    {@const userCode = ghFlow.user_code}
    <div
      class="mt-4 rounded-lg border border-accent-border bg-accent-subtle p-3.5 text-xs"
    >
      <div class="flex items-center justify-between gap-2">
        <span class="font-semibold text-accent-hover">
          Waiting for GitHub authorization...
        </span>
        <button
          type="button"
          onclick={handleCancelGithubFlow}
          class="cursor-pointer rounded-ui-sm border border-border-default bg-surface-elevated px-2 py-0.5 text-caption text-text-secondary hover:bg-surface-hover"
        >
          Cancel
        </button>
      </div>
      <p class="mt-1.5 text-text-secondary">
        Enter this code at
        {#if verificationUrl}
          <a
            href={verificationUrl}
            target="_blank"
            rel="noopener noreferrer"
            class="font-mono text-accent-hover underline"
          >
            {verificationUrl}
          </a>:
        {:else}
          <span class="font-mono text-text-secondary">
            {ghFlow.verification_uri}
          </span>:
        {/if}
      </p>
      <div class="mt-2 flex items-center gap-2">
        <code
          class="rounded-ui-sm bg-surface-canvas px-3 py-1.5 font-mono text-base font-bold tracking-widest text-text-strong ring-1 ring-border-default"
        >
          {ghFlow.user_code}
        </code>
        <button
          type="button"
          onclick={() => navigator.clipboard?.writeText(userCode)}
          class="cursor-pointer rounded-ui-sm border border-border-default bg-surface-elevated px-2.5 py-1 text-caption text-text-secondary hover:bg-surface-hover"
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
        class="cursor-pointer rounded-lg bg-accent-primary px-3.5 py-1.5 text-xs font-medium text-text-strong transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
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
