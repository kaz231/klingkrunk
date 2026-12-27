import { describe, test } from "vitest";
import { renderMarkdownToHtml } from "./markdown.js";

function buildLargeIssueMarkdown(): string {
  const blocks = [
    "# Performance & Reliability Architecture Review",
    "",
    "Tracking issue for **Layer 3** verification guardrails across [KlingKrunk](https://example.com/sf) and `src-tauri/src/`.",
    "",
  ];

  for (let section = 1; section <= 50; section += 1) {
    blocks.push(`## ${section}. Subsystem Audit & Benchmarks`);
    blocks.push("");
    blocks.push(
      `Inspect \`module_${section}.rs\`, verify ***WAL concurrency***, and check https://github.com/acme/klingkrunk/issues/${section} for *regression* notes and ~~deprecated~~ flags.`,
    );
    blocks.push("");
    blocks.push("| Check | Budget | Baseline | Status |");
    blocks.push("| :--- | ---: | ---: | :---: |");
    blocks.push(`| \`list_tasks_${section}\` | < 5ms | 1.2ms | Passing |`);
    blocks.push(`| \`render_diff_${section}\` | < 50ms | 12.4ms | Passing |`);
    blocks.push("");
    blocks.push(`- [x] Validate \`StepLogBuffer\` batching #${section}`);
    blocks.push(`- [ ] Confirm \`get_git_info\` storm guard #${section}`);
    blocks.push(
      `  - Nested detail with [trace link](https://example.com/trace/${section})`,
    );
    blocks.push("");
    blocks.push(`1. Seed 2,000 tasks in WAL SQLite`);
    blocks.push(`2. Stream 500 \`task-step-log\` events`);
    blocks.push("");
    blocks.push(
      `> Note ${section}: Never hold \`DbState\` across filesystem or subprocess I/O.`,
    );
    blocks.push("");
    blocks.push("```rust");
    blocks.push(
      `pub fn verify_section_${section}(conn: &Connection) -> Result<usize, String> {`,
    );
    blocks.push(`    let rows = list_tasks(conn).map_err(|e| e.to_string())?;`);
    blocks.push(`    Ok(rows.len())`);
    blocks.push("}");
    blocks.push("```");
    blocks.push("");
    blocks.push("---");
    blocks.push("");
  }

  return blocks.join("\n");
}

const largeIssueDoc = buildLargeIssueMarkdown();

describe("markdown benchmarks", () => {
  test("renderMarkdownToHtml handles a large issue document (~1,350 lines)", async ({
    bench,
  }) => {
    const render = renderMarkdownToHtml;
    await bench("renderMarkdownToHtml (large issue doc)", () => {
      render(largeIssueDoc);
    }).run({ time: 500, warmupTime: 100 });
  });
});
