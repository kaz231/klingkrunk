<script lang="ts">
  import { SvelteSet } from "svelte/reactivity";
  import {
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    ChevronDownIcon,
    ChevronRightIcon,
    Dialog,
    MarkdownContent,
    SpectacleIcon,
    Tooltip,
  } from "$lib/ui";
  import { listProjectBlackboardExamples } from "../api.js";
  import {
    formatBlackboardPlaceholder,
    getBlackboardExamplesForPath,
    normalizeBlackboardExamples,
    type BlackboardTreeNode,
  } from "../blackboardContext.js";

  const NO_EXAMPLE_TOOLTIP =
    "No example exists from recent workflow executions.";

  interface Props {
    open?: boolean;
    tree?: BlackboardTreeNode[];
    projectId?: number | null;
    onAdd?: ((path: string) => void) | undefined;
    onClose?: (() => void) | undefined;
  }

  let {
    open = false,
    tree = [],
    projectId = null,
    onAdd = undefined,
    onClose = undefined,
  }: Props = $props();

  let expandedIds = new SvelteSet<string>();
  let selectedPath = $state("");
  let examplesByKey = $state<Record<string, string[]>>({});
  let previewTarget = $state<BlackboardTreeNode | null>(null);
  let loadSeq = 0;

  let previewExamples = $derived(
    previewTarget
      ? getBlackboardExamplesForPath(examplesByKey, previewTarget.path)
      : [],
  );

  $effect(() => {
    if (open) {
      expandedIds.clear();
      for (const root of tree) {
        if (!root.isLeaf) {
          expandedIds.add(root.id);
        }
      }
      selectedPath = "";
      previewTarget = null;
    } else {
      previewTarget = null;
    }
  });

  $effect(() => {
    if (!open || projectId == null) {
      examplesByKey = {};
      return;
    }

    const seq = ++loadSeq;
    const targetProjectId = projectId;
    examplesByKey = {};

    void listProjectBlackboardExamples(targetProjectId)
      .then((result) => {
        if (seq !== loadSeq || !open) return;
        examplesByKey = normalizeBlackboardExamples(result);
      })
      .catch(() => {
        if (seq !== loadSeq || !open) return;
        examplesByKey = {};
      });
  });

  function toggleBranch(id: string) {
    if (expandedIds.has(id)) {
      expandedIds.delete(id);
    } else {
      expandedIds.add(id);
    }
  }

  function handleSelectLeaf(path: string) {
    selectedPath = path;
  }

  function openExamplePreview(node: BlackboardTreeNode) {
    if (getBlackboardExamplesForPath(examplesByKey, node.path).length === 0) {
      return;
    }
    previewTarget = node;
  }

  function handleConfirmAdd() {
    if (!selectedPath) return;
    const chosen = selectedPath;
    onAdd?.(chosen);
    onClose?.();
  }

  function handleCancel() {
    previewTarget = null;
    onClose?.();
  }
</script>

{#snippet renderNodes(nodes: readonly BlackboardTreeNode[], depth: number)}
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
        {@const examples = getBlackboardExamplesForPath(
          examplesByKey,
          node.path,
        )}
        {@const hasExamples = examples.length > 0}
        <div class="flex items-center gap-ui-1">
          <button
            type="button"
            data-testid="blackboard-leaf-{node.path}"
            onclick={() => handleSelectLeaf(node.path)}
            class="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-ui-2 rounded-ui-md py-ui-1-5 pr-ui-2-5 text-left transition {indentClass} {isSelected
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

          <Tooltip
            text={NO_EXAMPLE_TOOLTIP}
            floating
            disabled={hasExamples}
            tooltipTestId="blackboard-preview-tooltip-{node.path}"
            data-testid="blackboard-preview-tooltip-wrapper-{node.path}"
            class={hasExamples ? "shrink-0" : "shrink-0 cursor-not-allowed"}
          >
            {#snippet children({ tooltipId })}
              <Button
                variant={BUTTON_VARIANT.GHOST}
                size={BUTTON_SIZE.ICON_SM}
                disabled={!hasExamples}
                aria-label="Preview examples for {node.path}"
                aria-describedby={tooltipId}
                title={hasExamples ? "Preview recent examples" : undefined}
                data-testid="blackboard-preview-{node.path}"
                class="disabled:pointer-events-none"
                onclick={() => openExamplePreview(node)}
              >
                <SpectacleIcon class="size-3.5" />
              </Button>
            {/snippet}
          </Tooltip>
        </div>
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

{#if previewTarget}
  <Dialog
    open={Boolean(previewTarget)}
    title="Example Values"
    onClose={() => (previewTarget = null)}
    class="max-w-2xl"
    data-testid="blackboard-examples-dialog"
  >
    <div class="space-y-ui-3">
      <div class="flex flex-wrap items-center gap-ui-2">
        <code
          data-testid="blackboard-examples-key"
          class="rounded-ui-sm bg-surface-canvas px-ui-2 py-ui-1 font-ui-mono text-ui-xs text-accent-hover"
        >
          {formatBlackboardPlaceholder(previewTarget.path)}
        </code>
        {#if previewTarget.description}
          <span class="text-ui-xs text-text-muted">
            {previewTarget.description}
          </span>
        {/if}
      </div>

      <div class="max-h-96 space-y-ui-3 overflow-y-auto pr-ui-1">
        {#each previewExamples as example, index (index)}
          <section
            data-testid="blackboard-example-item-{index}"
            class="rounded-ui-lg border border-border-subtle bg-surface-subtle p-ui-3"
          >
            <header class="mb-ui-2">
              <span
                class="text-caption font-semibold tracking-wide text-text-muted uppercase"
              >
                Example {index + 1}
              </span>
            </header>
            <MarkdownContent content={example} />
          </section>
        {/each}
      </div>
    </div>

    {#snippet footer()}
      <Button
        variant={BUTTON_VARIANT.SECONDARY}
        size={BUTTON_SIZE.SM}
        onclick={() => (previewTarget = null)}
        data-testid="blackboard-examples-close"
      >
        Close
      </Button>
    {/snippet}
  </Dialog>
{/if}
