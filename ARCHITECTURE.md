# Frontend Architecture

KlingKrunk uses a **feature-sliced frontend architecture** under `src/` built on Svelte 5 (runes), Tailwind CSS v4, and Vite, communicating with the Rust/Tauri v2 backend through an explicit transport seam.

## Directory Layout

```text
src/
├── App.svelte                  # Root layout; binds createAppShell() and renders active views/overlays
├── app.css                     # Tailwind CSS v4 entry and design token import
└── lib/
    ├── app/                    # Composition root: shell controller, store wiring, app chrome
    │   ├── appStores.svelte.ts # Instantiates and wires feature stores + init() lifecycle
    │   ├── createAppShell.svelte.ts # Router, desktop capabilities, modals/drawers, toasts, mountShell()
    │   ├── components/         # Root chrome (TitleBar, Sidebar, StatusFooter, AppOverlays)
    │   └── index.ts
    ├── desktop/                # Desktop host integrations & native capabilities (@tauri-apps/plugin-dialog, OS, shortcuts)
    │   ├── capabilities.ts     # Explicit capability bundle injected from the app shell into features
    │   ├── listeners.ts        # Global external-link interception and shortcut listeners
    │   ├── notifications.ts    # Native notification preferences and test triggers
    │   ├── os.ts               # System/display sleep prevention wrappers
    │   ├── shortcuts.ts        # Shortcut registry, formatting, and listener helpers
    │   ├── system.ts           # Native directory picker, VS Code CLI check, external URL opener
    │   └── index.ts
    ├── transport/              # Platform-agnostic IPC & event seam (only @tauri-apps/api consumer)
    │   ├── tauri.ts            # createTauriTransport() wrapping invoke() and listen()
    │   ├── errors.ts           # Normalized TransportError types and helpers
    │   ├── types.ts            # Transport, TransportEvent, and SubscriptionHandle TypeScript contracts
    │   └── index.ts            # Default transport instance + request / subscribe / subscribeWithReady
    ├── features/               # Self-contained vertical domain slices
    │   └── <domain>/           # approvals, connectors, issue-specs, issues, orchestrators,
    │       │                   # personas, projects, settings, tasks, terminals, workflows
    │       ├── index.ts        # Public barrel (only cross-feature import entrypoint)
    │       ├── api.ts          # Typed command wrappers calling $lib/transport
    │       ├── subscriptions.ts# Typed event listeners calling $lib/transport
    │       ├── types.ts        # Domain constants/enums and TypeScript types
    │       ├── state/          # Svelte 5 *.svelte.ts stores, controllers, and contexts
    │       ├── components/     # Domain-specific Svelte components
    │       └── *.ts            # Pure domain helpers, smart constructors, and co-located tests
    └── shared/                 # Domain-agnostic primitives, state, and utilities (no upward deps)
        ├── ui/                 # Aliased as $lib/ui (tsconfig.json & vite.config.js)
        │   ├── tokens/         # CSS custom properties & @theme tokens (colors, spacing, typography)
        │   ├── components/     # Atomic primitives (Button, Badge, Alert, Switch, Tooltip, icons/)
        │   ├── patterns/       # Reusable multi-part UI (Dialog, SideDrawer, ActionMenu, SearchableSelect, ToastBanner)
        │   └── index.ts
        ├── state/              # App-wide view enum, project nav state, and router context/store
        ├── utils/              # Cross-cutting pure utilities (date, format, markdown, diffParser, codingAgents, issueHosting)
        └── index.ts
```

## One-Way Dependency Flow & ESLint Boundaries

Dependencies flow strictly downward from composition (`App.svelte`, `lib/app/`) through domain slices (`lib/features/<domain>`) and host integrations (`lib/desktop/`) down to `lib/transport/` and `lib/shared/`:

