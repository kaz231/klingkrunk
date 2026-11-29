import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const cli = require("@tauri-apps/cli");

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

const args = process.argv.slice(2);
const port = parsePort(process.env.VITE_PORT, 1420);
const rawHost = process.env.TAURI_DEV_HOST?.trim();
const devHost =
  rawHost && rawHost !== "0.0.0.0" && rawHost !== "::" && rawHost !== "[::]"
    ? rawHost
    : "localhost";
const urlHost =
  devHost.includes(":") && !devHost.startsWith("[") ? `[${devHost}]` : devHost;

const isDevCommand = args[0] === "dev";
const isHelpOrVersion = args.some((arg) =>
  ["-h", "--help", "-V", "--version"].includes(arg),
);

const nextArgs =
  isDevCommand && !isHelpOrVersion && (port !== 1420 || devHost !== "localhost")
    ? [
        "dev",
        "--config",
        JSON.stringify({
          build: {
            devUrl: `http://${urlHost}:${port}`,
          },
        }),
        ...args.slice(1),
      ]
    : args;

cli.run(nextArgs, "pnpm run tauri").catch((err) => {
  cli.logError(err?.message ?? String(err));
  process.exit(1);
});
