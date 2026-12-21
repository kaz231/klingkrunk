# KlingKrunk

Desktop orchestrator for AI-assisted software development built with **Tauri v2**, **Rust**, and **Svelte 5**. Turn Jira or GitHub issues into isolated Git worktrees, run automated multi-step coding-agent workflows with live logs and diff review, interact via an embedded terminal, and track pull requests through CI and merge.

## Features

- **Issue-to-Worktree Automation**: Connect Jira (Atlassian MCP OAuth 2.1) and GitHub (Device Flow + MCP) to search issues and spin up isolated Git worktrees with templated or AI-generated branch names.
- **Multi-Step Project Workflows**: Define reusable per-project workflows combining shell scripts, JS package installs/scripts, coding agents (e.g. Claude Code), GitHub MCP calls, commit & push, PR creation (with PR template support), and Slack notifications.
- **Live Timeline, Logs & Diff Review**: Stream step output in real time, inspect agent telemetry (cost, tokens, tool calls, skills), review unified diffs in the slide-over drawer, and retry failed steps or resume agent sessions.
- **Integrated Terminal**: Full PTY terminal (`portable-pty` + `xterm.js`) scoped to each task's worktree.
- **PR & CI Polling + Notifications**: Background GitHub PR poller with conditional ETags, rate-limit backoff, CI/review aggregation, squash-merge support, Slack MCP notifications, and native macOS notifications.
- **Optional Local LLM**: On-device GGUF inference via `mistralrs` (Metal-accelerated on macOS) for branch naming and commit summaries, with model download/verification and usage logging.

## Tech Stack

- **Frontend**: Svelte 5 (runes), Tailwind CSS v4, Vite, xterm.js (`pnpm`)
- **Backend**: Rust (edition 2024), Tauri v2, SQLite (`rusqlite`, WAL mode), `portable-pty`, `reqwest`, `tokio`, `mistralrs` (optional `local-llm` feature)
- **Testing & QA**: Vitest + `@testing-library/svelte`, ESLint, Prettier, `svelte-check`, Playwright E2E, Rust unit/integration suites, Criterion benchmarks

## Prerequisites

- **Node.js** 22+ and **pnpm** (do not use `npm` or `yarn`)
- **Rust** toolchain (`cargo`, `rustfmt`, `clippy`)
- **Git** CLI
- Platform prerequisites for [Tauri v2](https://v2.tauri.app/start/prerequisites/) (Xcode Command Line Tools on macOS)

## Getting Started

```zsh
# Install frontend dependencies
pnpm install

# Run the desktop app in development mode
pnpm tauri dev

# Build a production bundle
pnpm tauri build
```

## MCP Server (macOS)

macOS app bundles include the `klingkrunk-mcp` stdio server at:

```text
/Applications/KlingKrunk.app/Contents/MacOS/klingkrunk-mcp
```

See [docs/mcp-server.md](docs/mcp-server.md) for client setup instructions (Claude Desktop, Claude Code, Cursor, VS Code, Codex), CLI options (`--data-dir`, `KLINGKRUNK_DATA_DIR`), available tools, and troubleshooting.

## Parallel Development with Git Worktrees

To run multiple dev instances simultaneously from different Git worktrees without port or SQLite collisions, pass distinct environment overrides to `pnpm tauri dev` (handled by `scripts/tauri.mjs` and `vite.config.js`):

```zsh
VITE_PORT=1430 \
VITE_HMR_PORT=1431 \
KLINGKRUNK_DATA_DIR=/tmp/kk-wt1-data \
KLINGKRUNK_HOME_DIR=/tmp/kk-wt1-home \
KLINGKRUNK_SLACK_PORT=48922 \
pnpm tauri dev
```

For fast Rust compilation during tests and benchmarks, pass `--no-default-features` to skip compiling `mistralrs` / `candle` (which builds at `opt-level = 3`):

```zsh
cargo test --manifest-path src-tauri/Cargo.toml --lib --no-default-features
```

## Verification & Testing

The repository uses a three-layer verification setup:

```zsh
# Layer 1 — Fast gate (< 15s): ESLint, Prettier, svelte-check, Vitest, rustfmt, Clippy, Rust unit tests
pnpm run verify:fast

# Layer 2 — Integration gate (< 60s): SQLite migrations, Git/Worktree, mock-HTTP MCP/PR poller, runtime/PTY, Playwright E2E
pnpm run verify:integration

# Layer 3 — Performance guardrails: Criterion benches, Vitest micro-benches, Playwright DOM/frame budgets
pnpm run verify:perf
```

Performance baselines and regression thresholds are documented in [docs/perf-baselines.md](docs/perf-baselines.md).

## Architecture Overview

- **Frontend (`src/`)**: All `@tauri-apps/` IPC calls and event subscriptions live behind `src/lib/api/`. Shared reactive state lives in Svelte 5 `.svelte.js` stores (`src/lib/stores/`), keeping `.svelte` views focused and unit-testable.
- **Backend (`src-tauri/src/`)**: Domain and service modules (`db/`, `workflow_runner/`, `mcp_client.rs`, `oauth_callback.rs`, `pr_poller.rs`, `telemetry.rs`, `terminal.rs`, `llm.rs`) are decoupled from Tauri via trait boundaries; Tauri wiring lives in `tauri_adapters.rs` and command entrypoints in `lib.rs`.
- **Storage**: Local SQLite database (`klingkrunk.db`, automatically migrated from legacy `softwarefactory.db` if present) configured with `WAL`, `busy_timeout`, and `foreign_keys = ON`.
