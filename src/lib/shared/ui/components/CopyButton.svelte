<script module>
  export const COPY_STATUS = Object.freeze({
    IDLE: "idle",
    COPIED: "copied",
    FAILED: "failed",
  });
</script>

<script>
  import { onDestroy } from "svelte";
  import Button, { BUTTON_SIZE, BUTTON_VARIANT } from "./Button.svelte";

  const DEFAULT_RESET_MS = 2000;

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
  } = $props();

  let status = $state(COPY_STATUS.IDLE);
  let announcement = $state("");
  let lastAnnouncement = "";
  let resetTimerId = null;
  let disposed = false;

  let displayLabel = $derived(
    status === COPY_STATUS.COPIED
      ? copiedLabel
      : status === COPY_STATUS.FAILED
        ? failedLabel
        : label,
  );

  function clearResetTimer() {
    if (resetTimerId !== null) {
      clearTimeout(resetTimerId);
      resetTimerId = null;
    }
  }

  function announce(message) {
    const next = message === lastAnnouncement ? `${message}\u00A0` : message;
    lastAnnouncement = next;
    announcement = next;
  }

  function scheduleReset() {
    clearResetTimer();
    resetTimerId = setTimeout(() => {
      resetTimerId = null;
      if (!disposed) {
        status = COPY_STATUS.IDLE;
        announcement = "";
      }
    }, resetMs);
  }

  async function handleCopy() {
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
