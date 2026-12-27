<script lang="ts">
  import { Button, BUTTON_VARIANT, Dialog } from "$lib/ui";

  interface Props {
    open?: boolean;
    confirming?: boolean;
    onConfirm?: () => void;
    onClose?: () => void;
  }

  let {
    open = false,
    confirming = false,
    onConfirm,
    onClose,
  }: Props = $props();
</script>

<Dialog
  {open}
  title="Discard active work?"
  preventClose={confirming}
  onClose={() => {
    if (!confirming) onClose?.();
  }}
  class="max-w-md"
>
  <p class="text-ui-sm text-text-secondary">
    You have unsaved notes, an active draft, or a request in progress. Leaving
    now will discard your current work and cancel any active draft generation.
  </p>

  {#snippet footer({ close })}
    <Button
      variant={BUTTON_VARIANT.SECONDARY}
      onclick={close}
      disabled={confirming}
    >
      Cancel
    </Button>
    <Button
      variant={BUTTON_VARIANT.WARNING}
      onclick={() => onConfirm?.()}
      disabled={confirming}
    >
      {confirming ? "Leaving..." : "Discard & Leave"}
    </Button>
  {/snippet}
</Dialog>
