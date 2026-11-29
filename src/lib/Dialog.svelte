<script>
  let {
    open = false,
    onClose,
    preventClose = false,
    ariaLabelledby = undefined,
    class: className = "",
    children,
  } = $props();

  let dialogEl = $state(null);
  let pressedOutside = false;

  const supportsClosedBy =
    typeof HTMLDialogElement !== "undefined" &&
    "closedBy" in HTMLDialogElement.prototype;

  $effect(() => {
    if (!dialogEl) return;
    if (open && !dialogEl.open) {
      dialogEl.showModal();
    } else if (!open && dialogEl.open) {
      dialogEl.close();
    }
  });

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
  aria-labelledby={ariaLabelledby}
  oncancel={handleCancel}
  onclose={handleClose}
  onpointerdown={handlePointerDown}
  onpointerup={handlePointerUp}
  class="m-auto w-full rounded-2xl border border-slate-800 bg-slate-900 p-0 text-slate-100 shadow-2xl backdrop:bg-slate-950/75 backdrop:backdrop-blur-xs {className}"
>
  {@render children?.({
    close: () => {
      if (!preventClose) dialogEl?.close();
    },
  })}
</dialog>
