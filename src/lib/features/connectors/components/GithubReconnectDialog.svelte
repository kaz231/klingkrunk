<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import { logger } from "$lib/transport/index.js";
  import { pollGithubDeviceFlow, startGithubDeviceFlow } from "../api.js";
  import { safeHttpUrl } from "$lib/shared/utils/format.js";
  import { createGithubDeviceFlow } from "../githubDeviceFlow.js";
  import type {
    GithubDeviceFlowPollResult,
    GithubDeviceFlowStart,
  } from "../types.js";
  import {
    Alert,
    ALERT_VARIANT,
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    CopyButton,
    Dialog,
  } from "$lib/ui";

  interface Props {
    open?: boolean;
    onConnected?:
      | ((res: GithubDeviceFlowPollResult) => Promise<unknown> | void)
      | undefined;
    onClose?: (() => void) | undefined;
  }

  let {
    open = false,
    onConnected = undefined,
    onClose = undefined,
  }: Props = $props();

  let starting = $state(false);
  let flow = $state<GithubDeviceFlowStart | null>(null);
  let error = $state("");
  let disposed = false;

  const deviceFlow = createGithubDeviceFlow({
    startFlow: (clientId) => startGithubDeviceFlow(clientId ?? null),
    pollFlow: (deviceCode, clientId) =>
      pollGithubDeviceFlow(deviceCode, clientId),
    onConnected: async (res) => {
      await onConnected?.(res);
      if (!disposed && open) {
        onClose?.();
      }
    },
    onStateChange: (next) => {
      if (disposed) return;
      starting = next.starting;
      flow = next.flow;
      error = next.error;
    },
  });

  onDestroy(() => {
    disposed = true;
    deviceFlow.dispose();
  });

  $effect(() => {
    if (open) {
      untrack(() => {
        deviceFlow.clearError();
        deviceFlow.start(null);
      });
    } else {
      untrack(() => {
        deviceFlow.cancel();
      });
    }
  });

  function handleDialogClose(): void {
    deviceFlow.cancel();
    onClose?.();
  }
</script>

<Dialog
  {open}
  title="Reconnect GitHub MCP"
  onClose={handleDialogClose}
  class="max-w-md"
>
  <div class="space-y-ui-4 text-ui-xs">
    <p class="text-text-secondary">
      Your GitHub MCP credentials expired or were revoked. Authorize this device
      in GitHub to reconnect your account.
    </p>

    {#if error}
      <Alert variant={ALERT_VARIANT.DANGER}>{error}</Alert>
    {/if}

    {#if starting}
      <div
        class="rounded-ui-lg border border-accent-border bg-accent-subtle p-ui-3-5 text-text-secondary"
      >
        Starting GitHub authorization...
      </div>
    {:else if flow}
      {@const verificationUrl = safeHttpUrl(flow.verification_uri)}
      <div
        class="rounded-ui-lg border border-accent-border bg-accent-subtle p-ui-3-5"
      >
        <p class="font-semibold text-text-primary">
          Waiting for GitHub authorization...
        </p>
        <p class="mt-ui-1-5 text-text-secondary">
          Enter this code at
          {#if verificationUrl}
            <a
              href={verificationUrl}
              target="_blank"
              rel="noopener noreferrer"
              class="font-ui-mono text-accent-hover underline"
            >
              {verificationUrl}
            </a>:
          {:else}
            <span class="font-ui-mono text-text-primary">
              {flow.verification_uri}
            </span>:
          {/if}
        </p>
        <div class="mt-ui-2-5 flex items-center gap-ui-2">
          <code
            class="rounded-ui-md bg-surface-canvas px-ui-3 py-ui-1-5 font-ui-mono text-ui-base font-bold tracking-widest text-text-strong ring-1 ring-border-default"
          >
            {flow.user_code}
          </code>
          <CopyButton
            value={flow.user_code}
            onError={(err) =>
              logger.warn(
                "features.connectors",
                "Failed to copy GitHub user code",
                undefined,
                err,
              )}
          />
        </div>
      </div>
    {/if}
  </div>

  {#snippet footer({ close })}
    {#if error && !starting && !flow}
      <Button
        variant={BUTTON_VARIANT.PRIMARY}
        size={BUTTON_SIZE.MD}
        onclick={() => deviceFlow.start(null)}
      >
        Try Again
      </Button>
    {/if}
    <Button
      variant={BUTTON_VARIANT.SECONDARY}
      size={BUTTON_SIZE.MD}
      onclick={close}
    >
      Cancel
    </Button>
  {/snippet}
</Dialog>
