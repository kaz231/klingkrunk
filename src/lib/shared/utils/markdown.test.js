import { describe, it, expect } from "vitest";
import { renderMarkdownToHtml, renderInlineMarkdown } from "./markdown.js";

describe("markdown", () => {
  it("escapes raw HTML to prevent XSS", () => {
    const html = renderMarkdownToHtml(
      '<script>alert("xss")</script>\n\nHello <img src=x onerror=alert(1)>',
    );
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("&lt;img");
  });

  it("rejects unsafe link protocols", () => {
    const jsLink = renderInlineMarkdown("[click](javascript:alert(1))");
    expect(jsLink).not.toContain("<a ");
    expect(jsLink).toContain("[click](javascript:alert(1))");

    const httpsLink = renderInlineMarkdown(
      "[docs](https://example.com/path?a=1&b=2)",
    );
    expect(httpsLink).toContain(
      '<a href="https://example.com/path?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">docs</a>',
    );
  });

  it("does not italicize snake_case identifiers", () => {
    const html = renderInlineMarkdown(
      "Use `jira_description` and some_other_var in RightSidebar",
    );
    expect(html).toContain("<code>jira_description</code>");
    expect(html).toContain("some_other_var");
    expect(html).not.toContain("<em>");
  });

  it("renders headings, lists, blockquotes, code blocks, tables, and hr", () => {
    const md = [
      "## Summary",
      "",
      "This is **bold**, *italic*, and ~~old~~.",
      "",
      "- Item one",
      "- [x] Done task",
      "- [ ] Open task",
      "",
      "1. First",
      "2. Second",
      "",
      "> Important note",
      "",
      "```js",
      "const x = a < b;",
      "```",
      "",
      "| Col A | Col B |",
      "| --- | --- |",
      "| 1 | 2 |",
      "",
      "---",
    ].join("\n");

    const html = renderMarkdownToHtml(md);
    expect(html).toContain("<h2>Summary</h2>");
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("<em>italic</em>");
    expect(html).toContain("<del>old</del>");
    expect(html).toContain("<li>Item one</li>");
    expect(html).toContain('<input type="checkbox" disabled checked />');
    expect(html).toContain('<input type="checkbox" disabled />');
    expect(html).toContain("<ol><li>First</li><li>Second</li></ol>");
    expect(html).toContain("<blockquote><p>Important note</p></blockquote>");
    expect(html).toContain('<div class="md-code-lang">js</div>');
    expect(html).toContain("sh__token--keyword");
    expect(html).toContain("&lt;");
    expect(html).toContain(
      "<table><thead><tr><th>Col A</th><th>Col B</th></tr></thead>",
    );
    expect(html).toContain("<hr />");
  });

  it("renders horizontal rule immediately after a paragraph without blank line", () => {
    const md = ["First paragraph", "---", "Second paragraph"].join("\n");
    const html = renderMarkdownToHtml(md);
    expect(html).toContain(
      "<p>First paragraph</p>\n<hr />\n<p>Second paragraph</p>",
    );
  });

  it("handles fenced info strings, 4-tilde fences, and empty headings without hanging or XSS", () => {
    const attrFence = renderMarkdownToHtml('```ts title="app.ts"\nx\n```');
    expect(attrFence).toContain('<div class="md-code-lang">ts</div>');
    expect(attrFence).toContain('<pre data-lang="ts"><code>');
    expect(attrFence).toContain("sh__line");
    expect(attrFence).toContain(">x</span>");

    const xssFence = renderMarkdownToHtml(
      '```js" onclick="alert(1)\n<script>alert(1)</script>\n```',
    );
    expect(xssFence).not.toContain("onclick");
    expect(xssFence).not.toContain("<script>");
    expect(xssFence).toContain("&lt;");
    expect(xssFence).toContain("script");
    expect(xssFence).toContain("&gt;");

    const unclosedXssFence = renderMarkdownToHtml('```js" onclick="alert(1)');
    expect(unclosedXssFence).not.toContain("onclick");

    const tilde4 = renderMarkdownToHtml("~~~~\nx\n~~~~");
    expect(tilde4).toContain("<pre><code>");
    expect(tilde4).toContain("sh__line");
    expect(tilde4).toContain(">x</span>");

    const emptyHeading = renderMarkdownToHtml("# ");
    expect(emptyHeading).toBe("<p># </p>");

    const inlineBackticks = renderMarkdownToHtml("```inline```");
    expect(inlineBackticks).toBe("<p>`<code>inline</code>`</p>");

    const paraThenFence = renderMarkdownToHtml(
      'Before\n```ts title="app.ts"\nx\n```',
    );
    expect(paraThenFence).toContain("<p>Before</p>\n<div");
    expect(paraThenFence).toContain('<pre data-lang="ts"><code>');
    expect(paraThenFence).toContain(">x</span>");
  });

  it("blocks vbscript, data, mixed-case, and whitespace-obfuscated unsafe URLs and escapes attributes", () => {
    for (const bad of [
      "[a](vbscript:msgbox(1))",
      "[a](data:text/html,<script>alert(1)</script>)",
      "[a](JAVASCRIPT:alert(1))",
      "[a](  javascript:alert(1)  )",
      "[a](java\tscript:alert(1))",
      "[a](/relative/path)",
    ]) {
      const out = renderInlineMarkdown(bad);
      expect(out).not.toContain("<a ");
    }

    const attrBreakout = renderInlineMarkdown(
      '[x](https://example.com/a"onclick="alert(1))',
    );
    expect(attrBreakout).toContain(
      'href="https://example.com/a&quot;onclick=&quot;alert(1)"',
    );
    expect(attrBreakout).not.toContain('"onclick="');

    const mailto = renderInlineMarkdown("[email](mailto:user@example.com)");
    expect(mailto).toContain(
      '<a href="mailto:user@example.com" target="_blank" rel="noopener noreferrer">email</a>',
    );
  });

  it("handles NUL bytes and forged PUA sentinel strings safely without collision", () => {
    const withNul = renderInlineMarkdown(
      "before\x00`code\x00here`\x00[site](https://example.com)",
    );
    expect(withNul).toContain("<code>code\x00here</code>");
    expect(withNul).toContain('<a href="https://example.com"');

    const forged = renderInlineMarkdown(
      "Literal \uE000MD:0\uE001 and `real` and \uE000MDX:0\uE001",
    );
    expect(forged).toContain("Literal \uE000MD:0\uE001");
    expect(forged).toContain("<code>real</code>");
    expect(forged).toContain("\uE000MDX:0\uE001");
  });

  it("renders nested emphasis and inline code inside link labels", () => {
    const boldItalic = renderInlineMarkdown(
      "[**bold** and *italic* and ~~del~~](https://example.com)",
    );
    expect(boldItalic).toBe(
      '<a href="https://example.com" target="_blank" rel="noopener noreferrer"><strong>bold</strong> and <em>italic</em> and <del>del</del></a>',
    );

    const triple = renderInlineMarkdown("[***all***](https://example.com)");
    expect(triple).toBe(
      '<a href="https://example.com" target="_blank" rel="noopener noreferrer"><strong><em>all</em></strong></a>',
    );

    const codeInLabel = renderInlineMarkdown(
      "[`my_fn()` and **bold**](https://example.com)",
    );
    expect(codeInLabel).toBe(
      '<a href="https://example.com" target="_blank" rel="noopener noreferrer"><code>my_fn()</code> and <strong>bold</strong></a>',
    );
    expect(codeInLabel).not.toContain("\uE000");
  });

  it("preserves balanced parentheses in Markdown links and bare URLs", () => {
    const mdLink = renderInlineMarkdown(
      "[wiki](https://en.wikipedia.org/wiki/Foo_(bar))",
    );
    expect(mdLink).toBe(
      '<a href="https://en.wikipedia.org/wiki/Foo_(bar)" target="_blank" rel="noopener noreferrer">wiki</a>',
    );

    const bare = renderInlineMarkdown(
      "See https://en.wikipedia.org/wiki/Foo_(bar).",
    );
    expect(bare).toBe(
      'See <a href="https://en.wikipedia.org/wiki/Foo_(bar)" target="_blank" rel="noopener noreferrer">https://en.wikipedia.org/wiki/Foo_(bar)</a>.',
    );

    const wrapped = renderInlineMarkdown(
      "(https://en.wikipedia.org/wiki/Foo_(bar))",
    );
    expect(wrapped).toBe(
      '(<a href="https://en.wikipedia.org/wiki/Foo_(bar)" target="_blank" rel="noopener noreferrer">https://en.wikipedia.org/wiki/Foo_(bar)</a>)',
    );
  });

  it("preserves snake_case edge cases while allowing standalone _italic_ and __bold__", () => {
    const html = renderInlineMarkdown(
      "a_b_c FOO_BAR trailing_ _leading a__b__c _emph_ __strong__",
    );
    expect(html).toContain("a_b_c FOO_BAR trailing_ _leading a__b__c");
    expect(html).toContain("<em>emph</em>");
    expect(html).toContain("<strong>strong</strong>");
  });

  it("handles ragged tables, header-only tables, and 1-column pipe tables", () => {
    const ragged = renderMarkdownToHtml(
      [
        "| A | B | C |",
        "| --- | --- | --- |",
        "| 1 |",
        "| x | y | z | extra |",
      ].join("\n"),
    );
    expect(ragged).toContain("<tr><td>1</td><td></td><td></td></tr>");
    expect(ragged).toContain("<tr><td>x</td><td>y</td><td>z</td></tr>");
    expect(ragged).not.toContain("extra");

    const headerOnly = renderMarkdownToHtml("| A | B |\n| --- | --- |");
    expect(headerOnly).toBe(
      '<div class="md-table-wrap"><table><thead><tr><th>A</th><th>B</th></tr></thead></table></div>',
    );

    const oneCol = renderMarkdownToHtml("| Only |\n| --- |\n| val |");
    expect(oneCol).toBe(
      '<div class="md-table-wrap"><table><thead><tr><th>Only</th></tr></thead><tbody><tr><td>val</td></tr></tbody></table></div>',
    );

    const pipeThenHr = renderMarkdownToHtml("a | b\n---");
    expect(pipeThenHr).toBe("<p>a | b</p>\n<hr />");
  });

  it("renders nested blockquotes, empty blockquotes, and blockquotes with lists", () => {
    const nested = renderMarkdownToHtml(
      "> outer\n> > inner\n>> deepest\n> - item",
    );
    expect(nested).toContain(
      "<blockquote><p>outer</p>\n<blockquote><p>inner<br />deepest</p></blockquote>\n<ul><li>item</li></ul></blockquote>",
    );

    const emptyQuote = renderMarkdownToHtml(">");
    expect(emptyQuote).toBe("<blockquote></blockquote>");
  });

  it("handles unclosed and mismatched fences safely without hanging", () => {
    const unclosed = renderMarkdownToHtml(
      "```ts\nconst a = 1 < 2;\n<script>alert(1)</script>",
    );
    expect(unclosed).toContain(
      '<div class="md-pre-wrap"><div class="md-code-lang">ts</div><pre data-lang="ts"><code>',
    );
    expect(unclosed).toContain("sh__token--keyword");
    expect(unclosed).toContain("&lt;");
    expect(unclosed).not.toContain("<script>");

    const mismatched = renderMarkdownToHtml("````\n```\n~~~\n````");
    expect(mismatched).toContain('<div class="md-pre-wrap"><pre><code>');
    const mismatchedEl = document.createElement("div");
    mismatchedEl.innerHTML = mismatched;
    expect(mismatchedEl.querySelector("pre code")?.textContent).toBe(
      "```\n~~~",
    );
  });

  it("handles pathological unclosed bracket sequences without quadratic ReDoS while preserving bracketed code labels", () => {
    const start1 = performance.now();
    const unclosed = renderInlineMarkdown("[a".repeat(40000));
    const elapsed1 = performance.now() - start1;
    expect(elapsed1).toBeLessThan(250);
    expect(unclosed.startsWith("[a[a")).toBe(true);
    expect(unclosed).not.toContain("<a ");

    const start2 = performance.now();
    const withTrigger = renderInlineMarkdown(`${"[a".repeat(40000)}](`);
    const elapsed2 = performance.now() - start2;
    expect(elapsed2).toBeLessThan(250);
    expect(withTrigger.endsWith("](")).toBe(true);
    expect(withTrigger).not.toContain("<a ");

    const codeWithBrackets = renderInlineMarkdown(
      "[`a[0]`](https://example.com)",
    );
    expect(codeWithBrackets).toBe(
      '<a href="https://example.com" target="_blank" rel="noopener noreferrer"><code>a[0]</code></a>',
    );
  });

  it("bounds deeply nested blockquotes without stack overflow and still escapes HTML", () => {
    const deep = renderMarkdownToHtml(`${"> ".repeat(10000)}x`);
    expect(deep).toContain("<blockquote>");
    expect(deep).toContain("x</p>");
    expect(deep).toContain("&gt;");

    const deepXss = renderMarkdownToHtml(
      `${"> ".repeat(100)}<script>alert(1)</script>`,
    );
    expect(deepXss).not.toContain("<script>");
    expect(deepXss).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("syntax-highlights fenced code blocks with sugar-high while preserving text and escaping HTML", () => {
    const html = renderMarkdownToHtml(
      [
        "```rust",
        'let greeting = "hello <world>";',
        "```",
        "",
        "```",
        "const ok = true;",
        "```",
      ].join("\n"),
    );

    const container = document.createElement("div");
    container.innerHTML = html;
    const blocks = container.querySelectorAll("pre code");
    expect(blocks).toHaveLength(2);
    expect(blocks[0].textContent).toBe('let greeting = "hello <world>";');
    expect(blocks[0].querySelector(".sh__token--keyword")?.textContent).toBe(
      "let",
    );
    expect(blocks[0].querySelector(".sh__token--string")?.textContent).toBe(
      '"hello <world>"',
    );
    expect(blocks[1].textContent).toBe("const ok = true;");
    expect(blocks[1].querySelector(".sh__token--keyword")?.textContent).toBe(
      "const",
    );
  });

  it("renders project file links in prose, inline code, and markdown links when enableFileLinks is true while preserving http/https/mailto", () => {
    const md = [
      "Check `src/lib/markdown.js` and ./src/App.svelte, or [runner](src/lib/issueSpecs/IssueSpecRunner.svelte#L12).",
      "Also review package.json, AGENTS.md, and `src-tauri/src/app/commands/system.rs:42`.",
      "External [docs](https://example.com/src/app.js), [mail](mailto:dev@example.com), and bare https://example.org/foo.js stay external.",
      "Ignore Node.js, `jira_description`, `my_fn()`, ../outside.txt, `/etc/passwd`, and [bad](javascript:alert(1)).",
    ].join("\n");

    // Default behavior keeps relative paths as non-links
    const defaultHtml = renderMarkdownToHtml(md);
    const defaultEl = document.createElement("div");
    defaultEl.innerHTML = defaultHtml;
    expect(defaultEl.querySelectorAll("a[data-file-path]")).toHaveLength(0);
    expect(defaultEl.querySelectorAll('a[target="_blank"]')).toHaveLength(3);

    // Enabled file links
    const fileHtml = renderMarkdownToHtml(md, { enableFileLinks: true });
    const container = document.createElement("div");
    container.innerHTML = fileHtml;

    const fileLinks = Array.from(
      container.querySelectorAll("a[data-file-path]"),
    ).map((a) => ({
      path: a.getAttribute("data-file-path"),
      text: a.textContent,
      href: a.getAttribute("href"),
    }));

    expect(fileLinks).toEqual([
      {
        path: "src/lib/markdown.js",
        text: "src/lib/markdown.js",
        href: "#file-src%2Flib%2Fmarkdown.js",
      },
      {
        path: "src/App.svelte",
        text: "./src/App.svelte",
        href: "#file-src%2FApp.svelte",
      },
      {
        path: "src/lib/issueSpecs/IssueSpecRunner.svelte",
        text: "runner",
        href: "#file-src%2Flib%2FissueSpecs%2FIssueSpecRunner.svelte",
      },
      {
        path: "package.json",
        text: "package.json",
        href: "#file-package.json",
      },
      {
        path: "AGENTS.md",
        text: "AGENTS.md",
        href: "#file-AGENTS.md",
      },
      {
        path: "src-tauri/src/app/commands/system.rs",
        text: "src-tauri/src/app/commands/system.rs:42",
        href: "#file-src-tauri%2Fsrc%2Fapp%2Fcommands%2Fsystem.rs",
      },
    ]);

    const externalLinks = Array.from(
      container.querySelectorAll('a[target="_blank"]'),
    ).map((a) => a.getAttribute("href"));
    expect(externalLinks).toEqual([
      "https://example.com/src/app.js",
      "mailto:dev@example.com",
      "https://example.org/foo.js",
    ]);

    expect(container.querySelectorAll("a")).toHaveLength(9);
    expect(container.textContent).toContain("[bad](javascript:alert(1))");
    expect(container.innerHTML).not.toContain("<em>");
  });

  it("does not nest anchors when an inline code span is the label of a file or external link", () => {
    const html = renderInlineMarkdown(
      "See [`app.js`](src/app.js) and [`site`](https://example.com).",
      { enableFileLinks: true },
    );
    const container = document.createElement("div");
    container.innerHTML = html;
    expect(container.querySelectorAll("a")).toHaveLength(2);
    expect(container.querySelectorAll("a a")).toHaveLength(0);
    expect(
      container.querySelector("a[data-file-path='src/app.js'] code")
        ?.textContent,
    ).toBe("app.js");
  });

  it("links bare filenames and attaches optional line metadata from mentionedFiles", () => {
    const html = renderInlineMarkdown(
      "Update `draft.rs` and [the runner](IssueSpecRunner.svelte) or draft.rs:90, while leaving ambiguous mod.rs unlinked unless written as src/a/mod.rs.",
      {
        enableFileLinks: true,
        mentionedFiles: [
          {
            name: "draft.rs",
            path: "src-tauri/src/domains/issues/draft.rs",
            lines: "42-58",
          },
          {
            name: "IssueSpecRunner.svelte",
            path: "src/lib/issueSpecs/IssueSpecRunner.svelte",
            lines: "120",
          },
          { name: "mod.rs", path: "src/a/mod.rs" },
          { name: "mod.rs", path: "src/b/mod.rs" },
        ],
      },
    );
    const container = document.createElement("div");
    container.innerHTML = html;
    const links = Array.from(
      container.querySelectorAll("a[data-file-path]"),
    ).map((a) => ({
      path: a.getAttribute("data-file-path"),
      lines: a.getAttribute("data-file-lines"),
      text: a.textContent,
    }));

    expect(links).toEqual([
      {
        path: "src-tauri/src/domains/issues/draft.rs",
        lines: "42-58",
        text: "draft.rs",
      },
      {
        path: "src/lib/issueSpecs/IssueSpecRunner.svelte",
        lines: "120",
        text: "the runner",
      },
      {
        path: "src-tauri/src/domains/issues/draft.rs",
        lines: "90",
        text: "draft.rs:90",
      },
      {
        path: "src/a/mod.rs",
        lines: null,
        text: "src/a/mod.rs",
      },
    ]);
  });
});
