# Layer 3 Performance Baselines & Regression Guardrails

This document records the measured performance baselines, regression thresholds, and runtime diagnostics reference for KlingKrunk (Checkpoints 6–7).

## 1. Environment & Measurement Context

- **Hardware / OS**: Apple M3 Pro (12 cores), 36 GiB RAM, macOS 15.8.3 (`arm64`)
- **Toolchain**: `rustc 1.100.0 (0ef1bc386 2026-11-09)`, Node `v24.18.0`, `pnpm 11.21.0`
- **Cargo Mode**: `--no-default-features` (omits `mistralrs` / `local-llm` for fast verification; Clippy runs across `--all-targets` under both default and `--no-default-features`)
- **Playwright Mode**: Measured in sandboxed Chromium with `PLAYWRIGHT_SANDBOX_STATIC=1` (serving the compiled `dist/` bundle directly via `installSandboxDistRoute`). Unsetting `PLAYWRIGHT_SANDBOX_STATIC` runs the same suites against host `vite preview` on `127.0.0.1:4173`.

## 2. Verification Layer Wall-Clock Budgets

| Script               | Command                                                   |                 Hard Budget |                                    Measured Baseline | Scope & Passing Counts                                                                                                                                                                              | Alert / Regression Threshold                               |
| -------------------- | --------------------------------------------------------- | --------------------------: | ---------------------------------------------------: | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `verify:fast`        | `pnpm run verify:fast`                                    |                   `< 15.0s` |               `13.57s` (`user 37.82s`, `sys 12.00s`) | ESLint (`0` warnings), Prettier, `svelte-check`, Vitest (`36` files / `312` tests), `cargo fmt --check`, `cargo clippy --all-targets`, `cargo test --lib --no-default-features` (`264` tests)       | Fails gate at `>= 15.0s`                                   |
| `verify:integration` | `PLAYWRIGHT_SANDBOX_STATIC=1 pnpm run verify:integration` |                   `< 60.0s` |              `30.94s` (`user 142.36s`, `sys 37.91s`) | `4` Rust integration targets (`18` tests: `db` `0.02s`, `git_worktree` `1.40s`, `mcp_and_poller` `0.03s`, `runtime` `0.34s`), `vite build` (`0.48s`), Playwright Tiers 0–4 (`131` tests in `21.2s`) | Fails gate at `>= 60.0s` or `!= 131` E2E tests             |
| `verify:perf`        | `PLAYWRIGHT_SANDBOX_STATIC=1 pnpm run verify:perf`        | Unbounded (benchmark suite) | `98.79s` (warm incremental build `17.98s` + benches) | Criterion `db_bench` + `parsers_bench`, Vitest micro-benches (`2.20s`), `vite build` (`0.50s`), Playwright `perf.spec.js` (`1.4s`)                                                                  | Investigate any `> 2x` regression on individual benchmarks |

## 3. Rust Criterion Benchmarks (`src-tauri/benches/`)

All Criterion benchmarks run in `bench` (optimized) profile against real SQLite WAL databases and real hermetic Git repositories (`git::enable_hermetic_git_for_process()`).

### 3.1 `db_bench.rs` (2,000 Tasks / 20,000 Steps, File-Backed WAL SQLite)

| Benchmark                                   | Workload / Dataset                                                                                                                               |            Measured Estimate `[low mid high]` |                      Regression Threshold |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------: | ----------------------------------------: |
| `db_queries/list_tasks_2k_tasks_20k_steps`  | 2,000 tasks + 20,000 steps (`EXISTS` subquery using `idx_task_steps_task_id_status`)                                                             |         `3.24 ms` `[3.19 ms 3.24 ms 3.28 ms]` |  `> 6.5 ms` (`2x`) / `> 10 ms` hard alert |
| `db_queries/list_tracked_open_prs_2k_tasks` | 2,000 tasks (400 w/ `pr_url`: 150 open cached, 100 uncached, 100 merged/closed, 50 archived) via `idx_tasks_archived_pr_url`                     | `290.70 µs` `[286.46 µs 290.70 µs 295.88 µs]` |  `> 600 µs` (`~2x`) / `> 2 ms` hard alert |
| `db_queries/list_workflows_for_project`     | Single `LEFT JOIN workflow_steps` query (`8` rich typed steps/workflow) via `idx_workflows_project_id`                                           |     `32.40 µs` `[31.32 µs 32.40 µs 34.02 µs]` | `> 75 µs` (`~2x`) / `> 500 µs` hard alert |
| `db_log_batch/append_10mb_batched_logs`     | `2,560 × 4 KiB` chunks (`10 MiB`) through `StepLogBuffer` (`32 KiB` batching) + `db::append_task_step_logs_batch` (reset `logs = ''` per sample) |             `4.57 s` `[4.31 s 4.57 s 4.83 s]` |                          `> 9.0 s` (`2x`) |

