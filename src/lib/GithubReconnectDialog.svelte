<script>
  import { onDestroy, untrack } from "svelte";
  import {
    pollGithubDeviceFlow,
    startGithubDeviceFlow,
  } from "./api/connectors.js";
  import Dialog from "./Dialog.svelte";
  import { safeHttpUrl } from "./format.js";
  import { createGithubDeviceFlow } from "./githubDeviceFlow.js";
  import {
    Alert,
    ALERT_VARIANT,
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
  } from "$lib/ui";

  let { open = false, onConnected, onClose } = $props();

  let starting = $state(false);
  let flow = $state(null);
  let error = $state("");
  let copied = $state(false);
  let copyTimerId = null;
  let disposed = false;

  function clearCopyTimer() {
    if (copyTimerId !== null) {
      clearTimeout(copyTimerId);
      copyTimerId = null;
    }
  }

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
    clearCopyTimer();
    deviceFlow.dispose();
  });

  $effect(() => {
    if (open) {
      untrack(() => {
        copied = false;
        clearCopyTimer();
        deviceFlow.clearError();
        deviceFlow.start(null);
      });
    } else {
      untrack(() => {
        copied = false;
        clearCopyTimer();
        deviceFlow.cancel();
      });
    }
  });

  function handleDialogClose() {
    clearCopyTimer();
    copied = false;
    deviceFlow.cancel();
    onClose?.();
  }

  async function handleCopyCode() {
    if (!flow?.user_code) return;
    try {
      await navigator.clipboard?.writeText(flow.user_code);
      if (disposed) return;
      copied = true;
      clearCopyTimer();
      copyTimerId = setTimeout(() => {
        copyTimerId = null;
        if (!disposed) {
          copied = false;
        }
      }, 2000);
    } catch (err) {
      console.warn("Failed to copy GitHub user code:", err);
    }
  }
</script>

<Dialog
  {open}
  ariaLabelledby="github-reconnect-dialog-title"
  onClose={handleDialogClose}
  class="max-w-md"
>
  {#snippet children({ close })}
    <div class="flex flex-col overflow-hidden">
      <header
        class="flex items-center justify-between border-b border-border-subtle px-ui-6 py-ui-4"
      >
        <h2
          id="github-reconnect-dialog-title"
          class="text-ui-base font-semibold text-text-strong"
        >
          Reconnect GitHub MCP
        </h2>
        <Button
          variant={BUTTON_VARIANT.GHOST}
          size={BUTTON_SIZE.ICON}
          onclick={close}
          aria-label="Close dialog"
          title="Close"
        >
          <span aria-hidden="true">&times;</span>
        </Button>
      </header>

      <div class="space-y-ui-4 px-ui-6 py-ui-5 text-ui-xs">
        <p class="text-text-secondary">
          Your GitHub MCP credentials expired or were revoked. Authorize this
          device in GitHub to reconnect your account.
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
              <Button
                variant={BUTTON_VARIANT.SECONDARY}
                size={BUTTON_SIZE.SM}
                onclick={handleCopyCode}
              >
                {copied ? "Copied" : "Copy"}
              </Button>
            </div>
          </div>
        {/if}
      </div>

      <footer
        class="flex items-center justify-end gap-ui-2-5 border-t border-border-subtle bg-surface-subtle px-ui-6 py-ui-4"
      >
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
      </footer>
    </div>
  {/snippet}
</Dialog>
