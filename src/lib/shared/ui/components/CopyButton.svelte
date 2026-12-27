<script module lang="ts">
  export const COPY_STATUS = Object.freeze({
    IDLE: "idle",
    COPIED: "copied",
    FAILED: "failed",
  } as const);

  export type CopyStatus = (typeof COPY_STATUS)[keyof typeof COPY_STATUS];
</script>

<script lang="ts">
  import { onDestroy, type Snippet } from "svelte";
  import Button, {
    BUTTON_SIZE,
    BUTTON_VARIANT,
    type ButtonSize,
    type ButtonVariant,
  } from "./Button.svelte";

  const DEFAULT_RESET_MS = 2000;

  interface Props {
    value?: string | null;
    getValue?: (() => string | null | undefined) | undefined;
    label?: string;
    copiedLabel?: string;
    failedLabel?: string;
    resetMs?: number;
    variant?: ButtonVariant | (string & {});
    size?: ButtonSize | (string & {});
    disabled?: boolean;
    class?: string;
    onCopy?: ((text: string) => void) | undefined;
    onError?: ((error: unknown) => void) | undefined;
    children?: Snippet<[{ status: CopyStatus; label: string }]> | undefined;
    [key: string]: unknown;
  }

  let {
    value = "",
    getValue = undefined,
    label = "Copy",
    copiedLabel = "Copied",
    failedLabel = "Copy failed",
    resetMs = DEFAULT_RESET_MS,
    variant = BUTTON_VARIANT.SECONDARY,
    size = BUTTON_SIZE.SM,
    disabled = false,
    class: className = "",
    onCopy = undefined,
    onError = undefined,
    children = undefined,
    ...rest
  }: Props = $props();

  let status = $state<CopyStatus>(COPY_STATUS.IDLE);
  let announcement = $state("");
  let lastAnnouncement = "";
  let resetTimerId: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  let displayLabel = $derived(
    status === COPY_STATUS.COPIED
      ? copiedLabel
      : status === COPY_STATUS.FAILED
        ? failedLabel
        : label,
  );

  function clearResetTimer(): void {
    if (resetTimerId !== null) {
      clearTimeout(resetTimerId);
      resetTimerId = null;
    }
  }

  function announce(message: string): void {
    const next = message === lastAnnouncement ? `${message}\u00A0` : message;
    lastAnnouncement = next;
    announcement = next;
  }

  function scheduleReset(): void {
    clearResetTimer();
    resetTimerId = setTimeout(() => {
      resetTimerId = null;
      if (!disposed) {
        status = COPY_STATUS.IDLE;
        announcement = "";
      }
    }, resetMs);
  }

  async function handleCopy(): Promise<void> {
    if (disabled) return;
    const raw = typeof getValue === "function" ? getValue() : value;
    const text = raw == null ? "" : String(raw);
    if (!text) return;

    try {
      if (
        typeof navigator === "undefined" ||
        typeof navigator.clipboard?.writeText !== "function"
      ) {
        throw new Error("Clipboard API unavailable");
      }
      await navigator.clipboard.writeText(text);
      if (disposed) return;
      status = COPY_STATUS.COPIED;
      announce(copiedLabel);
      scheduleReset();
      onCopy?.(text);
    } catch (err) {
      if (disposed) return;
      status = COPY_STATUS.FAILED;
      announce(failedLabel);
      scheduleReset();
      onError?.(err);
    }
  }

  onDestroy(() => {
    disposed = true;
    clearResetTimer();
  });
</script>

<span class="inline-flex">
  <Button
    {variant}
    {size}
    {disabled}
    data-copied={status === COPY_STATUS.COPIED ? "" : undefined}
    data-failed={status === COPY_STATUS.FAILED ? "" : undefined}
    onclick={handleCopy}
    class={className}
    {...rest}
  >
    {#if children}
      {@render children({ status, label: displayLabel })}
    {:else}
      {displayLabel}
    {/if}
  </Button>
  <span class="sr-only" aria-live="polite">{announcement}</span>
</span>
