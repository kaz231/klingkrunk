# AGENTS.md

## Context

Tauri v2 desktop app (KlingKrunk): Svelte 5 + Tailwind CSS v4 + Vite TypeScript-only frontend (`src/`, configured via `tsconfig.json`), Rust edition 2024 Cargo workspace (`crates/core/` Tauri-free core crate + `src-tauri/` Tauri desktop shell) + SQLite backend. Use `pnpm` (never `npm`/`yarn`) and `cargo`.

## Verification Commands

Run scoped checks while iterating; run `verify:fast` before finishing:

- Frontend single test: `pnpm vitest run path/to/file.test.ts`
- Design system / modified-files strict lint (0 ESLint errors or warnings): `pnpm run lint:ui`
- Rust single unit test: `cargo test --workspace --lib --no-default-features <test_name>` (or scope with `-p klingkrunk-core` / `-p klingkrunk-app`)
- Rust single integration suite: `cargo test -p klingkrunk-app --no-default-features --test <suite>`
- Playwright single spec: `pnpm build && pnpm exec playwright test tests/e2e/<file>.spec.js` (prefix `PLAYWRIGHT_SANDBOX_STATIC=1` only if loopback TCP is blocked)
- Fast gate (required before finishing): `pnpm run verify:fast`
- Integration gate (DB, git/worktree, MCP/poller, runtime, E2E): `pnpm run verify:integration`
- Perf gate (Criterion, Vitest bench, Playwright budgets): `pnpm run verify:perf`

Always pass `--no-default-features` to `cargo test`/`cargo bench` unless editing `local-llm` (`mistralrs`), which compiles `candle`/Metal at `opt-level = 3`.

## Architecture & Invariants

- **Frontend IPC & layer boundaries** (see `ARCHITECTURE.md`):
  - **IPC seam**: Route all `@tauri-apps/*` imports (`invoke`, `listen`, dialog/system APIs) exclusively through `src/lib/transport/` and `src/lib/desktop/`. Feature slices (`src/lib/features/<domain>/api.ts`, `subscriptions.ts`) consume `$lib/transport`; never import `@tauri-apps/*` in `src/App.svelte`, `src/lib/app/`, `src/lib/features/`, or `src/lib/shared/` (enforced by ESLint `no-restricted-imports`).
  - **One-way dependencies**: `src/lib/shared/**` must never import from `src/lib/features/**`, `src/lib/desktop/**`, or `src/lib/app/**`; cross-feature and app-shell imports into a feature must go through its public barrel (`$lib/features/<domain>`, i.e., `index.ts`) with no deep imports (enforced by ESLint `no-restricted-imports`).
  - **Capability passing**: Inject desktop/host callbacks (`createDesktopCapabilities()` in `src/lib/desktop/capabilities.ts`) from `src/lib/app/createAppShell.svelte.ts` and `src/App.svelte` into feature stores (`deps`) and components (`$props()`) rather than coupling domain logic directly to Tauri dialogs/system APIs.
- **Frontend design system (`$lib/ui`)**:
  - **Tokens only & no inline styles**: Never use raw hex colors (e.g., `#0f172a`), raw CSS color functions (`rgb()`, `rgba()`, `hsl()`, `oklch()`), raw Tailwind palette colors (e.g., `bg-slate-900`, `text-sky-400`), hardcoded arbitrary values (e.g., `text-[11px]`, `px-[10px]`), or inline styles (`style="..."`, `style:*`) in new or modified frontend files outside `src/lib/shared/ui/tokens/`. Always use the shared CSS custom properties and Tailwind v4 `@theme` tokens defined under `src/lib/shared/ui/tokens/` (enforced via `eslint-plugin-better-tailwindcss` and `svelte/no-inline-styles` warnings with 0 errors/warnings required on modified/new files by `pnpm run lint:ui` and `verify:fast`).
  - **Check `src/lib/shared/ui` first (no ad-hoc inline primitives)**: Before writing a basic UI component or pattern inline in a feature component (e.g., buttons, badges, alerts, menus, inputs, modals) or creating a new reusable one, check `src/lib/shared/ui/components/` and `src/lib/shared/ui/patterns/` (imported via `$lib/ui`). Reuse an existing primitive, extend it with a variant/prop if needed, or add a new shared primitive under `src/lib/shared/ui` rather than duplicating UI controls inline or under `src/lib/`.
