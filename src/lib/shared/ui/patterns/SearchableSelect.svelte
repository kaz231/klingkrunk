<script lang="ts">
  import { tick } from "svelte";
  import Alert, { ALERT_SIZE, ALERT_VARIANT } from "../components/Alert.svelte";
  import Button, {
    BUTTON_SIZE,
    BUTTON_VARIANT,
  } from "../components/Button.svelte";
  import CheckIcon from "../components/icons/CheckIcon.svelte";
  import ChevronDownIcon from "../components/icons/ChevronDownIcon.svelte";
  import CloseIcon from "../components/icons/CloseIcon.svelte";
  import SearchIcon from "../components/icons/SearchIcon.svelte";
  import {
    defaultFilterOptions,
    groupSelectOptions,
    resolveNextOptionIndex,
    SELECT_NAV_KEYS,
    syncFloatingSelectOverlay,
    type SearchableSelectOption,
  } from "./searchableSelect.js";

  const supportsPopover =
    typeof HTMLElement !== "undefined" &&
    typeof HTMLElement.prototype.showPopover === "function";

  interface Props {
    id?: string | undefined;
    value?: string;
    options?: readonly SearchableSelectOption[];
    filterOptions?: (
      options: readonly SearchableSelectOption[],
      query: string,
    ) => SearchableSelectOption[];
    loading?: boolean;
    loadingText?: string;
    error?: string;
    disabled?: boolean;
    floating?: boolean;
    placeholder?: string;
    searchPlaceholder?: string;
    searchLabel?: string;
    listboxLabel?: string;
    emptyText?: string;
    noMatchesText?: string;
    ariaLabel?: string | undefined;
    triggerTestId?: string | undefined;
    panelTestId?: string | undefined;
    searchInputTestId?: string | undefined;
    loadingTestId?: string | undefined;
    errorTestId?: string | undefined;
    valueClass?: string;
    class?: string;
    onOpen?: (() => void) | undefined;
    onSelect?: ((value: string) => void) | undefined;
  }

  let {
    id = undefined,
    value = "",
    options = [],
    filterOptions = defaultFilterOptions,
    loading = false,
    loadingText = "Loading...",
    error = "",
    disabled = false,
    floating = true,
    placeholder = "Select...",
    searchPlaceholder = "Filter...",
    searchLabel = "Filter options",
    listboxLabel = "Options",
    emptyText = "No options available",
    noMatchesText = "No matching options",
    ariaLabel = undefined,
    triggerTestId = undefined,
    panelTestId = undefined,
    searchInputTestId = undefined,
    loadingTestId = undefined,
    errorTestId = undefined,
    valueClass = "",
    class: className = "",
    onOpen = undefined,
    onSelect = undefined,
  }: Props = $props();

  const generatedId = $props.id();
  let resolvedId = $derived(id ?? `searchable-select-${generatedId}`);
  let listboxId = $derived(`${resolvedId}-listbox`);
  let optionIdPrefix = $derived(`${resolvedId}-option`);

  let open = $state(false);
  let query = $state("");
  let activeIndex = $state(-1);

  let containerEl = $state<HTMLElement | null>(null);
  let triggerEl = $state<HTMLElement | null>(null);
  let panelEl = $state<HTMLElement | null>(null);
  let searchInputEl = $state<HTMLInputElement | null>(null);

  let selectedOption = $derived(
    options.find((opt) => opt.value === value) ?? null,
  );
  let displayLabel = $derived(selectedOption?.label ?? value ?? "");
  let filteredOptions = $derived(filterOptions(options, query));
  let groupedOptions = $derived(groupSelectOptions(filteredOptions));

  let activeOptionId = $derived(
    activeIndex >= 0 && activeIndex < filteredOptions.length
      ? `${optionIdPrefix}-${activeIndex}`
      : undefined,
  );

  $effect(() => {
    if (disabled && open) {
      close(false);
    }
  });

  $effect(() => {
    if (!open) return;
    if (filteredOptions.length === 0) {
      activeIndex = -1;
      return;
    }
    const selectedIdx = filteredOptions.findIndex((opt) => opt.value === value);
    activeIndex = selectedIdx >= 0 ? selectedIdx : 0;
  });

  $effect(() => {
    if (!open || !floating || !panelEl) return;
    const updatePosition = (): void => {
      syncFloatingSelectOverlay(panelEl, triggerEl);
    };
    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  });

  $effect(() => {
    if (!open) return;

    function handleOutsidePointer(event: Event): void {
      const target = event.target;
      if (
        target instanceof Node &&
        (containerEl?.contains(target) || panelEl?.contains(target))
      ) {
        return;
      }
      close(false);
    }

    function handleWindowKeydown(event: KeyboardEvent): void {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close(true);
      }
    }

    document.addEventListener("pointerdown", handleOutsidePointer);
    document.addEventListener("click", handleOutsidePointer);
    window.addEventListener("keydown", handleWindowKeydown, true);
    return () => {
      document.removeEventListener("pointerdown", handleOutsidePointer);
      document.removeEventListener("click", handleOutsidePointer);
      window.removeEventListener("keydown", handleWindowKeydown, true);
    };
  });

  async function openDropdown(): Promise<void> {
    if (disabled || open) return;
    query = "";
    open = true;
    onOpen?.();
    await tick();
    if (floating && panelEl) {
      syncFloatingSelectOverlay(panelEl, triggerEl);
    }
    searchInputEl?.focus();
  }

  function close(restoreFocus: boolean = false): void {
    if (!open) return;
    if (
      typeof panelEl?.hidePopover === "function" &&
      panelEl.matches?.(":popover-open")
    ) {
      try {
        panelEl.hidePopover();
      } catch {
        // Ignore if popover already closed
      }
    }
    open = false;
    query = "";
    activeIndex = -1;
    if (restoreFocus) {
      triggerEl?.focus();
    }
  }

  function handleTriggerClick(): void {
    if (disabled) return;
    if (open) {
      close(false);
    } else {
      openDropdown();
    }
  }

  function handleTriggerKeydown(event: KeyboardEvent): void {
    if (disabled) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      openDropdown();
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    }
  }

  function selectValue(nextValue: string): void {
    if (disabled) return;
    onSelect?.(nextValue);
    close(true);
  }

  function handleSearchInput(
    event: Event & { currentTarget: HTMLInputElement },
  ): void {
    query = event.currentTarget.value;
  }

  function handleSearchKeydown(event: KeyboardEvent): void {
    if (event.key === "Tab") {
      close(false);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close(true);
      return;
    }
    if (event.key === "Enter") {
      const targetOption =
        activeIndex >= 0 ? filteredOptions[activeIndex] : null;
      if (targetOption) {
        event.preventDefault();
        selectValue(targetOption.value);
      }
      return;
    }
    if (SELECT_NAV_KEYS.has(event.key)) {
      event.preventDefault();
      activeIndex = resolveNextOptionIndex(
        filteredOptions.length,
        activeIndex,
        event.key,
      );
    }
  }
