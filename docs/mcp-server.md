# KlingKrunk MCP Server (`klingkrunk-mcp`)

KlingKrunk ships a local [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) stdio server binary (`klingkrunk-mcp`) bundled inside the macOS desktop application. External AI coding assistants and MCP clients can launch `klingkrunk-mcp` to inspect projects and workflows in the running KlingKrunk desktop app.

## How It Works

- **Transport**: Newline-delimited JSON-RPC 2.0 over `stdin`/`stdout` (`stdio` transport), negotiating MCP protocol versions `2025-03-26` and `2024-11-05`.
- **Host Bridge**: On tool calls, `klingkrunk-mcp` connects lazily to the running KlingKrunk desktop app over an authenticated Unix domain socket (`<data_dir>/ipc/mcp.sock`) using credentials from `<data_dir>/ipc/mcp-session.json`.
- **Reconnects**: If the KlingKrunk desktop app restarts and rotates its socket and session token, `klingkrunk-mcp` transparently reconnects on the next tool call.

> **Prerequisite**: Keep the KlingKrunk desktop app running whenever an MCP client invokes tools. The stdio server starts and responds to `initialize` and `tools/list` even before the app is open, and returns a tool error prompting you to start KlingKrunk if a tool is called while the app is closed.

## Binary Locations

### Bundled macOS App (Recommended)

When you build or install `KlingKrunk.app`, `klingkrunk-mcp` is bundled inside `Contents/MacOS/`:

- System install: `/Applications/KlingKrunk.app/Contents/MacOS/klingkrunk-mcp`
- Per-user install: `~/Applications/KlingKrunk.app/Contents/MacOS/klingkrunk-mcp`

### Local Development Builds

When running from a source checkout without installing `KlingKrunk.app`:

```zsh
# Build release binary -> target/release/klingkrunk-mcp
cargo build -p klingkrunk-mcp-server --release --no-default-features --bin klingkrunk-mcp

# Or build debug binary -> target/debug/klingkrunk-mcp
cargo build -p klingkrunk-mcp-server --no-default-features --bin klingkrunk-mcp

# Or build the full macOS .app bundle -> target/release/bundle/macos/KlingKrunk.app
pnpm tauri build --bundles app
```

## CLI Options & Data Directory Resolution

```text
klingkrunk-mcp [OPTIONS]

OPTIONS:
    --data-dir <PATH>    Override KlingKrunk data directory (default: KLINGKRUNK_DATA_DIR or OS app data dir)
    -h, --help           Print help information
    -V, --version        Print version information
```

`klingkrunk-mcp` resolves `<data_dir>` in the following order:

1. `--data-dir <PATH>` (or `--data-dir=<PATH>`)
2. `KLINGKRUNK_DATA_DIR` environment variable
3. Default macOS application data directory:
   - `~/Library/Application Support/com.klingkrunk.app` (or `$KLINGKRUNK_HOME_DIR/Library/Application Support/com.klingkrunk.app` when `KLINGKRUNK_HOME_DIR` is set)

## Client Setup (macOS)

Replace `/Applications/KlingKrunk.app/Contents/MacOS/klingkrunk-mcp` with `~/Applications/KlingKrunk.app/Contents/MacOS/klingkrunk-mcp` or `<repo>/target/release/klingkrunk-mcp` if you run KlingKrunk from another location.

### Claude Desktop

Add `klingkrunk` to `~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "klingkrunk": {
      "command": "/Applications/KlingKrunk.app/Contents/MacOS/klingkrunk-mcp"
    }
  }
}
```

Restart Claude Desktop after saving the file.

### Claude Code

Register the server via the CLI:

```zsh
claude mcp add klingkrunk -- /Applications/KlingKrunk.app/Contents/MacOS/klingkrunk-mcp
```

Or configure it in a project `.mcp.json` (or `~/.claude.json`):

```json
{
  "mcpServers": {
    "klingkrunk": {
      "command": "/Applications/KlingKrunk.app/Contents/MacOS/klingkrunk-mcp",
      "args": []
    }
  }
}
```

### Cursor

Add `klingkrunk` to `~/.cursor/mcp.json` (global) or `.cursor/mcp.json` (per-project):

