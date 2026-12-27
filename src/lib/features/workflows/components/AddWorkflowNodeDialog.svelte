<script lang="ts">
  import {
    BADGE_SIZE,
    Badge,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    Button,
    Dialog,
  } from "$lib/ui";
  import goIconUrl from "../../../../assets/go.svg";
  import javascriptIconUrl from "../../../../assets/javascript.svg";
  import type { StepAddOption } from "../steps/index.js";
  import type {
    AddAttachmentOption,
    AddableOptionsResult,
  } from "../workflowGraph.js";

  type AddWorkflowDialogOption = AddAttachmentOption | StepAddOption;

  interface Props {
    open?: boolean;
    optionsData?: AddableOptionsResult;
    onClose?: () => void;
    onConfirm?: (option: AddWorkflowDialogOption) => void;
  }

  let {
    open = false,
    optionsData = {
      title: "Add Element",
      description: "",
      stepOptions: [],
      attachmentOptions: [],
    },
    onClose,
    onConfirm,
  }: Props = $props();

  let selectedId = $state<string | null>(null);

  let allOptions = $derived<AddWorkflowDialogOption[]>([
    ...(optionsData?.attachmentOptions ?? []),
    ...(optionsData?.stepOptions ?? []),
  ]);

  let selectedOption = $derived(
    allOptions.find((opt) => opt.id === selectedId) ?? null,
  );

  $effect(() => {
    if (!open) {
      selectedId = null;
      return;
    }
    if (selectedId && !allOptions.some((opt) => opt.id === selectedId)) {
      selectedId = null;
    }
  });

  function confirmSelected() {
    if (!selectedOption) return;
    onConfirm?.(selectedOption);
  }
</script>

<Dialog
  {open}
  title={optionsData?.title || "Add Element"}
  class="max-w-lg"
  {onClose}
  data-testid="add-workflow-node-dialog"
>
  <div class="max-h-96 space-y-ui-4 overflow-y-auto pr-ui-1">
    {#if optionsData?.description}
      <p class="text-ui-xs text-text-muted">{optionsData.description}</p>
    {/if}

    {#if (optionsData?.attachmentOptions?.length ?? 0) > 0}
      <section class="space-y-ui-2" aria-label="Attach to step">
        <h3
          class="text-caption font-semibold tracking-wide text-text-subtle uppercase"
        >
          Attach to Step
        </h3>
        <div class="space-y-ui-1-5">
          {#each optionsData.attachmentOptions as option (option.id)}
            {@const isSelected = selectedId === option.id}
            <button
              type="button"
              data-testid="add-node-option-{option.id}"
              aria-pressed={isSelected}
              onclick={() => (selectedId = option.id)}
              ondblclick={() => onConfirm?.(option)}
              class="flex w-full cursor-pointer items-start justify-between gap-ui-3 rounded-ui-lg border p-ui-3 text-left transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none {isSelected
                ? 'border-accent-primary bg-accent-subtle ring-1 ring-accent-primary/40'
                : 'border-border-subtle bg-surface-subtle hover:border-border-default hover:bg-surface-elevated/60'}"
            >
              <div class="min-w-0">
                <p class="text-ui-xs font-semibold text-text-strong">
                  {option.label}
                </p>
                <p class="mt-0.5 text-caption text-text-muted">
                  {option.description}
                </p>
              </div>
              <Badge
                variant={option.badgeVariant}
                size={BADGE_SIZE.XS}
                class="shrink-0"
              >
                Attach
              </Badge>
            </button>
          {/each}
        </div>
      </section>
    {/if}

    {#if (optionsData?.stepOptions?.length ?? 0) > 0}
      <section class="space-y-ui-2" aria-label="Workflow steps">
        <h3
          class="text-caption font-semibold tracking-wide text-text-subtle uppercase"
        >
          {(optionsData?.attachmentOptions?.length ?? 0) > 0
            ? "Insert Workflow Step After"
            : "Workflow Steps"}
        </h3>
        <div class="space-y-ui-1-5">
          {#each optionsData.stepOptions as option (option.id)}
            {@const isSelected = selectedId === option.id}
            <button
              type="button"
              data-testid="add-node-option-{option.id}"
              aria-pressed={isSelected}
              onclick={() => (selectedId = option.id)}
              ondblclick={() => onConfirm?.(option)}
              class="flex w-full cursor-pointer items-start justify-between gap-ui-3 rounded-ui-lg border p-ui-3 text-left transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none {isSelected
                ? 'border-accent-primary bg-accent-subtle ring-1 ring-accent-primary/40'
                : 'border-border-subtle bg-surface-subtle hover:border-border-default hover:bg-surface-elevated/60'}"
            >
              <div class="min-w-0">
                <div class="flex items-center gap-ui-1-5">
                  {#if option.isJs}
                    <img
                      src={javascriptIconUrl}
                      alt=""
                      class="size-3.5 shrink-0"
                    />
                  {:else if option.isGo}
                    <img src={goIconUrl} alt="" class="size-3.5 shrink-0" />
                  {/if}
                  <p class="text-ui-xs font-semibold text-text-strong">
                    {option.label}
                  </p>
                </div>
                <p class="mt-0.5 text-caption text-text-muted">
                  {option.description}
                </p>
              </div>
              <Badge
                variant={option.badgeVariant}
                size={BADGE_SIZE.XS}
                class="shrink-0"
              >
                Step
              </Badge>
            </button>
          {/each}
        </div>
      </section>
    {/if}
  </div>

  {#snippet footer({ close })}
    <Button
      variant={BUTTON_VARIANT.SECONDARY}
      size={BUTTON_SIZE.MD}
      onclick={close}
    >
      Cancel
    </Button>
    <Button
      variant={BUTTON_VARIANT.PRIMARY}
      size={BUTTON_SIZE.MD}
      disabled={!selectedOption}
      onclick={confirmSelected}
      data-testid="confirm-add-workflow-node"
    >
      Add
    </Button>
  {/snippet}
</Dialog>
