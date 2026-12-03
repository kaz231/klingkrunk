<script>
  import { tick } from "svelte";
  import { isGithubHosting, isJiraHosting } from "../issueHosting.js";

  const MENU_NAV_KEYS = new Set(["ArrowDown", "ArrowUp", "Home", "End"]);

  let {
    specs = [],
    selectedSpecId = null,
    loading = false,
    error = "",
    disabled = false,
    onSelect,
    onCreateNew,
    onDuplicate,
  } = $props();

  let openMenuSpecId = $state(null);
  let asideEl = $state(null);

  $effect(() => {
    if (
      openMenuSpecId !== null &&
      !specs.some((s) => s.id === openMenuSpecId)
    ) {
      openMenuSpecId = null;
    }
  });

  $effect(() => {
    if (openMenuSpecId === null) return;
    const activeId = openMenuSpecId;

    function handleOutsideInteraction(event) {
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest(`[data-spec-menu="${activeId}"]`)
      ) {
        return;
      }
      openMenuSpecId = null;
    }

    function handleWindowKeydown(event) {
      if (event.key === "Escape") {
        event.preventDefault();
        closeMenu(activeId, true);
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

  function closeMenu(specId = openMenuSpecId, restoreFocus = false) {
    openMenuSpecId = null;
    if (restoreFocus && specId !== null) {
      const trigger = asideEl?.querySelector(`[data-spec-trigger="${specId}"]`);
      if (trigger instanceof HTMLElement) {
        trigger.focus();
      }
    }
  }

  function toggleMenu(specId) {
    if (disabled) return;
    openMenuSpecId = openMenuSpecId === specId ? null : specId;
  }

  function getFocusableMenuItems(menu) {
    return [...menu.querySelectorAll('[role="menuitem"]')].filter(
      (el) => el instanceof HTMLElement && !el.hasAttribute("disabled"),
    );
  }

  async function focusMenuItem(specId, index = 0) {
    await tick();
    const menu = asideEl?.querySelector(
      `[data-spec-menu="${specId}"] [role="menu"]`,
    );
    if (!(menu instanceof HTMLElement)) return;
    const items = getFocusableMenuItems(menu);
    if (items.length === 0) return;
    const target = items[index] ?? items[0];
    target.focus();
  }

  function handleTriggerKeydown(event, specId) {
    if (disabled) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      openMenuSpecId = specId;
      focusMenuItem(specId, 0);
    } else if (event.key === "Escape" && openMenuSpecId === specId) {
      event.preventDefault();
      closeMenu(specId, true);
    }
  }

  function handleMenuKeydown(event) {
    if (event.key === "Tab") {
      openMenuSpecId = null;
      return;
    }
    if (!MENU_NAV_KEYS.has(event.key)) return;
    const menu = event.currentTarget;
    if (!(menu instanceof HTMLElement)) return;
    const items = getFocusableMenuItems(menu);
    if (items.length === 0) return;
    const current = items.indexOf(document.activeElement);
    let next;
    if (event.key === "Home") {
      next = 0;
    } else if (event.key === "End") {
      next = items.length - 1;
    } else if (current < 0) {
      next = event.key === "ArrowUp" ? items.length - 1 : 0;
    } else {
      next =
        (current + (event.key === "ArrowUp" ? -1 : 1) + items.length) %
        items.length;
    }
    event.preventDefault();
    items[next].focus();
  }

  function handleDuplicateClick(item) {
    if (disabled) return;
    openMenuSpecId = null;
    onDuplicate?.(item);
  }
</script>

<aside
  bind:this={asideEl}
  class="flex w-72 shrink-0 flex-col border-r border-border-subtle bg-surface-subtle"
  aria-label="Issue spec templates"
>
  <div
    class="flex items-center justify-between border-b border-border-subtle p-ui-4"
  >
    <div>
      <h1 class="text-ui-sm font-semibold text-text-strong">Issue Specs</h1>
      <p class="text-caption text-text-muted">
        {specs.length}
        {specs.length === 1 ? "template" : "templates"}
      </p>
    </div>
    <button
      type="button"
      onclick={() => onCreateNew?.()}
      class="inline-flex cursor-pointer items-center gap-ui-1 rounded-ui-lg border border-accent-border bg-accent-subtle px-ui-2-5 py-ui-1-5 text-ui-xs font-medium text-accent-hover transition hover:bg-accent-primary/20"
    >
      <span aria-hidden="true">+</span>
      <span>New Spec</span>
    </button>
  </div>

  <div class="flex-1 space-y-ui-1 overflow-y-auto p-ui-2">
    {#if error}
      <p
        role="alert"
        data-testid="issue-spec-error-banner"
        class="rounded-ui-lg border border-status-danger-border bg-status-danger-subtle px-ui-3 py-ui-2 text-ui-xs text-status-danger-text"
      >
        {error}
      </p>
    {/if}

    {#if loading && specs.length === 0}
      <p class="px-ui-3 py-ui-6 text-center text-ui-xs text-text-subtle">
        Loading issue specs...
      </p>
    {:else if specs.length === 0}
      <div
        class="mt-ui-2 rounded-ui-lg border border-dashed border-border-subtle px-ui-3 py-ui-6 text-center"
      >
        <p class="text-ui-xs font-medium text-text-secondary">No specs yet</p>
        <p class="mt-ui-1 text-caption text-text-subtle">
          Create a template pairing a project, Jira or GitHub, and an AI agent.
        </p>
      </div>
    {:else}
      {#each specs as item (item.id)}
        {@const isSelected = selectedSpecId === item.id}
        {@const menuOpen = openMenuSpecId === item.id}
        <div
          data-testid="issue-spec-item"
          data-spec-id={item.id}
          class="relative rounded-ui-lg border transition {isSelected
            ? 'border-accent-border bg-accent-subtle text-text-strong'
            : 'border-transparent text-text-secondary hover:bg-surface-elevated/70 hover:text-text-strong'}"
        >
          <button
            type="button"
            onclick={() => onSelect?.(item.id)}
            aria-current={isSelected ? "true" : undefined}
            class="flex w-full cursor-pointer flex-col gap-ui-1 rounded-ui-lg px-ui-3 py-ui-2-5 pr-ui-10 text-left transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
          >
            <div class="flex items-center justify-between gap-ui-2">
              <span class="truncate text-ui-sm font-medium">
                {item.title}
              </span>
              <span
                class="shrink-0 rounded-ui-sm px-ui-1-5 py-0.5 text-2xs font-semibold uppercase {isJiraHosting(
                  item.issue_hosting,
                )
                  ? 'bg-accent-subtle text-accent-hover'
                  : 'bg-surface-elevated text-text-secondary'}"
              >
                {item.issue_hosting}
              </span>
            </div>
            <div
              class="flex items-center gap-ui-1-5 truncate text-caption text-text-muted"
            >
              <span class="truncate">{item.project_name}</span>
              {#if isJiraHosting(item.issue_hosting) && item.jira_project_key}
                <span aria-hidden="true">·</span>
                <span class="font-ui-mono">{item.jira_project_key}</span>
              {:else if isGithubHosting(item.issue_hosting) && item.github_repo}
                <span aria-hidden="true">·</span>
                <span class="truncate font-ui-mono">{item.github_repo}</span>
              {/if}
            </div>
          </button>

          <div class="absolute top-ui-2 right-ui-2" data-spec-menu={item.id}>
            <button
              type="button"
              data-testid="issue-spec-actions-trigger"
              data-spec-trigger={item.id}
              aria-label="Issue spec actions"
              title="Issue spec actions"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-controls={menuOpen
                ? `issue-spec-actions-menu-${item.id}`
                : undefined}
              {disabled}
              onclick={() => toggleMenu(item.id)}
              onkeydown={(e) => handleTriggerKeydown(e, item.id)}
              class="flex size-6 cursor-pointer items-center justify-center rounded-ui-md text-text-muted transition hover:bg-surface-elevated hover:text-text-strong focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 {menuOpen
                ? 'bg-surface-elevated text-text-strong'
                : ''}"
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
            </button>

            {#if menuOpen}
              <div
                id={`issue-spec-actions-menu-${item.id}`}
                role="menu"
                aria-label="Issue spec actions"
                data-testid="issue-spec-actions-menu"
                tabindex="-1"
                onkeydown={handleMenuKeydown}
                class="absolute top-full right-0 z-20 mt-ui-1 min-w-36 rounded-ui-lg border border-border-default bg-surface-base py-ui-1 shadow-xl shadow-surface-canvas/60"
              >
                <button
                  type="button"
                  role="menuitem"
                  {disabled}
                  onclick={() => handleDuplicateClick(item)}
                  class="flex w-full cursor-pointer items-center gap-ui-2 px-ui-3 py-ui-1-5 text-left text-ui-xs font-medium text-text-secondary transition hover:bg-surface-elevated hover:text-text-strong focus-visible:bg-surface-elevated focus-visible:text-text-strong focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Duplicate
                </button>
              </div>
            {/if}
          </div>
        </div>
      {/each}
    {/if}
  </div>
</aside>