```json
{
  "mcpServers": {
    "klingkrunk": {
      "command": "/Applications/KlingKrunk.app/Contents/MacOS/klingkrunk-mcp"
    }
  }
}
```

### VS Code

Add `klingkrunk` to `.vscode/mcp.json` (workspace) or your user `mcp.json`:

```json
{
  "servers": {
    "klingkrunk": {
      "type": "stdio",
      "command": "/Applications/KlingKrunk.app/Contents/MacOS/klingkrunk-mcp"
    }
  }
}
```

### OpenAI Codex CLI

Add `[mcp_servers.klingkrunk]` to `~/.codex/config.toml`:

```toml
[mcp_servers.klingkrunk]
command = "/Applications/KlingKrunk.app/Contents/MacOS/klingkrunk-mcp"
```

### Connecting to a Parallel Worktree Dev Instance

If you run a development instance with a custom `KLINGKRUNK_DATA_DIR` (see [Parallel Development with Git Worktrees](../README.md#parallel-development-with-git-worktrees)), pass `--data-dir` or set `KLINGKRUNK_DATA_DIR` in your MCP client config:

```json
{
  "mcpServers": {
    "klingkrunk-dev": {
      "command": "/path/to/repo/target/debug/klingkrunk-mcp",
      "args": ["--data-dir", "/tmp/kk-wt1-data"]
    }
  }
}
```

## Available Tools

`tools/list` returns six tools in deterministic order, each with explicit MCP `annotations` (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`), strict `inputSchema` (`additionalProperties: false`, explicit `required` arrays, property descriptions), and `outputSchema`.

| Tool               | Description                                                                                           | Annotations                                                              | Arguments                                                                                                                  | Output (`structuredContent`)                                                              |
| ------------------ | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `projects_list`    | Lists registered repositories with concise summary fields (default cap 20, max 100)                   | `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`   | Optional: `limit` (1–100), `query`, `issue_source` (`github` \| `jira`)                                                    | `{ projects, total_count, returned_count, truncated }`                                    |
| `projects_get`     | Fetches full configuration metadata for one repository by `project_id`                                | `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`   | Required: `project_id` (integer >= 1)                                                                                      | `{ project }`                                                                             |
| `workflows_list`   | Enumerates automation pipelines under one `project_id` as concise summaries (default cap 20, max 100) | `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`   | Required: `project_id` (integer >= 1); Optional: `limit` (1–100), `query`, `is_default`                                    | `{ workflows, total_count, returned_count, truncated }` (counts only, omits graph arrays) |
| `workflows_get`    | Loads the complete graph definition (`nodes`, `edges`, `loop_groups`, node configs) for one workflow  | `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`   | Required: `workflow_id` (integer >= 1)                                                                                     | `{ workflow }`                                                                            |
| `workflows_create` | Adds a brand-new workflow onto a target `project_id` (subject to host scope and approval policy)      | `readOnlyHint: false`, `destructiveHint: false`, `idempotentHint: false` | Required: `project_id`, `name`, `branch_template`; Optional: `is_default`, `base_branch`, `nodes`, `edges`, `loop_groups`  | `{ workflow }`                                                                            |
| `workflows_update` | Replaces an existing workflow definition by `workflow_id` (subject to host scope and approval policy) | `readOnlyHint: false`, `destructiveHint: true`, `idempotentHint: true`   | Required: `workflow_id`, `name`, `branch_template`; Optional: `is_default`, `base_branch`, `nodes`, `edges`, `loop_groups` | `{ workflow }`                                                                            |

All six tools set `openWorldHint: false` because operations target only the local KlingKrunk desktop app over authenticated IPC.

### Workflow Graph Model (`nodes`, `edges`, `loop_groups`)

Workflows use a directed graph model (`nodes`, `edges`, and `loop_groups`) rather than a linear `steps` list:

- **`nodes`**: Array of node objects requiring `node_key` (and defaulting `node_type` to `script`). Supported `node_type` values: `start`, `end`, `script`, `ai_agent`, `github_mcp`, `commit_push`, `create_pull_request`, `update_pr_description`, `js_script`, `js_install`, `makefile`, `issue_update`, `slack_notification`. Optional fields include `label`, `command`, `loop_group_key`, `retry_limit`, and typed node config objects (`start_config`, `end_config`, `config`, `github_config`, `commit_push_config`, `create_pr_config`, `update_pr_description_config`, `js_script_config`, `js_install_config`, `makefile_config`, `slack_notification`, `issue_update`).
- **`edges`**: Array of `{ source_node_key, event, target_node_key }` transitions, where `event` is one of `completed`, `failed`, `code_modified`, `not_modified`, `code_review_assigned`, `merged`, `pr_conflict`, or `pr_action_failed`.
- **`loop_groups`**: Array of bounded cycle definitions with `{ group_key, iteration_limit, entry_node_key }` and optional `label`.

## Security & Host Approval Policy

- **Local Isolation**: The IPC directory (`0700`), Unix socket (`0600`), and session metadata file (`0600`) are restricted to the current OS user, with peer UID verification and a per-session bearer token handshake (`authenticate`). Symlinked IPC paths are rejected.
- **Read-Only & Standard Writes**: `projects_list`, `projects_get`, `workflows_list`, and `workflows_get` are read-only and execute directly. `workflows_create` is classified as a standard write when `is_default` is `false` and its nodes do not include privileged node types.
- **Fail-Closed Privileged Guard**: `workflows_update`, `workflows_create` with `is_default: true`, and workflows containing shell/build nodes (`script`, `js_script`, `js_install`, `makefile`), external git/provider mutations (`commit_push`, `create_pull_request`, `update_pr_description`, `github_mcp`, `issue_update`, `slack_notification`), or non-sandboxed/non-`plan` `ai_agent` nodes require secondary host approval and currently fail closed with `ApprovalRequired`.

## Verification & Troubleshooting

### MCP Audit Tests

Run the unit, static lint, and task-selection audit suites for `klingkrunk-mcp-server`:

```zsh
# Run unit tests, static tool lint, and task-selection fixture audits (no live IPC socket required)
cargo test -p klingkrunk-mcp-server --no-default-features --lib --test tool_lint --test tool_selection

# Run the full klingkrunk-mcp-server test suite (includes live stdio-to-IPC integration tests)
cargo test -p klingkrunk-mcp-server --no-default-features
```

The audit tests cover:

- **`crates/mcp-server/tests/tool_lint.rs`**: Verifies unique `snake_case` tool names (1–128 characters), deterministic `tools/list` ordering across calls, description length (>= 8 words) and pairwise word overlap (< 50%), explicit `annotations`, valid `outputSchema`, `additionalProperties: false`, explicit `required` arrays, property descriptions, and absence of bare `object` schemas.
- **`crates/mcp-server/tests/tool_selection.rs` + `crates/mcp-server/tests/fixtures/tool_selection_tasks.json`**: Verifies positive user-phrased task prompts for every tool, negative out-of-scope prompts, and key user term coverage and disambiguation against tool names and descriptions.

### Smoke-Test the Bundled Binary

Verify the bundled binary starts and responds to MCP `initialize` and `tools/list`:

```zsh
/Applications/KlingKrunk.app/Contents/MacOS/klingkrunk-mcp --version

printf '%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"smoke-test","version":"1.0"}}}' \
  '{"jsonrpc":"2.0","method":"notifications/initialized"}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' \
  | /Applications/KlingKrunk.app/Contents/MacOS/klingkrunk-mcp
```

### Common Errors

- **`KlingKrunk local IPC session not found at .../ipc/mcp-session.json`**:
  Ensure the KlingKrunk desktop app is running, and confirm that `--data-dir` / `KLINGKRUNK_DATA_DIR` matches the running instance (`~/Library/Application Support/com.klingkrunk.app` for standard desktop launches).
- **`ApprovalRequired: Secondary host approval denied ...`**:
  The requested `workflows_create` or `workflows_update` payload includes privileged or destructive actions blocked by the desktop host's fail-closed approval policy. Create or edit those workflows directly in the KlingKrunk UI.
- **`No such file or directory` launching `klingkrunk-mcp`**:
  Confirm `KlingKrunk.app` is installed in `/Applications/` (or update the command path to `~/Applications/KlingKrunk.app/Contents/MacOS/klingkrunk-mcp` or your local `target/release/klingkrunk-mcp` build).
