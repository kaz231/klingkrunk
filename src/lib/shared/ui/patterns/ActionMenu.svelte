<script module lang="ts">
  import {
    ACTION_MENU_ALIGN,
    ACTION_MENU_ITEM_VARIANT,
    type ActionMenuActionItem,
    type ActionMenuAlign,
    type ActionMenuEntry,
  } from "./actionMenu.js";

  const ALIGN_CLASSES: Readonly<Record<string, string>> = Object.freeze({
    [ACTION_MENU_ALIGN.LEFT]: "left-0",
    [ACTION_MENU_ALIGN.RIGHT]: "right-0",
  });

  const SUBMENU_ALIGN_CLASSES: Readonly<Record<string, string>> = Object.freeze(
    {
      [ACTION_MENU_ALIGN.LEFT]: "left-full ml-ui-1",
      [ACTION_MENU_ALIGN.RIGHT]: "right-full mr-ui-1",
    },
  );

  const MENU_SURFACE_CLASSES =
    "min-w-36 rounded-ui-lg border border-border-default bg-surface-base px-ui-0 py-ui-1 text-text-primary shadow-xl shadow-surface-canvas/60";

  const ITEM_BASE_CLASSES =
    "flex w-full cursor-pointer items-center gap-ui-2 px-ui-3 py-ui-1-5 text-left text-ui-xs font-medium transition focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50";

  const ITEM_ACTIVE_CLASSES =
    "bg-accent-subtle text-text-strong hover:bg-accent-subtle focus-visible:bg-accent-subtle";

  const TRIGGER_BARE_BASE_CLASSES =
    "inline-flex cursor-pointer items-center transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50";

  const ITEM_VARIANT_CLASSES: Readonly<Record<string, string>> = Object.freeze({
    [ACTION_MENU_ITEM_VARIANT.DEFAULT]:
      "text-text-secondary hover:bg-surface-elevated hover:text-text-strong focus-visible:bg-surface-elevated focus-visible:text-text-strong",
    [ACTION_MENU_ITEM_VARIANT.DANGER]:
      "text-status-danger-text hover:bg-status-danger-subtle focus-visible:bg-status-danger-subtle",
  });
</script>

