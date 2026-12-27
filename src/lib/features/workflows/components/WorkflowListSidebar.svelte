<script lang="ts">
  import { tick } from "svelte";
  import { orderWorkflowPreviewNodes } from "../graphCodec.js";
  import type { Workflow } from "../types.js";

  interface Props {
    workflows: Workflow[];
    selectedId: number | "new" | null;
    loading: boolean;
    draftName?: string | null;
    disabled?: boolean;
    onSelect: (wf: Workflow) => void;
    onDuplicate?: ((wf: Workflow) => void) | null;
  }

  let {
    workflows,
    selectedId,
    loading,
    draftName,
    disabled = false,
    onSelect,
    onDuplicate = null,
  }: Props = $props();

  let openMenuWorkflowId = $state<number | null>(null);
  let asideEl = $state<HTMLElement | null>(null);

  $effect(() => {
    if (
      openMenuWorkflowId !== null &&
      !workflows.some((wf) => wf.id === openMenuWorkflowId)
    ) {
      openMenuWorkflowId = null;
    }
  });

  $effect(() => {
    if (openMenuWorkflowId === null) return;
    const activeId = openMenuWorkflowId;

    function handleOutsideInteraction(event: Event) {
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest(`[data-workflow-menu="${activeId}"]`)
      ) {
        return;
      }
      openMenuWorkflowId = null;
    }

    function handleWindowKeydown(event: KeyboardEvent) {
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

  function closeMenu(
    workflowId: number | null = openMenuWorkflowId,
    restoreFocus = false,
  ) {
    openMenuWorkflowId = null;
    if (restoreFocus && workflowId !== null) {
      const trigger = asideEl?.querySelector(
        `[data-workflow-trigger="${workflowId}"]`,
      );
      if (trigger instanceof HTMLElement) {
        trigger.focus();
      }
    }
  }

  function toggleMenu(workflowId: number) {
    if (disabled) return;
    openMenuWorkflowId = openMenuWorkflowId === workflowId ? null : workflowId;
  }

  async function focusMenuItem(workflowId: number, index = 0) {
    await tick();
    const menu = asideEl?.querySelector(
      `[data-workflow-menu="${workflowId}"] [role="menu"]`,
    );
    if (!(menu instanceof HTMLElement)) return;
    const items = [...menu.querySelectorAll('[role="menuitem"]')].filter(
      (el): el is HTMLElement =>
        el instanceof HTMLElement && !el.hasAttribute("disabled"),
    );
    if (items.length === 0) return;
    const target = items[index] ?? items[0];
    target.focus();
  }

  function handleTriggerKeydown(event: KeyboardEvent, workflowId: number) {
    if (disabled) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      openMenuWorkflowId = workflowId;
      focusMenuItem(workflowId, 0);
    } else if (event.key === "Escape" && openMenuWorkflowId === workflowId) {
      event.preventDefault();
      closeMenu(workflowId, true);
    }
  }

  function handleMenuKeydown(event: KeyboardEvent) {
    if (event.key === "Tab") {
      openMenuWorkflowId = null;
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const menu = event.currentTarget;
    if (!(menu instanceof HTMLElement)) return;
    const items = [...menu.querySelectorAll('[role="menuitem"]')].filter(
      (el): el is HTMLElement =>
        el instanceof HTMLElement && !el.hasAttribute("disabled"),
    );
    if (items.length === 0) return;
    const activeEl = document.activeElement;
    const current =
      activeEl instanceof HTMLElement ? items.indexOf(activeEl) : -1;
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? items.length - 1
          : (current + (event.key === "ArrowUp" ? -1 : 1) + items.length) %
            items.length;
    event.preventDefault();
    items[next].focus();
  }

  function handleDuplicateClick(wf: Workflow) {
    if (disabled) return;
    openMenuWorkflowId = null;
    onDuplicate?.(wf);
  }
</script>

<aside
  bind:this={asideEl}
  class="w-64 shrink-0 overflow-y-auto border-r border-border-subtle bg-surface-subtle p-ui-4"
>
  <h2
    class="mb-ui-3 px-ui-2 text-caption font-semibold tracking-wider text-text-subtle uppercase"
  >
    Saved Workflows ({workflows.length})
  </h2>

  {#if loading && workflows.length === 0}
    <p class="px-ui-2 py-ui-4 text-ui-xs text-text-subtle">
      Loading workflows...
    </p>
  {:else if workflows.length === 0 && selectedId !== "new"}
    <p class="px-ui-2 py-ui-4 text-ui-xs text-text-subtle">
      No workflows configured yet.
    </p>
  {:else}
    <div class="space-y-ui-1-5">
      {#each workflows as wf (wf.id)}
        {@const active = selectedId === wf.id}
        {@const menuOpen = openMenuWorkflowId === wf.id}
        <div
          data-testid="workflow-item"
          data-workflow-id={wf.id}
          class="relative rounded-ui-lg border transition {active
            ? 'border-accent-border bg-accent-subtle text-text-strong'
            : 'border-border-subtle bg-surface-base/40 text-text-secondary hover:border-border-default hover:bg-surface-base'}"
        >
          <button
            type="button"
            {disabled}
            onclick={() => onSelect(wf)}
            class="w-full cursor-pointer rounded-ui-lg px-ui-3 py-ui-2-5 pr-9 text-left focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60"
          >
            <div class="flex items-center justify-between gap-ui-2">
              <span class="truncate text-ui-xs font-semibold">{wf.name}</span>
              {#if wf.is_default}
                <span
                  class="shrink-0 rounded-full border border-status-success-border bg-status-success-subtle px-ui-1-5 py-0.5 text-2xs font-medium text-status-success-text"
                >
                  Default
                </span>
              {/if}
            </div>
            <p
              class="mt-ui-1 truncate font-ui-mono text-caption text-text-muted"
            >
              {wf.branch_template}
            </p>
            <p class="mt-0.5 text-caption text-text-subtle">
              Worktree + {orderWorkflowPreviewNodes(wf).length} script{orderWorkflowPreviewNodes(
                wf,
              ).length === 1
                ? ""
                : "s"}
            </p>
          </button>

          <div class="absolute top-ui-2 right-ui-2" data-workflow-menu={wf.id}>
            <button
              type="button"
              data-testid="workflow-actions-trigger"
              data-workflow-trigger={wf.id}
              aria-label="Workflow actions"
              title="Workflow actions"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-controls={menuOpen
                ? `workflow-actions-menu-${wf.id}`
                : undefined}
              {disabled}
              onclick={() => toggleMenu(wf.id)}
              onkeydown={(e) => handleTriggerKeydown(e, wf.id)}
              class="flex size-ui-6 cursor-pointer items-center justify-center rounded-ui-md text-text-muted transition hover:bg-surface-elevated hover:text-text-primary focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 {menuOpen
                ? 'bg-surface-elevated text-text-strong'
                : ''}"
            >
              <svg
                viewBox="0 0 16 16"
                fill="currentColor"
                class="size-ui-3-5"
                aria-hidden="true"
              >
                <circle cx="8" cy="3" r="1.25" />
                <circle cx="8" cy="8" r="1.25" />
                <circle cx="8" cy="13" r="1.25" />
              </svg>
            </button>

            {#if menuOpen}
              <div
                id={`workflow-actions-menu-${wf.id}`}
                role="menu"
                aria-label="Workflow actions"
                data-testid="workflow-actions-menu"
                tabindex="-1"
                onkeydown={handleMenuKeydown}
                class="absolute top-full right-0 z-20 mt-ui-1 min-w-36 rounded-ui-lg border border-border-default bg-surface-base py-ui-1 shadow-xl shadow-surface-canvas/60"
              >
                <button
                  type="button"
                  role="menuitem"
                  {disabled}
                  onclick={() => handleDuplicateClick(wf)}
                  class="flex w-full cursor-pointer items-center gap-ui-2 px-ui-3 py-ui-1-5 text-left text-ui-xs font-medium text-text-primary transition hover:bg-surface-elevated hover:text-text-strong focus-visible:bg-surface-elevated focus-visible:text-text-strong focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Duplicate
                </button>
              </div>
            {/if}
          </div>
        </div>
      {/each}

      {#if selectedId === "new"}
        <div
          class="rounded-ui-lg border border-accent-border bg-accent-subtle px-ui-3 py-ui-2-5 text-left"
        >
          <span
            class="block truncate text-ui-xs font-semibold text-text-strong"
          >
            {(draftName ?? "").trim() || "New Workflow"}
          </span>
          <span class="mt-0.5 block text-caption text-accent-hover">
            Unsaved draft
          </span>
        </div>
      {/if}
    </div>
  {/if}
</aside>
