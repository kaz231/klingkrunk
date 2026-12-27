<script lang="ts">
  interface Props {
    checked?: boolean;
    disabled?: boolean;
    ariaLabel?: string | undefined;
    class?: string;
    onclick?: ((event: MouseEvent) => void) | undefined;
    [key: string]: unknown;
  }

  let {
    checked = false,
    disabled = false,
    ariaLabel = undefined,
    class: className = "",
    onclick = undefined,
    ...rest
  }: Props = $props();

  let isChecked = $derived(Boolean(checked));
</script>

<button
  type="button"
  role="switch"
  aria-checked={isChecked}
  aria-label={ariaLabel}
  {disabled}
  {onclick}
  class="relative inline-flex h-ui-6 w-ui-10 shrink-0 cursor-pointer items-center rounded-ui-full border border-transparent transition-colors focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60 {isChecked
    ? 'bg-accent-primary'
    : 'bg-surface-hover'} {className}"
  {...rest}
>
  <span
    class="pointer-events-none inline-block size-ui-4 transform rounded-ui-full bg-text-strong shadow-sm transition-transform {isChecked
      ? 'translate-x-ui-5'
      : 'translate-x-ui-1'}"
  ></span>
</button>