<script lang="ts">
  import { onDestroy, tick, type Snippet } from "svelte";
  import Button, {
    BUTTON_SIZE,
    BUTTON_VARIANT,
  } from "../components/Button.svelte";
  import CheckIcon from "../components/icons/CheckIcon.svelte";
  import {
    createSubmenuHoverController,
    findSubmenuItem,
    FLOATING_PLACEMENT,
    getOwnMenuItems,
    isRadioItem,
    isSeparatorItem,
    isSubmenuItem,
    MENU_NAV_KEYS,
    resolveMenuNavTarget,
    syncFloatingMenuOverlay,
    type FloatingPlacement,
  } from "./actionMenu.js";

  const supportsPopover =
    typeof HTMLElement !== "undefined" &&
    typeof HTMLElement.prototype.showPopover === "function";

  interface Props {
    items?: readonly ActionMenuEntry[];
    label?: string;
    menuId?: string | undefined;
    align?: ActionMenuAlign | (string & {});
    floating?: boolean;
    disabled?: boolean;
    triggerTestId?: string | undefined;
    menuTestId?: string | undefined;
    triggerBare?: boolean;
    triggerClass?: string;
    triggerAttributes?: Record<string, string | undefined>;
    menuClass?: string;
    triggerTitle?: string | undefined;
    triggerContent?: Snippet<[{ open: boolean }]> | undefined;
    stopPropagation?: boolean;
    class?: string;
    onTriggerClick?: ((event?: MouseEvent) => void) | undefined;
    onSelect?: ((item: ActionMenuActionItem) => void) | undefined;
  }

  let {
    items = [],
    label = "Actions",
    menuId = undefined,
    align = ACTION_MENU_ALIGN.RIGHT,
    floating = false,
    disabled = false,
    triggerTestId = undefined,
    menuTestId = undefined,
    triggerBare = false,
    triggerClass = "",
    triggerAttributes = {},
    menuClass = "",
    triggerTitle = undefined,
    triggerContent = undefined,
    stopPropagation = false,
    class: className = "",
    onTriggerClick = undefined,
    onSelect = undefined,
  }: Props = $props();

  let open = $state(false);
  let openSubmenuId = $state<string | null>(null);
  let containerEl = $state<HTMLElement | null>(null);
  let triggerEl = $state<HTMLElement | null>(null);
  let menuEl = $state<HTMLElement | null>(null);
  let submenuEl = $state<HTMLElement | null>(null);
  let submenuTriggerEls = $state<Record<string, HTMLElement | undefined>>({});

  const generatedId = $props.id();
  let resolvedMenuId = $derived(menuId ?? `action-menu-${generatedId}`);
  let alignClass = $derived(
    ALIGN_CLASSES[align] ?? ALIGN_CLASSES[ACTION_MENU_ALIGN.RIGHT],
  );
  let submenuAlignClass = $derived(
    SUBMENU_ALIGN_CLASSES[align] ??
      SUBMENU_ALIGN_CLASSES[ACTION_MENU_ALIGN.RIGHT],
  );
  let triggerAttrs = $derived({
    ...triggerAttributes,
    "data-testid": triggerTestId,
    "aria-label": label,
    title: triggerTitle ?? label,
    "aria-haspopup": "menu" as const,
    "aria-expanded": open,
    "aria-controls": open ? resolvedMenuId : undefined,
    disabled,
    onclick: toggleMenu,
    onkeydown: handleTriggerKeydown,
  });

  const submenuHover = createSubmenuHoverController({
    getOpenId: () => openSubmenuId,
    setOpenId: (id) => {
      openSubmenuId = id;
    },
  });

  onDestroy(() => {
    submenuHover.clear();
  });

  function syncOverlay(
    el: HTMLElement | null,
    anchorEl: HTMLElement | null | undefined,
    placement: FloatingPlacement | string,
  ): void {
    if (!floating) return;
    syncFloatingMenuOverlay(el, anchorEl, { align, placement });
  }

  $effect(() => {
    if (disabled && open) {
      submenuHover.clear();
      openSubmenuId = null;
      open = false;
    }
  });

  $effect(() => {
    if (!open || !floating || !menuEl) return;
    const updatePositions = (): void => {
      syncOverlay(menuEl, triggerEl, FLOATING_PLACEMENT.BELOW);
      if (openSubmenuId && submenuEl) {
        syncOverlay(
          submenuEl,
          submenuTriggerEls[openSubmenuId],
          FLOATING_PLACEMENT.BESIDE,
        );
      }
    };
    updatePositions();
    window.addEventListener("resize", updatePositions);
    window.addEventListener("scroll", updatePositions, true);
    return () => {
      window.removeEventListener("resize", updatePositions);
      window.removeEventListener("scroll", updatePositions, true);
    };
  });

  $effect(() => {
    if (!open || !floating || !openSubmenuId || !submenuEl) return;
    syncOverlay(
      submenuEl,
      submenuTriggerEls[openSubmenuId],
      FLOATING_PLACEMENT.BESIDE,
    );
  });

  $effect(() => {
    if (!open) {
      openSubmenuId = null;
      submenuHover.clear();
      return;
    }

    function handleOutsideInteraction(event: Event): void {
      const target = event.target;
      if (
        target instanceof Node &&
        (containerEl?.contains(target) ||
          menuEl?.contains(target) ||
          submenuEl?.contains(target))
      ) {
        return;
      }
      closeMenu(false);
    }

    function handleWindowKeydown(event: KeyboardEvent): void {
      if (event.key === "Escape") {
        event.preventDefault();
        closeMenu(true);
      }
    }

    document.addEventListener("pointerdown", handleOutsideInteraction);
    document.addEventListener("click", handleOutsideInteraction);
    window.addEventListener("keydown", handleWindowKeydown);
    return () => {
      document.removeEventListener("pointerdown", handleOutsideInteraction);
      document.removeEventListener("click", handleOutsideInteraction);
      window.removeEventListener("keydown", handleWindowKeydown);
    };
  });

  function closeMenu(restoreFocus: boolean = false): void {
    submenuHover.clear();
    openSubmenuId = null;
    open = false;
    if (restoreFocus) {
      const target = containerEl?.querySelector('[aria-haspopup="menu"]');
      if (target instanceof HTMLElement) {
        target.focus();
      }
    }
  }

  function toggleMenu(event?: MouseEvent): void {
    if (stopPropagation) {
      event?.stopPropagation();
    }
    if (disabled) return;
    onTriggerClick?.(event);
    if (open) {
      closeMenu(false);
    } else {
      open = true;
    }
  }

  async function focusMenuItem(
    targetMenuEl: HTMLElement | null,
    index: number = 0,
  ): Promise<void> {
    await tick();
    if (!(targetMenuEl instanceof HTMLElement)) return;
    const focusable = getOwnMenuItems(targetMenuEl);
    if (focusable.length === 0) return;
    const target = focusable[index] ?? focusable[0];
    target.focus();
  }

  async function openMenuAndFocusFirst(): Promise<void> {
    open = true;
    await tick();
    await focusMenuItem(menuEl, 0);
  }

  async function openSubmenuAndFocusFirst(submenuId: string): Promise<void> {
    submenuHover.clear();
    openSubmenuId = submenuId;
    await tick();
    await focusMenuItem(submenuEl, 0);
  }

  function handleTriggerKeydown(event: KeyboardEvent): void {
    if (stopPropagation && (event.key === "Enter" || event.key === " ")) {
      event.stopPropagation();
    }
    if (disabled) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (stopPropagation) event.stopPropagation();
      openMenuAndFocusFirst();
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      if (stopPropagation) event.stopPropagation();
      closeMenu(true);
    }
  }

  function handleMenuKeydown(event: KeyboardEvent): void {
    if (event.key === "Tab") {
      closeMenu(false);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeMenu(true);
      return;
    }
    if (!MENU_NAV_KEYS.has(event.key)) return;
    const targetMenu =
      event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    const next = resolveMenuNavTarget(
      targetMenu,
      event.key,
      document.activeElement,
    );
    if (!next) return;
    event.preventDefault();
    if (
      openSubmenuId &&
      next !== submenuTriggerEls[openSubmenuId] &&
      !submenuEl?.contains(next)
    ) {
      openSubmenuId = null;
    }
    next.focus();
  }

  function handleSubmenuKeydown(event: KeyboardEvent): void {
    if (event.key === "Tab") {
      closeMenu(false);
      return;
    }
    if (event.key === "Escape" || event.key === "ArrowLeft") {
      event.preventDefault();
      event.stopPropagation();
      const closedId = openSubmenuId;
      openSubmenuId = null;
      const subTrigger = closedId ? submenuTriggerEls[closedId] : null;
      if (subTrigger instanceof HTMLElement) {
        subTrigger.focus();
      }
      return;
    }
    if (!MENU_NAV_KEYS.has(event.key)) return;
    const targetMenu =
      event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    const next = resolveMenuNavTarget(
      targetMenu,
      event.key,
      document.activeElement,
    );
    if (!next) return;
    event.preventDefault();
    event.stopPropagation();
    next.focus();
  }

  function handleItemClick(
    event: MouseEvent,
    item: ActionMenuActionItem,
  ): void {
    if (stopPropagation) {
      event?.stopPropagation();
    }
    if (disabled || item.disabled) return;
    closeMenu(false);
    item.onSelect?.(item);
    onSelect?.(item);
  }

  function handleSubmenuTriggerClick(
    event: MouseEvent,
    itemId: string,
    itemDisabled: boolean,
  ): void {
    if (stopPropagation) {
      event?.stopPropagation();
    }
    if (disabled || itemDisabled) return;
    submenuHover.clear();
    openSubmenuId = itemId;
  }

  function handleSubmenuTriggerKeydown(
    event: KeyboardEvent,
    itemId: string,
    itemDisabled: boolean,
  ): void {
    if (disabled || itemDisabled) return;
    if (
      event.key === "ArrowRight" ||
      event.key === "Enter" ||
      event.key === " "
    ) {
      event.preventDefault();
      event.stopPropagation();
      openSubmenuAndFocusFirst(itemId);
    }
  }

  function handleSubmenuTriggerEnter(
    itemId: string,
    itemDisabled: boolean,
  ): void {
    if (disabled || itemDisabled) return;
    submenuHover.enterTrigger(itemId);
  }
