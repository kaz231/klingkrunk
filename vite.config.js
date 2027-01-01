import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import tailwindcss from "@tailwindcss/vite";

const VIRTUAL_LIBAVOID_WASM_ID = "virtual:libavoid-wasm";
const RESOLVED_VIRTUAL_LIBAVOID_WASM_ID = `\0${VIRTUAL_LIBAVOID_WASM_ID}`;
const DEV_LIBAVOID_WASM_ROUTE = "/@libavoid-wasm/libavoid.wasm";

function resolveLibavoidWasmPath() {
  const require = createRequire(import.meta.url);
  const entryPath = require.resolve("libavoid-js");
  return join(dirname(entryPath), "libavoid.wasm");
}

function libavoidWasmPlugin() {
  let isBuild = false;
  return {
    name: "libavoid-wasm",
    configResolved(config) {
      isBuild = config.command === "build";
    },
    resolveId(id) {
      if (id === VIRTUAL_LIBAVOID_WASM_ID) {
        return RESOLVED_VIRTUAL_LIBAVOID_WASM_ID;
      }
      return null;
    },
    load(id) {
      if (id !== RESOLVED_VIRTUAL_LIBAVOID_WASM_ID) {
        return null;
      }
      const wasmPath = resolveLibavoidWasmPath();
      if (process.env.VITEST) {
        const base64 = readFileSync(wasmPath).toString("base64");
        return `export default "data:application/wasm;base64,${base64}";`;
      }
      if (isBuild) {
        const refId = this.emitFile({
          type: "asset",
          name: "libavoid.wasm",
          source: readFileSync(wasmPath),
        });
        return `export default import.meta.ROLLUP_FILE_URL_${refId};`;
      }
      return `export default ${JSON.stringify(DEV_LIBAVOID_WASM_ROUTE)};`;
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url?.split("?")[0] !== DEV_LIBAVOID_WASM_ROUTE) {
          next();
          return;
        }
        const wasmBytes = readFileSync(resolveLibavoidWasmPath());
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/wasm");
        res.setHeader("Cache-Control", "no-cache");
        res.end(wasmBytes);
      });
    },
  };
}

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
  plugins: [libavoidWasmPlugin(), tailwindcss(), svelte()],
  assetsInclude: ["**/*.wasm"],
  optimizeDeps: {
    exclude: ["libavoid-js"],
  },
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