- **Frontend state, subscriptions & reactivity**: Keep `.svelte` components under ~500 LOC and place shared state in Svelte 5 `.svelte.ts` stores under each owning feature slice (canonical: `src/lib/features/tasks/state/tasksStore.svelte.ts`), wired together in `src/lib/app/appStores.svelte.ts`. Return idempotent `dispose`/`unsubscribe` cleanups from store `init()` and component `onMount`/`onDestroy`, use `subscribeWithReady` when listener readiness must precede a command (e.g., PTY spawn/attach), guard async continuations with `disposed`/epoch checks, and wrap non-triggering cache reads inside `$effect` with `untrack()` so streaming log events do not re-trigger IPC calls.
- **Backend architecture & boundaries (Cargo workspace: `crates/core/` + `src-tauri/`)**:
  - **Core crate (`crates/core/src/`)**: Tauri-free `klingkrunk-core` library crate owning shared infrastructure (`backoff`, `cli`, `db`, `diagnostics`, `exit_envelope`, `http`, `local_ipc`, `logging`, `os`, `paths`, `process_registry`, `text`, `workflow_runner`, `test_support`) and `domains`. `crates/core/src/lib.rs` declares only core modules and `domains` with no legacy `pub use` re-exports.
  - **Core `db/`**: `crates/core/src/db/` contains only `mod.rs`, `state.rs`, and `schema.rs` (connection config, `DbState`, schema & migrations) — never place domain repositories or re-exports in `db/`.
  - **Domain catalogs (`crates/core/src/domains/`)**: Feature logic and table repositories (`*repository.rs`) live in Tauri-free domain catalogs under `crates/core/src/domains/` (`agents`, `connectors` [`atlassian`, `github`, `mcp`, `slack`], `git`, `issues`, `llm`, `orchestrators`, `projects`, `pull_requests`, `settings`, `tasks`, `telemetry`, `terminal`, `workflows`). Keep internal submodules private behind each catalog's `mod.rs` public facade.
  - **App shell (`src-tauri/src/`)**: Thin `klingkrunk-app` desktop shell (`src-tauri/src/lib.rs` declares only `app`, `diagnostics`, `os`, and `pub fn run()` with no legacy `pub use` re-exports). `src-tauri/src/app/` (`adapters/`, `commands/`, `notifications.rs`, `paths.rs`, `tray.rs`, `window_state.rs`) is the only backend layer allowed to import `tauri` or `tauri_plugin_*`, use `AppHandle` / `tauri::State`, or define `#[tauri::command]` handlers; it consumes only `tauri`, `klingkrunk_core`, and desktop `os/` adapters (enforced by automated boundary tests in `src-tauri/src/diagnostics.rs`).
- **Service vs. feature separation (Rust & TS)**: Keep reusable infrastructure/domain services (`domains/agents/runner.rs`, `src/lib/transport/`, `src/lib/desktop/`, `src/lib/shared/`) separate from feature-specific slices (`domains/issues/draft.rs`, `src/lib/features/issue-specs/`). Import across features only via each slice's public `index.ts` barrel.
- **External API & MCP parsing (Rust & TS)**: Parse external MCP/API responses against explicit, versioned schemas mapping only needed fields (e.g., `serde::Deserialize` DTOs for Atlassian MCP v2 in Rust; typed schemas/shape checks in TS). On unexpected payloads, log the raw response and return/throw an error instead of heuristic substring/fallback parsing.
- **Combined structured JSON logging (`logging`)**:
  - **Sink & schema**: All backend and frontend runtime logs write to `<data_dir>/logs/klingkrunk.jsonl` (`crates/core/src/logging.rs`, initialized via `init_file_logger` in `src-tauri/src/app/mod.rs`) as canonical JSONL entries `{ timestamp, level, source, target, message, context }` (`level`: `debug|info|warn|error`, `source`: `backend|frontend`), with `10 MiB` rotation (up to `5` `klingkrunk.<n>.jsonl` files), `14`-day startup retention cleanup, and `stderr` mirroring in debug builds only.
  - **Backend & MCP**: Use `klingkrunk_core::logging::{debug, info, warn, error}` (or `crate::logging::*` inside `klingkrunk-core`) instead of `eprintln!`/`println!` for runtime events and diagnostics. Keep `message` concise and place dynamic fields (`origin_error`, `duration_ms`, `request`, `response`) in `context`. For MCP and external API calls (e.g., `domains/connectors/mcp/client.rs`, `atlassian/jira.rs`), redact known bearer/access tokens with `redact_json_with_secrets` / `redact_known_secret` and log bounded/summarized response metadata rather than full payloads or credentials.
  - **Frontend**: Use `logger` (`debug`, `info`, `warn`, `error`, `log`) from `$lib/transport` (`src/lib/transport/logger.ts`) instead of raw `console.*` in app, feature, and transport modules; never invoke `write_frontend_log` directly outside `src/lib/transport/logger.ts`. Pass caught exceptions as the 4th `error` argument (or `context.origin_error`) so `normalizeLogContext` safely serializes and redacts `origin_error` and `stack_trace`, falling back to `console` when Tauri IPC is unavailable.
  - **Redaction & tests**: Never bypass automatic redaction of sensitive keys (`authorization`, `*_token`, `*_secret`, `*_api_key`, `password`, `cookie`, etc.) or `Bearer`/`Basic`/query-param credentials. Verify structured log behavior in tests using `capture_logs` / `capture_logs_async` (Rust) and `createFrontendLogger` with injected `deps` (Vitest).
