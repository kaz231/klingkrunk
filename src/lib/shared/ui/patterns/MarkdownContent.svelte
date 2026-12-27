<script lang="ts">
  import { renderMarkdownToHtml } from "$lib/shared/utils/markdown.js";
  import type { MentionedFileInput } from "$lib/shared/utils/markdownFileLinks.js";

  interface Props {
    content?: string | null;
    class?: string;
    enableFileLinks?: boolean;
    mentionedFiles?: readonly MentionedFileInput[] | null;
    onFileClick?: ((filePath: string, fileLines?: string) => void) | undefined;
  }

  let {
    content = "",
    class: className = "",
    enableFileLinks = false,
    mentionedFiles = [],
    onFileClick = undefined,
  }: Props = $props();

  let containerEl = $state<HTMLElement | null>(null);
  let fileLinksEnabled = $derived(
    Boolean(enableFileLinks || typeof onFileClick === "function"),
  );
  let html = $derived(
    renderMarkdownToHtml(content, {
      enableFileLinks: fileLinksEnabled,
      mentionedFiles,
    }),
  );

  $effect(() => {
    const el = containerEl;
    if (!el || typeof onFileClick !== "function") return;
    const handleClick = (event: MouseEvent): void => {
      if (event.defaultPrevented || event.button !== 0) return;
      const link =
        event.target instanceof Element
          ? event.target.closest("a[data-file-path]")
          : null;
      if (!link) return;
      const filePath = link.getAttribute("data-file-path");
      if (!filePath) return;
      event.preventDefault();
      const fileLines = link.getAttribute("data-file-lines") || null;
      if (fileLines) {
        onFileClick(filePath, fileLines);
      } else {
        onFileClick(filePath);
      }
    };
    el.addEventListener("click", handleClick);
    return () => {
      el.removeEventListener("click", handleClick);
    };
  });
</script>

<div
  bind:this={containerEl}
  class="text-ui-sm/relaxed markdown-body text-text-secondary {className}"
>
  <!-- eslint-disable-next-line svelte/no-at-html-tags -- renderMarkdownToHtml escapes all HTML and restricts URLs to http/https/mailto and validated relative file links -->
  {@html html}
</div>

