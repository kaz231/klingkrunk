<script lang="ts">
  export interface SegmentedControlOption {
    value: string;
    label: string;
  }

  interface Props {
    options: readonly SegmentedControlOption[];
    value: string;
    onChange?: ((value: string) => void) | undefined;
    ariaLabel?: string;
    class?: string;
    [key: string]: unknown;
  }

  /**
   * Accessible segmented control (WAI-ARIA tablist with keyboard navigation).
   */
  let {
    options = [],
    value = "",
    onChange = undefined,
    ariaLabel = "View options",
    class: className = "",
    ...rest
  }: Props = $props();

  let buttonEls = $state<Array<HTMLElement | undefined>>([]);

  function selectByIndex(index: number): void {
    if (options.length === 0) return;
    const bounded =
      ((index % options.length) + options.length) % options.length;
    const next = options[bounded];
    if (!next) return;
    onChange?.(next.value);
    buttonEls[bounded]?.focus();
  }

  function handleKeyDown(event: KeyboardEvent, index: number): void {
    if (event.key === "ArrowRight") {
      event.preventDefault();
      selectByIndex(index + 1);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      selectByIndex(index - 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      selectByIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      selectByIndex(options.length - 1);
    }
  }
</script>

<div
  role="tablist"
  aria-label={ariaLabel}
  class="inline-flex items-center gap-0.5 rounded-ui-lg border border-border-subtle bg-surface-canvas/80 p-0.5 {className}"
  {...rest}
>
  {#each options as option, index (option.value)}
    {@const isSelected = option.value === value}
    <button
      bind:this={buttonEls[index]}
      type="button"
      role="tab"
      aria-selected={isSelected}
      tabindex={isSelected ? 0 : -1}
      onclick={() => onChange?.(option.value)}
      onkeydown={(e) => handleKeyDown(e, index)}
      class="cursor-pointer rounded-ui-md border px-ui-3 py-ui-1 text-ui-xs font-medium whitespace-nowrap transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none {isSelected
        ? 'border-border-default bg-surface-elevated text-text-strong'
        : 'border-transparent text-text-muted hover:text-text-primary'}"
    >
      {option.label}
    </button>
  {/each}
</div>
