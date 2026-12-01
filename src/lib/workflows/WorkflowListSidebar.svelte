<script>
  import { tick } from "svelte";

  let {
    workflows,
    selectedId,
    loading,
    draftName,
    disabled = false,
    onSelect,
    onDuplicate = null,
  } = $props();

  let openMenuWorkflowId = $state(null);
  let asideEl = $state(null);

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

    function handleOutsideInteraction(event) {
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest(`[data-workflow-menu="${activeId}"]`)
      ) {
        return;
      }
      openMenuWorkflowId = null;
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

  function closeMenu(workflowId = openMenuWorkflowId, restoreFocus = false) {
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

  function toggleMenu(workflowId) {
    if (disabled) return;
    openMenuWorkflowId = openMenuWorkflowId === workflowId ? null : workflowId;
  }

  async function focusMenuItem(workflowId, index = 0) {
    await tick();
    const menu = asideEl?.querySelector(
      `[data-workflow-menu="${workflowId}"] [role="menu"]`,
    );
    if (!(menu instanceof HTMLElement)) return;
    const items = [...menu.querySelectorAll('[role="menuitem"]')].filter(
      (el) => el instanceof HTMLElement && !el.hasAttribute("disabled"),
    );
    if (items.length === 0) return;
    const target = items[index] ?? items[0];
    target.focus();
  }

  function handleTriggerKeydown(event, workflowId) {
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

  function handleMenuKeydown(event) {
    if (event.key === "Tab") {
      openMenuWorkflowId = null;
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const menu = event.currentTarget;
    if (!(menu instanceof HTMLElement)) return;
    const items = [...menu.querySelectorAll('[role="menuitem"]')].filter(
      (el) => el instanceof HTMLElement && !el.hasAttribute("disabled"),
    );
    if (items.length === 0) return;
    const current = items.indexOf(document.activeElement);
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

  function handleDuplicateClick(wf) {
    if (disabled) return;
    openMenuWorkflowId = null;
    onDuplicate?.(wf);
  }
</script>

<aside
  bind:this={asideEl}
  class="w-64 shrink-0 overflow-y-auto border-r border-slate-800 bg-slate-950/40 p-4"
>
  <h2
    class="mb-3 px-2 text-[11px] font-semibold tracking-wider text-slate-500 uppercase"
  >
    Saved Workflows ({workflows.length})
  </h2>

  {#if loading && workflows.length === 0}
    <p class="px-2 py-4 text-xs text-slate-500">Loading workflows...</p>
  {:else if workflows.length === 0 && selectedId !== "new"}
    <p class="px-2 py-4 text-xs text-slate-500">No workflows configured yet.</p>
  {:else}
    <div class="space-y-1.5">
      {#each workflows as wf (wf.id)}
        {@const active = selectedId === wf.id}
        {@const menuOpen = openMenuWorkflowId === wf.id}
        <div
          data-testid="workflow-item"
          data-workflow-id={wf.id}
          class="relative rounded-lg border transition {active
            ? 'border-sky-500/50 bg-sky-500/10 text-white'
            : 'border-slate-800/80 bg-slate-900/40 text-slate-300 hover:border-slate-700 hover:bg-slate-900'}"
        >
          <button
            type="button"
            {disabled}
            onclick={() => onSelect(wf)}
            class="w-full cursor-pointer rounded-lg px-3 py-2.5 pr-9 text-left focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="truncate text-xs font-semibold">{wf.name}</span>
              {#if wf.is_default}
                <span
                  class="shrink-0 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300"
                >
                  Default
                </span>
              {/if}
            </div>
            <p class="mt-1 truncate font-mono text-[11px] text-slate-400">
              {wf.branch_template}
            </p>
            <p class="mt-0.5 text-[11px] text-slate-500">
              Worktree + {wf.steps.length} script{wf.steps.length === 1
                ? ""
                : "s"}
            </p>
          </button>

          <div class="absolute top-2 right-2" data-workflow-menu={wf.id}>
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
              class="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-slate-400 transition hover:bg-slate-800 hover:text-slate-100 focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 {menuOpen
                ? 'bg-slate-800 text-white'
                : ''}"
            >
              <svg
                viewBox="0 0 16 16"
                fill="currentColor"
                class="h-3.5 w-3.5"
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
                class="absolute top-full right-0 z-20 mt-1 min-w-36 rounded-lg border border-slate-700/90 bg-slate-900 py-1 shadow-xl shadow-slate-950/60"
              >
                <button
                  type="button"
                  role="menuitem"
                  {disabled}
                  onclick={() => handleDuplicateClick(wf)}
                  class="flex w-full cursor-pointer items-center gap-2 px-3 py-1.5 text-left text-xs font-medium text-slate-200 transition hover:bg-slate-800 hover:text-white focus-visible:bg-slate-800 focus-visible:text-white focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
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
          class="rounded-lg border border-sky-500/50 bg-sky-500/10 px-3 py-2.5 text-left"
        >
          <span class="block truncate text-xs font-semibold text-white">
            {(draftName ?? "").trim() || "New Workflow"}
          </span>
          <span class="mt-0.5 block text-[11px] text-sky-300">
            Unsaved draft
          </span>
        </div>
      {/if}
    </div>
  {/if}
</aside>
