<script>
  import Button, {
    BUTTON_SIZE,
    BUTTON_VARIANT,
  } from "../components/Button.svelte";

  const generatedId = $props.id();
  const defaultTitleId = `dialog-title-${generatedId}`;

  let {
    open = false,
    title = "",
    ariaLabel = undefined,
    ariaLabelledby = undefined,
    preventClose = false,
    showCloseButton = true,
    closeAriaLabel = "Close dialog",
    class: className = "max-w-md",
    bodyClass = "",
    footerClass = "",
    onClose = undefined,
    header = undefined,
    children = undefined,
    footer = undefined,
    ...restProps
  } = $props();

  let dialogEl = $state(null);
  let pressedOutside = false;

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

  function closeDialog() {
    if (!preventClose) {
      dialogEl?.close();
    }
  }

  function isOutsideDialog(event, dialog) {
    const rect = dialog.getBoundingClientRect();
    return (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    );
  }

  function handlePointerDown(event) {
    if (preventClose || supportsClosedBy || !dialogEl) return;
    pressedOutside = isOutsideDialog(event, dialogEl);
  }

  function handlePointerUp(event) {
    if (preventClose || supportsClosedBy || !dialogEl) return;
    if (pressedOutside && isOutsideDialog(event, dialogEl)) {
      dialogEl.close();
    }
    pressedOutside = false;
  }

  function handleCancel(event) {
    if (preventClose) {
      event.preventDefault();
    }
  }

  function handleClose() {
    if (preventClose && open && dialogEl) {
      if (!dialogEl.open) {
        dialogEl.showModal();
      }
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
  closedby={preventClose ? "none" : "any"}
  aria-labelledby={resolvedAriaLabelledby}
  aria-label={resolvedAriaLabelledby ? undefined : ariaLabel}
  oncancel={handleCancel}
  onclose={handleClose}
  onpointerdown={handlePointerDown}
  onpointerup={handlePointerUp}
  class="m-auto w-full rounded-ui-2xl border border-border-subtle bg-surface-base p-0 text-text-primary shadow-2xl backdrop:bg-surface-backdrop backdrop:backdrop-blur-xs {className}"
  {...restProps}
>
  <div class="flex flex-col overflow-hidden">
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

    <div class="px-ui-6 py-ui-5 {bodyClass}">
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
