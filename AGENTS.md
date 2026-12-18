# AGENTS.md

## Context

Tauri v2 desktop app (KlingKrunk): Svelte 5 + Tailwind CSS v4 + Vite frontend (`src/`), Rust edition 2024 + SQLite backend (`src-tauri/`). Use `pnpm` (never `npm`/`yarn`) and `cargo`.

## Verification Commands

Run scoped checks while iterating; run `verify:fast` before finishing:

- Frontend single test: `pnpm vitest run path/to/file.test.js`
- Design system / modified-files strict lint (0 ESLint errors or warnings): `pnpm run lint:ui`
- Rust single unit test: `cargo test --manifest-path src-tauri/Cargo.toml --lib --no-default-features <test_name>`
- Rust single integration suite: `cargo test --manifest-path src-tauri/Cargo.toml --no-default-features --test <suite>`
- Playwright single spec: `pnpm build && pnpm exec playwright test tests/e2e/<file>.spec.js` (prefix `PLAYWRIGHT_SANDBOX_STATIC=1` only if loopback TCP is blocked)
- Fast gate (required before finishing): `pnpm run verify:fast`
- Integration gate (DB, git/worktree, MCP/poller, runtime, E2E): `pnpm run verify:integration`
- Perf gate (Criterion, Vitest bench, Playwright budgets): `pnpm run verify:perf`

Always pass `--no-default-features` to `cargo test`/`cargo bench` unless editing `local-llm` (`mistralrs`), which compiles `candle`/Metal at `opt-level = 3`.

## Architecture & Invariants

- **Frontend IPC boundary**: Route all `@tauri-apps/` `invoke`/`listen` calls through `src/lib/api/` (canonical: `src/lib/api/events.js`). Never import `@tauri-apps/` directly in components or stores.
- **Frontend design system (`$lib/ui`)**:
  - **Tokens only & no inline styles**: Never use raw hex colors (e.g., `#0f172a`), raw CSS color functions (`rgb()`, `rgba()`, `hsl()`, `oklch()`), raw Tailwind palette colors (e.g., `bg-slate-900`, `text-sky-400`), hardcoded arbitrary values (e.g., `text-[11px]`, `px-[10px]`), or inline styles (`style="..."`, `style:*`) in new or modified frontend files outside `src/lib/ui/tokens/`. Always use the shared CSS custom properties and Tailwind v4 `@theme` tokens defined under `src/lib/ui/tokens/` (enforced via `eslint-plugin-better-tailwindcss` and `svelte/no-inline-styles` warnings with 0 errors/warnings required on modified/new files by `pnpm run lint:ui` and `verify:fast`).
  - **Check `src/lib/ui` first (no ad-hoc inline primitives)**: Before writing a basic UI component or pattern inline in a feature component (e.g., buttons, badges, alerts, menus, inputs, modals) or creating a new reusable one, check `src/lib/ui/components/` and `src/lib/ui/patterns/` (imported via `$lib/ui`). Reuse an existing primitive, extend it with a variant/prop if needed, or add a new shared primitive under `src/lib/ui` rather than duplicating UI controls inline or under `src/lib/`.
