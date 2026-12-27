<script module lang="ts">
  import { safeHttpUrl } from "../../utils/format.js";

  export const TOAST_TYPE = Object.freeze({
    SUCCESS: "success",
    ERROR: "error",
  } as const);

  export type ToastType = (typeof TOAST_TYPE)[keyof typeof TOAST_TYPE];

  export interface ToastInlineLink {
    text: string;
    url?: string | null;
  }

  export interface ToastData {
    id?: string | number;
    message: string;
    type?: ToastType | string;
    linkUrl?: string | null;
    linkLabel?: string;
    inlineLink?: ToastInlineLink | null;
    actionLabel?: string;
    onAction?: (() => void) | null;
    durationMs?: number;
    persistent?: boolean;
  }

  interface ResolvedInlineLinkParts {
    before: string;
    label: string;
    after: string;
    url: string;
  }

  const BASE_CLASSES =
    "fixed right-ui-5 bottom-11 z-50 flex max-w-md items-center gap-ui-3 rounded-ui-xl border bg-surface-base px-ui-4 py-ui-3 text-ui-xs shadow-2xl";

  const VARIANT_CLASSES: Readonly<Record<ToastType, string>> = Object.freeze({
    [TOAST_TYPE.SUCCESS]:
      "border-status-success-border text-status-success-text",
    [TOAST_TYPE.ERROR]: "border-status-danger-border text-status-danger-text",
  });

  const INDICATOR_CLASSES: Readonly<Record<ToastType, string>> = Object.freeze({
    [TOAST_TYPE.SUCCESS]: "bg-status-success",
    [TOAST_TYPE.ERROR]: "bg-status-danger",
  });

  function resolveInlineLinkParts(
    message: string | undefined,
    inlineLink: ToastInlineLink | null | undefined,
  ): ResolvedInlineLinkParts | null {
    const text = typeof message === "string" ? message : "";
    const url = safeHttpUrl(inlineLink?.url);
    const label = typeof inlineLink?.text === "string" ? inlineLink.text : "";
    if (!url || !label) return null;
    const idx = text.indexOf(label);
    if (idx === -1) return null;
    return {
      before: text.slice(0, idx),
      label,
      after: text.slice(idx + label.length),
      url,
    };
  }
</script>

<script lang="ts">
  import Button, {
    BUTTON_SIZE,
    BUTTON_VARIANT,
  } from "../components/Button.svelte";

  interface Props {
    toast?: ToastData | null;
    durationMs?: number;
    dismissAriaLabel?: string;
    onDismiss?: (() => void) | undefined;
  }

  let {
    toast = null,
    durationMs = 4500,
    dismissAriaLabel = "Dismiss notification",
    onDismiss = undefined,
  }: Props = $props();

  let safeLinkUrl = $derived(safeHttpUrl(toast?.linkUrl));
  let inlineLinkParts = $derived(
    resolveInlineLinkParts(toast?.message, toast?.inlineLink),
  );
  let hasAction = $derived(
    Boolean(toast?.actionLabel && typeof toast?.onAction === "function"),
  );
  let variant = $derived<ToastType>(
    toast?.type === TOAST_TYPE.ERROR ? TOAST_TYPE.ERROR : TOAST_TYPE.SUCCESS,
  );

  $effect(() => {
    if (!toast || toast.persistent) return;
    const timeoutMs =
      toast.durationMs ??
      (toast.linkUrl || inlineLinkParts || hasAction
        ? Math.max(durationMs, 9000)
        : durationMs);
    const id = setTimeout(() => {
      onDismiss?.();
    }, timeoutMs);
    return () => clearTimeout(id);
  });

  function handleActionClick(): void {
    const action = toast?.onAction;
    onDismiss?.();
    action?.();
  }
</script>

{#if toast}
  <div
    role="status"
    aria-live="polite"
    data-variant={variant}
    class="{BASE_CLASSES} {VARIANT_CLASSES[variant]}"
  >
    <span
      class="size-ui-2 shrink-0 rounded-ui-full {INDICATOR_CLASSES[variant]}"
    ></span>
    <span class="flex-1">
      {#if inlineLinkParts}
        {inlineLinkParts.before}<a
          href={inlineLinkParts.url}
          target="_blank"
          rel="noopener noreferrer"
          class="inline rounded-ui-sm font-semibold text-accent-primary underline decoration-accent-border underline-offset-2 transition hover:text-accent-hover focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
        >
          {inlineLinkParts.label}
        </a>{inlineLinkParts.after}
      {:else}
        {toast.message}
      {/if}
      {#if safeLinkUrl}
        <a
          href={safeLinkUrl}
          target="_blank"
          rel="noopener noreferrer"
          class="ml-ui-1-5 inline-flex items-center gap-ui-1 font-semibold text-accent-primary underline decoration-accent-border underline-offset-2 transition hover:text-accent-hover"
        >
          <span>{toast.linkLabel || "Open link"}</span>
          <span aria-hidden="true">↗</span>
        </a>
      {/if}
      {#if hasAction}
        <button
          type="button"
          onclick={handleActionClick}
          class="ml-ui-1-5 inline cursor-pointer rounded-ui-sm font-semibold text-accent-primary underline decoration-accent-border underline-offset-2 transition hover:text-accent-hover focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
        >
          {toast.actionLabel}
        </button>
      {/if}
    </span>
    <Button
      variant={BUTTON_VARIANT.GHOST}
      size={BUTTON_SIZE.ICON}
      onclick={() => onDismiss?.()}
      aria-label={dismissAriaLabel}
      class="shrink-0"
    >
      <svg
        class="size-4"
        viewBox="0 0 20 20"
        fill="currentColor"
        aria-hidden="true"
      >
        <path
          d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22Z"
        />
      </svg>
    </Button>
  </div>
{/if}
