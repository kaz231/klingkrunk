<script lang="ts">
  import PrCodeReviewFileTreeNode from "./PrCodeReviewFileTreeNode.svelte";
  import {
    getFileStatusMeta,
    TREE_NODE_KIND,
    type DiffTreeNode,
  } from "../prCodeReview.js";

  interface PrCodeReviewFileTreeNodeProps {
    node: DiffTreeNode;
    selectedPath?: string | null;
    collapsedDirs?: Record<string, boolean>;
    onToggleDir?: (dirPath: string) => void;
    onSelectFile?: (filePath: string) => void;
  }

  let {
    node,
    selectedPath = null,
    collapsedDirs = {},
    onToggleDir,
    onSelectFile,
  }: PrCodeReviewFileTreeNodeProps = $props();

  let isDir = $derived(node.kind === TREE_NODE_KIND.DIR);
  let isCollapsed = $derived(
    isDir &&
      Object.hasOwn(collapsedDirs, node.path) &&
      Boolean(collapsedDirs[node.path]),
  );
  let isSelected = $derived(!isDir && selectedPath === node.path);
  let statusMeta = $derived(
    node.kind === TREE_NODE_KIND.FILE
      ? getFileStatusMeta(node.file?.status)
      : null,
  );
</script>

<li>
  {#if node.kind === TREE_NODE_KIND.DIR}
    <button
      type="button"
      onclick={() => onToggleDir?.(node.path)}
      aria-expanded={!isCollapsed}
      data-testid="code-review-tree-dir"
      class="flex w-full cursor-pointer items-center gap-ui-1-5 rounded-ui-md px-ui-2 py-ui-1 text-left text-ui-xs font-medium text-text-muted transition hover:bg-surface-elevated hover:text-text-primary focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
    >
      <span class="shrink-0 text-2xs text-text-subtle" aria-hidden="true">
        {isCollapsed ? "\u25b6" : "\u25bc"}
      </span>
      <span class="truncate" title={node.path}>{node.name}</span>
    </button>

    {#if !isCollapsed}
      <ul class="mt-ui-1 space-y-ui-1 border-l border-border-subtle pl-ui-3">
        {#each node.children as child (child.kind === TREE_NODE_KIND.DIR ? `d:${child.path}` : `f:${child.path}`)}
          <PrCodeReviewFileTreeNode
            node={child}
            {selectedPath}
            {collapsedDirs}
            {onToggleDir}
            {onSelectFile}
          />
        {/each}
      </ul>
    {/if}
  {:else}
    <button
      type="button"
      onclick={() => onSelectFile?.(node.path)}
      aria-current={isSelected ? "page" : undefined}
      data-testid="code-review-tree-file"
      data-file-path={node.path}
      data-selected={isSelected ? "true" : "false"}
      class="flex w-full cursor-pointer items-center justify-between gap-ui-2 rounded-ui-md px-ui-2 py-ui-1-5 text-left text-ui-xs transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none {isSelected
        ? 'bg-accent-subtle text-text-strong ring-1 ring-accent-border'
        : 'text-text-secondary hover:bg-surface-elevated hover:text-text-primary'}"
    >
      <span class="flex min-w-0 items-center gap-ui-1-5">
        <span
          class="shrink-0 font-ui-mono text-2xs font-semibold {statusMeta?.treeTextClass ??
            ''}"
          title={statusMeta?.label}
        >
          {statusMeta?.shortLabel}
        </span>
        <span class="truncate font-ui-mono" title={node.path}>{node.name}</span>
      </span>
      <span class="flex shrink-0 items-center gap-ui-1 font-ui-mono text-2xs">
        {#if (node.file?.additions ?? 0) > 0}
          <span class="text-status-success-text">+{node.file.additions}</span>
        {/if}
        {#if (node.file?.deletions ?? 0) > 0}
          <span class="text-status-danger-text">-{node.file.deletions}</span>
        {/if}
      </span>
    </button>
  {/if}
</li>
