<script>
  import { renderMarkdownToHtml } from "./markdown.js";

  let { content = "", class: className = "" } = $props();

  let html = $derived(renderMarkdownToHtml(content));
</script>

<div class="markdown-body text-sm leading-relaxed text-slate-300 {className}">
  <!-- eslint-disable-next-line svelte/no-at-html-tags -- renderMarkdownToHtml escapes all HTML and restricts URLs to http/https/mailto -->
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
    color: #f8fafc;
  }

  .markdown-body :global(h1) {
    font-size: 1.125rem;
    border-bottom: 1px solid rgba(51, 65, 85, 0.7);
    padding-bottom: 0.3rem;
  }

  .markdown-body :global(h2) {
    font-size: 1rem;
    border-bottom: 1px solid rgba(51, 65, 85, 0.5);
    padding-bottom: 0.25rem;
  }

  .markdown-body :global(h3) {
    font-size: 0.9375rem;
  }

  .markdown-body :global(h4),
  .markdown-body :global(h5),
  .markdown-body :global(h6) {
    font-size: 0.875rem;
    color: #e2e8f0;
  }

  .markdown-body :global(p) {
    margin-top: 0.55em;
    margin-bottom: 0.55em;
    overflow-wrap: anywhere;
  }

  .markdown-body :global(strong) {
    font-weight: 600;
    color: #f1f5f9;
  }

  .markdown-body :global(em) {
    font-style: italic;
  }

  .markdown-body :global(del) {
    color: #94a3b8;
    text-decoration: line-through;
  }

  .markdown-body :global(a) {
    color: #38bdf8;
    text-decoration: underline;
    text-underline-offset: 2px;
    word-break: break-word;
  }

  .markdown-body :global(a:hover) {
    color: #7dd3fc;
  }

  .markdown-body :global(code) {
    border-radius: 0.25rem;
    background-color: rgba(15, 23, 42, 0.9);
    padding: 0.1rem 0.35rem;
    font-family:
      ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 0.8em;
    color: #e2e8f0;
    border: 1px solid rgba(51, 65, 85, 0.7);
  }

  .markdown-body :global(.md-pre-wrap) {
    margin-top: 0.75em;
    margin-bottom: 0.75em;
    overflow: hidden;
    border-radius: 0.5rem;
    border: 1px solid #1e293b;
    background-color: rgba(2, 6, 23, 0.85);
  }

  .markdown-body :global(.md-code-lang) {
    border-bottom: 1px solid #1e293b;
    background-color: rgba(15, 23, 42, 0.8);
    padding: 0.25rem 0.75rem;
    font-family:
      ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 0.6875rem;
    color: #94a3b8;
  }

  .markdown-body :global(pre) {
    margin: 0;
    overflow-x: auto;
    padding: 0.75rem;
    font-family:
      ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 0.75rem;
    line-height: 1.5;
    color: #cbd5e1;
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
    accent-color: #38bdf8;
  }

  .markdown-body :global(blockquote) {
    margin-top: 0.65em;
    margin-bottom: 0.65em;
    border-left: 3px solid #0284c7;
    background-color: rgba(15, 23, 42, 0.5);
    padding: 0.4rem 0.75rem;
    border-radius: 0 0.375rem 0.375rem 0;
    color: #94a3b8;
  }

  .markdown-body :global(hr) {
    margin-top: 1em;
    margin-bottom: 1em;
    border: 0;
    border-top: 1px solid #1e293b;
  }

  .markdown-body :global(.md-table-wrap) {
    margin-top: 0.75em;
    margin-bottom: 0.75em;
    overflow-x: auto;
    border-radius: 0.5rem;
    border: 1px solid #1e293b;
  }

  .markdown-body :global(table) {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.75rem;
  }

  .markdown-body :global(th),
  .markdown-body :global(td) {
    border-bottom: 1px solid #1e293b;
    padding: 0.4rem 0.6rem;
    text-align: left;
  }

  .markdown-body :global(th) {
    background-color: rgba(15, 23, 42, 0.85);
    font-weight: 600;
    color: #e2e8f0;
  }

  .markdown-body :global(tr:last-child td) {
    border-bottom: none;
  }
</style>
