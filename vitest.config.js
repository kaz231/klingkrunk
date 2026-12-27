import { configDefaults, defineConfig, mergeConfig } from "vitest/config";
import { svelteTesting } from "@testing-library/svelte/vite";
import viteConfig from "./vite.config.js";

export default mergeConfig(
  viteConfig,
  defineConfig({
    plugins: [svelteTesting()],
    resolve: process.env.VITEST ? { conditions: ["browser"] } : undefined,
    test: {
      environment: "jsdom",
      setupFiles: ["src/test/vitest.setup.ts"],
      include: ["src/**/*.test.js", "src/**/*.test.ts", "scripts/**/*.test.js"],
      exclude: [...configDefaults.exclude, "tests/e2e/**"],
      benchmark: {
        include: ["src/**/*.bench.js", "src/**/*.bench.ts"],
        exclude: [...configDefaults.exclude, "tests/e2e/**", "src-tauri/**"],
      },
    },
  }),
);