> Note on `append_10mb_batched_logs`: `db::append_task_step_logs_batch` executes `UPDATE task_steps SET logs = logs || ?3`, so appending 10 MiB to a single row across 320 flushes re-copies the growing `TEXT` column (~1.6 GiB cumulative concatenation). Batching via `StepLogBuffer` avoids 2,560 individual commits while keeping each DB transaction bounded.

### 3.2 `parsers_bench.rs` (Git Diff, Transcript Tailing & ADF Conversion)

| Benchmark                                                      | Workload / Dataset                                                                                                                             |            Measured Estimate `[low mid high]` |                      Regression Threshold |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------: | ----------------------------------------: |
| `worktree_diff/capture_worktree_diff`                          | Hermetic Git repo + worktree with 20 modified tracked files, 5 untracked text files (100 lines each), 1 untracked binary file                  |     `52.39 ms` `[49.67 ms 52.39 ms 54.85 ms]` | `> 105 ms` (`2x`) / `> 150 ms` hard alert |
| `transcript_cold/ingest_transcript_large_cold_2k_lines`        | Cold `TranscriptTailer::new(8)` + `read_delta` + `apply_transcript_events` across 2,000 JSONL lines (`Skill`, `Read`, `mcp__*`, `tool_result`) |     `73.00 ms` `[61.29 ms 73.00 ms 93.44 ms]` |                        `> 150 ms` (`~2x`) |
| `transcript_incremental/ingest_transcript_incremental_5_lines` | Pre-primed 2,000-line JSONL file + 5 appended lines via `telemetry::ingest_transcript_file` (byte-offset seek)                                 | `191.71 µs` `[184.52 µs 191.71 µs 199.74 µs]` |  `> 400 µs` (`~2x`) / `> 2 ms` hard alert |
| `adf_parser/extract_adf_text_rich_300_nodes`                   | Recursive ADF-to-Markdown conversion on a ~300-node document (headings, marks, lists, blockquotes, code blocks, mentions, cards)               |     `42.40 µs` `[41.82 µs 42.40 µs 43.18 µs]` | `> 90 µs` (`~2x`) / `> 500 µs` hard alert |

## 4. Frontend Vitest Micro-Benchmarks (`src/lib/shared/utils/*.bench.js`)

Executed via `pnpm exec vitest bench --run` (excluded from `pnpm test` / `verify:fast` via `vitest.config.js` `test.include: ["src/**/*.test.js"]`).

| Benchmark                                | File                                       | Input Size                                            | Throughput (`hz`) |        Mean |       `p99` | Samples | Regression Threshold             |
| ---------------------------------------- | ------------------------------------------ | ----------------------------------------------------- | ----------------: | ----------: | ----------: | ------: | -------------------------------- |
| `parseUnifiedDiff (5,000 lines)`         | `src/lib/shared/utils/diffParser.bench.js` | ~5,000-line multi-file unified diff                   |        `5,198.94` | `0.1949 ms` | `0.3507 ms` | `2,566` | `> 0.50 ms` mean or `< 2,500 hz` |
| `renderMarkdownToHtml (large issue doc)` | `src/lib/shared/utils/markdown.bench.js`   | ~1,350-line Markdown issue (1,354 lines, 50 sections) |          `573.95` | `1.7469 ms` | `2.0440 ms` |   `287` | `> 3.50 ms` mean or `< 280 hz`   |

