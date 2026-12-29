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

| Tool               | Description                                                                                          | Required Arguments                                                                                                |
| ------------------ | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `projects_list`    | Enumerate registered repositories with concise summary fields (default cap 20, max 100)              | None (optional: `limit`, `query`, `issue_source`)                                                                 |
| `projects_get`     | Fetch full configuration metadata for one repository by `project_id`                                 | `project_id` (integer >= 1)                                                                                       |
| `workflows_list`   | List concise workflow summaries under one `project_id` (default cap 20, max 100, omits graph arrays) | `project_id` (integer >= 1; optional: `limit`, `query`, `is_default`)                                             |
| `workflows_get`    | Fetch the complete workflow graph (`nodes`, `edges`, `loop_groups`) for one `workflow_id`            | `workflow_id` (integer >= 1)                                                                                      |
| `workflows_create` | Add a brand-new workflow onto a target project (subject to host scope and approval policy)           | `project_id`, `name`, `branch_template` (optional: `is_default`, `base_branch`, `nodes`, `edges`, `loop_groups`)  |
| `workflows_update` | Replace an existing workflow definition by `workflow_id` (subject to host scope and approval policy) | `workflow_id`, `name`, `branch_template` (optional: `is_default`, `base_branch`, `nodes`, `edges`, `loop_groups`) |

## Security & Host Approval Policy

- **Local Isolation**: The IPC directory (`0700`), Unix socket (`0600`), and session metadata file (`0600`) are restricted to the current OS user, with peer UID verification and a per-session bearer token handshake (`authenticate`). Symlinked IPC paths are rejected.
- **Read-Only & Standard Writes**: `projects_list`, `projects_get`, `workflows_list`, and `workflows_get` are read-only and execute directly. `workflows_create` is classified as a standard write when `is_default` is `false` and its nodes do not include privileged node types.
- **Fail-Closed Privileged Guard**: `workflows_update`, `workflows_create` with `is_default: true`, and workflows containing shell/build nodes (`script`, `js_script`, `js_install`, `makefile`), external git/provider mutations (`commit_push`, `create_pull_request`, `update_pr_description`, `github_mcp`, `issue_update`, `slack_notification`), or non-sandboxed/non-`plan` `ai_agent` nodes require secondary host approval and currently fail closed with `ApprovalRequired`.

## Verification & Troubleshooting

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