```text
src/App.svelte + src/lib/app/
   │
   ├──▶ src/lib/features/<domain>/index.ts   (public barrel only)
   ├──▶ src/lib/desktop/                     (host capabilities & global listeners)
   │       │
   │       ▼
   ├──▶ src/lib/transport/                   (IPC commands & event subscriptions)
   └──▶ src/lib/shared/                      (tokens, $lib/ui, router, pure utils)
```

`eslint.config.js` enforces these boundaries automatically via `no-restricted-imports`:

1. **Tauri isolation (`@tauri-apps/*`)**: Direct `@tauri-apps/*` imports are permitted **only** in `src/lib/transport/` and `src/lib/desktop/`. Importing `@tauri-apps/*` anywhere else in `src/` (including `App.svelte`, `lib/app/`, `lib/features/`, and `lib/shared/`) is an ESLint error.
2. **Shared layer purity (`src/lib/shared/**`)**: Files under `src/lib/shared/**` **cannot** import from `src/lib/features/**`, `src/lib/desktop/**`, or `src/lib/app/**` (via `$lib/`, `src/lib/`, or relative paths).
3. **Feature encapsulation (barrel-only cross-feature imports)**: Deep imports into another feature slice (e.g., `$lib/features/tasks/state/tasksStore.svelte.ts` or `../../tasks/api.ts`) are disallowed in `src/lib/features/**`, `src/lib/app/**`, and `src/App.svelte`. Always import from the slice's public entrypoint (`$lib/features/<domain>`).
4. **App composition over cross-store coupling**: Feature stores in `state/*.svelte.ts` do not instantiate or subscribe to sibling feature stores directly; `src/lib/app/appStores.svelte.ts` wires cross-feature callbacks at composition time.

## Transport Seam (`src/lib/transport/`)

All backend RPC calls and Tauri event streams pass through `src/lib/transport/`:

- **`request(command, args)`**: Wraps `@tauri-apps/api/core` `invoke` and normalizes failures into `TransportError` (`TRANSPORT_ERROR_KIND.COMMAND`), preserving error codes, targets, and messages.
- **`subscribe(eventName, handler, options)`**: Wraps `@tauri-apps/api/event` `listen` and returns a synchronous, idempotent `() => void` unsubscribe function immediately—even before the underlying async `listen()` promise settles. Async registration errors normalize to `TRANSPORT_ERROR_KIND.SUBSCRIPTION` and route to `options.onError` (or `console.warn`).
- **`subscribeWithReady(eventName, handler)`**: Returns `{ unsubscribe, ready }` for ordering-sensitive streams (such as PTY streams in `Terminal.svelte`) that must `await sub.ready` before issuing a `spawn` or `attach` command so initial chunks/exit events are not dropped.
- **Feature usage**: Each slice exposes typed wrappers in `api.ts` and `subscriptions.ts` consuming `$lib/transport` (or `../../transport/index.ts`). UI components and stores import those slice wrappers instead of calling `transport.request` directly where a slice API exists.

## Capability Passing (`src/lib/desktop/` & `src/lib/app/`)

Platform and host capabilities (native directory dialogs, VS Code / Finder openers, external browser URLs) are isolated behind `src/lib/desktop/` and injected explicitly from the shell rather than coupled deeply inside domain logic:

- `createDesktopCapabilities()` in `src/lib/desktop/capabilities.ts` freezes the grouped desktop capability bundle (`vscode: { isAvailable, openFile, openDirectory }`, `fileManager: { openDirectory, revealFile }`, `dialogs: { openDirectory }`, `browser: { openUrl }`).
- `createAppShell()` (`src/lib/app/createAppShell.svelte.ts`) instantiates `desktop = createDesktopCapabilities()`, injects directory/folder callbacks into `createAppStores()` (consumed by `createProjectsStore`), and passes capability props (`checkVscodeAvailable`, `openInVscode`, `openExternal`, `openFileInVscode`, `revealFileInFinder`) from `src/App.svelte` down to feature views (`ProjectPage`, `IssueSpecsPanel`, `IssueSpecRunner`).
- Injecting capabilities via store `deps` and component `$props()` keeps feature modules easy to unit- and E2E-test without mocking global Tauri plugins inside every view.