- **Prefer existing dependencies & stdlib over hand-rolled parsing**: Before writing manual parsers or utilities (URLs, JSON/schemas, base64, crypto, dates, paths), check `crates/core/Cargo.toml`, `src-tauri/Cargo.toml`, and `package.json` (plus existing codebase helpers) and reuse already-installed crates/libraries (e.g., `url::Url::parse`, `serde`, `URL` in JS) instead of ad-hoc string splitting or regexes.
- **SQLite & locking**: Never hold the `DbState` mutex across filesystem, git subprocess, or network I/O. Wrap multi-statement mutations in transactions (`WAL` and `foreign_keys = ON` are required).
- **Hermetic git**: Use the hermetic git command helper in `crates/core/src/domains/git/command.rs` so tests never read host `~/.gitconfig`.
- **Reuse constants & enums**: Define and reuse constants/enums (both Rust and TS) for identifiers and comparisons, co-located with their owning component or domain module (e.g., `TOAST_TYPE` in `ToastBanner.svelte`, `CODING_AGENT` in `codingAgents.ts`, `CONNECTOR_STATUS` in `src/lib/features/connectors/types.ts`); never mix unrelated constants into one helper or duplicate raw string/number literals.
- **Smart constructors & Newtype / Branded Types (Rust & TS, gradual)**: In new or modified files, avoid inline validation, parsing, or fallback coercions inside larger builders/orchestrators; extract small, well-tested smart constructors instead so complex functions (e.g., `buildCreateTaskPrefillFromGithubIssue`) remain concise. Model validated domain primitives and richer domain types as Newtypes in Rust (`struct Foo(T)` with private inner field and checked `parse`/`try_from` constructor) and TypeScript Branded Types (`type Foo = T & { readonly __brand: "..." }`) in TS, grouping related parsers and constructors on the type/namespace (e.g., `GithubIssue.parseIssueNumber`, `GithubIssue.fromSummary`) for cohesion and testability.
- **Extract & bubble pure transformations & non-UI helpers by scope (Rust & TS)**: Keep orchestration/UI/domain/persistence/transport files (e.g., `src/App.svelte`, `IssueSpecRunner.svelte`, `domains/*/*repository.rs`) focused on their core concern. Extract stateless transformations and non-UI component helpers (formatting, filtering, mapping, toast/label builders, async dispatch helpers — using concise iterator/array pipelines) and place them at the lowest common ancestor of their callers:
  - **Single-module use**: Place in a sibling domain/type module next to the caller (e.g., `domains/issues/text.rs` next to `domains/issues/specs_repository.rs`, `specRunner.ts` next to `IssueSpecRunner.svelte`).
  - **Multi-module use**: When a second module needs an existing transformation, bubble it up to their nearest shared parent (`crates/core/src/text.rs`, `src/lib/shared/utils/issueHosting.ts`) instead of duplicating it or importing across sibling layers.
- **Testing strategy**: Cover new features with Playwright E2E happy-path tests (`tests/e2e/`, using the Page Object Model in `tests/e2e/pages/`); unit-test extracted pure helper/validation modules and cover edge cases and error paths in unit and integration tests.
- **Confirm destructive actions**: Always require explicit user confirmation (such as a confirmation `Dialog`) before executing any destructive action (deleting notes, specs, tasks, projects, connectors, or discarding irreversible state).
- **GitHub Actions pinning**: Always pin GitHub Actions (`uses:`) in `.github/workflows/` to a full 40-character commit SHA with the version or branch ref in a trailing comment (e.g., `actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4.4.0`), never mutable tags or branches, to prevent dependency hijacking.
- **Do not touch**: Never hand-edit generated files under `src-tauri/gen/` or commit credentials/tokens.

## Parallel Worktrees

To run concurrent dev instances without port or DB collisions, use `pnpm tauri dev` (wraps `scripts/tauri.mjs`) with distinct `VITE_PORT`, `VITE_HMR_PORT`, `KLINGKRUNK_DATA_DIR`, `KLINGKRUNK_HOME_DIR`, and `KLINGKRUNK_SLACK_PORT`.

## Task-Specific Docs (Read only when relevant)

- Frontend feature-sliced architecture, transport seam, and lifecycle rules: `ARCHITECTURE.md`
- Performance baselines & regression thresholds: `docs/perf-baselines.md`
- Playwright Tauri IPC mock & fixtures: `tests/e2e/helpers/tauriMock.js`, `tests/e2e/helpers/fixtures.js`

## Stop Conditions

- Stop and ask before modifying SQLite schema migrations (`crates/core/src/db/schema.rs`), Tauri capabilities (`src-tauri/capabilities/`), or adding new Rust/npm dependencies.