## 5. Playwright Runtime & Render Budgets (`tests/e2e/perf.spec.js`)

Workload: boot populated task, stream **500 `task-step-log` events** inside a `setTimeout(..., 0)` macrotask via `globalThis.__SF_E2E__.emit`, inspect the Logs drawer (`Perf log line 500`), complete the step, and open the Diff Review drawer for a **2,000-line unified diff** (`Showing 100 of ... diff lines` windowed rendering), flushing `PerformanceObserver.takeRecords()` before `disconnect()`.

| Metric                                                |         Measured Baseline |               Enforced Budget | Regression Threshold                |
| ----------------------------------------------------- | ------------------------: | ----------------------------: | ----------------------------------- |
| Diff Review drawer elements (`querySelectorAll("*")`) |                     `564` |                     `< 2,000` | `>= 2,000` (fails test)             |
| Diff Review drawer DOM nodes (`NodeFilter.SHOW_ALL`)  |                   `1,372` |                     `< 2,000` | `>= 2,000` (fails test)             |
| Document total elements                               |                     `915` |                     `< 3,000` | `>= 3,000` (fails test)             |
| Post-boot `get_git_info` calls                        |                       `0` |                        `<= 1` | `> 1` (fails test)                  |
| Chromium `longtask` entries (`>= 50ms`)               | `0` (`maxLongTaskMs = 0`) |                           `0` | `>= 1` entry `>= 50ms` (fails test) |
| Max `requestAnimationFrame` delta                     |                 `33.4 ms` | `< 100 ms` (`< 50 ms` target) | `>= 100 ms` (fails test)            |
| `pageerror` / `console.error` count                   |                       `0` |                           `0` | `>= 1` (fails test)                 |

## 6. Runtime Mutex-Hold & IPC Latency Diagnostics (`crates/core/src/diagnostics.rs` & `src-tauri/src/diagnostics.rs`)

- **Activation Gate**: `DIAGNOSTICS_ENABLED = cfg!(any(debug_assertions, feature = "profile-diagnostics"))`
  - Active automatically in debug/dev builds and in release builds compiled with `--features profile-diagnostics`.
  - Compiles to a zero-overhead pass-through in plain release builds.
- **`DbState` Mutex-Hold Warning (`> 50ms`)**:
  - Constant: `DB_LOCK_WARN_THRESHOLD = Duration::from_millis(50)`
  - Log format on `stderr`: `[diagnostics][slow-db-lock] site=<site> held_ms=<elapsed_ms> threshold_ms=50`
  - `TimedDbGuard::drop` releases the `MutexGuard<Connection>` before logging or notifying `DiagnosticSink`.
- **IPC Command Latency Warning (`> 250ms`)**:
  - Constant: `IPC_WARN_THRESHOLD = Duration::from_millis(250)`
  - Log format on `stderr`: `[diagnostics][slow-ipc] command=<command> elapsed_ms=<elapsed_ms> threshold_ms=250`
- **Coverage Invariant**: Unit test `diagnostics::tests::all_tauri_commands_and_db_state_locks_are_instrumented` statically verifies all `70` `#[tauri::command]` handlers use `diagnostics::ipc_guard` / `measure_ipc_*` and zero uninstrumented `.0.lock(` calls exist outside `telemetry.rs` and `pr_poller.rs`.

## 7. Running & Updating Baselines

```zsh
# Layer 1 — Static & fast unit gate (< 15s)
pnpm run verify:fast

# Layer 2 — Rust integration + E2E Tiers 0–4 (< 60s)
pnpm run verify:integration
# Sandboxed environment (macOS Seatbelt):
PLAYWRIGHT_SANDBOX_STATIC=1 pnpm run verify:integration

# Layer 3 — Criterion + Vitest benches + Playwright perf guardrail
pnpm run verify:perf
# Sandboxed environment (macOS Seatbelt):
PLAYWRIGHT_SANDBOX_STATIC=1 pnpm run verify:perf

# Verify release diagnostics instrumentation compiles cleanly
cargo check -p klingkrunk-app --no-default-features --features profile-diagnostics
```
