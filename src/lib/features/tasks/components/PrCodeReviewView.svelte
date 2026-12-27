<script lang="ts">
  import { untrack } from "svelte";
  import {
    Alert,
    ALERT_SIZE,
    ALERT_VARIANT,
    Badge,
    BADGE_SIZE,
    BADGE_VARIANT,
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    Dialog,
  } from "$lib/ui";
  import { getTaskPrDiff } from "../api.js";
  import { parseUnifiedDiff } from "$lib/shared/utils/diffParser.js";
  import { computeDiffTotals } from "../diffWindow.js";
  import { safeHttpUrl } from "$lib/shared/utils/format.js";
  import PrCodeReviewFileTreeNode from "./PrCodeReviewFileTreeNode.svelte";
  import {
    buildDiffFileTree,
    buildFileDiffPresentation,
    canOpenPrCodeReview,
    DIFF_LINE_NUM_CLASSES,
    DIFF_LINE_PREFIX_CLASSES,
    DIFF_LINE_ROW_CLASSES,
    resolveSelectedFilePath,
    TREE_NODE_KIND,
  } from "../prCodeReview.js";
  import type { PullRequestDetails, Task } from "../types.js";

  interface PrCodeReviewViewProps {
    open?: boolean;
    task?: Task | null;
    prDetails?: PullRequestDetails | null;
    onClose?: () => void;
    loadPrDiff?: (
      taskId: number,
      baseRef?: string | null,
      headRef?: string | null,
    ) => Promise<string>;
  }

  let {
    open = false,
    task = null,
    prDetails = null,
    onClose = undefined,
    loadPrDiff = getTaskPrDiff,
  }: PrCodeReviewViewProps = $props();

  let diffText = $state("");
  let loading = $state(false);
  let error = $state<string | null>(null);
  let selectedFilePath = $state<string | null>(null);
  let collapsedDirs = $state<Record<string, boolean>>({});

  let reqSeq = 0;
  let lastLoadedKey: string | null = null;

  let canLoadDiff = $derived(canOpenPrCodeReview(task, prDetails));
  let loadKey = $derived(
    open && task?.id && canLoadDiff
      ? `${task.id}:${prDetails?.base_ref ?? ""}:${prDetails?.head_ref ?? ""}`
      : null,
  );

  let parsedFiles = $derived(parseUnifiedDiff(diffText));
  let fileTree = $derived(buildDiffFileTree(parsedFiles));
  let diffTotals = $derived(computeDiffTotals(parsedFiles));
  let activeFilePath = $derived(
    resolveSelectedFilePath(parsedFiles, selectedFilePath),
  );
  let selectedFile = $derived(
    parsedFiles.find((f) => f.path === activeFilePath) ?? null,
  );
  let selectedPresentation = $derived(buildFileDiffPresentation(selectedFile));

  let safePrUrl = $derived(safeHttpUrl(prDetails?.url ?? task?.pr_url));
  let prTitle = $derived(
    prDetails?.title?.trim() || task?.issue_summary?.trim() || "Pull Request",
  );

  async function fetchDiff(
    targetTask: Task,
    targetPrDetails: PullRequestDetails | null,
  ) {
    const seq = ++reqSeq;
    loading = true;
    error = null;
    try {
      const raw = await loadPrDiff(
        targetTask.id,
        targetPrDetails?.base_ref ?? null,
        targetPrDetails?.head_ref ?? null,
      );
      if (seq !== reqSeq) return;
      diffText = typeof raw === "string" ? raw : "";
      selectedFilePath = null;
      collapsedDirs = {};
    } catch (err) {
      if (seq !== reqSeq) return;
      diffText = "";
      error = err instanceof Error ? err.message : String(err);
    } finally {
      if (seq === reqSeq) {
        loading = false;
      }
    }
  }

  $effect(() => {
    const key = loadKey;
    if (!key) {
      reqSeq += 1;
      lastLoadedKey = null;
      diffText = "";
      loading = false;
      error = null;
      selectedFilePath = null;
      collapsedDirs = {};
      return;
    }

    if (key !== lastLoadedKey && task) {
      lastLoadedKey = key;
      const targetTask = task;
      const targetPrDetails = prDetails;
      untrack(() => {
        fetchDiff(targetTask, targetPrDetails);
      });
    }
  });

  function toggleDir(dirPath: string) {
    const currentlyCollapsed =
      Object.hasOwn(collapsedDirs, dirPath) && Boolean(collapsedDirs[dirPath]);
    collapsedDirs = {
      ...collapsedDirs,
      [dirPath]: !currentlyCollapsed,
    };
  }

  function handleRetry() {
    if (!task?.id || !canLoadDiff) return;
    fetchDiff(task, prDetails);
  }
