<script lang="ts">
  import { onMount } from "svelte";
  import { logger } from "$lib/transport/index.js";
  import {
    onTerminalExitWithReady,
    onTerminalOutputWithReady,
  } from "../subscriptions.js";
  import {
    attachTerminal,
    closeTerminal,
    resizeTerminal,
    spawnTerminal,
    writeTerminal,
  } from "../api.js";
  import { Terminal } from "@xterm/xterm";
  import { FitAddon } from "@xterm/addon-fit";
  import "@xterm/xterm/css/xterm.css";
  import { createTerminalKeyEventHandler } from "../terminalKeys.js";

  interface Props {
    id: string;
    cwd?: string | null;
    active?: boolean;
    attach?: boolean;
    initialCommand?: string | null;
  }

  let {
    id,
    cwd = null,
    active = false,
    attach = false,
    initialCommand = null,
  }: Props = $props();

  const RESIZE_DEBOUNCE_MS = 50;

  let containerEl = $state<HTMLElement | null>(null);
  let term: Terminal | null = null;
  let fitAddon: FitAddon | null = null;
  let ptyActive = false;
  let resizeTimer: ReturnType<typeof setTimeout> | null = null;

  function cancelPendingResize(): void {
    if (resizeTimer !== null) {
      clearTimeout(resizeTimer);
      resizeTimer = null;
    }
  }

  function syncSize(): void {
    if (!fitAddon || !term || !containerEl) return;
    if (containerEl.clientWidth === 0 || containerEl.clientHeight === 0) return;
    fitAddon.fit();
  }

  $effect(() => {
    if (!active) {
      cancelPendingResize();
      return;
    }
    if (term && fitAddon) {
      const rafId = requestAnimationFrame(() => {
        if (active) {
          cancelPendingResize();
          syncSize();
          term?.focus();
        }
      });
      return () => {
        cancelAnimationFrame(rafId);
        cancelPendingResize();
      };
    }
  });

  onMount(() => {
    let disposed = false;
    let unlistenOutput: (() => void) | null = null;
    let unlistenExit: (() => void) | null = null;

    const terminalInstance = new Terminal({
      cursorBlink: true,
      fontFamily:
        'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
      fontSize: 13,
      lineHeight: 1.35,
      theme: {
        background: "#020617",
        foreground: "#e2e8f0",
        cursor: "#38bdf8",
        cursorAccent: "#020617",
        selectionBackground: "#0ea5e94d",
        black: "#0f172a",
        red: "#f87171",
        green: "#4ade80",
        yellow: "#facc15",
        blue: "#60a5fa",
        magenta: "#c084fc",
        cyan: "#22d3ee",
        white: "#e2e8f0",
        brightBlack: "#475569",
        brightRed: "#fca5a5",
        brightGreen: "#86efac",
        brightYellow: "#fde047",
        brightBlue: "#93c5fd",
        brightMagenta: "#d8b4fe",
        brightCyan: "#67e8f9",
        brightWhite: "#f8fafc",
      },
    });
    term = terminalInstance;

    const fitAddonInstance = new FitAddon();
    fitAddon = fitAddonInstance;
    terminalInstance.loadAddon(fitAddonInstance);
    if (containerEl) {
      terminalInstance.open(containerEl);
    }
    syncSize();

    terminalInstance.attachCustomKeyEventHandler(
      createTerminalKeyEventHandler((sequence) => {
        if (!disposed && ptyActive) {
          writeTerminal(id, sequence).catch((err) => {
            logger.warn(
              "features.terminals",
              "Failed to write soft break to terminal",
              { terminal_id: id },
              err,
            );
          });
        }
      }),
    );

    const dataDisposable = terminalInstance.onData((data) => {
      if (ptyActive) {
        writeTerminal(id, data).catch((err) => {
          logger.warn(
            "features.terminals",
            "Failed to write to terminal",
            { terminal_id: id },
            err,
          );
        });
      }
    });

    const resizeDisposable = terminalInstance.onResize(({ cols, rows }) => {
      if (ptyActive) {
        resizeTerminal(id, cols, rows).catch((err) => {
          logger.warn(
            "features.terminals",
            "Failed to resize terminal",
            { terminal_id: id, cols, rows },
            err,
          );
        });
      }
    });

    const observer = new ResizeObserver(() => {
      if (disposed || !active) return;
      cancelPendingResize();
      resizeTimer = setTimeout(() => {
        resizeTimer = null;
        if (!disposed && active) {
          syncSize();
        }
      }, RESIZE_DEBOUNCE_MS);
    });
    if (containerEl) {
      observer.observe(containerEl);
    }

    (async () => {
      try {
        const outputSub = onTerminalOutputWithReady(id, (payload) => {
          if (!disposed && term && Array.isArray(payload)) {
            term.write(new Uint8Array(payload));
          }
        });
        unlistenOutput = outputSub.unsubscribe;
        await outputSub.ready;
        if (disposed) {
          return;
        }

        const exitSub = onTerminalExitWithReady(id, () => {
          if (!disposed && term) {
            term.writeln("\r\n\x1b[90m[Process exited]\x1b[0m");
            ptyActive = false;
          }
        });
        unlistenExit = exitSub.unsubscribe;
        await exitSub.ready;
        if (disposed) {
          unlistenOutput?.();
          unlistenOutput = null;
          return;
        }

        if (attach) {
          const backlog = await attachTerminal(id);
          if (
            !disposed &&
            term &&
            Array.isArray(backlog) &&
            backlog.length > 0
          ) {
            term.write(new Uint8Array(backlog));
          }
          if (disposed) return;
          ptyActive = true;
          await resizeTerminal(
            id,
            terminalInstance.cols || 80,
            terminalInstance.rows || 24,
          ).catch((err) => {
            logger.warn(
              "features.terminals",
              "Failed to sync attached terminal size",
              { terminal_id: id },
              err,
            );
          });
          if (disposed) return;
        } else {
          await spawnTerminal({
            id,
            cwd,
            cols: terminalInstance.cols || 80,
            rows: terminalInstance.rows || 24,
          });

          if (disposed) {
            await closeTerminal(id).catch((err) => {
              logger.warn(
                "features.terminals",
                "Failed to close disposed terminal",
                { terminal_id: id },
                err,
              );
            });
            return;
          }

          ptyActive = true;

          if (initialCommand) {
            await writeTerminal(id, `${initialCommand}\n`).catch((err) => {
              logger.warn(
                "features.terminals",
                "Failed to write initial command to terminal",
                { terminal_id: id },
                err,
              );
              if (!disposed) {
                term?.writeln(
                  `\x1b[31mFailed to send initial command: ${String(err)}\x1b[0m`,
                );
              }
            });
            if (disposed) return;
          }
        }

        if (!disposed && active) {
          cancelPendingResize();
          syncSize();
          term?.focus();
        }
      } catch (err) {
        if (!disposed) {
          term?.writeln(`\x1b[31mFailed to start zsh: ${String(err)}\x1b[0m`);
        }
      }
    })();

    return () => {
      disposed = true;
      cancelPendingResize();
      observer.disconnect();
      dataDisposable.dispose();
      resizeDisposable.dispose();
      unlistenOutput?.();
      unlistenOutput = null;
      unlistenExit?.();
      unlistenExit = null;
      if (ptyActive) {
        ptyActive = false;
        closeTerminal(id).catch((err) => {
          logger.warn(
            "features.terminals",
            "Failed to close terminal on unmount",
            { terminal_id: id },
            err,
          );
        });
      }
      terminalInstance.dispose();
      term = null;
      fitAddon = null;
    };
  });
</script>

<div
  bind:this={containerEl}
  class="size-full overflow-hidden bg-surface-canvas p-2"
></div>