</script>

<div bind:this={containerEl} class="relative {className}">
  <button
    bind:this={triggerEl}
    id={resolvedId}
    type="button"
    role="combobox"
    aria-label={ariaLabel}
    aria-autocomplete="list"
    aria-expanded={open ? "true" : "false"}
    aria-haspopup="listbox"
    aria-controls={open ? listboxId : undefined}
    data-testid={triggerTestId}
    {disabled}
    onclick={handleTriggerClick}
    onkeydown={handleTriggerKeydown}
    class="flex w-full cursor-pointer items-center justify-between gap-ui-2 rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-left text-ui-sm text-text-primary transition hover:border-border-strong focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
  >
    <span
      class="min-w-0 flex-1 truncate {displayLabel
        ? valueClass
        : 'text-text-subtle'}"
    >
      {displayLabel || placeholder}
    </span>
    <span class="flex shrink-0 items-center gap-ui-1-5 text-text-subtle">
      {#if loading}
        <span
          aria-hidden="true"
          class="size-3.5 animate-spin rounded-ui-full border-2 border-accent-hover border-t-transparent"
        ></span>
      {/if}
      <ChevronDownIcon
        class="size-4 transition-transform {open ? 'rotate-180' : ''}"
      />
    </span>
  </button>

  {#if open}
    <div
      bind:this={panelEl}
      popover={floating && supportsPopover ? "manual" : undefined}
      data-floating-select={floating ? "" : undefined}
      data-testid={panelTestId}
      class="{floating
        ? 'fixed inset-auto z-50 m-0'
        : 'absolute top-full left-0 z-30 mt-ui-1 w-full'} overflow-hidden rounded-ui-lg border border-border-default bg-surface-base text-text-primary shadow-xl shadow-surface-canvas/70"
    >
      <div
        class="relative flex items-center border-b border-border-subtle px-ui-2-5 py-ui-2"
      >
        <SearchIcon
          class="pointer-events-none size-ui-3-5 shrink-0 text-text-subtle"
        />
        <input
          bind:this={searchInputEl}
          type="text"
          role="searchbox"
          aria-label={searchLabel}
          aria-controls={listboxId}
          aria-activedescendant={activeOptionId}
          data-testid={searchInputTestId}
          placeholder={searchPlaceholder}
          value={query}
          autocorrect="off"
          autocapitalize="none"
          spellcheck="false"
          oninput={handleSearchInput}
          onkeydown={handleSearchKeydown}
          class="min-w-0 flex-1 bg-transparent px-ui-2 text-ui-xs text-text-primary placeholder-text-subtle focus:outline-none"
        />
        {#if query.length > 0}
          <Button
            variant={BUTTON_VARIANT.GHOST}
            size={BUTTON_SIZE.ICON_SM}
            onclick={() => {
              query = "";
              searchInputEl?.focus();
            }}
            aria-label="Clear filter"
            title="Clear filter"
          >
            <CloseIcon class="size-3.5" />
          </Button>
        {/if}
      </div>

      {#if loading}
        <div
          role="status"
          data-testid={loadingTestId}
          class="flex items-center gap-ui-2 border-b border-border-subtle bg-surface-subtle px-ui-3 py-ui-2 text-ui-xs text-text-muted"
        >
          <span
            aria-hidden="true"
            class="size-3 animate-spin rounded-ui-full border-2 border-accent-hover border-t-transparent"
          ></span>
          <span>{loadingText}</span>
        </div>
      {/if}

      {#if error}
        <div class="p-ui-2">
          <Alert
            variant={ALERT_VARIANT.WARNING}
            size={ALERT_SIZE.SM}
            data-testid={errorTestId}
          >
            {error}
          </Alert>
        </div>
      {/if}

      <div
        id={listboxId}
        role="listbox"
        aria-label={listboxLabel}
        class="max-h-56 overflow-y-auto py-ui-1"
      >
        {#if filteredOptions.length === 0}
          {#if !loading}
            <p class="p-ui-3 text-center text-ui-xs text-text-muted">
              {options.length === 0 ? emptyText : noMatchesText}
            </p>
          {/if}
        {:else}
          {#each groupedOptions as group (group.key)}
            {#if group.label}
              <div
                role="presentation"
                class="px-ui-3 pt-ui-1-5 pb-ui-1 text-2xs font-semibold tracking-wider text-text-subtle uppercase"
              >
                {group.label}
              </div>
            {/if}
            {#each group.items as entry (entry.option.value)}
              {@const isSelected = entry.option.value === value}
              {@const isHighlighted = entry.flatIndex === activeIndex}
              <button
                type="button"
                role="option"
                id={`${optionIdPrefix}-${entry.flatIndex}`}
                aria-selected={isSelected ? "true" : "false"}
                data-active={isHighlighted ? "true" : "false"}
                data-value={entry.option.value}
                tabindex="-1"
                onmouseenter={() => (activeIndex = entry.flatIndex)}
                onclick={() => selectValue(entry.option.value)}
                class="flex w-full cursor-pointer items-center justify-between gap-ui-2 px-ui-3 py-ui-1-5 text-left text-ui-xs transition focus:outline-none {isHighlighted
                  ? 'bg-accent-subtle text-text-strong'
                  : 'text-text-secondary hover:bg-surface-elevated hover:text-text-strong'}"
              >
                <span class="min-w-0 flex-1 truncate {valueClass}">
                  {entry.option.label ?? entry.option.value}
                </span>
                {#if isSelected}
                  <CheckIcon class="size-3.5 shrink-0 text-accent-hover" />
                {/if}
              </button>
            {/each}
          {/each}
        {/if}
      </div>
    </div>
  {/if}
</div>

<style>
  div[data-floating-select] {
    top: var(--select-top, 0px);
    left: var(--select-left, 0px);
    width: var(--select-width, auto);
  }
</style>
