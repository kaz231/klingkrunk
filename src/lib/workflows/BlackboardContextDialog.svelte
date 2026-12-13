<script>
  import { SvelteSet } from "svelte/reactivity";
  import {
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    ChevronDownIcon,
    ChevronRightIcon,
    Dialog,
  } from "$lib/ui";
  import { formatBlackboardPlaceholder } from "./blackboardContext.js";

  /** @typedef {import("./blackboardContext.js").BlackboardTreeNode} BlackboardTreeNode */

  let {
    open = false,
    tree = /** @type {BlackboardTreeNode[]} */ ([]),
    onAdd = undefined,
    onClose = undefined,
  } = $props();

  let expandedIds = new SvelteSet();
  let selectedPath = $state("");

  $effect(() => {
    if (open) {
      expandedIds.clear();
      for (const root of tree) {
        if (!root.isLeaf) {
          expandedIds.add(root.id);
        }
      }
      selectedPath = "";
    }
  });

  function toggleBranch(id) {
    if (expandedIds.has(id)) {
      expandedIds.delete(id);
    } else {
      expandedIds.add(id);
    }
  }

  function handleSelectLeaf(path) {
    selectedPath = path;
  }

  function handleConfirmAdd() {
    if (!selectedPath) return;
    const chosen = selectedPath;
    onAdd?.(chosen);
    onClose?.();
  }

  function handleCancel() {
    onClose?.();
  }
</script>

{#snippet renderNodes(nodes, depth)}
  {#each nodes as node (node.id)}
    {@const isExpanded = expandedIds.has(node.id)}
    {@const isSelected = node.isLeaf && selectedPath === node.path}
    {@const indentClass =
      depth === 0 ? "pl-ui-2" : depth === 1 ? "pl-ui-6" : "pl-ui-10"}
    <li
      role="treeitem"
      aria-expanded={node.isLeaf ? undefined : isExpanded}
      aria-selected={node.isLeaf ? isSelected : undefined}
    >
      {#if node.isLeaf}
        <button
          type="button"
          data-testid="blackboard-leaf-{node.path}"
          onclick={() => handleSelectLeaf(node.path)}
          class="flex w-full cursor-pointer items-center justify-between gap-ui-2 rounded-ui-md py-ui-1-5 pr-ui-2-5 text-left transition {indentClass} {isSelected
            ? 'bg-accent-subtle text-accent-hover'
            : 'text-text-primary hover:bg-surface-hover'}"
        >
          <span class="flex min-w-0 items-center gap-ui-2">
            <span class="truncate font-ui-mono text-ui-xs">{node.label}</span>
            {#if node.description}
              <span class="truncate text-caption text-text-muted">
                {node.description}
              </span>
            {/if}
          </span>
          <code
            class="shrink-0 rounded-ui-sm bg-surface-canvas px-ui-1-5 py-0.5 font-ui-mono text-caption text-text-secondary"
          >
            {formatBlackboardPlaceholder(node.path)}
          </code>
        </button>
      {:else}
        <button
          type="button"
          data-testid="blackboard-branch-{node.id}"
          onclick={() => toggleBranch(node.id)}
          class="flex w-full cursor-pointer items-center gap-ui-1-5 rounded-ui-md py-ui-1-5 pr-ui-2-5 text-left text-text-secondary transition hover:bg-surface-hover hover:text-text-strong {indentClass}"
        >
          {#if isExpanded}
            <ChevronDownIcon class="size-3.5 shrink-0 text-text-muted" />
          {:else}
            <ChevronRightIcon class="size-3.5 shrink-0 text-text-muted" />
          {/if}
          <span class="font-ui-mono text-ui-xs font-semibold">
            {node.label}
          </span>
          {#if node.description}
            <span class="truncate text-caption text-text-muted">
              {node.description}
            </span>
          {/if}
        </button>
        {#if isExpanded && node.children?.length}
          <ul role="group" class="space-y-0.5">
            {@render renderNodes(node.children, depth + 1)}
          </ul>
        {/if}
      {/if}
    </li>
  {/each}
{/snippet}

<Dialog
  {open}
  title="Add Context"
  onClose={handleCancel}
  class="max-w-lg"
  data-testid="blackboard-context-dialog"
>
  <div class="space-y-ui-3">
    <p class="text-ui-xs text-text-muted">
      Select a blackboard field to append as a placeholder.
    </p>

    {#if tree.length === 0}
      <div
        data-testid="blackboard-tree-empty"
        class="rounded-ui-lg border border-border-subtle bg-surface-subtle px-ui-4 py-ui-6 text-center"
      >
        <p class="text-ui-xs font-medium text-text-secondary">
          No blackboard context available
        </p>
        <p class="mt-ui-1 text-caption text-text-muted">
          No blackboard items apply to this step.
        </p>
      </div>
    {:else}
      <div
        class="max-h-72 overflow-y-auto rounded-ui-lg border border-border-subtle bg-surface-subtle p-ui-2"
      >
        <ul role="tree" aria-label="Blackboard context" class="space-y-0.5">
          {@render renderNodes(tree, 0)}
        </ul>
      </div>
    {/if}

    {#if selectedPath}
      <div
        class="flex items-center justify-between gap-ui-2 rounded-ui-md border border-accent-border bg-accent-subtle px-ui-3 py-ui-2"
      >
        <span class="text-caption text-text-secondary">Placeholder:</span>
        <code
          data-testid="blackboard-selected-preview"
          class="font-ui-mono text-ui-xs text-accent-hover"
        >
          {formatBlackboardPlaceholder(selectedPath)}
        </code>
      </div>
    {/if}
  </div>

  {#snippet footer()}
    <Button
      variant={BUTTON_VARIANT.SECONDARY}
      size={BUTTON_SIZE.SM}
      onclick={handleCancel}
    >
      Cancel
    </Button>
    <Button
      variant={BUTTON_VARIANT.PRIMARY}
      size={BUTTON_SIZE.SM}
      disabled={!selectedPath}
      onclick={handleConfirmAdd}
      data-testid="blackboard-add-confirm"
    >
      Add
    </Button>
  {/snippet}
</Dialog>
