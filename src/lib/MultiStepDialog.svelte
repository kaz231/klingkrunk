<script>
  import Dialog from "./Dialog.svelte";

  const titleId = $props.id();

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
  } = $props();

  let currentStep = $derived(steps[stepIndex] ?? null);
  let isFirstStep = $derived(stepIndex <= 0);
  let isLastStep = $derived(
    steps.length === 0 || stepIndex >= steps.length - 1,
  );
  let canProceed = $derived(currentStep?.canProceed ?? true);
  let displayTitle = $derived(currentStep?.title ?? title);

  function handleDialogClose() {
    if (preventClose && open) return;
    stepIndex = 0;
    onReset?.();
    onClose?.();
  }

  function handleNext() {
    if (!canProceed || isLastStep || preventClose) return;
    const nextIndex = stepIndex + 1;
    stepIndex = nextIndex;
    onStepChange?.(nextIndex);
  }

  function handleBack() {
    if (isFirstStep || preventClose) return;
    const prevIndex = stepIndex - 1;
    stepIndex = prevIndex;
    onStepChange?.(prevIndex);
  }
</script>

<Dialog
  {open}
  {preventClose}
  ariaLabelledby={titleId}
  onClose={handleDialogClose}
  class={className}
>
  {#snippet children({ close })}
    <div class="flex flex-col overflow-hidden">
      <header
        class="flex shrink-0 items-center justify-between border-b border-slate-800 px-6 py-4"
      >
        <h2 id={titleId} class="text-base font-semibold text-white">
          {displayTitle}
        </h2>
        <button
          type="button"
          onclick={close}
          disabled={preventClose}
          aria-label="Close dialog"
          title="Close"
          class="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-slate-400 transition hover:bg-slate-800 hover:text-white focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
            class="h-4 w-4"
          >
            <path d="M18 6 6 18" />
            <path d="m6 6 12 12" />
          </svg>
        </button>
      </header>

      <div class="p-6">
        {@render stepContent?.({
          step: currentStep,
          stepIndex,
          isFirstStep,
          isLastStep,
        })}
      </div>

      <footer
        class="flex shrink-0 items-center justify-between border-t border-slate-800 bg-slate-950/40 px-6 py-4"
      >
        <button
          type="button"
          onclick={close}
          disabled={preventClose}
          class="cursor-pointer rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-700 hover:text-white focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
        >
          {cancelLabel}
        </button>

        <div class="flex items-center gap-2.5">
          {#if !isFirstStep && (currentStep?.showBack ?? true)}
            <button
              type="button"
              onclick={handleBack}
              disabled={preventClose}
              class="cursor-pointer rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-700 hover:text-white focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
            >
              {currentStep?.backLabel ?? backLabel}
            </button>
          {/if}

          {#if isLastStep && finalActions}
            {@render finalActions({
              step: currentStep,
              stepIndex,
              close,
              back: handleBack,
            })}
          {:else}
            <button
              type="button"
              onclick={handleNext}
              disabled={!canProceed}
              class="rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400 focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:outline-none disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500"
            >
              {currentStep?.nextLabel ?? nextLabel}
            </button>
          {/if}
        </div>
      </footer>
    </div>
  {/snippet}
</Dialog>
