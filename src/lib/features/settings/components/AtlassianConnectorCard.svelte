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
    connectAtlassianMcp,
    disconnectAtlassianMcp,
    type ConnectorStatus,
  } from "$lib/features/connectors";

  interface Props {
    open?: boolean;
    connectorStatus?: ConnectorStatus | null;
    onConnectorChange?: ((status: ConnectorStatus) => void) | undefined;
  }

  let {
    open = false,
    connectorStatus = null,
    onConnectorChange = undefined,
  }: Props = $props();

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

  async function handleConnectAtlassian(): Promise<void> {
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

  async function handleDisconnectAtlassian(): Promise<void> {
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
  class="rounded-ui-xl border border-border-subtle bg-surface-canvas/60 p-ui-5"
>
  <div class="flex items-start justify-between gap-ui-4">
    <div class="min-w-0">
      <div class="flex items-center gap-ui-2-5">
        <h4 class="text-ui-sm font-semibold text-text-strong">
          Atlassian MCP v2
        </h4>
        <Badge
          variant={isConnected ? BADGE_VARIANT.SUCCESS : BADGE_VARIANT.NEUTRAL}
          size={BADGE_SIZE.XS}
          class="gap-ui-1-5 rounded-ui-full px-ui-2 py-0.5"
        >
          <span
            class="size-1.5 rounded-ui-full {isConnected
              ? 'bg-status-success'
              : 'bg-text-subtle'}"
          ></span>
          {isConnected ? "Connected" : "Disconnected"}
        </Badge>
      </div>
      <p class="mt-ui-1 font-ui-mono text-ui-xs text-text-muted">
        https://mcp.atlassian.com/v2/mcp
      </p>
      <p class="mt-ui-2 text-ui-xs text-text-muted">
        Connect your Atlassian Cloud account via OAuth 2.1 to search and read
        Jira issues.
      </p>
    </div>

    {#if isConnected}
      <Button
        variant={BUTTON_VARIANT.DANGER}
        size={BUTTON_SIZE.SM}
        disabled={disconnecting}
        onclick={handleDisconnectAtlassian}
        class="shrink-0"
      >
        {disconnecting ? "Disconnecting..." : "Disconnect"}
      </Button>
    {:else}
      <Button
        variant={BUTTON_VARIANT.PRIMARY}
        size={BUTTON_SIZE.SM}
        disabled={connecting}
        onclick={handleConnectAtlassian}
        class="shrink-0"
      >
        {connecting ? "Waiting for browser..." : "Connect"}
      </Button>
    {/if}
  </div>

  {#if isConnected}
    <div class="mt-ui-4 border-t border-border-subtle/80 pt-ui-4 text-ui-xs">
      <span
        class="block text-caption font-medium tracking-wide text-text-subtle uppercase"
      >
        Connected Account
      </span>
      <span class="mt-ui-1 block font-medium text-text-primary">
        {connectorStatus?.account_name ??
          connectorStatus?.account_email ??
          "Atlassian User"}
      </span>
      {#if connectorStatus?.account_email && connectorStatus?.account_name}
        <span class="block text-text-muted">
          {connectorStatus.account_email}
        </span>
      {/if}
    </div>
  {/if}

  {#if connectorError}
    <Alert variant={ALERT_VARIANT.DANGER} size={ALERT_SIZE.MD} class="mt-ui-4">
      {connectorError}
    </Alert>
  {/if}
</div>
