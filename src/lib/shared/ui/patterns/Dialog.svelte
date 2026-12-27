<script lang="ts">
  import type { Snippet } from "svelte";
  import Button, {
    BUTTON_SIZE,
    BUTTON_VARIANT,
  } from "../components/Button.svelte";

  const generatedId = $props.id();
  const defaultTitleId = `dialog-title-${generatedId}`;

  interface Props {
    open?: boolean;
    title?: string;
    ariaLabel?: string | undefined;
    ariaLabelledby?: string | undefined;
    preventClose?: boolean;
    showCloseButton?: boolean;
    closeAriaLabel?: string;
    fullscreen?: boolean;
    class?: string;
    bodyClass?: string;
    footerClass?: string;
    onClose?: (() => void) | undefined;
    header?: Snippet<[{ close: () => void; titleId: string }]> | undefined;
    children?: Snippet<[{ close: () => void }]> | undefined;
    footer?: Snippet<[{ close: () => void }]> | undefined;
    [key: string]: unknown;
  }

  let {
    open = false,
    title = "",
    ariaLabel = undefined,
    ariaLabelledby = undefined,
    preventClose = false,
    showCloseButton = true,
    closeAriaLabel = "Close dialog",
    fullscreen = false,
    class: className = "",
    bodyClass = "",
    footerClass = "",
    onClose = undefined,
    header = undefined,
    children = undefined,
    footer = undefined,
    ...restProps
  }: Props = $props();

  let dialogEl = $state<HTMLDialogElement | null>(null);
  let pressedOutside = false;
  let pendingSyncClose = false;

  const supportsClosedBy =
    typeof HTMLDialogElement !== "undefined" &&
    "closedBy" in HTMLDialogElement.prototype;

  let resolvedAriaLabelledby = $derived(
    ariaLabelledby ?? (title ? defaultTitleId : undefined),
  );

  $effect(() => {
    if (!dialogEl) return;
    if (open && !dialogEl.open) {
      dialogEl.showModal();
    } else if (!open && dialogEl.open) {
      dialogEl.close();
    }
  });

  function closeDialog(): void {
    if (!preventClose && dialogEl) {
      if (!dialogEl.open) return;
      pendingSyncClose = true;
      dialogEl.close();
      dialogEl.returnValue = "";
      onClose?.();
    }
  }

  function isOutsideDialog(
    event: PointerEvent,
    dialog: HTMLDialogElement,
  ): boolean {
    const rect = dialog.getBoundingClientRect();
    return (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    );
  }

  function handlePointerDown(event: PointerEvent): void {
    if (preventClose || fullscreen || supportsClosedBy || !dialogEl) return;
    pressedOutside = isOutsideDialog(event, dialogEl);
  }

  function handlePointerUp(event: PointerEvent): void {
    if (preventClose || fullscreen || supportsClosedBy || !dialogEl) return;
    if (pressedOutside && isOutsideDialog(event, dialogEl)) {
      dialogEl.close();
    }
    pressedOutside = false;
  }

  function handleCancel(event: Event): void {
    if (preventClose) {
      event.preventDefault();
    }
  }

  function handleClose(): void {
    if (preventClose && open && dialogEl) {
      pendingSyncClose = false;
      if (!dialogEl.open) {
        dialogEl.showModal();
      }
      return;
    }
    if (pendingSyncClose) {
      pendingSyncClose = false;
      return;
    }
    if (dialogEl?.open) {
      return;
    }
    if (dialogEl) {
      dialogEl.returnValue = "";
    }
    onClose?.();
  }
</script>

<dialog
  bind:this={dialogEl}
  closedby={preventClose ? "none" : fullscreen ? "closerequest" : "any"}
  aria-labelledby={resolvedAriaLabelledby}
  aria-label={resolvedAriaLabelledby ? undefined : ariaLabel}
  oncancel={handleCancel}
  onclose={handleClose}
  onpointerdown={handlePointerDown}
  onpointerup={handlePointerUp}
  class={fullscreen
    ? `inset-0 m-0 h-dvh max-h-none w-full max-w-none rounded-none border-0 bg-surface-canvas p-0 text-text-primary ${className}`
    : `m-auto w-full rounded-ui-2xl border border-border-subtle bg-surface-base p-0 text-text-primary shadow-2xl backdrop:bg-surface-backdrop backdrop:backdrop-blur-xs ${className || "max-w-md"}`}
  {...restProps}
>
  <div
    class={fullscreen
      ? "flex h-full min-h-0 flex-col overflow-hidden"
      : "flex flex-col overflow-hidden"}
  >
    {#if header}
      {@render header({
        close: closeDialog,
        titleId: resolvedAriaLabelledby ?? defaultTitleId,
      })}
    {:else if title || showCloseButton}
      <header
        class="flex shrink-0 items-center justify-between border-b border-border-subtle px-ui-6 py-ui-4"
      >
        {#if title}
          <h2
            id={resolvedAriaLabelledby ?? defaultTitleId}
            class="text-ui-base font-semibold text-text-strong"
          >
            {title}
          </h2>
        {:else}
          <span></span>
        {/if}
        {#if showCloseButton}
          <Button
            variant={BUTTON_VARIANT.GHOST}
            size={BUTTON_SIZE.ICON}
            onclick={closeDialog}
            disabled={preventClose}
            aria-label={closeAriaLabel}
            title="Close"
          >
            <span aria-hidden="true">&times;</span>
          </Button>
        {/if}
      </header>
    {/if}

    <div
      class={fullscreen
        ? `flex min-h-0 flex-1 flex-col overflow-hidden ${bodyClass}`
        : bodyClass || "px-ui-6 py-ui-5"}
    >
      {@render children?.({ close: closeDialog })}
    </div>

    {#if footer}
      <footer
        class="flex shrink-0 items-center justify-end gap-ui-2-5 border-t border-border-subtle bg-surface-subtle px-ui-6 py-ui-4 {footerClass}"
      >
        {@render footer({ close: closeDialog })}
      </footer>
    {/if}
  </div>
</dialog>

<style>
  dialog:modal {
    overscroll-behavior: contain;
  }

  dialog::backdrop {
    overflow: hidden;
    overscroll-behavior: contain;
  }
</style>
