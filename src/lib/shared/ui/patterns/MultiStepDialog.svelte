<script module lang="ts">
  export interface MultiStepDialogStep {
    title?: string;
    canProceed?: boolean;
    showBack?: boolean;
    backLabel?: string;
    nextLabel?: string;
    [key: string]: unknown;
  }
</script>

<script lang="ts">
  import type { Snippet } from "svelte";
  import Button, { BUTTON_VARIANT } from "../components/Button.svelte";
  import Dialog from "./Dialog.svelte";

  interface Props {
    open?: boolean;
    title?: string;
    steps?: readonly MultiStepDialogStep[];
    stepIndex?: number;
    preventClose?: boolean;
    cancelLabel?: string;
    nextLabel?: string;
    backLabel?: string;
    class?: string;
    onClose?: (() => void) | undefined;
    onReset?: (() => void) | undefined;
    onStepChange?: ((stepIndex: number) => void) | undefined;
    children?:
      | Snippet<
          [
            {
              step: MultiStepDialogStep | null;
              stepIndex: number;
              isFirstStep: boolean;
              isLastStep: boolean;
            },
          ]
        >
      | undefined;
    finalActions?:
      | Snippet<
          [
            {
              step: MultiStepDialogStep | null;
              stepIndex: number;
              close: () => void;
              back: () => void;
            },
          ]
        >
      | undefined;
  }

  let {
    open = false,
    title = "",
    steps = [],
    stepIndex = $bindable(0),
    preventClose = false,
    cancelLabel = "Cancel",
    nextLabel = "Next",
    backLabel = "Back",
    class: className = "max-w-lg",
    onClose,
    onReset,
    onStepChange,
    children: stepContent,
    finalActions,
  }: Props = $props();

  let currentStep = $derived(steps[stepIndex] ?? null);
  let isFirstStep = $derived(stepIndex <= 0);
  let isLastStep = $derived(
    steps.length === 0 || stepIndex >= steps.length - 1,
  );
  let canProceed = $derived(currentStep?.canProceed ?? true);
  let displayTitle = $derived(currentStep?.title ?? title);

  function handleDialogClose(): void {
    if (preventClose && open) return;
    stepIndex = 0;
    onReset?.();
    onClose?.();
  }

  function handleNext(): void {
    if (!canProceed || isLastStep || preventClose) return;
    const nextIndex = stepIndex + 1;
    stepIndex = nextIndex;
    onStepChange?.(nextIndex);
  }

  function handleBack(): void {
    if (isFirstStep || preventClose) return;
    const prevIndex = stepIndex - 1;
    stepIndex = prevIndex;
    onStepChange?.(prevIndex);
  }
</script>

<Dialog
  {open}
  title={displayTitle}
  {preventClose}
  onClose={handleDialogClose}
  bodyClass="p-ui-6"
  footerClass="justify-between"
  class={className}
>
  {@render stepContent?.({
    step: currentStep,
    stepIndex,
    isFirstStep,
    isLastStep,
  })}

  {#snippet footer({ close })}
    <Button
      variant={BUTTON_VARIANT.SECONDARY}
      onclick={close}
      disabled={preventClose}
    >
      {cancelLabel}
    </Button>

    <div class="flex items-center gap-ui-2-5">
      {#if !isFirstStep && (currentStep?.showBack ?? true)}
        <Button
          variant={BUTTON_VARIANT.SECONDARY}
          onclick={handleBack}
          disabled={preventClose}
        >
          {currentStep?.backLabel ?? backLabel}
        </Button>
      {/if}

      {#if isLastStep && finalActions}
        {@render finalActions({
          step: currentStep,
          stepIndex,
          close,
          back: handleBack,
        })}
      {:else}
        <Button
          variant={BUTTON_VARIANT.PRIMARY}
          onclick={handleNext}
          disabled={!canProceed}
        >
          {currentStep?.nextLabel ?? nextLabel}
        </Button>
      {/if}
    </div>
  {/snippet}
</Dialog>
