<script module>
  export const ACTION_MENU_ALIGN = Object.freeze({
    LEFT: "left",
    RIGHT: "right",
  });

  export const ACTION_MENU_ITEM_VARIANT = Object.freeze({
    DEFAULT: "default",
    DANGER: "danger",
  });

  const MENU_NAV_KEYS = new Set(["ArrowDown", "ArrowUp", "Home", "End"]);

  const ALIGN_CLASSES = Object.freeze({
    [ACTION_MENU_ALIGN.LEFT]: "left-0",
    [ACTION_MENU_ALIGN.RIGHT]: "right-0",
  });

  const ITEM_BASE_CLASSES =
    "flex w-full cursor-pointer items-center gap-ui-2 px-ui-3 py-ui-1-5 text-left text-ui-xs font-medium transition focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50";

  const ITEM_VARIANT_CLASSES = Object.freeze({
    [ACTION_MENU_ITEM_VARIANT.DEFAULT]:
      "text-text-secondary hover:bg-surface-elevated hover:text-text-strong focus-visible:bg-surface-elevated focus-visible:text-text-strong",
    [ACTION_MENU_ITEM_VARIANT.DANGER]:
      "text-status-danger-text hover:bg-status-danger-subtle focus-visible:bg-status-danger-subtle",
  });
</script>

<script>
  import { tick } from "svelte";
  import Button, {
    BUTTON_SIZE,
    BUTTON_VARIANT,
  } from "../components/Button.svelte";

  let {
    items = [],
    label = "Actions",
    menuId = undefined,
    align = ACTION_MENU_ALIGN.RIGHT,
    disabled = false,
    triggerTestId = undefined,
    menuTestId = undefined,
    class: className = "",
    onSelect = undefined,
  } = $props();

  const generatedId = $props.id();
  let resolvedMenuId = $derived(menuId ?? `action-menu-${generatedId}`);
  let alignClass = $derived(
    ALIGN_CLASSES[align] ?? ALIGN_CLASSES[ACTION_MENU_ALIGN.RIGHT],
  );

  let open = $state(false);
  let containerEl = $state(null);

  $effect(() => {
    if (disabled && open) {
      open = false;
    }
  });

  $effect(() => {
    if (!open) return;

    function handleOutsideInteraction(event) {
      const target = event.target;
      if (target instanceof Node && containerEl?.contains(target)) {
        return;
      }
      open = false;
    }

    function handleWindowKeydown(event) {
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

  function closeMenu(restoreFocus = false) {
    open = false;
    if (restoreFocus) {
      const trigger = containerEl?.querySelector('[aria-haspopup="menu"]');
      if (trigger instanceof HTMLElement) {
        trigger.focus();
      }
    }
  }

  function toggleMenu() {
    if (disabled) return;
    open = !open;
  }

  function getFocusableMenuItems(menu) {
    return [...menu.querySelectorAll('[role="menuitem"]')].filter(
      (el) => el instanceof HTMLElement && !el.hasAttribute("disabled"),
    );
  }

  async function focusMenuItem(index = 0) {
    await tick();
    const menu = containerEl?.querySelector('[role="menu"]');
    if (!(menu instanceof HTMLElement)) return;
    const focusable = getFocusableMenuItems(menu);
    if (focusable.length === 0) return;
    const target = focusable[index] ?? focusable[0];
    target.focus();
  }

  function handleTriggerKeydown(event) {
    if (disabled) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      open = true;
      focusMenuItem(0);
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      closeMenu(true);
    }
  }

  function handleMenuKeydown(event) {
    if (event.key === "Tab") {
      open = false;
      return;
    }
    if (!MENU_NAV_KEYS.has(event.key)) return;
    const menu = event.currentTarget;
    if (!(menu instanceof HTMLElement)) return;
    const focusable = getFocusableMenuItems(menu);
    if (focusable.length === 0) return;
    const current = focusable.indexOf(document.activeElement);
    let next;
    if (event.key === "Home") {
      next = 0;
    } else if (event.key === "End") {
      next = focusable.length - 1;
    } else if (current < 0) {
      next = event.key === "ArrowUp" ? focusable.length - 1 : 0;
    } else {
      next =
        (current + (event.key === "ArrowUp" ? -1 : 1) + focusable.length) %
        focusable.length;
    }
    event.preventDefault();
    focusable[next].focus();
  }

  function handleItemClick(item) {
    if (disabled || item.disabled) return;
    open = false;
    item.onSelect?.(item);
    onSelect?.(item);
  }
</script>

<div bind:this={containerEl} class="relative inline-flex {className}">
  <Button
    variant={BUTTON_VARIANT.GHOST}
    size={BUTTON_SIZE.ICON}
    data-testid={triggerTestId}
    aria-label={label}
    title={label}
    aria-haspopup="menu"
    aria-expanded={open}
    aria-controls={open ? resolvedMenuId : undefined}
    {disabled}
    onclick={toggleMenu}
    onkeydown={handleTriggerKeydown}
    class={open ? "bg-surface-elevated text-text-strong" : ""}
  >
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
  </Button>

  {#if open}
    <div
      id={resolvedMenuId}
      role="menu"
      aria-label={label}
      data-testid={menuTestId}
      tabindex="-1"
      onkeydown={handleMenuKeydown}
      class="absolute top-full z-20 mt-ui-1 min-w-36 rounded-ui-lg border border-border-default bg-surface-base py-ui-1 shadow-xl shadow-surface-canvas/60 {alignClass}"
    >
      {#each items as item, idx (item.id ?? idx)}
        {@const itemVariantClass =
          ITEM_VARIANT_CLASSES[item.variant] ??
          ITEM_VARIANT_CLASSES[ACTION_MENU_ITEM_VARIANT.DEFAULT]}
        <button
          type="button"
          role="menuitem"
          data-testid={item.testId}
          disabled={disabled || Boolean(item.disabled)}
          onclick={() => handleItemClick(item)}
          class="{ITEM_BASE_CLASSES} {itemVariantClass}"
        >
          {item.label}
        </button>
      {/each}
    </div>
  {/if}
</div>