- **Frontend state & reactivity**: Keep `.svelte` components under ~500 LOC and place shared state in Svelte 5 `.svelte.js` stores (canonical: `src/lib/stores/tasksStore.svelte.js`). Wrap non-triggering cache reads inside `$effect` with `untrack()` so streaming log events do not re-trigger IPC calls.
- **Backend domain boundary**: Keep all backend modules outside `src-tauri/src/app/` (including `lib.rs`, `atlassian_mcp.rs`, `github_mcp.rs`, `slack_mcp.rs`, `db/`, `workflow_runner/`, `ai_agent.rs`, `issue_draft.rs`, `mcp/`, `paths.rs`, `http.rs`, `pr_poller.rs`, `telemetry.rs`, `terminal.rs`, and `llm.rs`) free of `&tauri::AppHandle`, `tauri::State`, and `#[tauri::command]`. Place Tauri shell & wiring in `src-tauri/src/app/` (`src-tauri/src/app/adapters/`) and command entrypoints in `src-tauri/src/app/commands/` (or `src-tauri/src/app/adapters/` for adapter-owned commands).
- **Service vs. feature separation (Rust & JS)**: Keep reusable infrastructure/domain services (`ai_agent.rs`, `src/lib/api/`, shared domain modules) separate from feature-specific modules (`issue_draft.rs`, `src/lib/issueSpecs/`).
- **External API & MCP parsing (Rust & JS)**: Parse external MCP/API responses against explicit, versioned schemas mapping only needed fields (e.g., `serde::Deserialize` DTOs for Atlassian MCP v2 in Rust; typed JSDoc/shape checks in JS). On unexpected payloads, log the raw response and return/throw an error instead of heuristic substring/fallback parsing.
- **Prefer existing dependencies & stdlib over hand-rolled parsing**: Before writing manual parsers or utilities (URLs, JSON/schemas, base64, crypto, dates, paths), check `src-tauri/Cargo.toml` and `package.json` (plus existing codebase helpers) and reuse already-installed crates/libraries (e.g., `url::Url::parse`, `serde`, `URL` in JS) instead of ad-hoc string splitting or regexes.
- **SQLite & locking**: Never hold the `DbState` mutex across filesystem, git subprocess, or network I/O. Wrap multi-statement mutations in transactions (`WAL` and `foreign_keys = ON` are required).
- **Hermetic git**: Use the hermetic git command helper in `src-tauri/src/git.rs` so tests never read host `~/.gitconfig`.
- **Reuse constants & enums**: Define and reuse constants/enums (both Rust and JS) for identifiers and comparisons, co-located with their owning component or domain module (e.g., `TOAST_TYPE` in `ToastBanner.svelte`, `CODING_AGENT` in `codingAgents.js`, `CONNECTOR_STATUS` in `connectors.js`); never mix unrelated constants into one helper or duplicate raw string/number literals.
- **Smart constructors & Newtype / Branded Types (Rust & JS, gradual)**: In new or modified files, avoid inline validation, parsing, or fallback coercions inside larger builders/orchestrators; extract small, well-tested smart constructors instead so complex functions (e.g., `buildCreateTaskPrefillFromGithubIssue`) remain concise. Model validated domain primitives and richer domain types as Newtypes in Rust (`struct Foo(T)` with private inner field and checked `parse`/`try_from` constructor) and JSDoc Branded Types (`// @ts-check` `@typedef {T & { readonly __brand: "..." }}`) in JS, grouping related parsers and constructors on the type/namespace (e.g., `GithubIssue.parseIssueNumber`, `GithubIssue.fromSummary`) for cohesion and testability.
- **Extract & bubble pure transformations & non-UI helpers by scope (Rust & JS)**: Keep orchestration/UI/domain/persistence/transport files (e.g., `src/App.svelte`, `IssueSpecRunner.svelte`, `db/*.rs`) focused on their core concern. Extract stateless transformations and non-UI component helpers (formatting, filtering, mapping, toast/label builders, async dispatch helpers — using concise iterator/array pipelines) and place them at the lowest common ancestor of their callers:
  - **Single-module use**: Place in a sibling domain/type module next to the caller (e.g., `db/text.rs` next to `db/issue_specs.rs`, `specRunner.js` next to `IssueSpecRunner.svelte`).
  - **Multi-module use**: When a second module needs an existing transformation, bubble it up to their nearest shared parent (`src-tauri/src/text.rs`, `src/lib/issueHosting.js`) instead of duplicating it or importing across sibling layers.
- **Testing strategy**: Cover new features with Playwright E2E happy-path tests (`tests/e2e/`, using the Page Object Model in `tests/e2e/pages/`); unit-test extracted pure helper/validation modules and cover edge cases and error paths in unit and integration tests.
- **Do not touch**: Never hand-edit generated files under `src-tauri/gen/` or commit credentials/tokens.

## Parallel Worktrees

To run concurrent dev instances without port or DB collisions, use `pnpm tauri dev` (wraps `scripts/tauri.mjs`) with distinct `VITE_PORT`, `VITE_HMR_PORT`, `KLINGKRUNK_DATA_DIR`, `KLINGKRUNK_HOME_DIR`, and `KLINGKRUNK_SLACK_PORT`.

## Task-Specific Docs (Read only when relevant)

- Performance baselines & regression thresholds: `docs/perf-baselines.md`
- Playwright Tauri IPC mock & fixtures: `tests/e2e/helpers/tauriMock.js`, `tests/e2e/helpers/fixtures.js`

## Stop Conditions

- Stop and ask before modifying SQLite schema migrations (`src-tauri/src/db/schema.rs`), Tauri capabilities (`src-tauri/capabilities/`), or adding new Rust/npm dependencies.