</script>

<div bind:this={containerEl} class="relative inline-flex {className}">
  <span bind:this={triggerEl} class="inline-flex">
    {#if triggerBare}
      <button
        type="button"
        {...triggerAttrs}
        class="{TRIGGER_BARE_BASE_CLASSES} {triggerClass}"
      >
        {@render triggerContent?.({ open })}
      </button>
    {:else}
      <Button
        variant={BUTTON_VARIANT.GHOST}
        size={BUTTON_SIZE.ICON}
        {...triggerAttrs}
        class="{open
          ? 'bg-surface-elevated text-text-strong'
          : ''} {triggerClass}"
      >
        {#if triggerContent}
          {@render triggerContent({ open })}
        {:else}
          <svg
            viewBox="0 0 16 16"
            fill="currentColor"
            class="size-3.5"
            aria-hidden="true"
          >
            <circle cx="8" cy="3" r="1.25" />
            <circle cx="8" cy="8" r="1.25" />
            <circle cx="8" cy="13" r="1.25" />
          </svg>
        {/if}
      </Button>
    {/if}
  </span>

  {#if open}
    {@const activeSubmenu = findSubmenuItem(items, openSubmenuId)}
    <div
      bind:this={menuEl}
      id={resolvedMenuId}
      popover={floating && supportsPopover ? "manual" : undefined}
      data-floating-menu={floating ? "" : undefined}
      role="menu"
      aria-label={label}
      data-testid={menuTestId}
      tabindex="-1"
      onkeydown={handleMenuKeydown}
      class="{floating
        ? 'fixed inset-auto z-50 m-0'
        : `absolute top-full z-20 mt-ui-1 ${alignClass}`} {MENU_SURFACE_CLASSES} {menuClass}"
    >
      {#each items as item, idx (item.id ?? idx)}
        {#if isSeparatorItem(item)}
          <hr aria-hidden="true" class="my-ui-1 border-border-subtle" />
        {:else if isSubmenuItem(item)}
          {@const subId = item.id ?? item.label ?? `sub-${idx}`}
          {@const subMenuDomId = `${resolvedMenuId}-sub-${idx}`}
          {@const isSubOpen = openSubmenuId === subId}
          {@const itemVariantClass =
            ITEM_VARIANT_CLASSES[item.variant ?? ""] ??
            ITEM_VARIANT_CLASSES[ACTION_MENU_ITEM_VARIANT.DEFAULT]}
          <div
            role="none"
            class="relative"
            onpointerenter={() =>
              handleSubmenuTriggerEnter(subId, Boolean(item.disabled))}
            onpointerleave={() => submenuHover.leaveTrigger(subId)}
          >
            <button
              bind:this={submenuTriggerEls[subId]}
              type="button"
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={isSubOpen}
              aria-controls={isSubOpen ? subMenuDomId : undefined}
              data-testid={item.testId}
              disabled={disabled || Boolean(item.disabled)}
              onclick={(event) =>
                handleSubmenuTriggerClick(event, subId, Boolean(item.disabled))}
              onkeydown={(event) =>
                handleSubmenuTriggerKeydown(
                  event,
                  subId,
                  Boolean(item.disabled),
                )}
              class="{ITEM_BASE_CLASSES} {itemVariantClass} {isSubOpen
                ? 'bg-surface-elevated text-text-strong'
                : ''}"
            >
              <span>{item.label}</span>
              <span class="ml-auto pl-ui-3 text-text-subtle" aria-hidden="true">
                &rsaquo;
              </span>
            </button>

            {#if isSubOpen && activeSubmenu}
              <div
                bind:this={submenuEl}
                id={subMenuDomId}
                popover={floating && supportsPopover ? "manual" : undefined}
                data-floating-menu={floating ? "" : undefined}
                role="menu"
                aria-label={activeSubmenu.label}
                data-testid={activeSubmenu.submenuTestId}
                tabindex="-1"
                onpointerenter={submenuHover.cancelClose}
                onkeydown={handleSubmenuKeydown}
                class="{floating
                  ? 'fixed inset-auto z-50 m-0'
                  : `absolute top-0 z-30 ${submenuAlignClass}`} max-h-64 overflow-y-auto {MENU_SURFACE_CLASSES}"
              >
                {#each activeSubmenu.items as subItem, subIdx (subItem.id ?? subIdx)}
                  {#if isSeparatorItem(subItem)}
                    <hr
                      aria-hidden="true"
                      class="my-ui-1 border-border-subtle"
                    />
                  {:else if !isSubmenuItem(subItem)}
                    {@const subVariantClass =
                      ITEM_VARIANT_CLASSES[subItem.variant ?? ""] ??
                      ITEM_VARIANT_CLASSES[ACTION_MENU_ITEM_VARIANT.DEFAULT]}
                    <button
                      type="button"
                      role="menuitem"
                      data-testid={subItem.testId}
                      disabled={disabled || Boolean(subItem.disabled)}
                      onclick={(event) => handleItemClick(event, subItem)}
                      class="{ITEM_BASE_CLASSES} {subVariantClass}"
                    >
                      <span class="truncate">{subItem.label}</span>
                    </button>
                  {/if}
                {/each}
              </div>
            {/if}
          </div>
        {:else}
          {@const itemVariantClass =
            ITEM_VARIANT_CLASSES[item.variant ?? ""] ??
            ITEM_VARIANT_CLASSES[ACTION_MENU_ITEM_VARIANT.DEFAULT]}
          {@const isRadio = isRadioItem(item)}
          {@const isActive = Boolean(item.active)}
          <button
            type="button"
            role={isRadio ? "menuitemradio" : "menuitem"}
            aria-checked={isRadio ? (isActive ? "true" : "false") : undefined}
            data-active={isRadio ? (isActive ? "true" : "false") : undefined}
            data-testid={item.testId}
            disabled={disabled || Boolean(item.disabled)}
            onpointerenter={submenuHover.cancelOpen}
            onclick={(event) => handleItemClick(event, item)}
            class="{ITEM_BASE_CLASSES} {isActive
              ? ITEM_ACTIVE_CLASSES
              : itemVariantClass} {item.class ?? ''}"
          >
            <span class="truncate">{item.label}</span>
            {#if isRadio && isActive}
              <CheckIcon class="ml-auto size-3.5 shrink-0 text-accent-hover" />
            {/if}
          </button>
        {/if}
      {/each}
    </div>
  {/if}
</div>

<style>
  div[data-floating-menu] {
    top: var(--menu-top, 0px);
    left: var(--menu-left, 0px);
  }
</style>