## Subscription Teardown & Lifecycle Rules

1. **Stores (`init()` / `dispose()` / `destroy()`)**:
   - Stores that subscribe to backend events, create `$effect.root(...)` effects, or own timers/rAF queues return an explicit cleanup function from `init()` and expose `dispose()` / `destroy()`.
   - `createAppStores().init()` collects every store disposer and returns a combined teardown function; `createAppShell().mountShell()` calls it from `onMount`'s returned cleanup alongside `disposeDesktopListeners()`, `router.destroy()`, and interval cleanup.
2. **Pre-ready & post-dispose safety**:
   - Always capture the synchronous `unsubscribe` returned by `subscribe()` / `subscribeWithReady()`. If `unsubscribe()` runs before `listen()` resolves, `tauri.ts` marks the handle disposed and immediately invokes the unlisten callback once `listen()` settles.
   - Guard async handlers and in-flight requests with `disposed` flags and monotonic `epoch` / sequence counters (`reqSeq`) so stale responses after teardown or re-initialization are ignored.
3. **Components (`onMount` / `onDestroy` / `$effect`)**:
   - Register component-local transport subscriptions, `ResizeObserver`s, timers, and third-party instances (`xterm` disposables) inside `onMount` and clean up every handle in the returned destructor (or `onDestroy`).
   - All teardown functions (`unsubscribe`, `dispose`, `mountDesktopListeners` cleanup) must be idempotent.
   - Wrap non-triggering cache/store reads inside `$effect` with `untrack()` so high-frequency streaming updates (e.g., step logs) do not re-trigger IPC loads.

## Component & Helper Placement Criteria

Place code at the lowest layer that fits its scope, and promote only when reuse demands it:

| Location                                | Belongs here when…                                                                       | Examples                                                                                   |
| --------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `src/lib/features/<domain>/components/` | UI is specific to one domain's data, actions, or terminology.                            | `TaskTimeline`, `ProjectGitControls`, `IssueSpecRunner`                                    |
| `src/lib/app/components/`               | UI is root application chrome or composes multiple features without owning domain state. | `TitleBar`, `Sidebar`, `StatusFooter`, `AppOverlays`                                       |
| `src/lib/shared/ui/components/`         | Atomic, domain-agnostic UI primitive styled solely with `$lib/shared/ui/tokens/`.        | `Button`, `Badge`, `Alert`, `Switch`, `Tooltip`, `icons/`                                  |
| `src/lib/shared/ui/patterns/`           | Domain-agnostic multi-part interactive or layout pattern reused across 2+ features.      | `Dialog`, `MultiStepDialog`, `SideDrawer`, `ActionMenu`, `SearchableSelect`, `ToastBanner` |
| `src/lib/features/<domain>/*.ts`        | Pure transformation, validation, or smart constructor used within one feature slice.     | `timeline.ts`, `projectName.ts`, `specRunner.ts`                                           |
| `src/lib/shared/utils/*.ts`             | Pure helper needed by 2+ features or by both `shared/ui` and features.                   | `date.ts`, `format.ts`, `issueHosting.ts`, `codingAgents.ts`                               |

**Promotion workflow**:

1. Before adding a control or pattern in a feature, check `src/lib/shared/ui/components/` and `src/lib/shared/ui/patterns/` (`$lib/ui`) and reuse or extend an existing component with a variant/prop.
2. When a second feature needs a component or pure helper that started inside one feature, promote it to `src/lib/shared/ui/` or `src/lib/shared/utils/` and strip any feature-specific imports or domain assumptions.
3. Keep all styling compliant with the design system (`pnpm run lint:ui`): semantic token classes from `src/lib/shared/ui/tokens/` only, no raw hex/color functions, no raw Tailwind palette colors, no arbitrary pixel/rem utilities, and no inline `style` attributes.
