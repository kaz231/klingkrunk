<script lang="ts">
  import { untrack } from "svelte";
  import {
    type ProjectFileContent,
    readProjectFile,
  } from "$lib/features/projects";
  import { normalizeFileLineRange } from "$lib/shared/utils/markdownFileLinks.js";
  import { highlightCode } from "$lib/shared/utils/syntaxHighlight.js";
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
    ExternalLinkIcon,
    SideDrawer,
    VsCodeIcon,
  } from "$lib/ui";

  interface Props {
    open?: boolean;
    filePath?: string | null;
    fileLines?: string | null;
    projectPath?: string;
    onClose?: () => void;
    readFileFn?: (
      projectPath: string,
      filePath: string,
    ) => Promise<ProjectFileContent>;
    openInVscodeFn?: (
      projectPath: string,
      filePath: string,
    ) => Promise<unknown>;
    revealInFinderFn?: (
      projectPath: string,
      filePath: string,
    ) => Promise<unknown>;
    checkVscodeAvailableFn?: () => Promise<boolean>;
  }

  let {
    open = false,
    filePath = null,
    fileLines = null,
    projectPath = "",
    onClose = undefined,
    readFileFn = readProjectFile,
    openInVscodeFn = undefined,
    revealInFinderFn = undefined,
    checkVscodeAvailableFn = undefined,
  }: Props = $props();

  let renderedFilePath = $state<string | null>(null);
  let renderedFileLines = $state<string | null>(null);
  let renderedProjectPath = $state("");
  let resolvedRelativePath = $state("");
  let content = $state("");
  let loading = $state(false);
  let loadError = $state("");
  let actionError = $state("");
  let vscodeAvailable = $state(false);
  let openingVscode = $state(false);
  let revealingFinder = $state(false);
  let codeEl = $state<HTMLElement | null>(null);

  let loadToken = 0;
  let vscodeChecked = false;

  let activePath = $derived(resolvedRelativePath || renderedFilePath || "");
  let activeLines = $derived(normalizeFileLineRange(renderedFileLines));
  let combinedError = $derived(loadError || actionError);
  let highlightedHtml = $derived(
    content ? highlightCode(content, { filePath: activePath }) : "",
  );
  let actionsDisabled = $derived(
    loading || Boolean(loadError) || openingVscode || revealingFinder,
  );

  function parseTargetLineRange(
    rawLines: string | null | undefined,
  ): { start: number; end: number } | null {
    const normalized = normalizeFileLineRange(rawLines);
    if (!normalized) return null;
    const match = normalized.match(/^(\d+)(?:-(\d+))?$/);
    if (!match) return null;
    const start = Number(match[1]);
    const end = match[2] ? Number(match[2]) : start;
    if (!Number.isInteger(start) || start <= 0) return null;
    return end >= start ? { start, end } : { start: end, end: start };
  }

  async function ensureVscodeChecked(): Promise<void> {
    if (vscodeChecked) return;
    vscodeChecked = true;
    if (
      typeof checkVscodeAvailableFn !== "function" ||
      typeof openInVscodeFn !== "function"
    ) {
      vscodeAvailable = false;
      return;
    }
    try {
      vscodeAvailable = Boolean(await checkVscodeAvailableFn());
    } catch {
      vscodeAvailable = false;
    }
  }

  $effect(() => {
    const isOpen = Boolean(open);
    const nextFilePath = filePath ? String(filePath) : null;
    const nextFileLines = normalizeFileLineRange(fileLines);
    const nextProjectPath = projectPath ? String(projectPath) : "";

    if (!isOpen || !nextFilePath) {
      loadToken += 1;
      loading = false;
      return;
    }

    const token = ++loadToken;
    renderedFilePath = nextFilePath;
    renderedFileLines = nextFileLines;
    renderedProjectPath = nextProjectPath;
    resolvedRelativePath = nextFilePath;
    content = "";
    loadError = "";
    actionError = "";
    loading = true;

    untrack(() => {
      void ensureVscodeChecked();
      Promise.resolve(readFileFn(nextProjectPath, nextFilePath))
        .then((result) => {
          if (token !== loadToken) return;
          resolvedRelativePath = result?.relative_path || nextFilePath;
          content = String(result?.content ?? "");
          loading = false;
        })
        .catch((err) => {
          if (token !== loadToken) return;
          loadError = err instanceof Error ? err.message : String(err);
          loading = false;
        });
    });
  });

  $effect(() => {
    const el = codeEl;
    const htmlReady = Boolean(highlightedHtml);
    const range = parseTargetLineRange(activeLines);
    if (!el || !htmlReady || loading || loadError) return;

    const lineNodes = el.querySelectorAll(".sh__line");
    let firstHighlighted: Element | null = null;
    lineNodes.forEach((node, idx) => {
      const lineNum = idx + 1;
      const inRange =
        Boolean(range) &&
        range !== null &&
        lineNum >= range.start &&
        lineNum <= range.end;
      node.classList.toggle("file-preview-line--highlighted", inRange);
      if (inRange && !firstHighlighted) {
        firstHighlighted = node;
      }
    });
    if (
      firstHighlighted &&
      "scrollIntoView" in firstHighlighted &&
      typeof (firstHighlighted as Element).scrollIntoView === "function"
    ) {
      (firstHighlighted as Element).scrollIntoView({ block: "center" });
    }
  });

  function handleAfterClose(): void {
    renderedFilePath = null;
    renderedFileLines = null;
    renderedProjectPath = "";
    resolvedRelativePath = "";
    content = "";
    loadError = "";
    actionError = "";
    loading = false;
  }

  async function handleOpenInVscode() {
    if (
      !renderedProjectPath ||
      !activePath ||
      actionsDisabled ||
      typeof openInVscodeFn !== "function"
    ) {
      return;
    }
    actionError = "";
    openingVscode = true;
    try {
      await openInVscodeFn(renderedProjectPath, activePath);
    } catch (err) {
      actionError = err instanceof Error ? err.message : String(err);
    } finally {
      openingVscode = false;
    }
  }

  async function handleRevealInFinder() {
    if (
      !renderedProjectPath ||
      !activePath ||
      actionsDisabled ||
      typeof revealInFinderFn !== "function"
    ) {
      return;
    }
    actionError = "";
    revealingFinder = true;
    try {
      await revealInFinderFn(renderedProjectPath, activePath);
    } catch (err) {
      actionError = err instanceof Error ? err.message : String(err);
    } finally {
      revealingFinder = false;
    }
  }
