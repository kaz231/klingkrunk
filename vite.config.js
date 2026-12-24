import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import tailwindcss from "@tailwindcss/vite";

function parsePort(value, fallback) {
  if (value === undefined || value === null) return fallback;
  const trimmed = String(value).trim();
  if (!/^\d+$/.test(trimmed)) return fallback;
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    return fallback;
  }
  return parsed;
}

const host = process.env.TAURI_DEV_HOST?.trim() || undefined;
const port = parsePort(process.env.VITE_PORT, 1420);
const hmrPort = parsePort(process.env.VITE_HMR_PORT, undefined);
const hmr = host
  ? {
      protocol: "ws",
      host,
      port: hmrPort ?? 1421,
    }
  : hmrPort !== undefined
    ? { port: hmrPort }
    : undefined;

export default defineConfig({
  plugins: [tailwindcss(), svelte()],
  resolve: {
    alias: {
      "$lib/ui": fileURLToPath(new URL("./src/lib/shared/ui", import.meta.url)),
      $lib: fileURLToPath(new URL("./src/lib", import.meta.url)),
    },
  },
  clearScreen: false,
  server: {
    port,
    strictPort: true,
    host: host || false,
    hmr,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
});