<style>
  .markdown-body :global(> *:first-child) {
    margin-top: 0;
  }

  .markdown-body :global(> *:last-child) {
    margin-bottom: 0;
  }

  .markdown-body :global(h1),
  .markdown-body :global(h2),
  .markdown-body :global(h3),
  .markdown-body :global(h4),
  .markdown-body :global(h5),
  .markdown-body :global(h6) {
    margin-top: 1.1em;
    margin-bottom: 0.45em;
    font-weight: 600;
    line-height: 1.35;
    color: var(--ui-text-strong);
  }

  .markdown-body :global(h1) {
    font-size: 1.125rem;
    border-bottom: 1px solid var(--ui-border-default);
    padding-bottom: 0.3rem;
  }

  .markdown-body :global(h2) {
    font-size: 1rem;
    border-bottom: 1px solid var(--ui-border-subtle);
    padding-bottom: 0.25rem;
  }

  .markdown-body :global(h3) {
    font-size: 0.9375rem;
  }

  .markdown-body :global(h4),
  .markdown-body :global(h5),
  .markdown-body :global(h6) {
    font-size: 0.875rem;
    color: var(--ui-text-primary);
  }

  .markdown-body :global(p) {
    margin-top: 0.55em;
    margin-bottom: 0.55em;
    overflow-wrap: anywhere;
  }

  .markdown-body :global(strong) {
    font-weight: 600;
    color: var(--ui-text-primary);
  }

  .markdown-body :global(em) {
    font-style: italic;
  }

  .markdown-body :global(del) {
    color: var(--ui-text-muted);
    text-decoration: line-through;
  }

  .markdown-body :global(a) {
    color: var(--ui-accent-hover);
    text-decoration: underline;
    text-underline-offset: 2px;
    word-break: break-word;
  }

  .markdown-body :global(a:hover) {
    color: var(--sh-property);
  }

  .markdown-body :global(a.md-file-link) {
    cursor: pointer;
  }

  .markdown-body :global(a.md-file-link code) {
    color: inherit;
    border-color: var(--ui-accent-border);
  }

  .markdown-body :global(code) {
    border-radius: 0.25rem;
    background-color: var(--ui-surface-base);
    padding: 0.1rem 0.35rem;
    font-family: var(--ui-font-mono);
    font-size: 0.8em;
    color: var(--ui-text-primary);
    border: 1px solid var(--ui-border-default);
  }

  .markdown-body :global(.md-pre-wrap) {
    margin-top: 0.75em;
    margin-bottom: 0.75em;
    overflow: hidden;
    border-radius: 0.5rem;
    border: 1px solid var(--ui-border-subtle);
    background-color: var(--ui-surface-canvas);
  }

  .markdown-body :global(.md-code-lang) {
    border-bottom: 1px solid var(--ui-border-subtle);
    background-color: var(--ui-surface-base);
    padding: 0.25rem 0.75rem;
    font-family: var(--ui-font-mono);
    font-size: var(--ui-text-caption);
    color: var(--ui-text-muted);
  }

  .markdown-body :global(pre) {
    margin: 0;
    overflow-x: auto;
    padding: 0.75rem;
    font-family: var(--ui-font-mono);
    font-size: var(--ui-text-xs);
    line-height: var(--ui-leading-normal);
    color: var(--ui-text-secondary);
  }

  .markdown-body :global(pre code) {
    border: none;
    background: transparent;
    padding: 0;
    font-size: inherit;
    color: inherit;
  }

  .markdown-body :global(ul),
  .markdown-body :global(ol) {
    margin-top: 0.55em;
    margin-bottom: 0.55em;
    padding-left: 1.35rem;
  }

  .markdown-body :global(ul) {
    list-style-type: disc;
  }

  .markdown-body :global(ol) {
    list-style-type: decimal;
  }

  .markdown-body :global(li) {
    margin-top: 0.25em;
    margin-bottom: 0.25em;
    overflow-wrap: anywhere;
  }

  .markdown-body :global(li.md-task-item) {
    list-style-type: none;
    margin-left: -1.1rem;
    display: flex;
    align-items: flex-start;
    gap: 0.45rem;
  }

  .markdown-body :global(li.md-task-item input[type="checkbox"]) {
    margin-top: 0.3rem;
    accent-color: var(--ui-accent-hover);
  }

  .markdown-body :global(blockquote) {
    margin-top: 0.65em;
    margin-bottom: 0.65em;
    border-left: 3px solid var(--ui-accent-primary);
    background-color: var(--ui-surface-subtle);
    padding: 0.4rem 0.75rem;
    border-radius: 0 0.375rem 0.375rem 0;
    color: var(--ui-text-muted);
  }

  .markdown-body :global(hr) {
    margin-top: 1em;
    margin-bottom: 1em;
    border: 0;
    border-top: 1px solid var(--ui-border-subtle);
  }

  .markdown-body :global(.md-table-wrap) {
    margin-top: 0.75em;
    margin-bottom: 0.75em;
    overflow-x: auto;
    border-radius: 0.5rem;
    border: 1px solid var(--ui-border-subtle);
  }

  .markdown-body :global(table) {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--ui-text-xs);
  }

  .markdown-body :global(th),
  .markdown-body :global(td) {
    border-bottom: 1px solid var(--ui-border-subtle);
    padding: 0.4rem 0.6rem;
    text-align: left;
  }

  .markdown-body :global(th) {
    background-color: var(--ui-surface-base);
    font-weight: 600;
    color: var(--ui-text-primary);
  }

  .markdown-body :global(tr:last-child td) {
    border-bottom: none;
  }
</style>
