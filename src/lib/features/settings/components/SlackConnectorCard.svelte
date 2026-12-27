<script lang="ts">
  import { onDestroy } from "svelte";
  import {
    Alert,
    ALERT_SIZE,
    ALERT_VARIANT,
    Badge,
    BADGE_SIZE,
    BADGE_VARIANT,
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
  } from "$lib/ui";
  import {
    connectSlackMcp,
    disconnectSlackAccount,
    type SlackAccountStatus,
  } from "$lib/features/connectors";

  interface DisconnectConfirmState {
    connectorId: string;
    affectedProjects: number;
  }

  interface Props {
    open?: boolean;
    slackAccounts?: SlackAccountStatus[];
    onSlackAccountsChange?: (() => Promise<unknown> | void) | undefined;
  }

  let {
    open = false,
    slackAccounts = [],
    onSlackAccountsChange = undefined,
  }: Props = $props();

  let slackConnecting = $state(false);
  let slackError = $state("");
  let slackBusyId = $state<string | null>(null);
  let slackDisconnectConfirm = $state<DisconnectConfirmState | null>(null);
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

  async function handleConnectSlack(): Promise<void> {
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

  async function handleDisconnectSlack(
    connectorId: string,
    force = false,
  ): Promise<void> {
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
  class="rounded-ui-xl border border-border-subtle bg-surface-canvas/60 p-ui-5"
>
  <div class="flex items-start justify-between gap-ui-4">
    <div>
      <div class="flex items-center gap-ui-2-5">
        <h4 class="text-ui-sm font-semibold text-text-strong">Slack MCP</h4>
        <Badge
          variant={slackAccounts.length > 0
            ? BADGE_VARIANT.SUCCESS
            : BADGE_VARIANT.NEUTRAL}
          size={BADGE_SIZE.XS}
          class="gap-ui-1-5 rounded-ui-full px-ui-2 py-0.5"
        >
          <span
            class="size-1.5 rounded-ui-full {slackAccounts.length > 0
              ? 'bg-status-success'
              : 'bg-text-subtle'}"
          ></span>
          {slackAccounts.length > 0
            ? `${slackAccounts.length} workspace${slackAccounts.length === 1 ? "" : "s"}`
            : "Disconnected"}
        </Badge>
      </div>
      <p class="mt-ui-1 text-ui-xs text-text-muted">
        Connect one or more Slack workspaces via OAuth PKCE (<span
          class="font-ui-mono text-text-secondary"
        >
          mcp.slack.com/mcp
        </span>) and assign one per project for step notifications.
      </p>
    </div>
  </div>

  {#if slackError}
    <Alert variant={ALERT_VARIANT.DANGER} size={ALERT_SIZE.MD} class="mt-ui-3">
      {slackError}
    </Alert>
  {/if}

  {#if slackAccounts.length > 0}
    <div class="mt-ui-4 space-y-ui-2">
      {#each slackAccounts as acc (acc.id)}
        <div
          class="flex items-center justify-between gap-ui-3 rounded-ui-lg border border-border-subtle bg-surface-base/70 px-ui-3-5 py-ui-2-5"
        >
          <div class="min-w-0">
            <div class="flex items-center gap-ui-2">
              <span class="truncate text-ui-xs font-semibold text-text-strong">
                {acc.workspace_name ?? acc.id}
              </span>
              {#if acc.account_name}
                <span class="truncate text-caption text-text-muted">
                  @{acc.account_name}
                </span>
              {/if}
              <Badge variant={BADGE_VARIANT.NEUTRAL} size={BADGE_SIZE.XS}>
                {acc.assigned_project_count} project{acc.assigned_project_count ===
                1
                  ? ""
                  : "s"}
              </Badge>
            </div>
            {#if acc.workspace_url}
              <p class="mt-0.5 truncate text-caption text-text-subtle">
                {acc.workspace_url}
              </p>
            {/if}
          </div>

          <Button
            variant={BUTTON_VARIANT.DANGER}
            size={BUTTON_SIZE.SM}
            disabled={slackBusyId === acc.id}
            onclick={() => handleDisconnectSlack(acc.id, false)}
            class="shrink-0"
          >
            {slackBusyId === acc.id ? "Removing..." : "Disconnect"}
          </Button>
        </div>

        {#if slackDisconnectConfirm?.connectorId === acc.id}
          <Alert variant={ALERT_VARIANT.WARNING} size={ALERT_SIZE.MD}>
            <p>
              This workspace is currently assigned to <strong>
                {slackDisconnectConfirm.affectedProjects}
              </strong>
              project{slackDisconnectConfirm.affectedProjects === 1 ? "" : "s"}.
              Disconnecting will unassign it from those projects.
            </p>
            <div class="mt-ui-2 flex items-center gap-ui-2">
              <Button
                variant={BUTTON_VARIANT.WARNING}
                size={BUTTON_SIZE.SM}
                disabled={slackBusyId === acc.id}
                onclick={() => handleDisconnectSlack(acc.id, true)}
              >
                Disconnect &amp; Unassign
              </Button>
              <Button
                variant={BUTTON_VARIANT.SECONDARY}
                size={BUTTON_SIZE.SM}
                onclick={() => (slackDisconnectConfirm = null)}
              >
                Cancel
              </Button>
            </div>
          </Alert>
        {/if}
      {/each}
    </div>
  {/if}

  <div class="mt-ui-4 space-y-ui-2-5">
    <div class="flex flex-wrap items-center justify-between gap-ui-2">
      <button
        type="button"
        onclick={() => (slackShowAdvanced = !slackShowAdvanced)}
        class="cursor-pointer text-caption text-text-muted underline hover:text-text-primary"
      >
        {slackShowAdvanced
          ? "Hide OAuth overrides"
          : "OAuth overrides (Client ID / Redirect URI)"}
      </button>

      <Button
        variant={BUTTON_VARIANT.PRIMARY}
        size={BUTTON_SIZE.SM}
        disabled={slackConnecting}
        onclick={handleConnectSlack}
      >
        {slackConnecting
          ? "Waiting for Slack..."
          : slackAccounts.length > 0
            ? "Add Slack Workspace"
            : "Connect"}
      </Button>
    </div>

    {#if slackShowAdvanced}
      <div
        class="grid gap-ui-2-5 rounded-ui-lg border border-border-subtle bg-surface-base/60 p-ui-3 sm:grid-cols-3"
      >
        <label class="block text-caption text-text-muted">
          <span class="mb-ui-1 block font-medium text-text-secondary">
            Client ID (optional)
          </span>
          <input
            type="text"
            bind:value={slackCustomClientId}
            placeholder="12692588905076.12690818640593"
            class="w-full rounded-ui-md border border-border-default bg-surface-canvas px-ui-2-5 py-ui-1-5 font-ui-mono text-caption text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:outline-none"
          />
        </label>
        <label class="block text-caption text-text-muted">
          <span class="mb-ui-1 block font-medium text-text-secondary">
            Client Secret (optional)
          </span>
          <input
            type="password"
            bind:value={slackCustomClientSecret}
            placeholder="Only if PKCE not enabled"
            class="w-full rounded-ui-md border border-border-default bg-surface-canvas px-ui-2-5 py-ui-1-5 font-ui-mono text-caption text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:outline-none"
          />
        </label>
        <label class="block text-caption text-text-muted">
          <span class="mb-ui-1 block font-medium text-text-secondary">
            Redirect URI (optional)
          </span>
          <input
            type="text"
            bind:value={slackCustomRedirectUri}
            placeholder="https://klingkrunk.kaz2313.workers.dev/slack-callback"
            class="w-full rounded-ui-md border border-border-default bg-surface-canvas px-ui-2-5 py-ui-1-5 font-ui-mono text-caption text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:outline-none"
          />
        </label>
      </div>
    {/if}
  </div>
</div>