</script>

<Dialog
  open={open && canLoadDiff}
  fullscreen={true}
  showCloseButton={false}
  {onClose}
  ariaLabel={prTitle}
  data-testid="pr-code-review-view"
>
  {#snippet header({ close, titleId })}
    <header
      data-testid="code-review-header"
      class="flex shrink-0 flex-wrap items-center justify-between gap-ui-3 border-b border-border-subtle bg-surface-base px-ui-5 py-ui-3"
    >
      <div class="flex min-w-0 items-center gap-ui-3">
        <Button
          variant={BUTTON_VARIANT.SECONDARY}
          size={BUTTON_SIZE.SM}
          onclick={close}
          data-testid="code-review-return-button"
        >
          <span aria-hidden="true">&larr;</span>
          <span>Return</span>
        </Button>

        <div class="flex min-w-0 items-center gap-ui-2">
          {#if prDetails?.number}
            <Badge
              variant={BADGE_VARIANT.NEUTRAL}
              size={BADGE_SIZE.SM}
              class="shrink-0 border border-border-default font-ui-mono"
            >
              #{prDetails.number}
            </Badge>
          {/if}
          <h1
            id={titleId}
            class="truncate text-ui-base font-semibold text-text-strong"
            title={prTitle}
          >
            {prTitle}
          </h1>
        </div>

        {#if prDetails?.head_ref && prDetails?.base_ref}
          <div
            class="hidden items-center gap-ui-1-5 text-caption text-text-muted lg:flex"
          >
            <span
              class="rounded-ui-sm bg-surface-elevated px-ui-1-5 py-0.5 font-ui-mono text-text-secondary"
            >
              {prDetails.head_ref}
            </span>
            <span aria-hidden="true">&rarr;</span>
            <span
              class="rounded-ui-sm bg-surface-elevated px-ui-1-5 py-0.5 font-ui-mono text-text-secondary"
            >
              {prDetails.base_ref}
            </span>
          </div>
        {/if}
      </div>

      <div class="flex shrink-0 items-center gap-ui-3">
        {#if !loading && !error && parsedFiles.length > 0}
          <div
            class="flex items-center gap-ui-2 font-ui-mono text-ui-xs text-text-muted"
          >
            <span>
              {parsedFiles.length}
              {parsedFiles.length === 1 ? "file" : "files"}
            </span>
            <span class="text-status-success-text">
              +{diffTotals.additions}
            </span>
            <span class="text-status-danger-text">-{diffTotals.deletions}</span>
          </div>
        {/if}

        {#if safePrUrl}
          <a
            href={safePrUrl}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="code-review-github-link"
            class="inline-flex shrink-0 items-center gap-ui-1 rounded-ui-md border border-border-default bg-surface-elevated px-ui-3 py-ui-1-5 text-ui-xs font-medium text-accent-info-hover transition hover:bg-surface-hover hover:text-accent-info-text focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
          >
            <span>Open on GitHub</span>
            <span aria-hidden="true">&nearr;</span>
          </a>
        {/if}
      </div>
    </header>
  {/snippet}

  {#if loading}
    <div
      role="status"
      data-testid="code-review-loading"
      class="flex min-h-0 flex-1 items-center justify-center gap-ui-2-5 p-ui-8 text-ui-sm text-text-muted"
    >
      <span
        class="size-2 animate-pulse rounded-ui-full bg-accent-primary"
        aria-hidden="true"
      ></span>
      <span>Loading pull request diff...</span>
    </div>
  {:else if error}
    <div class="flex min-h-0 flex-1 items-center justify-center p-ui-8">
      <div class="w-full max-w-lg space-y-ui-4">
        <Alert
          variant={ALERT_VARIANT.DANGER}
          size={ALERT_SIZE.MD}
          data-testid="code-review-error"
        >
          <p class="font-medium">Failed to load pull request diff</p>
          <p class="mt-ui-1 text-ui-xs wrap-break-word">{error}</p>
        </Alert>
        <div class="flex justify-end">
          <Button
            variant={BUTTON_VARIANT.SECONDARY}
            size={BUTTON_SIZE.SM}
            onclick={handleRetry}
          >
            Retry
          </Button>
        </div>
      </div>
    </div>
  {:else if parsedFiles.length === 0}
    <div class="flex min-h-0 flex-1 items-center justify-center p-ui-8">
      <div
        data-testid="code-review-empty"
        class="max-w-md rounded-ui-xl border border-dashed border-border-subtle bg-surface-subtle p-ui-8 text-center"
      >
        <p class="text-ui-sm font-semibold text-text-primary">
          No changed files
        </p>
        <p class="mt-ui-2 text-ui-xs text-text-muted">
          git diff returned no changed files for this pull request.
        </p>
      </div>
    </div>
  {:else}
    <div class="flex min-h-0 flex-1 overflow-hidden">
      <nav
        aria-label="Changed files"
        data-testid="code-review-file-tree"
        class="flex min-h-0 w-72 shrink-0 flex-col border-r border-border-subtle bg-surface-base/70"
      >
        <div
          class="flex shrink-0 items-center justify-between border-b border-border-subtle px-ui-3 py-ui-2 text-caption font-medium tracking-wide text-text-muted uppercase"
        >
          <span>Changed files ({parsedFiles.length})</span>
        </div>
        <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain p-ui-2">
          <ul class="space-y-ui-1">
            {#each fileTree as node (node.kind === TREE_NODE_KIND.DIR ? `d:${node.path}` : `f:${node.path}`)}
              <PrCodeReviewFileTreeNode
                {node}
                selectedPath={activeFilePath}
                {collapsedDirs}
                onToggleDir={toggleDir}
                onSelectFile={(path: string) => (selectedFilePath = path)}
              />
            {/each}
          </ul>
        </div>
      </nav>

      <section
        aria-label="Unified diff"
        data-testid="code-review-diff-pane"
        class="flex min-w-0 flex-1 flex-col overflow-hidden bg-surface-canvas"
      >
        {#if selectedPresentation}
          <div
            data-testid="code-review-selected-file-header"
            class="flex shrink-0 flex-wrap items-center justify-between gap-ui-2 border-b border-border-subtle bg-surface-base/40 px-ui-4 py-ui-2-5"
          >
            <div class="flex min-w-0 items-center gap-ui-2">
              <span
                class="truncate font-ui-mono text-ui-xs font-medium text-text-primary"
                title={selectedPresentation.displayTitle}
              >
                {selectedPresentation.displayTitle}
              </span>
              <Badge
                variant={selectedPresentation.statusMeta.badgeVariant}
                size={BADGE_SIZE.SM}
              >
                {selectedPresentation.statusMeta.label}
              </Badge>
            </div>
            <div
              class="flex shrink-0 items-center gap-ui-2 font-ui-mono text-ui-xs"
            >
              {#if selectedPresentation.additions > 0}
                <span class="text-status-success-text">
                  +{selectedPresentation.additions}
                </span>
              {/if}
              {#if selectedPresentation.deletions > 0}
                <span class="text-status-danger-text">
                  -{selectedPresentation.deletions}
                </span>
              {/if}
            </div>
          </div>

          <div
            class="min-h-0 flex-1 overflow-auto overscroll-contain font-ui-mono text-ui-xs/5"
          >
            {#if selectedPresentation.hunks.length === 0}
              <div class="p-ui-6 text-ui-xs text-text-muted">
                No textual diff hunks for this file.
              </div>
            {:else}
              <div class="w-max min-w-full">
                {#each selectedPresentation.hunks as hunk, hunkIdx (`${hunk.header}-${hunkIdx}`)}
                  <div
                    data-testid="code-review-hunk-header"
                    class="border-y border-border-subtle/70 bg-accent-subtle px-ui-3 py-ui-1 text-accent-hover select-none"
                  >
                    {hunk.header}
                  </div>
                  {#each hunk.lines as line, lineIdx (lineIdx)}
                    <div
                      data-testid="code-review-diff-line"
                      data-line-type={line.type}
                      class="flex whitespace-pre {DIFF_LINE_ROW_CLASSES[
                        line.type
                      ]}"
                    >
                      <span
                        class="w-12 shrink-0 px-ui-2 text-right select-none {DIFF_LINE_NUM_CLASSES[
                          line.type
                        ]}"
                      >
                        {line.oldLine ?? ""}
                      </span>
                      <span
                        class="w-12 shrink-0 px-ui-2 text-right select-none {DIFF_LINE_NUM_CLASSES[
                          line.type
                        ]}"
                      >
                        {line.newLine ?? ""}
                      </span>
                      <span
                        class="w-5 shrink-0 text-center font-semibold select-none {DIFF_LINE_PREFIX_CLASSES[
                          line.type
                        ]}"
                      >
                        {line.prefix}
                      </span>
                      <!-- eslint-disable-next-line svelte/no-at-html-tags -- buildFileDiffPresentation escapes HTML and highlights tokens via sugar-high -->
                      <span class="pr-ui-4">{@html line.highlightedHtml}</span>
                    </div>
                  {/each}
                {/each}
              </div>
            {/if}
          </div>
        {/if}
      </section>
    </div>
  {/if}
</Dialog>