</script>

<SideDrawer
  open={Boolean(open && filePath)}
  title="File Preview"
  ariaLabel="File preview drawer"
  closeAriaLabel="Close file preview"
  defaultWidthRem={28}
  minWidthRem={20}
  siblingMinWidthRem={18}
  {onClose}
  onAfterClose={handleAfterClose}
  data-testid="issue-spec-file-drawer"
>
  <div
    class="flex shrink-0 items-center justify-between gap-ui-2 border-b border-border-subtle bg-surface-canvas/40 px-ui-4 py-ui-2-5"
  >
    <div class="flex min-w-0 flex-1 items-center gap-ui-1-5">
      <code
        data-testid="file-preview-path"
        title={activePath}
        class="min-w-0 truncate font-ui-mono text-ui-xs text-text-primary"
      >
        {activePath}
      </code>
      {#if activeLines}
        <Badge
          variant={BADGE_VARIANT.ACCENT}
          size={BADGE_SIZE.XS}
          class="shrink-0 font-ui-mono"
          data-testid="file-preview-lines"
        >
          L{activeLines}
        </Badge>
      {/if}
    </div>
    <div class="flex shrink-0 items-center gap-ui-1-5">
      {#if vscodeAvailable && typeof openInVscodeFn === "function"}
        <Button
          variant={BUTTON_VARIANT.SECONDARY}
          size={BUTTON_SIZE.SM}
          onclick={handleOpenInVscode}
          disabled={actionsDisabled}
          aria-label="Open in VS Code"
          title="Open in VS Code"
          data-testid="file-preview-open-vscode"
        >
          <VsCodeIcon class="size-3.5" />
          <span>VS Code</span>
        </Button>
      {/if}
      {#if typeof revealInFinderFn === "function"}
        <Button
          variant={BUTTON_VARIANT.SECONDARY}
          size={BUTTON_SIZE.SM}
          onclick={handleRevealInFinder}
          disabled={actionsDisabled}
          aria-label="Reveal in Finder"
          title="Reveal in Finder"
          data-testid="file-preview-reveal-finder"
        >
          <ExternalLinkIcon class="size-3.5" />
          <span>Finder</span>
        </Button>
      {/if}
    </div>
  </div>

  {#if combinedError}
    <div class="shrink-0 border-b border-border-subtle p-ui-3-5">
      <Alert
        variant={ALERT_VARIANT.DANGER}
        size={ALERT_SIZE.SM}
        data-testid="file-preview-error"
      >
        {combinedError}
      </Alert>
    </div>
  {/if}

  <div class="min-h-0 flex-1 overflow-auto bg-surface-canvas">
    {#if loading}
      <div
        data-testid="file-preview-loading"
        class="p-ui-5 text-ui-xs text-text-muted"
      >
        Loading file...
      </div>
    {:else if !loadError}
      {#if !content}
        <div
          data-testid="file-preview-empty"
          class="p-ui-5 text-ui-xs text-text-muted"
        >
          File is empty.
        </div>
      {:else}
        <!-- eslint-disable svelte/no-at-html-tags -- highlightCode escapes all HTML characters -->
        <pre
          data-testid="file-preview-content"
          class="m-0 p-ui-4 font-ui-mono text-ui-xs/relaxed text-text-secondary select-text"><code
            bind:this={codeEl}>{@html highlightedHtml}</code
          ></pre>
        <!-- eslint-enable svelte/no-at-html-tags -->
      {/if}
    {/if}
  </div>
</SideDrawer>

<style>
  :global(.file-preview-line--highlighted) {
    display: inline-block;
    min-width: 100%;
    background-color: var(--ui-accent-subtle);
    box-shadow: inset 2px 0 0 var(--ui-accent-border);
  }
</style>
