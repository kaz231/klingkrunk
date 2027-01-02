<script lang="ts">
  import { onDestroy, type Snippet } from "svelte";
  import { createGuardedAction } from "$lib/shared/utils/asyncAction.js";
  import Button, {
    BUTTON_SIZE,
    BUTTON_VARIANT,
    type ButtonSize,
    type ButtonVariant,
  } from "./Button.svelte";
  import VsCodeIcon from "./icons/VsCodeIcon.svelte";

  interface Props {
    path?: string | null;
    available?: boolean | undefined;
    checkAvailable?: (() => Promise<boolean>) | undefined;
    openInVscode?: ((path: string) => Promise<unknown>) | undefined;
    error?: string;
    onError?: ((message: string) => void) | undefined;
    scopeKey?: unknown;
    fallbackError?: string;
    label?: string;
    variant?: ButtonVariant | (string & {});
    size?: ButtonSize | (string & {});
    disabled?: boolean;
    class?: string;
    children?: Snippet | undefined;
    [key: string]: unknown;
  }

  let {
    path = "",
    available = undefined,
    checkAvailable = undefined,
    openInVscode = undefined,
    error = $bindable(""),
    onError = undefined,
    scopeKey = undefined,
    fallbackError = "Failed to open in VS Code.",
    label = "Open in VS Code",
    variant = BUTTON_VARIANT.GHOST,
    size = BUTTON_SIZE.ICON_SM,
    disabled = false,
    class: className = "",
    children = undefined,
    ...rest
  }: Props = $props();

  let checkedAvailable = $state(false);
  let opening = $state(false);
  let disposed = false;
  let checkSeq = 0;

  let trimmedPath = $derived(typeof path === "string" ? path.trim() : "");
  let isAvailable = $derived(
    available !== undefined ? Boolean(available) : checkedAvailable,
  );
  let currentScopeKey = $derived(
    scopeKey === undefined
      ? trimmedPath
      : `${trimmedPath}\0${String(scopeKey ?? "")}`,
  );

  function setError(message: string): void {
    if (error === message) return;
    error = message;
    onError?.(message);
  }

  const openAction = createGuardedAction({
    isDisposed: () => disposed,
    getScopeKey: () => currentScopeKey,
    setBusy: (val) => {
      opening = val;
    },
    setError,
  });

  $effect(() => {
    if (available !== undefined) {
      checkSeq += 1;
      return;
    }
    const check = checkAvailable;
    const seq = ++checkSeq;
    if (typeof check !== "function") {
      checkedAvailable = false;
      return;
    }
    void (async () => {
      try {
        const result = await check();
        if (!disposed && seq === checkSeq) {
          checkedAvailable = Boolean(result);
        }
      } catch {
        if (!disposed && seq === checkSeq) {
          checkedAvailable = false;
        }
      }
    })();
  });

  let lastScopeKey: string | undefined = undefined;
  $effect(() => {
    const nextScopeKey = currentScopeKey;
    if (lastScopeKey !== undefined && nextScopeKey !== lastScopeKey) {
      openAction.reset();
    }
    lastScopeKey = nextScopeKey;
  });

  async function handleOpen(): Promise<void> {
    if (
      !trimmedPath ||
      opening ||
      disabled ||
      typeof openInVscode !== "function"
    ) {
      return;
    }
    await openAction.run(async () => openInVscode(trimmedPath), {
      fallbackError,
    });
  }

  onDestroy(() => {
    disposed = true;
    checkSeq += 1;
    if (error) {
      setError("");
    }
  });
</script>

{#if isAvailable && trimmedPath}
  <Button
    {variant}
    {size}
    disabled={disabled || opening}
    aria-label={label}
    title={label}
    class={className}
    onclick={handleOpen}
    {...rest}
  >
    {#if children}
      {@render children()}
    {:else}
      <VsCodeIcon class="size-3.5" />
    {/if}
  </Button>
{/if}
