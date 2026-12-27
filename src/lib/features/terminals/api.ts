import { transport } from "../../transport/index.js";
import type { SpawnTerminalParams } from "./types.js";

export function spawnTerminal({
  id,
  cwd = null,
  cols,
  rows,
}: SpawnTerminalParams): Promise<void> {
  return transport.request<void>("spawn_terminal", { id, cwd, cols, rows });
}

export function attachTerminal(id: string): Promise<number[]> {
  return transport.request<number[]>("attach_terminal", { id });
}

export function writeTerminal(id: string, data: string): Promise<void> {
  return transport.request<void>("write_terminal", { id, data });
}

export function resizeTerminal(
  id: string,
  cols: number,
  rows: number,
): Promise<void> {
  return transport.request<void>("resize_terminal", { id, cols, rows });
}

export function closeTerminal(id: string): Promise<void> {
  return transport.request<void>("close_terminal", { id });
}
