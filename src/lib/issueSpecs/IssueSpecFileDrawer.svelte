<script>
  import { untrack } from "svelte";
  import {
    openProjectFileInVscode,
    readProjectFile,
    revealProjectFileInFinder,
  } from "../api/projects.js";
  import { isVscodeAvailable } from "../api/system.js";
  import { highlightCode } from "../syntaxHighlight.js";
  import {
    Alert,
    ALERT_SIZE,
    ALERT_VARIANT,
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    ExternalLinkIcon,
    SideDrawer,
    VsCodeIcon,
  } from "$lib/ui";

  let {
    open = false,
    filePath = null,
    projectPath = "",
    onClose = undefined,
    readFileFn = readProjectFile,
    openInVscodeFn = openProjectFileInVscode,
    revealInFinderFn = revealProjectFileInFinder,
    checkVscodeAvailableFn = isVscodeAvailable,
  } = $props();

  let renderedFilePath = $state(null);
  let renderedProjectPath = $state("");
  let resolvedRelativePath = $state("");
  let content = $state("");
  let loading = $state(false);
  let loadError = $state("");
  let actionError = $state("");
  let vscodeAvailable = $state(false);
  let openingVscode = $state(false);
  let revealingFinder = $state(false);

  let loadToken = 0;
  let vscodeChecked = false;

  let activePath = $derived(resolvedRelativePath || renderedFilePath || "");
  let combinedError = $derived(loadError || actionError);
  let highlightedHtml = $derived(
    content ? highlightCode(content, { filePath: activePath }) : "",
  );
  let actionsDisabled = $derived(
    loading || Boolean(loadError) || openingVscode || revealingFinder,
  );

  async function ensureVscodeChecked() {
    if (vscodeChecked) return;
    vscodeChecked = true;
    try {
      vscodeAvailable = Boolean(await checkVscodeAvailableFn());
    } catch {
      vscodeAvailable = false;
    }
  }

  $effect(() => {
    const isOpen = Boolean(open);
    const nextFilePath = filePath ? String(filePath) : null;
    const nextProjectPath = projectPath ? String(projectPath) : "";

    if (!isOpen || !nextFilePath) {
      loadToken += 1;
      loading = false;
      return;
    }

    const token = ++loadToken;
    renderedFilePath = nextFilePath;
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

  function handleAfterClose() {
    renderedFilePath = null;
    renderedProjectPath = "";
    resolvedRelativePath = "";
    content = "";
    loadError = "";
    actionError = "";
    loading = false;
  }

  async function handleOpenInVscode() {
    if (!renderedProjectPath || !activePath || actionsDisabled) return;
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
    if (!renderedProjectPath || !activePath || actionsDisabled) return;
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
    <code
      data-testid="file-preview-path"
      title={activePath}
      class="min-w-0 flex-1 truncate font-ui-mono text-ui-xs text-text-primary"
    >
      {activePath}
    </code>
    <div class="flex shrink-0 items-center gap-ui-1-5">
      {#if vscodeAvailable}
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
            >{@html highlightedHtml}</code
          ></pre>
        <!-- eslint-enable svelte/no-at-html-tags -->
      {/if}
    {/if}
  </div>
</SideDrawer>
